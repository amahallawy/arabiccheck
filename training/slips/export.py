"""Turns a trained slips network into the ONNX file that ships, smaller (AgDR-0031).

    python export.py <checkpoint or model.pt> --method full --out <file.onnx>
    python export.py <checkpoint or model.pt> --method A --out <file.onnx>
    python export.py <checkpoint or model.pt> --method B --keep layers.0 layers.2.expand --out <file.onnx>
    python export.py --list

Inputs: letters [rows, words, 16] and pieces [rows, words, 5] int64. Output: logprobs
[rows, words, 16, 37] float32 (see Slips.forward). The word-prediction part is not in the file.

- full: every weight in 32-bit, as trained.
- A: the word embeddings int8 with one scale per row, the four layers' matrices int8 with one scale
  per channel (activations are quantized as the model runs), everything else 32-bit.
- B: as A, but the matrices named by --keep are stored in 16-bit and computed in 32-bit.
  --list prints the names.
- C is not an export: it is a checkpoint trained with int8 rounding, exported with --method A.
"""

import argparse
import io
import logging
import sys
import tempfile
import warnings
from collections.abc import Sequence
from pathlib import Path

import numpy as np
import onnx
import torch
from onnx import TensorProto, helper, numpy_helper
from onnxruntime.quantization import QuantType, quantize_dynamic

from model import Slips
from text import MAX_LETTERS, MAX_PIECES

MAX_BYTES = 15_500_000
METHODS = ("full", "A", "B", "C")
OPSET = 17
IR_VERSION = 9  # what onnxruntime-web reads
_EMBEDDING = "piece_embedding.weight"
_LAYER_MATRICES = ("query", "key", "value", "attended", "expand", "output")


def matrices() -> list[tuple[str, int]]:
    """The names --keep takes, each with its number of weights: every layer, then its matrices."""
    found = []
    with torch.device("meta"):  # only the shapes are needed
        layers = Slips().layers
    for i, layer in enumerate(layers):
        sizes = [(f"layers.{i}.{m}", getattr(layer, m).weight.numel()) for m in _LAYER_MATRICES]
        found += [(f"layers.{i}", sum(size for _, size in sizes)), *sizes]
    return found


def _matrix_names() -> list[str]:
    return [name for name, _ in matrices() if name.count(".") == 2]  # without the whole layers


def _expand(keep: Sequence[str]) -> set[str]:
    """The matrices that the names stand for. A layer's name stands for all of its matrices."""
    every = _matrix_names()
    unknown = [k for k in keep if not any(name == k or name.startswith(f"{k}.") for name in every)]
    if unknown:
        sys.exit(f"--keep: unknown name {', '.join(unknown)} (python export.py --list shows the names)")
    return {name for name in every for k in keep if name == k or name.startswith(f"{k}.")}


def _load(path: Path) -> Slips:
    """The network of a training checkpoint, or of the model.pt a finished run writes."""
    state = torch.load(path, map_location="cpu", weights_only=True)
    model = Slips()
    model.load_state_dict(state.get("model", state))
    return model.eval()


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
    """The MatMul of a layer's matrix, such as layers.0.query."""
    layer, index, module = matrix.split(".")
    (node,) = [n for n in graph.node if n.name == f"/{layer}.{index}/{module}/MatMul"]
    return node


def _initializer(graph: onnx.GraphProto, name: str) -> onnx.TensorProto:
    (found,) = [t for t in graph.initializer if t.name == name]
    return found


def _quantize_matrices(model: onnx.ModelProto, names: Sequence[str]) -> onnx.ModelProto:
    """The named matrices in int8 with a scale per channel, their inputs quantized as the model runs."""
    if not names:  # an empty list would quantize every MatMul
        return model
    root = logging.getLogger()
    level = root.level
    root.setLevel(logging.ERROR)  # it advises a pre-processing step that this graph doesn't need
    try:
        with tempfile.TemporaryDirectory() as folder:
            out = Path(folder) / "int8.onnx"
            quantize_dynamic(
                model, out, op_types_to_quantize=["MatMul"], per_channel=True, weight_type=QuantType.QInt8,
                nodes_to_quantize=[_matmul(model.graph, name).name for name in names],
            )
            return onnx.load(out)
    finally:
        root.setLevel(level)


def _store_in_16_bit(graph: onnx.GraphProto, matrix: str) -> None:
    """Stores a matrix in half precision and casts it back to 32-bit where it is used."""
    node = _matmul(graph, matrix)
    weight = _initializer(graph, node.input[1])
    half = numpy_helper.to_array(weight).astype(np.float16)
    weight.CopyFrom(numpy_helper.from_array(half, f"{matrix}.half"))
    cast = helper.make_node("Cast", [weight.name], [f"{matrix}.float"], f"{matrix}/Cast", to=TensorProto.FLOAT)
    node.input[1] = cast.output[0]
    graph.node.insert(list(graph.node).index(node), cast)


def _quantize_embedding(graph: onnx.GraphProto) -> None:
    """Stores the word embeddings as int8 with one scale per row, and reads only the rows looked up."""
    (lookup,) = [n for n in graph.node if n.op_type == "Gather" and n.input[0] == _EMBEDDING]
    weight = _initializer(graph, _EMBEDDING)
    table = numpy_helper.to_array(weight)
    scale = (np.maximum(np.abs(table).max(axis=1, keepdims=True), 1e-12) / 127).astype(np.float32)
    int8 = np.clip(np.round(table / scale), -127, 127).astype(np.int8)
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
    kept = _expand(keep)
    model = _trace(_load(checkpoint))
    if method != "full":
        every = _matrix_names()
        model = _quantize_matrices(model, [name for name in every if name not in kept])
        for name in every:
            if name in kept:
                _store_in_16_bit(model.graph, name)
        _quantize_embedding(model.graph)

    model.ir_version = IR_VERSION
    del model.opset_import[:]  # the quantizer declares domains that no node here uses
    model.opset_import.append(helper.make_opsetid("", OPSET))
    onnx.checker.check_model(model, full_check=True)
    out.write_bytes(model.SerializeToString(deterministic=True))
    size = out.stat().st_size
    over = f", over the limit of {MAX_BYTES:,}" if size > MAX_BYTES and method != "full" else ""
    print(f"{out}: {size:,} bytes{over}")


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
        for name, size in matrices():
            print(f"{name:20} {size:>9,}  {size / 1e6:.2f}")
        return
    if args.checkpoint is None or args.method is None or args.out is None:
        parser.error("give a checkpoint, --method and --out (or --list)")
    export(args.checkpoint, args.method, args.out, keep=args.keep)


if __name__ == "__main__":
    main()
