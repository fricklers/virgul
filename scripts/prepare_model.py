import hashlib
import json
import sys
import urllib.request
from pathlib import Path

from onnxruntime.quantization import QuantType, quantize_dynamic

REVISION = "354551555cd94befefccfabe3f77abc3a7641ca6"
SOURCE = f"https://huggingface.co/proofbird/gector-bert-en/resolve/{REVISION}"
CHECKSUMS = {
    "model.onnx": "fe80ee10aa344b9aa3ffd8a11e1c8b7bc5fefca79df0e03d1599629b7cb47af3",
    "vocab.txt": "eeaa9875b23b04b4c54ef759d03db9d1ba1554838f8fb26c5d96fa551df93d02",
    "verb-form-vocab.txt": "191298bbb8a5bc61efceb753fe092e10c838b0ac06eb1cc883e067d8cbc9deed",
    "config.json": "ddd9e3b56a65c26ee49340ca866585a378f1396823ba6918870668d2e40683ed",
}
VERB_TAG = "$TRANSFORM_VERB_"


def digest(path: Path) -> str:
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


def fetch(folder: Path) -> None:
    for name, expected in CHECKSUMS.items():
        path = folder / name
        if not path.exists():
            urllib.request.urlretrieve(f"{SOURCE}/{name}", path)
        if digest(path) != expected:
            raise SystemExit(f"Checksum mismatch: {path}")


def vocabulary(folder: Path) -> dict[str, object]:
    config = json.loads((folder / "config.json").read_text("utf-8"))
    labels = [config["id2label"][str(index)] for index in range(len(config["id2label"]))]
    incorrect = config.get("incorrect_label", "$INCORRECT")
    used = {label.removeprefix(VERB_TAG) for label in labels if label.startswith(VERB_TAG)}
    verbs: dict[str, dict[str, str]] = {tag: {} for tag in sorted(used)}
    for line in (folder / "verb-form-vocab.txt").read_text("utf-8").splitlines():
        words, _, tag = line.strip().partition(":")
        if tag in used:
            source, target = words.split("_")
            verbs[tag][source] = target
    return {
        "labels": labels,
        "incorrect": next(int(key) for key, value in config["d_id2label"].items() if value == incorrect),
        "vocab": (folder / "vocab.txt").read_text("utf-8").splitlines(),
        "verbs": verbs,
    }


def main() -> None:
    if len(sys.argv) != 3:
        raise SystemExit("Usage: prepare_model.py <download folder> <output folder>")
    downloads, output = Path(sys.argv[1]), Path(sys.argv[2])
    downloads.mkdir(parents=True, exist_ok=True)
    output.mkdir(parents=True, exist_ok=True)
    fetch(downloads)
    quantize_dynamic(
        downloads / "model.onnx", output / "grammar.onnx", weight_type=QuantType.QInt8, per_channel=True
    )
    (output / "grammar.json").write_text(
        json.dumps(vocabulary(downloads), ensure_ascii=False, separators=(",", ":")), "utf-8"
    )
    for name in ("grammar.onnx", "grammar.json"):
        print(name, (output / name).stat().st_size, digest(output / name))


main()
