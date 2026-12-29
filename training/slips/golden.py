"""Writes tests/golden.json: what the released model says about 20 made-up sentences.

    python golden.py <model.onnx> [--out tests/golden.json]

Step 2 of docs/design/arabic-slips.md checks the browser's model against this file. For every token it
holds the word, the likeliest other dictionary word of the same length and that word's lead (see
rules.best_word). Both are null for a token that isn't checked, or when the search finds no other word.
Leads are rounded to 3 decimals. No level and no rule is applied, so a lead may be below 0.

The sentences are invented for this file: none comes from the training text, the calibration text or
eval/sets. The dictionary is tinyfix-ar's valid words (`npm run fetch-models`).
"""

import argparse
import hashlib
import json
from pathlib import Path

from rules import best_word, parts
from simulate import DICTIONARY, THREADS, VOCAB, OnnxModel, load_dictionary
from text import Pieces, is_checkable, tokens

HERE = Path(__file__).resolve().parent
OUT = HERE / "tests" / "golden.json"
DECIMALS = 3

SENTENCES = (
    "ركب حفيدي دراجته الخضراء حول الحديقة مرتين .",
    "اشترى أبي كتابا جديدا من المكتبة القريبة .",
    "نسيت الفلم الأزرق على الطاولة .",
    "جلسنا تحت السجرة الكبيرة في الحديفة .",
    "يساعد سامي أمه في تنطيف البيت كل أسبوع .",
    "وصل القطار متأحرا بسبب الأمطار الغزيرة .",
    "عندنا 3 قطط و 12 عصفورا في المنزل .",
    "بلغ سعر التذكرة ٤٥ ريالا هذا العام ، أي بزيادة قليلة .",
    "أرسلت الملف بصيغة PDF إلى المدير عبر email أمس .",
    "هَذَا الدَّرْسُ سهل ومفيد للطلاب .",
    "الجـــو جميـــل في هذه المدينة اليوم .",
    "هل أنتي مستعدة للرحلة غدا ؟",
    "يا سلمى ، لقد ذهبتي قبل أن أشكرك !",
    "قررت العائلة أن تسافر إلى الجبل في العطلة الصيفية .",
    "يحب جدي أن يقرأ الصحيفة وهو يسرب القهوة .",
    "المعلمون يشرحون الدروس بطريفة واضحة ومبسطة .",
    "أغلقت هند الناقذة لأن الريح كانت باردة .",
    "طبخت خالتي حساء لذيذا من الخضروات الطازحة .",
    "نحن ننتظر نتائح الامتحان بفارغ الصبر .",
    "في صباح يوم مشمس خرج الأطفال من بيوتهم وهم يحملون حقائبهم الصغيرة وساروا معا في الطريق الطويل الذي يمر "
    "بجانب النهر ثم عبروا الجسر القديم وتوقفوا قليلا عند باتع الخبز ليشتروا فطورهم وبعد ذلك واصلوا السير حتى "
    "وصلوا إلى ساحة واسعة فيها أشجار عالية ومقاعد من الخشب حيث كان معلمهم ينتظرهم ليبدأ معهم درسا عن الطيور "
    "والحشرات التي تعيش في الحدائق ثم طلب منهم أن يرسموا ما يرونه حولهم وأن يكتبوا اسم كل شيء تحت صورته .",
)


def read(model: OnnxModel, text: str, dictionary: set[str]) -> list[dict]:
    """Every token of `text` with its best other word, read in the same parts as the checker's."""
    found = []
    for part in parts(tokens(text)):
        for token, logprobs in zip(part, model(part), strict=True):
            other, lead = best_word(token.word, logprobs, dictionary) if is_checkable(token) else (None, 0.0)
            found.append(
                {"word": token.word, "best": other, "lead": None if other is None else round(lead, DECIMALS)}
            )
    return found


def main() -> None:
    parser = argparse.ArgumentParser(description="Writes the golden file from the exported model.")
    parser.add_argument("model", type=Path)
    parser.add_argument("--out", type=Path, default=OUT)
    args = parser.parse_args()

    import onnxruntime  # here, so that importing this file needs neither it nor a model

    data = args.model.read_bytes()
    options = onnxruntime.SessionOptions()
    options.intra_op_num_threads = THREADS
    session = onnxruntime.InferenceSession(data, options, providers=["CPUExecutionProvider"])
    model = OnnxModel(session, Pieces(VOCAB))
    dictionary = load_dictionary(DICTIONARY)
    golden = {
        "model": {"sha256": hashlib.sha256(data).hexdigest(), "bytes": len(data)},
        "sentences": [{"text": text, "tokens": read(model, text, dictionary)} for text in SENTENCES],
    }
    # One token per line, so that a rebuilt file shows what changed.
    lines = [f'{{\n "model": {json.dumps(golden["model"])},\n "sentences": [']
    for i, sentence in enumerate(golden["sentences"]):
        rows = ",\n".join(f"    {json.dumps(t, ensure_ascii=False)}" for t in sentence["tokens"])
        comma = "," if i + 1 < len(golden["sentences"]) else ""
        lines.append(
            f'  {{\n   "text": {json.dumps(sentence["text"], ensure_ascii=False)},\n'
            f'   "tokens": [\n{rows}\n   ]\n  }}{comma}'
        )
    lines.append(" ]\n}\n")
    args.out.write_text("\n".join(lines), encoding="utf-8", newline="\n")


if __name__ == "__main__":
    main()
