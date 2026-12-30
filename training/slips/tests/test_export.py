"""Tests for the export. They use a randomly initialised network, so they need no trained weights.

A file's size doesn't depend on the weights, so the size limit is checked on the same files.
"""

import contextlib
import io
import shutil
import tempfile
import unittest
from pathlib import Path

import numpy as np
import onnx
import onnxruntime
import torch
from onnx import TensorProto, numpy_helper

from export import MAX_BYTES, export, main, matrices
from model import Slips
from text import MAX_LETTERS, MAX_PIECES

# How far A's and B's probabilities may be from full size's on the sharpened random network. Trained
# weights differ by another amount; that is measured on a checkpoint, not here.
A_BOUND = 0.03
# How far padding or other sentences may move a log-probability: float32 rounding and no more.
PADDING_BOUND = 1e-5
ZERO_PIECE = 7  # its row of the word embeddings is all zero
LAYER_MATRICES = ("query", "key", "value", "attended", "expand", "output")
OTHERS = ("word_position", "spelling", "context", "spell_1", "spell_2", "decide_1", "decide_2")


def inputs(rows: int = 3, words: int = 12) -> tuple[torch.Tensor, torch.Tensor]:
    """Random letters and pieces, padded: row 0 has 7 words, and every word has 1 to 8 letters."""
    g = torch.Generator().manual_seed(0)
    letters = torch.randint(1, 37, (rows, words, MAX_LETTERS), generator=g)
    lengths = torch.randint(1, 9, (rows, words, 1), generator=g)
    letters *= torch.arange(MAX_LETTERS) < lengths
    pieces = torch.randint(1, 32_000, (rows, words, MAX_PIECES), generator=g)
    pieces[..., 2:] = 0
    pieces[:, 0, 0] = ZERO_PIECE
    letters[0, 7:], pieces[0, 7:] = 0, 0
    return letters, pieces


def run(file: Path, letters: torch.Tensor, pieces: torch.Tensor, precise: bool = False) -> np.ndarray:
    options = onnxruntime.SessionOptions()
    options.intra_op_num_threads = 2
    if precise:  # as simulate.py runs a model
        options.add_session_config_entry("session.x64quantprecision", "1")
    session = onnxruntime.InferenceSession(str(file), options, providers=["CPUExecutionProvider"])
    return session.run(["logprobs"], {"letters": letters.numpy(), "pieces": pieces.numpy()})[0]


def initializers(file: Path) -> list[np.ndarray]:
    return [numpy_helper.to_array(t) for t in onnx.load(file).graph.initializer]


def count(file: Path, op: str) -> int:
    return sum(n.op_type == op for n in onnx.load(file).graph.node)


def int8_matrices(file: Path) -> dict[str, tuple[np.ndarray, np.ndarray]]:
    """Each int8 layer matrix that is cast and multiplied by its scales: the values and the scales."""
    graph = onnx.load(file).graph
    found = {t.name: t for t in graph.initializer}
    made_by = {output: n for n in graph.node for output in n.output}
    return {
        n.name.removesuffix("/Mul"): (
            numpy_helper.to_array(found[made_by[n.input[0]].input[0]]),
            numpy_helper.to_array(found[n.input[1]]),
        )
        for n in graph.node
        if n.op_type == "Mul" and n.name.startswith("layers.")
    }


def rounded(model: Slips) -> Slips:
    """A copy whose word embeddings and layer matrices hold what int8 keeps of them."""
    copy = Slips.from_weights(model.state_dict()).eval()
    with torch.no_grad():
        matrices_by_row = [copy.piece_embedding.weight]
        matrices_by_row += [getattr(layer, m).weight for layer in (*copy.layers, *copy.added) for m in LAYER_MATRICES]
        matrices_by_row += [copy.get_submodule(name).weight for name in OTHERS]
        for weight in matrices_by_row:  # a row is a piece, a position or an output channel
            scale = weight.abs().amax(tuple(range(1, weight.dim())), keepdim=True).clamp(min=1e-12) / 127
            weight.copy_((weight / scale).round() * scale)
    return copy


def sharpened() -> Slips:
    """A random network with weights far enough from zero that its answers differ from word to word."""
    torch.manual_seed(0)
    model = Slips().eval()
    with torch.no_grad():
        for layer in model.layers:
            for p in layer.parameters():
                if p.dim() > 1:
                    p.mul_(3)
        torch.nn.init.normal_(model.spelling.weight, std=0.1)
        model.letter_out.weight.mul_(5)
        model.piece_embedding.weight[ZERO_PIECE] = 0
    return model


class ExportTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.folder = Path(tempfile.mkdtemp())
        cls.addClassCleanup(shutil.rmtree, cls.folder, ignore_errors=True)
        cls.model = sharpened()
        cls.weights = cls.folder / "model.pt"
        torch.save(cls.model.state_dict(), cls.weights)
        cls.full, cls.a, cls.b = (cls.folder / f"{name}.onnx" for name in ("full", "a", "b"))
        export(cls.weights, "full", cls.full)
        export(cls.weights, "A", cls.a)
        export(cls.weights, "B", cls.b, keep=["layers.0"])

    def expected(self) -> np.ndarray:
        with torch.no_grad():
            return self.model(*inputs()).numpy()

    def assert_padding_changes_nothing(self, file: Path) -> None:
        letters, pieces = inputs(words=60)
        alone = run(file, letters[:1, :7], pieces[:1, :7])
        for batch in (slice(0, 1), slice(0, 3)):  # padding words only, then beside longer sentences
            together = run(file, letters[batch], pieces[batch])[:1, :7]
            np.testing.assert_allclose(together, alone, rtol=0, atol=PADDING_BOUND, err_msg=file.name)

    def test_full_size_export_matches_pytorch(self):
        np.testing.assert_allclose(run(self.full, *inputs()), self.expected(), atol=1e-3)

    def test_the_sizes_of_rows_and_words_are_free(self):
        letters, pieces = inputs(rows=1, words=31)
        with torch.no_grad():
            expected = self.model(letters, pieces).numpy()
        np.testing.assert_allclose(run(self.full, letters, pieces), expected, atol=1e-3)

    def test_padding_and_other_sentences_change_nothing(self):
        for file in (self.full, self.a, self.b):
            self.assert_padding_changes_nothing(file)

    def test_a_and_b_stay_close_to_full_size(self):
        full = np.exp(run(self.full, *inputs()))
        for file in (self.a, self.b):
            small = np.exp(run(file, *inputs()))
            np.testing.assert_allclose(small, full, atol=A_BOUND, err_msg=file.name)
            self.assertFalse(np.array_equal(small, full))

    def test_the_file_fits_and_loads_on_the_web(self):
        for file in (self.a, self.b):
            self.assertLessEqual(file.stat().st_size, MAX_BYTES)
        for file in (self.full, self.a, self.b):
            model = onnx.load(file, load_external_data=False)
            onnx.checker.check_model(model, full_check=True)
            self.assertEqual(model.ir_version, 9)
            self.assertEqual([(o.domain, o.version) for o in model.opset_import], [("", 17)])
            self.assertEqual({n.domain for n in model.graph.node}, {""})
            self.assertFalse([t.name for t in model.graph.initializer if t.external_data])
            shapes = {
                v.name: (v.type.tensor_type.elem_type, [d.dim_param or d.dim_value for d in v.type.tensor_type.shape.dim])
                for v in [*model.graph.input, *model.graph.output]
            }
            self.assertEqual(shapes, {
                "letters": (TensorProto.INT64, ["rows", "words", 16]),
                "pieces": (TensorProto.INT64, ["rows", "words", 5]),
                "logprobs": (TensorProto.FLOAT, ["rows", "words", 16, 37]),
            })

    def test_a_is_computed_in_float_from_its_rounded_weights(self):
        with torch.no_grad():
            expected = rounded(self.model)(*inputs()).numpy()
        for precise in (False, True):
            np.testing.assert_allclose(run(self.a, *inputs(), precise=precise), expected, rtol=0, atol=1e-3)

    def test_a_has_every_large_weight_in_int8(self):
        int8 = [t.shape for t in initializers(self.a) if t.dtype == np.int8]
        others = [(512, 256), (256, 256), (128, 256), *2 * [(128, 128, 3)], *2 * [(256, 256, 3)]]
        self.assertEqual(sorted(int8), sorted(
            [(32_000, 256), *others] + 4 * (4 * [(256, 256)] + [(256, 1024), (1024, 256)])
        ))
        large = [t.shape for t in initializers(self.a) if t.dtype == np.float32 and t.size > 32_000]
        self.assertEqual(large, [])
        scales = [t for t in initializers(self.a) if t.shape == (32_000, 1)]
        self.assertEqual([t.dtype for t in scales], [np.float32])  # one scale per row
        self.assertFalse([t for t in initializers(self.a) if t.dtype == np.float16])
        # Only the weights are int8. ONNX Runtime fuses DequantizeLinear and MatMul into an operator
        # that quantizes the activations again, so the matrices are cast and scaled instead.
        for op in ("MatMulInteger", "DynamicQuantizeLinear", "DequantizeLinear"):
            self.assertEqual(count(self.a, op), 0)

    def test_each_int8_matrix_has_one_scale_per_output_channel(self):
        found = int8_matrices(self.a)
        self.assertEqual(sorted(found), sorted(f"layers.{i}.{m}" for i in range(4) for m in LAYER_MATRICES))
        for name, (values, scale) in found.items():
            weight = self.model.get_submodule(name).weight.detach().numpy()  # [outputs, inputs]
            self.assertEqual((values.dtype, values.shape, scale.shape), (np.int8, weight.T.shape, (weight.shape[0],)), name)
            np.testing.assert_allclose(scale, np.abs(weight).max(axis=1) / 127, rtol=1e-6, err_msg=name)
            self.assertTrue((np.abs(values * scale - weight.T) <= scale / 2 + 1e-6).all(), name)

    def test_added_layers_are_exported_and_compressed_too(self):
        torch.manual_seed(1)
        grown = Slips.from_weights(self.model.state_dict(), added_layers=2).eval()
        for layer in grown.added:
            for module in (layer.attended, layer.output):
                torch.nn.init.normal_(module.weight, std=0.05)
        weights, full, small = (self.folder / f"grown.{name}" for name in ("pt", "full.onnx", "a.onnx"))
        torch.save(grown.state_dict(), weights)
        export(weights, "full", full)
        export(weights, "A", small)
        with torch.no_grad():
            expected = grown(*inputs()).numpy()
        np.testing.assert_allclose(run(full, *inputs()), expected, atol=1e-3)
        self.assertFalse(np.allclose(expected, self.expected(), atol=1e-3))
        with torch.no_grad():
            expected = rounded(grown)(*inputs()).numpy()
        np.testing.assert_allclose(run(small, *inputs()), expected, atol=1e-3)
        self.assert_padding_changes_nothing(small)
        self.assertEqual(sum(name.startswith("added.") for name, _ in matrices(grown)), 14)
        self.assertLessEqual(small.stat().st_size, 14_600_000)

    def test_each_row_of_the_word_embeddings_has_its_own_scale(self):
        table = next(t for t in initializers(self.a) if t.shape == (32_000, 256))
        scale = next(t for t in initializers(self.a) if t.shape == (32_000, 1))
        original = self.model.piece_embedding.weight.detach().numpy()
        self.assertTrue((np.abs(table * scale - original) <= scale / 2 + 1e-6).all())
        self.assertFalse(table[ZERO_PIECE].any())
        self.assertGreater(scale[ZERO_PIECE, 0], 0)

    def test_b_keeps_the_named_matrices_in_16_bit(self):
        half = [t.shape for t in initializers(self.b) if t.dtype == np.float16]
        self.assertEqual(sorted(half), sorted(4 * [(256, 256)] + [(256, 1024), (1024, 256)]))
        self.assertEqual(len(int8_matrices(self.b)), 24 - 6)

    def test_b_can_keep_single_matrices(self):
        file = self.folder / "two.onnx"
        export(self.weights, "B", file, keep=["layers.1.query", "layers.3.output"])
        half = [t.shape for t in initializers(file) if t.dtype == np.float16]
        self.assertEqual(sorted(half), [(256, 256), (1024, 256)])
        self.assertEqual(len(int8_matrices(file)), 24 - 2)

    def test_a_compressed_file_over_the_limit_exits_with_an_error(self):
        file = self.folder / "all.onnx"
        with self.assertRaisesRegex(SystemExit, "over the limit"):
            export(self.weights, "B", file, keep=[f"layers.{i}" for i in range(4)])
        self.assertEqual(int8_matrices(file), {})
        # The letter parts are still int8, so it is not as close as 16-bit alone.
        np.testing.assert_allclose(np.exp(run(file, *inputs())), np.exp(self.expected()), atol=A_BOUND)

    def test_exporting_twice_gives_the_same_bytes(self):
        for first, method, keep in ((self.a, "A", []), (self.b, "B", ["layers.0"])):
            again = self.folder / "again.onnx"
            export(self.weights, method, again, keep=keep)
            self.assertEqual(again.read_bytes(), first.read_bytes())

    def test_a_checkpoint_exports_like_its_weights(self):
        checkpoint = self.folder / "checkpoint-000001.pt"
        torch.save({"model": self.model.state_dict(), "step": 1}, checkpoint)
        out = self.folder / "from-checkpoint.onnx"
        main([str(checkpoint), "--method", "A", "--out", str(out)])
        self.assertEqual(out.read_bytes(), self.a.read_bytes())

    def test_the_word_prediction_is_not_in_the_file(self):
        weight, bias = (p.detach().numpy() for p in self.model.word_transform.parameters())
        for file in (self.full, self.a):
            for t in initializers(file):
                self.assertNotEqual(t.shape, (32_000,))  # word_bias
                self.assertFalse(np.array_equal(t, weight) or np.array_equal(t, weight.T))
                self.assertFalse(np.array_equal(t, bias))

    def test_the_names_that_can_be_kept_are_listed_with_their_sizes(self):
        sizes = dict(matrices())
        self.assertEqual(len(sizes), 4 * (1 + len(LAYER_MATRICES)))
        self.assertEqual(sizes["layers.0.query"], 256 * 256)
        self.assertEqual(sizes["layers.3"], 4 * 256 * 256 + 2 * 256 * 1024)
        with contextlib.redirect_stdout(io.StringIO()) as printed:
            main(["--list"])
        for name in sizes:
            self.assertIn(name, printed.getvalue())
        self.assertNotIn("added.", printed.getvalue())
        weights = self.folder / "listed.pt"
        torch.save(Slips.from_weights(self.model.state_dict(), added_layers=1).state_dict(), weights)
        with contextlib.redirect_stdout(io.StringIO()) as printed:
            main([str(weights), "--list"])
        self.assertIn("added.0.query", printed.getvalue())

    def test_wrong_options_stop_with_a_reason(self):
        out = str(self.folder / "no.onnx")
        for options, reason in (
            (["--method", "C"], "trained with int8 rounding.*--method A"),
            (["--method", "B"], "--keep"),
            (["--method", "A", "--keep", "layers.0"], "--keep"),
            (["--method", "B", "--keep", "layers.9"], "layers.9"),
            (["--method", "B", "--keep", "layers"], "unknown name layers "),
        ):
            with self.assertRaisesRegex(SystemExit, reason):
                main([str(self.weights), *options, "--out", out])
        self.assertFalse(Path(out).exists())


if __name__ == "__main__":
    unittest.main()
