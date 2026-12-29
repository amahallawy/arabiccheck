"""The slips network: for each letter of each word, which letter should be there.

Each word becomes one vector, made from its word pieces and its letters. Those vectors go through
bert-mini-arabic's four layers, and any added ones, so every word sees its sentence, and a small head
then reads each word's letters together with its vector.
"""

from pathlib import Path

import torch
from safetensors.torch import load_file
from torch import nn
from torch.nn import functional as F

from text import LETTERS, MAX_LETTERS, MAX_PIECES, OTHER_ID

LETTER_COLUMNS = len(LETTERS) + 1  # column 0 is no letter, then one column per id in text.LETTER_ID
_LETTER_IDS = OTHER_ID + 1  # also the ids of digits, Latin words and other tokens
_PIECE_IDS = 32_000
_POSITIONS = 512
_HIDDEN = 256
_CHAR = 128
_HEADS = 4
_FEED_FORWARD = 1024
_LAYERS = 4
_DROPOUT = 0.1
_EPS = 1e-12


class EncoderLayer(nn.Module):
    """One BERT layer: self-attention over the words, then a feed-forward block."""

    def __init__(self) -> None:
        super().__init__()
        self.query = nn.Linear(_HIDDEN, _HIDDEN)
        self.key = nn.Linear(_HIDDEN, _HIDDEN)
        self.value = nn.Linear(_HIDDEN, _HIDDEN)
        self.attended = nn.Linear(_HIDDEN, _HIDDEN)
        self.attention_norm = nn.LayerNorm(_HIDDEN, _EPS)
        self.expand = nn.Linear(_HIDDEN, _FEED_FORWARD)
        self.output = nn.Linear(_FEED_FORWARD, _HIDDEN)
        self.output_norm = nn.LayerNorm(_HIDDEN, _EPS)
        self.dropout = nn.Dropout(_DROPOUT)

    def attend(self, x: torch.Tensor, present: torch.Tensor) -> torch.Tensor:
        """What each word gathers from its sentence, before it is added to the word's own vector."""

        def heads(t: torch.Tensor) -> torch.Tensor:
            return t.view(x.shape[0], x.shape[1], _HEADS, _HIDDEN // _HEADS).transpose(1, 2)

        attention = F.scaled_dot_product_attention(
            heads(self.query(x)), heads(self.key(x)), heads(self.value(x)), attn_mask=present
        )
        return self.attended(attention.transpose(1, 2).reshape(x.shape))

    def forward(self, x: torch.Tensor, present: torch.Tensor) -> torch.Tensor:
        """x [B, W, H]; present [B, 1, 1, W] is False for padding words, which nothing attends to."""
        x = self.attention_norm(x + self.dropout(self.attend(x, present)))
        return self.output_norm(x + self.dropout(self.output(F.gelu(self.expand(x)))))


class AddedLayer(EncoderLayer):
    """A layer after bert-mini's. It starts by changing nothing, so a trained network can grow by one."""

    def __init__(self) -> None:
        super().__init__()
        for module in (self.attended, self.output):
            nn.init.zeros_(module.weight)
            nn.init.zeros_(module.bias)

    def forward(self, x: torch.Tensor, present: torch.Tensor) -> torch.Tensor:
        """As EncoderLayer, but each block normalises what it reads, not what it passes on."""
        x = x + self.dropout(self.attend(self.attention_norm(x), present))
        return x + self.dropout(self.output(F.gelu(self.expand(self.output_norm(x)))))


class Slips(nn.Module):
    """One vector per word through bert-mini, then the right letter at each of its positions."""

    def __init__(self, added_layers: int = 0) -> None:
        super().__init__()
        # From bert-mini-arabic (see load_bert).
        self.piece_embedding = nn.Embedding(_PIECE_IDS, _HIDDEN)
        self.word_position = nn.Embedding(_POSITIONS, _HIDDEN)
        self.segment = nn.Parameter(torch.zeros(_HIDDEN))
        self.embedding_norm = nn.LayerNorm(_HIDDEN, _EPS)
        self.layers = nn.ModuleList(EncoderLayer() for _ in range(_LAYERS))
        self.added = nn.ModuleList(AddedLayer() for _ in range(added_layers))
        self.word_transform = nn.Linear(_HIDDEN, _HIDDEN)
        self.word_norm = nn.LayerNorm(_HIDDEN, _EPS)
        self.word_bias = nn.Parameter(torch.zeros(_PIECE_IDS))
        # New: the pieces within a word, the letters that go in, and the head that reads them out.
        self.piece_position = nn.Embedding(MAX_PIECES, _HIDDEN)
        self.letter_embedding = nn.Embedding(_LETTER_IDS, _CHAR, padding_idx=0)
        self.letter_position = nn.Embedding(MAX_LETTERS, _CHAR)
        self.spell_1 = nn.Conv1d(_CHAR, _CHAR, 3, padding=1)
        self.spell_2 = nn.Conv1d(_CHAR, _CHAR, 3, padding=1)
        self.spelling = nn.Linear(2 * _CHAR, _HIDDEN)
        self.dropout = nn.Dropout(_DROPOUT)
        self.context = nn.Linear(_HIDDEN, _CHAR)
        self.decide_1 = nn.Conv1d(2 * _CHAR, 2 * _CHAR, 3, padding=1)
        self.decide_2 = nn.Conv1d(2 * _CHAR, 2 * _CHAR, 3, padding=1)
        self.letter_out = nn.Linear(2 * _CHAR, LETTER_COLUMNS)
        nn.init.normal_(self.piece_position.weight, std=0.02)
        # The letters add nothing to a word's vector at first, so training starts from bert-mini.
        nn.init.zeros_(self.spelling.weight)
        nn.init.zeros_(self.spelling.bias)

    @classmethod
    def from_weights(cls, weights: dict[str, torch.Tensor], added_layers: int | None = None) -> "Slips":
        """The network of saved weights, with as many added layers as they have, or with more new ones."""
        saved = len({name.split(".")[1] for name in weights if name.startswith("added.")})
        model = cls(saved if added_layers is None else added_layers)
        missing, unexpected = model.load_state_dict(weights, strict=False)
        new = tuple(f"added.{i}." for i in range(saved, len(model.added)))
        wrong = [name for name in missing if not name.startswith(new)] + unexpected
        if wrong:
            raise ValueError(f"these weights are of another network: {wrong[0]}")
        return model

    def load_bert(self, path: Path) -> "Slips":
        """Copies bert-mini-arabic's weights from its model.safetensors file."""
        if not path.is_file():
            raise FileNotFoundError(f"{path} is missing: run training/deep-check/fetch.py")
        weights = load_file(str(path))

        def copy(target: torch.Tensor, name: str) -> None:
            with torch.no_grad():
                target.copy_(weights[name])

        def copy_both(module: nn.Module, name: str) -> None:
            copy(module.weight, f"{name}.weight")
            copy(module.bias, f"{name}.bias")

        copy(self.piece_embedding.weight, "bert.embeddings.word_embeddings.weight")
        copy(self.word_position.weight, "bert.embeddings.position_embeddings.weight")
        with torch.no_grad():
            self.segment.copy_(weights["bert.embeddings.token_type_embeddings.weight"][0])
        copy_both(self.embedding_norm, "bert.embeddings.LayerNorm")
        copy_both(self.word_transform, "cls.predictions.transform.dense")
        copy_both(self.word_norm, "cls.predictions.transform.LayerNorm")
        copy(self.word_bias, "cls.predictions.bias")
        for i, layer in enumerate(self.layers):
            for module, name in (
                (layer.query, "attention.self.query"),
                (layer.key, "attention.self.key"),
                (layer.value, "attention.self.value"),
                (layer.attended, "attention.output.dense"),
                (layer.attention_norm, "attention.output.LayerNorm"),
                (layer.expand, "intermediate.dense"),
                (layer.output, "output.dense"),
                (layer.output_norm, "output.LayerNorm"),
            ):
                copy_both(module, f"bert.encoder.layer.{i}.{name}")
        return self

    def pretrained_parameters(self) -> list[nn.Parameter]:
        """The parameters load_bert fills; training moves them more slowly than the rest."""
        modules = (
            self.piece_embedding, self.word_position, self.embedding_norm, self.layers,
            self.word_transform, self.word_norm,
        )
        return [p for m in modules for p in m.parameters()] + [self.segment, self.word_bias]

    def states(self, letters: torch.Tensor, pieces: torch.Tensor) -> tuple[torch.Tensor, torch.Tensor]:
        """Each word's vector [B, W, H] and its letters' states [B, W, 16, C].

        letters [B, W, 16] and pieces [B, W, 5] are padded with 0. A word whose first letter is 0 is
        padding. At most 511 words fit.
        """
        rows, words = letters.shape[0], letters.shape[1]
        is_letter = (letters > 0).unsqueeze(-1).float()
        embedded = (self.letter_embedding(letters) + self.letter_position.weight) * is_letter
        x = embedded.reshape(-1, MAX_LETTERS, _CHAR).transpose(1, 2)
        x = x + F.gelu(self.spell_1(x))
        x = x + F.gelu(self.spell_2(x))
        spelt = x.transpose(1, 2).reshape(rows, words, MAX_LETTERS, _CHAR) * is_letter
        pooled = torch.cat([spelt.sum(2) / is_letter.sum(2).clamp(min=1), spelt.amax(2)], -1)

        is_piece = (pieces > 0).unsqueeze(-1).float()
        summed = ((self.piece_embedding(pieces) + self.piece_position.weight) * is_piece).sum(2)
        word = summed / is_piece.sum(2).clamp(min=1).sqrt() + self.spelling(pooled)

        h = self.embedding_norm(word + self.word_position.weight[1 : words + 1] + self.segment)
        h = self.dropout(h)
        present = (letters[..., 0] > 0)[:, None, None, :]
        for layer in (*self.layers, *self.added):
            h = layer(h, present)
        return h, spelt

    def letter_logits(self, words: torch.Tensor, letter_states: torch.Tensor) -> torch.Tensor:
        """words [N, H] and their letter states [N, 16, C] to scores [N, 16, LETTER_COLUMNS]."""
        context = self.context(words).unsqueeze(1).expand(-1, MAX_LETTERS, -1)
        x = torch.cat([letter_states, context], -1).transpose(1, 2)
        x = x + F.gelu(self.decide_1(x))
        x = x + F.gelu(self.decide_2(x))
        return self.letter_out(x.transpose(1, 2))

    def word_logits(self, words: torch.Tensor) -> torch.Tensor:
        """words [N, H] to a score for every word piece: the side task of training."""
        x = self.word_norm(F.gelu(self.word_transform(words)))
        return F.linear(x, self.piece_embedding.weight, self.word_bias)

    def forward(self, letters: torch.Tensor, pieces: torch.Tensor) -> torch.Tensor:
        """Log-probabilities [B, W, 16, LETTER_COLUMNS] of the letter at every position.

        Rows past a word's end, padding words and column 0 carry no meaning: read a word's own
        positions and the columns of real letters.
        """
        words, letter_states = self.states(letters, pieces)
        logits = self.letter_logits(words.reshape(-1, _HIDDEN), letter_states.reshape(-1, MAX_LETTERS, _CHAR))
        logprobs = F.log_softmax(logits, -1)
        return logprobs.reshape(letters.shape[0], letters.shape[1], MAX_LETTERS, LETTER_COLUMNS)
