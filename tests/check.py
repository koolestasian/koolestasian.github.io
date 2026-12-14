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
slugs = [p["slug"] for p in projects if not p.get("direct")]
items = projects + site["pages"]
listed = [p for p in projects if p.get("listed", True)]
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
used = {site.get("portrait"), *(p.get("cover") for p in items)} - {"", None}
assert media == used, f"Check unreferenced/missing public images: {media ^ used}"
stories = {p.name.removesuffix(".story.txt") for p in (root / "content").glob("*.story.txt")}
assert stories == {p["slug"] for p in items if p["story"]}, "Move unpublished stories out of content"
pages = {p["slug"] for p in site["pages"] if p["kind"] != "philosophy" or p.get("standalone")}
if any(p["kind"] == "post" for p in site["pages"]):
    pages.add("writing")
assert set(actual) & {p["slug"]+".html" for p in projects if p.get("direct")} == set()
assert {f[:-5] for f in actual if f.endswith(".html")} == pages | set(slugs) | {"index"}

home = actual["index.html"].decode()
assert re.findall(r'class="project" href="([^"]+)"', home) == [build.destination(p) for p in listed]
featured = next((p for p in listed if p["slug"] == site["featured"]), None)
target = build.destination(featured, "featureAnchor") if featured else "#work"
assert f'class="primary" href="{target}"' in home
assert ('class="portrait"' in home) == bool(site.get("portrait"))
for i, slug in enumerate(slugs):
    page = actual[slug + ".html"].decode()
    if slug in build.GUIDE:
        for n, target_id in enumerate(build.GUIDE[slug], 1):
            if target_id:
                assert f'id="section-{n}" data-alias="{target_id}"' in page
                assert f'id="{target_id}"' in page
        if slug != "teamsim":
            assert 'id="results"' in page
    assert f'href="mailto:{site["email"]}"' in page
    assert f'rel="canonical" href="{build.ORIGIN}{slug}.html"' in page
    links = re.findall(r'class="next"><a href="(.*?)\.html"', page)
    assert links == ([slugs[(i+1) % len(slugs)]] if len(slugs)>1 else []), slug

if "teamsim" in slugs:
    for filename in ("budget.json", "budget_probe.py.txt"):
        assert actual[filename] == (root / "src" / filename).read_bytes()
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


# Publishing scenarios, built in memory from the current content. Nothing is written.
import copy
from datetime import date


def variant(**changes):
    copy_ = copy.deepcopy(site)
    copy_.update(changes)
    return copy_


def post(slug, title, when, related=(), updated=""):
    return dict(kind="post", slug="writing-" + slug, title=title, summary="Synthetic summary of " + slug + ".",
                published=when, updated=updated, related=list(related), story="Synthetic body for " + slug + ".")


def refused(test, pattern):
    try:
        build.build(test)
    except ValueError as error:
        assert re.search(pattern, str(error)), error
        return
    raise AssertionError("expected a refusal: " + pattern)


def nav(html):
    return re.search(r'<nav aria-label="[^"]*">(.*?)</nav>', html, re.S)[1]


story_slugs = [p["slug"] for p in projects if not p.get("direct")]
# Zero posts: no Writing page or navigation entry, no Latest without dated changes.
if not any(p["kind"] == "post" for p in site["pages"]):
    assert "writing.html" not in expected and 'href="writing.html"' not in nav(home)
    if not any(p.get("change") for p in listed):
        assert 'class="latest"' not in home

# One post: index, navigation on every page, Latest with a recency limit.
one = build.build(variant(pages=[post("first", "First", "2026-03-04")]))
assert "writing.html" in one and "writing-first.html" in one
for name, data in one.items():
    if name.endswith(".html"):
        assert 'href="writing.html"' in nav(data.decode()), name
first = one["writing-first.html"].decode()
assert '<time datetime="2026-03-04">Mar 4, 2026</time>' in first and "Older post" not in first
assert f'rel="canonical" href="{build.ORIGIN}writing-first.html"' in first
until = date(2026, 3, 4).toordinal() + build.RECENT_DAYS
assert f'class="latest" hidden data-until="{until}"' in one["index.html"].decode()

# Several posts, one with a long title: newest first, older links chain, text escaped.
long_title = "A long title with <markup> & " + "many words " * 20
several = [post("old", "Old", "2025-01-02"), post("long", long_title, "2026-05-06", story_slugs[:1]),
           post("mid", "Mid", "2025-07-08", updated="2025-09-10")]
built = build.build(variant(pages=several))
archive = built["writing.html"].decode()
assert re.findall(r'class="post" href="(writing-[a-z]+)\.html"', archive) == ["writing-long", "writing-mid", "writing-old"]
assert "&lt;markup&gt; &amp;" in archive and "<markup>" not in archive
assert re.search(r'Older post</strong><a href="writing-mid.html"', built["writing-long.html"].decode())
assert 'datetime="2025-09-10"' in built["writing-mid.html"].decode()
if story_slugs:
    assert 'href="writing-long.html"' in built[story_slugs[0] + ".html"].decode()

# Refusals: duplicate slugs, references to hidden projects, empty or bodiless pages.
refused(variant(pages=[post("same", "A", "2026-01-01"), post("same", "B", "2026-01-02")]), "already in use")
refused(variant(pages=[post("x", "Linked", "2026-01-01", ["a-hidden-project"])]), "missing or private projects")
refused(variant(pages=[dict(post("x", "Empty", "2026-01-01"), story="## Only a heading")]), "Write the body")
refused(variant(pages=[dict(post("x", "Undated", "2026-01-01"), published="")]), "publication date")
refused(variant(pages=[dict(post("x", "Bad date", "2026-02-30"))]), "real date")
about = dict(kind="about", slug="about", title="About me", summary="Synthetic.", published="", updated="",
             related=[], story=site["about"])
philosophy = dict(kind="philosophy", slug="philosophy", title="Synthetic beliefs", summary="Synthetic.",
                  published="", updated="", related=[], story="{#how} Synthetic paragraph.")
refused(variant(pages=[philosophy]), "About page before")
pages_built = build.build(variant(pages=[about, philosophy]))
assert 'href="about.html"' in nav(pages_built["index.html"].decode()) and "philosophy.html" not in pages_built
assert 'id="philosophy"' in pages_built["about.html"].decode()
assert 'class="byline"' not in pages_built["about.html"].decode()
standalone = build.build(variant(pages=[about, dict(philosophy, standalone=True), post("p", "P", "2026-01-01")]))
assert "philosophy.html" in standalone and 'href="philosophy.html"' in standalone["writing.html"].decode()
refused(variant(pages=[dict(about, story=site["about"] + "\n\n{#how} See here."), philosophy]), "two sections use #how")

# Profiles: unconfigured and private profiles stay out; icons must match their network.
x = dict(icon="x", label="X", url="")
others = [p for p in site["profiles"] if p["icon"] != "x"]
quiet = build.build(variant(profiles=others + [x, dict(x, url="https://x.com/someone", hidden=True)]))
assert "x.com" not in quiet["index.html"].decode() and 'href="#x"' not in quiet["index.html"].decode()
refused(variant(profiles=[dict(x, url="https://github.com/someone")]), "address on x.com")
refused(variant(profiles=[dict(x, url="http://x.com/someone")]), "https://")
public = build.build(variant(profiles=[dict(x, url="https://x.com/someone")] + others))
hero = public["index.html"].decode().split('class="actions"')[1].split("</div>")[0]
assert hero.index("https://x.com/someone") < hero.index(others[0]["url"])

# Legacy content: GitHub and LinkedIn keys become profiles; the GitHub base still pins evidence.
legacy = build.upgrade({"github": site["github"], "linkedin": "https://www.linkedin.com/in/example/",
                        "labels": {"githubLabel": "GitHub", "linkedinLabel": "LinkedIn"}})
assert [p["icon"] for p in legacy["profiles"]] == ["git", "linked"] and legacy["pages"] == []

# Homepage lead: nothing, a project, or a section of its story; hidden leads fall back.
assert 'class="primary" href="#work"' in build.build(variant(featured=""))["index.html"].decode()
if "teamsim" in story_slugs:
    led = copy.deepcopy(site)
    led["featured"] = "teamsim"
    lead = next(p for p in led["projects"] if p["slug"] == "teamsim")
    lead["featureAnchor"] = "grader"
    assert 'class="primary" href="teamsim.html#grader"' in build.build(led)["index.html"].decode()
    lead["featureAnchor"] = "not-a-section"
    refused(led, "missing #not-a-section")
    lead["featureAnchor"], lead["listed"] = "grader", False
    assert 'class="primary" href="#work"' in build.build(led)["index.html"].decode()
print("Passed zero, one and several posts, pages, profiles, legacy content and homepage lead scenarios.")
