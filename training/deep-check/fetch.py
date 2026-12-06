"""Downloads asafaya/bert-mini-arabic at its pinned revision and checks every file against the hash the Hub records.

python fetch.py  ->  .cache/bert-mini-arabic/{config.json, model.safetensors, vocab.txt}

The Hub records a SHA-256 for files stored with Git LFS (the weights) and a Git blob SHA-1 for the others.
A file whose hash doesn't match is deleted and the script fails (AgDR-0016).
"""
import hashlib
import json
import sys
import urllib.request
from pathlib import Path

REPO = "asafaya/bert-mini-arabic"
REVISION = "aa66a0dafdb30f08882b4f0603a81c74af3d7ba1"
FILES = ["config.json", "model.safetensors", "vocab.txt"]
OUT = Path(__file__).resolve().parent / ".cache" / "bert-mini-arabic"


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    with urllib.request.urlopen(f"https://huggingface.co/api/models/{REPO}/tree/{REVISION}") as response:
        tree = {entry["path"]: entry for entry in json.load(response)}
    for name in FILES:
        entry = tree[name]
        dest = OUT / name
        if not dest.exists() or dest.stat().st_size != entry["size"]:
            urllib.request.urlretrieve(f"https://huggingface.co/{REPO}/resolve/{REVISION}/{name}", dest)
        data = dest.read_bytes()
        if "lfs" in entry:
            got, want = hashlib.sha256(data).hexdigest(), entry["lfs"]["oid"]
        else:
            got, want = hashlib.sha1(b"blob %d\0" % len(data) + data).hexdigest(), entry["oid"]
        if got != want or len(data) != entry["size"]:
            dest.unlink()
            sys.exit(f"{name}: hash or size mismatch (got {got}, want {want})")
        print(f"{name}: {len(data)} bytes, sha256 {hashlib.sha256(data).hexdigest()}")


if __name__ == "__main__":
    main()
