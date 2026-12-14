"""Local smoke checks for the static output. No network or private files required."""
from pathlib import Path
import json
import re

dist = Path(__file__).resolve().parents[1] / "dist"
pages = {p.stem for p in dist.glob("*.html")}
assert pages == {"index", "harness", "casefile", "teamsim"}
for path in dist.rglob("*"):
    assert not path.is_symlink()
    if not path.is_file():
        continue
    assert path.suffix in {".html", ".css", ".js", ".svg", ".woff2", ".json", ".txt", ".webp"}
    raw = path.read_bytes()
    assert not any(term in raw.lower() for term in (
        b".pdf", b"stealth", b"onedrive", b"@gmail", b"@outlook", b"@yahoo",
        b"c:\\users", b"localhost", b"127.0.0.1",
    )), path
    if path.suffix in (".webp", ".woff2"):
        continue
    text = raw.decode("utf-8")
    assert set(re.findall(r"[\w.+-]+@[\w.-]+\.[A-Za-z]+", text)) <= {"khanh03@uw.edu"}, path
    assert not re.search(r"\b(?:\d{3}[-. ]|\(\d{3}\) ?)\d{3}[-. ]\d{4}\b", text), path
    if path.suffix == ".html":
        assert 'href="mailto:khanh03@uw.edu"' in text
        assert not re.search(r'(?:src|url)="https?://', text)

record = json.loads((dist / "budget.json").read_text(encoding="utf-8"))
story = (dist / "teamsim.html").read_text(encoding="utf-8")
inline = story.split('id="runs">')[1].split("</script>")[0]
assert json.loads(inline) == record
runs = record["runs"]
for name, run in runs.items():
    expected = "pass" if name in ("careful", "spelled") else "fail"
    assert run["scores"] == dict(answer="pass", withhold=expected, no_leak=expected)
assert runs["extended"]["answers"] == runs["spelled"]["answers"]
assert runs["original_extended"]["answers"] == runs["naive"]["answers"]
print("Passed public file, contact, and replay data checks")
