import gzip
import hashlib
import io
import tempfile
import unittest
from pathlib import Path

from extract import clean, extract, load_exclude, pages

# Made-up text: each sentence is long enough to be kept.
KEEP = "ذهب الولد الصغير إلى المدرسة القريبة من البيت في الصباح الباكر."
EXCLUDED = "قرأت البنت كتابا جديدا عن النجوم البعيدة قبل أن تنام مساء."


def page(pid: str, ns: str, text: str, redirect: bool = False) -> str:
    """A page laid out as in a MediaWiki dump."""
    target = '    <redirect title="x" />\n' if redirect else ""
    return (
        f"  <page>\n    <title>t</title>\n    <ns>{ns}</ns>\n    <id>{pid}</id>\n{target}"
        f"    <revision>\n      <id>9{pid}</id>\n"
        f'      <text bytes="1" xml:space="preserve">{text}</text>\n'
        "    </revision>\n  </page>\n"
    )


def dump(*made: str) -> str:
    return '<mediawiki xml:lang="ar">\n' + "".join(made) + "</mediawiki>\n"


def numbered_dump() -> str:
    """300 pages of five different sentences each, and page 999 to hold out."""
    words = "نهر جبل بحر سهل وادي قمر نجم شجر حجر مطر".split()
    made = []
    for p in range(300):
        lines = [
            f"رأى المسافر في رحلته الطويلة {words[p % 10]} {words[p // 10 % 10]} {words[p // 100]} {words[s]} كبيرا جدا."
            for s in range(5)
        ]
        made.append(page(str(p + 1), "0", "\n".join(lines)))
    return dump(*made, page("999", "0", EXCLUDED))


class PagesTest(unittest.TestCase):
    def test_excluded_redirect_and_talk_pages_are_left_out(self):
        made = (
            page("1", "0", KEEP)
            + page("2", "0", EXCLUDED)
            + page("3", "0", KEEP, redirect=True)
            + page("4", "1", KEEP)
        )
        self.assertEqual(list(pages(io.StringIO(made), {"2"})), [KEEP])

    def test_the_excluded_pages_it_skips_are_noted(self):
        made = page("1", "0", KEEP) + page("2", "0", EXCLUDED) + page("3", "1", KEEP)
        skipped = set()
        list(pages(io.StringIO(made), {"2", "3", "4"}, skipped))
        self.assertEqual(skipped, {"2"})  # 3 is a talk page and 4 isn't in the dump

    def test_a_text_of_many_lines_is_returned_whole(self):
        made = dump(page("1", "0", "أول\nثان\nثالث"), page("2", "0", ""))
        self.assertEqual(list(pages(io.StringIO(made), set())), ["أول\nثان\nثالث", ""])

    def test_a_dump_cut_inside_a_page_is_refused(self):
        made = dump(page("1", "0", "سطر\nسطر آخر"))
        for cut in ("سطر آخر", "</text>", "  </page>"):
            with self.subTest(cut=cut), self.assertRaises(ValueError):
                list(pages(io.StringIO(made[: made.index(cut)]), set()))

    def test_a_dump_cut_between_pages_is_refused(self):
        made = dump(page("1", "0", KEEP))
        with self.assertRaises(ValueError):
            list(pages(io.StringIO(made.replace("</mediawiki>\n", "")), set()))


class CleanTest(unittest.TestCase):
    def test_markup_is_removed(self):
        self.assertEqual(
            clean("'''القاهرة''' هي [[مصر|عاصمة مصر]] وأكبر مدنها{{مرجع}} من حيث عدد السكان."),
            ["القاهرة هي عاصمة مصر وأكبر مدنها من حيث عدد السكان."],
        )

    def test_references_tables_files_and_marks_are_removed(self):
        wikitext = (
            "== عنوان ==\n"
            "[[ملف:صورة.jpg|تعليق على [[الصورة]]]]\n"
            "{| class\n|-\n| خلية\n|}\n"
            "يَقَعُ النهر في شمال البلاد&amp;lt;ref&amp;gt;مصدر&amp;lt;/ref&amp;gt; ويصب في البحر الكبير. "
            "وهو أطول من كل الأنهار الأخرى هناك؟"
        )
        self.assertEqual(
            clean(wikitext),
            ["يقع النهر في شمال البلاد ويصب في البحر الكبير.", "وهو أطول من كل الأنهار الأخرى هناك؟"],
        )

    def test_short_and_mostly_foreign_sentences_are_dropped(self):
        self.assertEqual(clean("جملة قصيرة."), [])
        self.assertEqual(clean("The quick brown fox jumps over the lazy dog ثم نام."), [])


class ExcludeListTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.file = Path(folder.name) / "exclude-pages.txt"

    def test_comments_and_blank_lines_are_skipped(self):
        self.file.write_bytes(b"\xef\xbb\xbf# held out\r\n12\r\n\r\n34\n")
        self.assertEqual(load_exclude(self.file), {"12", "34"})

    def test_an_empty_exclude_list_is_refused(self):
        self.file.write_text("# nothing\n\n", encoding="utf-8")
        with self.assertRaises(SystemExit):
            load_exclude(self.file)

    def test_a_missing_exclude_list_is_refused(self):
        with self.assertRaises(SystemExit):
            load_exclude(self.file)

    def test_a_line_that_is_not_a_page_id_is_refused(self):
        self.file.write_text("12\n34,56\n", encoding="utf-8")
        with self.assertRaises(SystemExit):
            load_exclude(self.file)


class ExtractTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)

    def run_extract(
        self, name: str, keep: float = 0.5, seed: int = 1, processes: int = 1, made: str = "", exclude=("999",)
    ):
        out = self.folder / name
        counts = extract(io.StringIO(made or numbered_dump()), set(exclude), out, keep, seed, processes)
        return out, counts

    def test_the_same_seed_gives_the_same_bytes_whatever_the_processes(self):
        one, _ = self.run_extract("one.txt.gz", processes=1)
        three, _ = self.run_extract("three.txt.gz", processes=3)
        self.assertEqual(one.read_bytes(), three.read_bytes())
        other, _ = self.run_extract("other.txt.gz", seed=2)
        self.assertNotEqual(one.read_bytes(), other.read_bytes())

    def test_the_gzip_holds_no_time_or_file_name(self):
        out, _ = self.run_extract("out.txt.gz")
        header = out.read_bytes()[:10]
        self.assertEqual(header[3], 0)  # no name or other optional field
        self.assertEqual(header[4:8], bytes(4))  # no time

    def test_counts_match_the_file(self):
        out, counts = self.run_extract("out.txt.gz")
        with gzip.open(out, "rt", encoding="utf-8") as f:
            sentences = f.read().splitlines()
        self.assertEqual(counts.pages, 300)
        self.assertEqual(counts.sentences, len(sentences))
        self.assertEqual(counts.words, sum(len(s.split()) for s in sentences))
        self.assertAlmostEqual(counts.sentences / 1500, 0.5, delta=0.05)
        self.assertEqual(counts.sha256, hashlib.sha256(out.read_bytes()).hexdigest())
        text = gzip.decompress(out.read_bytes())
        self.assertEqual(counts.text_sha256, hashlib.sha256(text).hexdigest())

    def test_an_excluded_page_is_not_in_the_output_and_is_counted(self):
        made = dump(page("1", "0", KEEP), page("2", "0", EXCLUDED))
        out, counts = self.run_extract("out.txt.gz", keep=1, made=made, exclude=("2", "7"))
        self.assertEqual(gzip.decompress(out.read_bytes()).decode("utf-8"), KEEP + "\n")
        self.assertEqual((counts.pages, counts.excluded), (1, 1))

    def test_a_list_that_matches_no_page_is_refused(self):
        with self.assertRaises(ValueError):
            self.run_extract("out.txt.gz", exclude=("12345",))
        self.assertEqual(list(self.folder.iterdir()), [])

    def test_a_cut_dump_leaves_no_file(self):
        made = numbered_dump()
        with self.assertRaises(ValueError):
            self.run_extract("out.txt.gz", processes=2, made=made[: len(made) // 2])
        self.assertEqual(list(self.folder.iterdir()), [])

    def test_a_dump_without_article_pages_is_refused(self):
        with self.assertRaises(ValueError):
            self.run_extract("out.txt.gz", made="\n")
        self.assertEqual(list(self.folder.iterdir()), [])


if __name__ == "__main__":
    unittest.main()
