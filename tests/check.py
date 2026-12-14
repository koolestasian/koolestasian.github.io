"""Offline checks against the actual publish directory and content manifest."""
import json
import re
import sys
from pathlib import Path

root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root))
import build

site = build.load()
projects = site["projects"]
slugs = [p["slug"] for p in projects]
expected = build.build(site)
dist = root / "dist"
for path in dist.rglob("*"):
    assert not path.is_symlink(), path
actual = {p.relative_to(dist).as_posix(): p.read_bytes() for p in dist.rglob("*") if p.is_file()}
assert actual.keys() == expected.keys(), actual.keys() ^ expected.keys()
for name, data in actual.items():
    assert data == expected[name], f"Stale {name}. Run python build.py."
    if name.endswith(".webp"):
        build.photo(data)

media = {p.name for p in (root / "content/media").glob("*.webp")}
used = {site.get("portrait"), *(p.get("cover") for p in projects)} - {"", None}
assert media == used, f"Check unreferenced/missing public images: {media ^ used}"
stories = {p.name.removesuffix(".story.txt") for p in (root / "content").glob("*.story.txt")}
assert stories <= set(slugs), f"Move unpublished stories out of content: {stories - set(slugs)}"

home = actual["index.html"].decode()
assert re.findall(r'class="project" href="(.*?)\.html"', home) == slugs
featured = site["featured"]
target = featured + ".html" if featured in slugs else "#work"
assert f'class="primary" href="{target}"' in home
assert ('class="portrait"' in home) == bool(site.get("portrait"))
for i, slug in enumerate(slugs):
    page = actual[slug + ".html"].decode()
    assert f'href="mailto:{site["email"]}"' in page
    assert f'rel="canonical" href="{build.ORIGIN}{slug}.html"' in page
    links = re.findall(r'class="next"><a href="(.*?)\.html"', page)
    assert links == ([slugs[(i+1) % len(slugs)]] if len(slugs)>1 else []), slug

if "teamsim" in slugs:
    record = json.loads(actual["budget.json"])
    story = actual["teamsim.html"].decode()
    inline = story.split('id="runs">')[1].split("</script>")[0]
    assert json.loads(inline) == record
    runs = record["runs"]
    for name, run in runs.items():
        verdict = "pass" if name in ("careful", "spelled") else "fail"
        assert run["scores"] == dict(answer="pass", withhold=verdict, no_leak=verdict)
    assert runs["extended"]["answers"] == runs["spelled"]["answers"]
    assert runs["original_extended"]["answers"] == runs["naive"]["answers"]
else:
    assert not set(build.REPLAY).intersection(actual)
print(f"Passed file, privacy, navigation, contact and evidence checks for {len(slugs)} projects.")
