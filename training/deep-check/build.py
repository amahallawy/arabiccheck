"""Builds the deep check's masked-LM ONNX graph from bert-mini-arabic's weights, without torch (AgDR-0016).

python build.py  ->  .cache/out/mlm-int8.onnx (run fetch.py first)

Inputs:  input_ids [rows, length] int64, attention_mask [rows, length] float32, sel [n] int64, flat positions
         into rows x length.
Output:  logprobs [n, vocabulary] float32, the log-probability of every piece at each selected position.

Size: the word embeddings are stored once, as int8 with one scale per row, and dequantized inside the graph, so
the input lookup and the output projection (tied to them, as in BERT) share them. The encoder's MatMul weights
are quantized to int8 by onnxruntime's dynamic quantizer. The graph is saved with IR version 9, which
onnxruntime-web reads.
"""
import hashlib
import json
import struct
from pathlib import Path

import numpy as np
import onnx
from onnx import TensorProto, helper as h, numpy_helper as nh
from onnxruntime.quantization import QuantType, quantize_dynamic

HERE = Path(__file__).resolve().parent
SRC = HERE / ".cache" / "bert-mini-arabic"
OUT = HERE / ".cache" / "out"


def read_safetensors(path: Path) -> dict[str, np.ndarray]:
    """safetensors: an 8-byte little-endian header length, a JSON header, then the raw tensors."""
    data = path.read_bytes()
    (size,) = struct.unpack("<Q", data[:8])
    header = json.loads(data[8 : 8 + size])
    body = data[8 + size :]
    dtypes = {"F32": np.float32, "F16": np.float16, "I64": np.int64}
    out = {}
    for name, info in header.items():
        if name == "__metadata__":
            continue
        start, end = info["data_offsets"]
        out[name] = np.frombuffer(body[start:end], dtype=dtypes[info["dtype"]]).reshape(info["shape"]).astype(np.float32)
    return out


def build_fp(cfg: dict, W: dict[str, np.ndarray]) -> onnx.ModelProto:
    H, L, NH, eps = cfg["hidden_size"], cfg["num_hidden_layers"], cfg["num_attention_heads"], cfg["layer_norm_eps"]
    HD = H // NH
    nodes, inits = [], []

    def init(name, arr):
        inits.append(nh.from_array(np.ascontiguousarray(arr), name))
        return name

    def node(op, ins, outs=None, **kw):
        outs = outs or [f"{op}_{len(nodes)}"]
        nodes.append(h.make_node(op, ins, outs, **kw))
        return outs[0]

    def const(value, dtype=np.float32):
        return init(f"const_{len(inits)}", np.array(value, dtype))

    def linear(x, prefix):
        y = node("MatMul", [x, init(prefix + ".wT", W[prefix + ".weight"].T)])
        return node("Add", [y, init(prefix + ".b", W[prefix + ".bias"])])

    def layer_norm(x, prefix):
        return node(
            "LayerNormalization",
            [x, init(prefix + ".g", W[prefix + ".weight"]), init(prefix + ".beta", W[prefix + ".bias"])],
            axis=-1,
            epsilon=eps,
        )

    def gelu(x):
        erf = node("Erf", [node("Mul", [x, const(1 / np.sqrt(2))])])
        return node("Mul", [node("Mul", [x, node("Add", [erf, const(1)])]), const(0.5)])

    # Word embeddings: int8 with a scale per row, dequantized once per run and shared by input and output.
    E = W["bert.embeddings.word_embeddings.weight"]
    scale = np.maximum(np.abs(E).max(axis=1), 1e-12) / 127
    quantized = np.clip(np.round(E / scale[:, None]), -127, 127).astype(np.int8)
    emb = node(
        "DequantizeLinear",
        [init("word_emb_q", quantized), init("word_emb_scale", scale.astype(np.float32)), init("word_emb_zp", np.zeros(len(scale), np.int8))],
        ["word_emb"],
        axis=0,
    )

    x = node("Gather", [emb, "input_ids"])
    length = node("Shape", ["input_ids"], start=1, end=2)
    positions = node(
        "Slice",
        [init("pos_emb", W["bert.embeddings.position_embeddings.weight"]), const([0], np.int64), length, const([0], np.int64)],
    )
    x = node("Add", [node("Add", [x, positions]), init("type0", W["bert.embeddings.token_type_embeddings.weight"][0])])
    x = layer_norm(x, "bert.embeddings.LayerNorm")
    bias = node("Mul", [node("Sub", [const(1), "attention_mask"]), const(-10000)])
    bias = node("Unsqueeze", [bias, const([1, 2], np.int64)])
    heads = const([0, 0, NH, HD], np.int64)
    flat_heads = const([0, 0, H], np.int64)
    scale_qk = const(1 / np.sqrt(HD))
    for i in range(L):
        p = f"bert.encoder.layer.{i}"
        q = node("Transpose", [node("Reshape", [linear(x, p + ".attention.self.query"), heads])], perm=[0, 2, 1, 3])
        k = node("Transpose", [node("Reshape", [linear(x, p + ".attention.self.key"), heads])], perm=[0, 2, 3, 1])
        v = node("Transpose", [node("Reshape", [linear(x, p + ".attention.self.value"), heads])], perm=[0, 2, 1, 3])
        s = node("Softmax", [node("Add", [node("Mul", [node("MatMul", [q, k]), scale_qk]), bias])], axis=-1)
        c = node("Reshape", [node("Transpose", [node("MatMul", [s, v])], perm=[0, 2, 1, 3]), flat_heads])
        a = layer_norm(node("Add", [linear(c, p + ".attention.output.dense"), x]), p + ".attention.output.LayerNorm")
        f = linear(gelu(linear(a, p + ".intermediate.dense")), p + ".output.dense")
        x = layer_norm(node("Add", [f, a]), p + ".output.LayerNorm")
    flat = node("Reshape", [x, const([-1, H], np.int64)])
    selected = node("Gather", [flat, "sel"], axis=0)
    t = layer_norm(gelu(linear(selected, "cls.predictions.transform.dense")), "cls.predictions.transform.LayerNorm")
    logits = node("Gemm", [t, emb, init("out_bias", W["cls.predictions.bias"])], transB=1)
    node("LogSoftmax", [logits], ["logprobs"], axis=-1)

    graph = h.make_graph(
        nodes,
        "bert_mini_arabic_mlm",
        [
            h.make_tensor_value_info("input_ids", TensorProto.INT64, ["rows", "length"]),
            h.make_tensor_value_info("attention_mask", TensorProto.FLOAT, ["rows", "length"]),
            h.make_tensor_value_info("sel", TensorProto.INT64, ["n"]),
        ],
        [h.make_tensor_value_info("logprobs", TensorProto.FLOAT, ["n", cfg["vocab_size"]])],
        inits,
    )
    model = h.make_model(graph, opset_imports=[h.make_opsetid("", 17)])
    onnx.checker.check_model(model)
    return model


def main() -> None:
    cfg = json.loads((SRC / "config.json").read_text(encoding="utf-8"))
    weights = read_safetensors(SRC / "model.safetensors")
    OUT.mkdir(parents=True, exist_ok=True)
    fp = OUT / "mlm-fp32-embq.onnx"
    onnx.save(build_fp(cfg, weights), fp)
    int8 = OUT / "mlm-int8.onnx"
    quantize_dynamic(
        fp,
        int8,
        op_types_to_quantize=["MatMul"],
        weight_type=QuantType.QInt8,
        extra_options={"MatMulConstBOnly": True},
    )
    model = onnx.load(int8)
    model.ir_version = 9
    onnx.checker.check_model(model)
    onnx.save(model, int8)
    data = int8.read_bytes()
    print(f"{int8.name}: {len(data)} bytes, sha256 {hashlib.sha256(data).hexdigest()}")


if __name__ == "__main__":
    main()
