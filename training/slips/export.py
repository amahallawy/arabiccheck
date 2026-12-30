"""Turns a trained slips network into the ONNX file that ships, smaller (AgDR-0031).

    python export.py <checkpoint or model.pt> --method full --out <file.onnx>
    python export.py <checkpoint or model.pt> --method A --out <file.onnx>
    python export.py <checkpoint or model.pt> --method B --keep layers.0 layers.2.expand --out <file.onnx>
    python export.py [checkpoint or model.pt] --list

Inputs: letters [rows, words, 16] and pieces [rows, words, 5] int64. Output: logprobs
[rows, words, 16, 37] float32 (see Slips.forward). The word-prediction part is not in the file.

- full: every weight in 32-bit, as trained.
- A: the word embeddings and the word positions int8 with one scale per row, the matrices of the layers
  and of the letter parts int8 with one scale per output channel, the small rest 32-bit. Only weights are
  int8: they are turned back into 32-bit in the graph, so padding and the other sentences in a batch
  change no answer.
- B: as A, but the matrices named by --keep are stored in 16-bit and computed in 32-bit.
  --list prints the names; give it the checkpoint to see its added layers.
- C is not an export: it is a checkpoint trained with int8 rounding, exported with --method A.

A compressed file over 15,500,000 bytes is written, and the command exits with an error.
"""

import argparse
import io
import sys
import warnings
from collections.abc import Sequence
from pathlib import Path

import numpy as np
import onnx
import torch
from onnx import TensorProto, helper, numpy_helper

from model import Slips
from text import MAX_LETTERS, MAX_PIECES

MAX_BYTES = 15_500_000
METHODS = ("full", "A", "B", "C")
OPSET = 17
IR_VERSION = 9  # what onnxruntime-web reads
_EMBEDDING = "piece_embedding.weight"
_LAYER_MATRICES = ("query", "key", "value", "attended", "expand", "output")
# The other weights worth compressing, and the axis that has one scale per index.
_LETTER_MATRICES = ("spelling",)
_KEPT_NAMES = {  # these keep their name in the graph: a table read by row, a matrix [out, in] and convolutions [out, in, width]
    "word_position.weight": 0,
    "context.weight": 0,
    "spell_1.weight": 0,
    "spell_2.weight": 0,
    "decide_1.weight": 0,
    "decide_2.weight": 0,
}


def matrices(model: Slips | None = None) -> list[tuple[str, int]]:
    """The names --keep takes, each with its number of weights: every layer, then its matrices."""
    found = []
    if model is None:
        with torch.device("meta"):  # only the shapes are needed
            model = Slips()
    for group in ("layers", "added"):
        for i, layer in enumerate(getattr(model, group)):
            sizes = [(f"{group}.{i}.{m}", getattr(layer, m).weight.numel()) for m in _LAYER_MATRICES]
            found += [(f"{group}.{i}", sum(size for _, size in sizes)), *sizes]
    return found


def _matrix_names(model: Slips) -> list[str]:
    return [name for name, _ in matrices(model) if name.count(".") == 2]  # without the whole layers


def _expand(keep: Sequence[str], model: Slips) -> set[str]:
    """The matrices that the names stand for. A layer's name stands for all of its matrices."""
    listed = {name for name, _ in matrices(model)}
    unknown = [k for k in keep if k not in listed]
    if unknown:
        sys.exit(f"--keep: unknown name {', '.join(unknown)} (python export.py --list shows the names)")
    return {name for name in _matrix_names(model) for k in keep if name == k or name.startswith(f"{k}.")}


def _load(path: Path) -> Slips:
    """The network of a training checkpoint, or of the model.pt a finished run writes."""
    state = torch.load(path, map_location="cpu", weights_only=True)
    return Slips.from_weights(state.get("model", state)).eval()


def _trace(model: Slips) -> onnx.ModelProto:
    """The full-size graph of model.forward, with free numbers of rows and words."""
    example = (torch.ones(2, 3, MAX_LETTERS, dtype=torch.long), torch.ones(2, 3, MAX_PIECES, dtype=torch.long))
    written = io.BytesIO()
    free = {0: "rows", 1: "words"}
    with warnings.catch_warnings():
        # The older exporter needs no further package; it warns that it is the older one, and about
        # the shapes it reads while tracing, which the free sizes' test covers.
        warnings.simplefilter("ignore")
        torch.onnx.export(
            model, example, written, input_names=["letters", "pieces"], output_names=["logprobs"],
            dynamic_axes={"letters": free, "pieces": free, "logprobs": free}, opset_version=OPSET, dynamo=False,
        )
    return onnx.load_from_string(written.getvalue())


def _matmul(graph: onnx.GraphProto, matrix: str) -> onnx.NodeProto:
    """The MatMul of a matrix, such as layers.0.query or spelling."""
    *layer, module = matrix.split(".")
    path = "/".join([".".join(layer), module] if layer else [module])
    (node,) = [n for n in graph.node if n.name == f"/{path}/MatMul"]
    return node


def _initializer(graph: onnx.GraphProto, name: str) -> onnx.TensorProto:
    (found,) = [t for t in graph.initializer if t.name == name]
    return found


def _scales(table: np.ndarray, axis: int | tuple[int, ...]) -> tuple[np.ndarray, np.ndarray]:
    """The table in int8 and its scales, symmetric: each slice along `axis` has its largest absolute
    value at 127. The scales keep `axis` as a dimension of 1."""
    scale = (np.maximum(np.abs(table).max(axis=axis, keepdims=True), 1e-12) / 127).astype(np.float32)
    return np.clip(np.round(table / scale), -127, 127).astype(np.int8), scale


def _store_matrix(graph: onnx.GraphProto, matrix: str, bits: int) -> None:
    """Stores a matrix in int8 or in 16-bit and turns it back into 32-bit where it is used.

    int8 is cast and multiplied by its scales, not read through DequantizeLinear: ONNX Runtime 1.32
    fuses that with the MatMul into an operator that quantizes the activations too, and crashes
    running it with session.x64quantprecision.
    """
    node = _matmul(graph, matrix)
    weight = _initializer(graph, node.input[1])  # [inputs, outputs]
    table = numpy_helper.to_array(weight)
    output, cast = f"{matrix}.float", f"{matrix}/Cast"
    if bits == 8:
        int8, scale = _scales(table, axis=0)
        stored = [numpy_helper.from_array(int8, f"{matrix}.int8"), numpy_helper.from_array(scale[0], f"{matrix}.scale")]
        unfold = [
            helper.make_node("Cast", [stored[0].name], [f"{matrix}.cast"], cast, to=TensorProto.FLOAT),
            helper.make_node("Mul", [f"{matrix}.cast", stored[1].name], [output], f"{matrix}/Mul"),
        ]
    else:
        stored = [numpy_helper.from_array(table.astype(np.float16), f"{matrix}.half")]
        unfold = [helper.make_node("Cast", [stored[0].name], [output], cast, to=TensorProto.FLOAT)]
    graph.initializer.remove(weight)
    graph.initializer.extend(stored)
    node.input[1] = output
    at = list(graph.node).index(node)
    for offset, new in enumerate(unfold):
        graph.node.insert(at + offset, new)


def _store_kept_name(graph: onnx.GraphProto, name: str, axis: int) -> None:
    """Stores a weight in int8, one scale per index of `axis`, and turns it back where it is first read."""
    weight = _initializer(graph, name)
    table = numpy_helper.to_array(weight)
    int8, scale = _scales(table, axis=tuple(i for i in range(table.ndim) if i != axis))
    graph.initializer.remove(weight)
    graph.initializer.extend([numpy_helper.from_array(int8, f"{name}.int8"), numpy_helper.from_array(scale, f"{name}.scale")])
    readers = [n for n in graph.node if name in n.input]
    at = min(list(graph.node).index(n) for n in readers)
    graph.node.insert(at, helper.make_node("Cast", [f"{name}.int8"], [f"{name}.cast"], f"{name}/Cast", to=TensorProto.FLOAT))
    graph.node.insert(at + 1, helper.make_node("Mul", [f"{name}.cast", f"{name}.scale"], [name], f"{name}/Mul"))


def _quantize_embedding(graph: onnx.GraphProto) -> None:
    """Stores the word embeddings as int8 with one scale per row, and reads only the rows looked up."""
    (lookup,) = [n for n in graph.node if n.op_type == "Gather" and n.input[0] == _EMBEDDING]
    weight = _initializer(graph, _EMBEDDING)
    int8, scale = _scales(numpy_helper.to_array(weight), axis=1)
    graph.initializer.remove(weight)
    graph.initializer.extend(
        [numpy_helper.from_array(int8, f"{_EMBEDDING}.int8"), numpy_helper.from_array(scale, f"{_EMBEDDING}.scale")]
    )
    ids, output = lookup.input[1], lookup.output[0]
    nodes = [
        helper.make_node("Gather", [f"{_EMBEDDING}.int8", ids], [f"{output}.int8"], f"{lookup.name}/int8", axis=0),
        helper.make_node("Gather", [f"{_EMBEDDING}.scale", ids], [f"{output}.scale"], f"{lookup.name}/scale", axis=0),
        helper.make_node("Cast", [f"{output}.int8"], [f"{output}.float"], f"{lookup.name}/Cast", to=TensorProto.FLOAT),
        helper.make_node("Mul", [f"{output}.float", f"{output}.scale"], [output], f"{lookup.name}/Mul"),
    ]
    at = list(graph.node).index(lookup)
    del graph.node[at]
    for offset, node in enumerate(nodes):
        graph.node.insert(at + offset, node)


def export(checkpoint: Path, method: str, out: Path, keep: Sequence[str] = ()) -> None:
    """Writes the network of `checkpoint` to `out` by `method`; see the module's docstring."""
    if method == "C":
        sys.exit("C exports a checkpoint trained with int8 rounding, using --method A: this file doesn't train one")
    if method not in METHODS:
        sys.exit(f"unknown method {method}")
    if (method == "B") != bool(keep):
        sys.exit("--keep names the matrices that B stores in 16-bit: give it with --method B, and only then")
    network = _load(checkpoint)
    kept = _expand(keep, network)
    model = _trace(network)
    if method != "full":
        for name in (*_matrix_names(network), *_LETTER_MATRICES):
            _store_matrix(model.graph, name, 16 if name in kept else 8)
        for name, axis in _KEPT_NAMES.items():
            _store_kept_name(model.graph, name, axis)
        _quantize_embedding(model.graph)

    model.ir_version = IR_VERSION
    onnx.checker.check_model(model, full_check=True)
    out.write_bytes(model.SerializeToString(deterministic=True))
    size = out.stat().st_size
    print(f"{out}: {size:,} bytes")
    if method != "full" and size > MAX_BYTES:
        sys.exit(f"{out} is over the limit of {MAX_BYTES:,} bytes")


def main(argv: Sequence[str] | None = None) -> None:
    parser = argparse.ArgumentParser(description="Exports the slips network to ONNX.")
    parser.add_argument("checkpoint", type=Path, nargs="?", help="a training checkpoint, or model.pt")
    parser.add_argument("--method", choices=METHODS)
    parser.add_argument("--out", type=Path, help="the ONNX file to write")
    parser.add_argument("--keep", nargs="+", default=[], metavar="NAME", help="for B: what to keep in 16-bit")
    parser.add_argument("--list", action="store_true", help="print the names --keep takes, with their sizes")
    args = parser.parse_args(argv)
    if args.list:
        print("name                  weights  MB more in 16-bit than in int8")
        for name, size in matrices(_load(args.checkpoint) if args.checkpoint else None):
            print(f"{name:20} {size:>9,}  {size / 1e6:.2f}")
        return
    if args.checkpoint is None or args.method is None or args.out is None:
        parser.error("give a checkpoint, --method and --out (or --list)")
    export(args.checkpoint, args.method, args.out, keep=args.keep)


if __name__ == "__main__":
    main()
