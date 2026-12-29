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

# How far A's probabilities may be from full size's on the random network. Trained weights are
# sharper and differ more; that is measured on a checkpoint, not here.
A_BOUND = 0.002
# A's activations get one int8 scale per tensor, padding words included, so padding moves them a little.
A_PADDING_BOUND = 0.002
LAYER_MATRICES = ("query", "key", "value", "attended", "expand", "output")


def inputs(rows: int = 3, words: int = 12) -> tuple[torch.Tensor, torch.Tensor]:
    """Random letters and pieces, padded: row 0 has 7 words, and every word has 1 to 8 letters."""
    g = torch.Generator().manual_seed(0)
    letters = torch.randint(1, 37, (rows, words, MAX_LETTERS), generator=g)
    lengths = torch.randint(1, 9, (rows, words, 1), generator=g)
    letters *= torch.arange(MAX_LETTERS) < lengths
    pieces = torch.randint(1, 32_000, (rows, words, MAX_PIECES), generator=g)
    pieces[..., 2:] = 0
    letters[0, 7:], pieces[0, 7:] = 0, 0
    return letters, pieces


def run(file: Path, letters: torch.Tensor, pieces: torch.Tensor) -> np.ndarray:
    options = onnxruntime.SessionOptions()
    options.intra_op_num_threads = 2
    # Without this, x64's int8 multiplication can saturate, which the browser's build doesn't.
    options.add_session_config_entry("session.x64quantprecision", "1")
    session = onnxruntime.InferenceSession(str(file), options, providers=["CPUExecutionProvider"])
    return session.run(["logprobs"], {"letters": letters.numpy(), "pieces": pieces.numpy()})[0]


def initializers(file: Path) -> list[np.ndarray]:
    return [numpy_helper.to_array(t) for t in onnx.load(file).graph.initializer]


def count(file: Path, op: str) -> int:
    return sum(n.op_type == op for n in onnx.load(file).graph.node)


class ExportTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.folder = Path(tempfile.mkdtemp())
        cls.addClassCleanup(shutil.rmtree, cls.folder, ignore_errors=True)
        torch.manual_seed(0)
        cls.model = Slips().eval()
        cls.weights = cls.folder / "model.pt"
        torch.save(cls.model.state_dict(), cls.weights)
        cls.full, cls.a, cls.b = (cls.folder / f"{name}.onnx" for name in ("full", "a", "b"))
        export(cls.weights, "full", cls.full)
        export(cls.weights, "A", cls.a)
        export(cls.weights, "B", cls.b, keep=["layers.0"])

    def expected(self) -> np.ndarray:
        with torch.no_grad():
            return self.model(*inputs()).numpy()

    def test_full_size_export_matches_pytorch(self):
        np.testing.assert_allclose(run(self.full, *inputs()), self.expected(), atol=1e-3)

    def test_the_sizes_of_rows_and_words_are_free(self):
        letters, pieces = inputs(rows=1, words=31)
        with torch.no_grad():
            expected = self.model(letters, pieces).numpy()
        np.testing.assert_allclose(run(self.full, letters, pieces), expected, atol=1e-3)

    def test_padding_does_not_change_a_sentence(self):
        letters, pieces = inputs()
        for file, bound in ((self.full, 1e-4), (self.a, A_PADDING_BOUND)):
            alone = np.exp(run(file, letters[:1, :7], pieces[:1, :7]))
            padded = np.exp(run(file, letters, pieces))[:1, :7]
            np.testing.assert_allclose(padded, alone, atol=bound)

    def test_a_stays_close_to_full_size(self):
        full, small = run(self.full, *inputs()), run(self.a, *inputs())
        np.testing.assert_allclose(np.exp(small), np.exp(full), atol=A_BOUND)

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

    def test_a_has_int8_word_embeddings_and_layer_matrices_and_nothing_else(self):
        int8 = [t.shape for t in initializers(self.a) if t.dtype == np.int8 and t.ndim == 2]
        self.assertEqual(sorted(int8), sorted(
            [(32_000, 256)] + 4 * (4 * [(256, 256)] + [(256, 1024), (1024, 256)])
        ))
        self.assertEqual(count(self.a, "MatMulInteger"), 24)
        scales = [t for t in initializers(self.a) if t.shape == (32_000, 1)]
        self.assertEqual([t.dtype for t in scales], [np.float32])  # one scale per row
        per_channel = [t.shape for t in initializers(self.a) if t.dtype == np.float32 and t.shape == (1024,)]
        self.assertTrue(per_channel)
        self.assertFalse([t for t in initializers(self.a) if t.dtype == np.float16])

    def test_each_row_of_the_word_embeddings_has_its_own_scale(self):
        table = next(t for t in initializers(self.a) if t.shape == (32_000, 256))
        scale = next(t for t in initializers(self.a) if t.shape == (32_000, 1))
        original = self.model.piece_embedding.weight.detach().numpy()
        self.assertTrue((np.abs(table * scale - original) <= scale / 2 + 1e-6).all())

    def test_b_keeps_the_named_matrices_in_16_bit(self):
        half = [t.shape for t in initializers(self.b) if t.dtype == np.float16]
        self.assertEqual(sorted(half), sorted(4 * [(256, 256)] + [(256, 1024), (1024, 256)]))
        self.assertEqual(count(self.b, "MatMulInteger"), 24 - 6)

    def test_b_can_keep_single_matrices(self):
        file = self.folder / "two.onnx"
        export(self.weights, "B", file, keep=["layers.1.query", "layers.3.output"])
        half = [t.shape for t in initializers(file) if t.dtype == np.float16]
        self.assertEqual(sorted(half), [(256, 256), (1024, 256)])
        self.assertEqual(count(file, "MatMulInteger"), 24 - 2)

    def test_b_can_keep_every_layer(self):
        file = self.folder / "all.onnx"
        with contextlib.redirect_stdout(io.StringIO()) as printed:
            export(self.weights, "B", file, keep=[f"layers.{i}" for i in range(4)])
        self.assertEqual(count(file, "MatMulInteger"), 0)
        self.assertIn("over the limit", printed.getvalue())
        np.testing.assert_allclose(run(file, *inputs()), self.expected(), atol=2e-2)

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

    def test_wrong_options_stop_with_a_reason(self):
        out = str(self.folder / "no.onnx")
        for options, reason in (
            (["--method", "C"], "trained with int8 rounding.*--method A"),
            (["--method", "B"], "--keep"),
            (["--method", "A", "--keep", "layers.0"], "--keep"),
            (["--method", "B", "--keep", "layers.9"], "layers.9"),
        ):
            with self.assertRaisesRegex(SystemExit, reason):
                main([str(self.weights), *options, "--out", out])
        self.assertFalse(Path(out).exists())


if __name__ == "__main__":
    unittest.main()
