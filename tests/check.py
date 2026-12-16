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
ORIGIN = build.site_origin(site)
dist = root / "dist"
for path in dist.rglob("*"):
    assert not path.is_symlink(), path
actual = {p.relative_to(dist).as_posix(): p.read_bytes() for p in dist.rglob("*") if p.is_file()}
assert actual.keys() == expected.keys(), actual.keys() ^ expected.keys()
for name, data in actual.items():
    assert data == expected[name], f"Stale {name}. Run python build.py."
    if name.endswith(".screen.webp"):
        assert name.removesuffix(".screen.webp") in actual
    elif name.endswith(".webp") and not build.POST_IMAGE.fullmatch(name):
        build.photo(data)

figures = {p.relative_to(root / "content/media").as_posix()
           for p in (root / "content/media/posts").rglob("*") if p.is_file()}
assert figures == {n.removeprefix("assets/") for n in actual if build.POST_IMAGE.fullmatch(n)}, \
    "Check for unpublished or missing post images"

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
    assert f'rel="canonical" href="{ORIGIN}{slug}.html"' in page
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
assert f'rel="canonical" href="{ORIGIN}writing-first.html"' in first
until = date(2026, 3, 4).toordinal() + build.RECENT_DAYS
assert f'class="latest" hidden data-until="{until}"' in one["index.html"].decode()

# Exercise both native JS libraries on Pages even before the first technical post goes live.
technical = post("math", "Squares", "2026-03-04")
technical["story"] = r"""## {#examples} Examples

{#intro} [Examples](#examples) for $x^2$.

| x | square |
| - | ------ |
| 2 | 4      |

~~~python
def square(x):
    return x*x  # {{literal}} {#intro} $x$
~~~

$$\frac{1}{2}$$

![Chart](assets/work.webp "Figure & caption")

<svg viewBox="0 0 10 10"><title>Chart</title><circle r="2"/></svg>
"""
rich = build.build(variant(pages=[technical]))
body = rich["writing-math.html"].decode()
for marker in ('id="examples"', 'id="intro"', 'href="#examples"', '<table>', 'class="language-python"',
               'class="token keyword"', '{{literal}} {#intro} $x$', 'class="math inline"', 'class="katex-display"',
               '<figcaption>Figure &amp; caption</figcaption>', '<title>Chart</title>', 'katex/katex.css?v='):
    assert marker in body, marker
assert b'katex/katex.css' not in rich["index.html"]
fonts = re.findall(r"url\((fonts/[^)]+)\)", rich["katex/katex.css"].decode())
assert fonts and all("katex/" + font in rich for font in fonts)
assert b'Figure &amp;amp; caption' in rich["feed.xml"]
refused(variant(pages=[dict(technical, story="Examples\n\n{{missing}}")]), "no matching block")
refused(variant(pages=[dict(technical, story=r"$\unknowncommand$")]), "Check your equation")
print("Passed Markdown, anchors, Prism, KaTeX, local fonts, figures, SVG and Atom checks.")

# Studio may preview a newly pasted figure, but a public save or CI build must catch its placeholder.
placeholder = post("photo", "Photo", "2026-05-06")
placeholder["story"] = '![Describe the image](assets/work.webp)'
draft = variant(pages=[placeholder])
refused(draft, "replace .*Describe the image")
assert b"Describe the image" in build.build(draft, preview=True)["writing-photo.html"]
placeholder["story"] = '![](assets/work.webp)'
assert b'alt=""' in build.build(draft)["writing-photo.html"]
assert b"pizza.js" not in one["writing-first.html"] and "pizza.py.txt" not in one
if "writing-pizza.html" in actual:
    assert b"pizza.js?v=" in actual["writing-pizza.html"]
    assert b'id="pizza"' not in actual["feed.xml"] and b"pizza.js" not in actual["feed.xml"]
    assert b"Try the attendance simulator" in actual["feed.xml"]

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
assert "philosophy.html" in build.build(variant(pages=[dict(philosophy, standalone=True)]))
for path in ("index.html", "about.html", "writing.html"):
    assert 'href="philosophy.html"' in nav(standalone[path].decode())
    assert b"Synthetic beliefs" not in standalone[path].split(b"<main")[-1]
refused(variant(pages=[dict(about, story=site["about"] + "\n\n{#how} See here."), philosophy]), "two sections use #how")
# The About section on Home can be switched off. Navigation then points to the About page, or drops About.
assert 'id="about"' in build.build(variant(aboutOnHome=True, pages=[about]))["index.html"].decode()
no_section = build.build(variant(aboutOnHome=False, pages=[about]))["index.html"].decode()
assert 'id="about"' not in no_section and 'class="crossing"' not in no_section
assert 'href="about.html"' in nav(no_section)
no_about = build.build(variant(aboutOnHome=False, pages=[]))
for path, html in no_about.items():
    if path.endswith(".html"):
        assert "#about" not in html.decode() and 'id="about"' not in html.decode(), path
refused(variant(aboutOnHome="no"), "aboutOnHome must be true or false")
# Notes render only for projects on Home; content with none on Home (Studio tests) has nothing to refuse.
if shown := next((p for p in projects if p.get("listed", True)), None):
    noted = [dict(p, note="Synthetic note.") if p is shown else p for p in projects]
    refused(variant(aboutOnHome=False, projects=noted), re.escape(shown["title"]) + " has a note")

# Categories: the owner's list and order; only categories in use get a filter; the ID makes the link.
kinds = [dict(id="notes", name="Notes & <links>"), dict(id="essays", name="Essays"), dict(id="unused", name="Unused")]
sorted_posts = [dict(post("a", "A", "2026-01-01"), category="essays"), dict(post("b", "B", "2026-02-01"), category="notes"),
                dict(post("c", "C", "2026-03-01"), category="essays"), post("d", "D", "2026-04-01")]
grouped = build.build(variant(categories=kinds, pages=sorted_posts))
archive = grouped["writing.html"].decode()
filters = re.search(r'<nav class="topics" aria-label="Categories">(.*?)</nav>', archive)[1]
assert re.findall(r'data-topic="([a-z]*)"', filters) == ["", "notes", "essays"], filters
assert '>All <span>4</span>' in filters and 'Notes &amp; &lt;links&gt; <span id="topic-notes">1</span>' in filters
assert 'href="#topic-essays" data-topic="essays">Essays <span id="topic-essays">2</span>' in filters and "Unused" not in archive
assert re.findall(r'class="post" href="(writing-[a-z]+)\.html"(?: data-topic="([a-z]+)")?', archive) == [
    ("writing-d", ""), ("writing-c", "essays"), ("writing-b", "notes"), ("writing-a", "essays")]
a_page = grouped["writing-a.html"].decode()
assert '<span><a href="writing.html#topic-essays">Essays</a></span>' in a_page.split('class="byline"')[1].split("</div>")[0]
assert '"articleSection": "Essays"' in a_page and "articleSection" not in grouped["writing-d.html"].decode()
feed = grouped["feed.xml"].decode()
assert '<category term="notes" label="Notes &amp; &lt;links&gt;"/>' in feed and feed.count("<category ") == 3
assert "(Essays, 2026-01-01)" in grouped["llms.txt"].decode() and "(2026-04-01)" in grouped["llms.txt"].decode()
plain = build.build(variant(categories=kinds, pages=[post("d", "D", "2026-04-01")]))["writing.html"].decode()
assert 'class="topics"' not in plain and "data-topic" not in plain
refused(variant(categories=kinds, pages=[dict(post("x", "X", "2026-01-01"), category="gone")]), "choose one of your categories")
refused(variant(categories=kinds, pages=[dict(about, category="essays")]), "choose one of your categories")
refused(variant(categories=kinds + [dict(id="essays-2", name=" essays ")]), "listed twice")
refused(variant(categories=[dict(id="Bad ID", name="Bad")]), "valid ID")
refused(variant(categories=[dict(id="blank", name="  ")]), "name of up to 40")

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


# Discovery: per-page metadata, share cards, JSON-LD, sitemap, robots.txt and llms.txt.
import xml.etree.ElementTree as ET
from html import unescape
from html.parser import HTMLParser


class Head(HTMLParser):
    def __init__(self, html):
        super().__init__()
        self.meta, self.links, self.ld, self.title, self.text = {}, {}, [], "", []
        self._in = None
        self.in_head = False
        self.feed(html)

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag == "head":
            self.in_head = True
        elif tag == "meta" and (a.get("property") or a.get("name")):
            key = a.get("property") or a.get("name")
            assert key not in self.meta, f"duplicate meta {key}"
            self.meta[key] = a.get("content", "")
        elif tag == "link" and a.get("rel"):
            self.links.setdefault(a["rel"], []).append(a.get("href"))
        elif tag in ("script", "style") or tag == "title" and self.in_head:
            self._in = (tag, a.get("type"))

    def handle_endtag(self, tag):
        if tag == "head":
            self.in_head = False
        if self._in and tag == self._in[0]:
            self._in = None

    def handle_data(self, data):
        if self._in == ("title", None):
            self.title += data
        elif self._in == ("script", "application/ld+json"):
            self.ld.append(data)
        elif not self._in:
            self.text.append(data)


def discovery_checks(files, model, label):
    origin = build.site_origin(model)
    seo = build.settings(model)
    html = sorted(name for name in files if name.endswith(".html"))
    urls = {origin + ("" if name == "index.html" else name) for name in html}
    titles, descriptions = set(), set()
    profiles = [p["url"] for p in model["profiles"] if p.get("url") and not p.get("hidden")]
    by_slug = {p["slug"]: p for p in model["projects"] + model["pages"]}
    for name in html:
        head = Head(files[name].decode())
        url = origin + ("" if name == "index.html" else name)
        title, desc = unescape(head.title), head.meta.get("description", "")
        assert title and desc and len(desc) <= 300, f"{label} {name}: title and description"
        if title in titles or desc in descriptions:  # Content choice, so a warning rather than a failure.
            print(f"Note: {name} repeats another page's title or description. Search results may merge them.")
        titles.add(title); descriptions.add(desc)
        assert head.links["canonical"] == [url] and head.meta["og:url"] == url, f"{label} {name}: canonical"
        assert head.meta["og:title"] == title and head.meta["og:description"] == desc, name
        assert head.meta["twitter:card"] == "summary_large_image" and head.meta["og:site_name"] == model["name"]
        image = head.meta["og:image"]
        if seo["card"]:
            assert image.startswith(origin + "assets/") and image.endswith(".card.jpg"), f"{name}: share card"
            build.card_image(files[image.removeprefix(origin)])
            assert (head.meta["og:image:width"], head.meta["og:image:height"]) == ("1200", "630")
            assert head.meta["twitter:image"] == image and head.meta["twitter:image:alt"] == head.meta["og:image:alt"]
            assert head.meta["og:image:type"] == "image/jpeg" and head.meta["og:image:alt"].strip()
        assert len(head.ld) == 1, f"{label} {name}: one JSON-LD block"
        data = json.loads(head.ld[0])
        assert data["@context"] == "https://schema.org" and data["@id"] == url and data["url"] == url, name
        assert data["name"] == title and data["description"] == desc, name
        slug = name.removesuffix(".html")
        item = by_slug.get(slug)
        if name == "index.html":
            person = data["mainEntity"]
            assert data["@type"] == "ProfilePage" and person["@type"] == "Person", "home: ProfilePage"
            assert person["name"] == model["name"] and person["sameAs"] == profiles and person["url"] == origin
            assert person["email"] == "mailto:" + model["email"]
            # Facts a crawler that runs no JavaScript must receive in the HTML itself.
            text = unescape(" ".join(" ".join(head.text).split()))
            for fact in [model["name"].split(" (")[0], model["location"], model["email"]] + [
                    " ".join(p["summary"].split()) for p in model["projects"] if p.get("listed", True)]:
                assert fact in text, f"{label} home: '{fact}' is missing from the static text"
            for target in profiles + ["mailto:" + model["email"]]:
                assert f'href="{target}"' in files[name].decode(), target
            for key, tag in (("google", "google-site-verification"), ("bing", "msvalidate.01")):
                assert head.meta.get(tag, "") == seo[key], f"{label}: {tag}"
        elif item and item.get("kind") == "post":
            assert data["@type"] == "BlogPosting" and data["datePublished"] == item["published"], name
            assert head.meta["og:type"] == "article" and head.meta["article:published_time"] == item["published"]
        elif item and not item.get("kind"):
            assert data["about"]["name"] == item["title"] and data["author"]["@id"] == origin + "#person"
            # A crawler that lands here first still learns who wrote it and what they do.
            assert data["author"]["description"] == (seo["role"] or model["description"]), name
            if item.get("repo"):
                assert data["about"]["codeRepository"] == item["repo"], name
        analytics = seo["analytics"] and build.ANALYTICS[seo["analytics"]][1]
        assert (analytics and analytics in files[name].decode()) or not analytics, f"{label}: analytics"
        assert "goatcounter" in files[name].decode() if seo["analytics"] == "goatcounter" else "gc.zgo.at" not in files[name].decode()

    ns = {"s": "http://www.sitemaps.org/schemas/sitemap/0.9"}
    rows = ET.fromstring(files["sitemap.xml"]).findall("s:url", ns)
    locs = [row.findtext("s:loc", namespaces=ns) for row in rows]
    assert locs[0] == origin and len(locs) == len(set(locs)) and set(locs) == urls, f"{label}: sitemap pages"
    for row in rows:
        if (day := row.findtext("s:lastmod", namespaces=ns)) is not None:
            assert date.fromisoformat(day).isoformat() == day

    robots = files["robots.txt"].decode().splitlines()
    assert robots[robots.index("User-agent: *") + 1] == "Allow: /" and not any(l.startswith("Disallow") for l in robots)
    assert f"Sitemap: {origin}sitemap.xml" in robots
    for _, agents in build.CRAWLERS:
        assert all(f"User-agent: {agent}" in robots for agent in agents), f"{label}: robots.txt crawlers"

    llms = files["llms.txt"].decode()
    assert llms.startswith(f"# {model['name']}\n\n> ") and (seo["description"] or model["description"]) in llms
    linked = re.findall(r"\]\((https://[^)\s]+)\)", llms)
    for link in linked:
        if link.startswith(origin):
            assert link in urls or link.removeprefix(origin) in files, f"{label}: llms.txt links unpublished {link}"
    for p in model["projects"]:
        target = p["link"] if p.get("direct") else origin + p["slug"] + ".html"
        assert (target in linked) == p.get("listed", True), f"{label}: llms.txt and {p['slug']}"
    for post_ in (p for p in model["pages"] if p["kind"] == "post"):
        assert origin + post_["slug"] + ".html" in linked
    assert ("feed.xml" in files) == any(p["kind"] == "post" for p in model["pages"])
    assert ("CNAME" in files) == bool(seo["domain"]) and (seo["indexnow"] + ".txt" in files) == bool(seo["indexnow"])


discovery_checks(actual, site, "site")
# Drafts live only in .local/; none may surface in any public file.
hidden_path = root / ".local" / "hidden.json"
for draft in json.loads(hidden_path.read_text(encoding="utf-8")) if hidden_path.exists() else []:
    for name, data in actual.items():
        if not name.endswith((".webp", ".jpg", ".woff2", ".png")) and draft.get("slug"):
            assert draft["slug"] + ".html" not in data.decode(), f"Draft {draft['slug']} leaks into {name}"
# Automatic share cards must show the current title, summary, palette and domain.
cards = {p.name for p in (root / "content/media").glob("*.card.jpg")}
used_cards = {build.settings(site)["card"]} | {p.get("card") for p in items if not p.get("direct")}
assert cards == used_cards - {"", None}, f"Check unreferenced/missing share cards: {cards ^ (used_cards - {'', None})}"
for obj, item in [(build.settings(site), None)] + [(p, p) for p in items if not p.get("direct")]:
    if obj.get("card") and obj.get("cardKey") != "custom":
        assert obj.get("cardKey") == build.card_key(site, item), \
            f"Share card for {item['slug'] if item else 'Home'} is out of date. Save once in Studio to redraw it."
print("Passed metadata, share card, JSON-LD, sitemap, robots.txt and llms.txt checks.")

# Discovery scenarios: posts and a feed, a custom domain, verification, analytics, unlisted stories.
dated_posts = [post("first", "First post", "2026-03-04"), post("second", "Second post", "2026-05-06", updated="2026-06-07")]
configured = variant(pages=dated_posts)
configured["seo"] = dict(build.settings(site), domain="example.dev", google="abcdefghijklmnop-123",
                         bing="0123456789ABCDEF0123456789ABCDEF", indexnow="a1b2c3d4e5f6a7b8",
                         analytics="goatcounter", analyticsId="example")
for p in configured["projects"]:
    p.pop("cardKey", None)  # The domain changed, so old automatic cards would be stale.
if story_slugs:
    next(p for p in configured["projects"] if p["slug"] == story_slugs[-1])["listed"] = False
result = build.build(configured)
discovery_checks(result, configured, "scenario")
assert result["CNAME"] == b"example.dev\n" and result["a1b2c3d4e5f6a7b8.txt"] == b"a1b2c3d4e5f6a7b8\n"
assert "koolestasian.github.io" not in result["sitemap.xml"].decode() + result["llms.txt"].decode()
feed = ET.fromstring(result["feed.xml"])
atom = {"a": "http://www.w3.org/2005/Atom"}
ids = [e.findtext("a:id", namespaces=atom) for e in feed.findall("a:entry", atom)]
assert ids == ["https://example.dev/writing-second.html", "https://example.dev/writing-first.html"], ids
assert feed.findtext("a:updated", namespaces=atom) == "2026-06-07T00:00:00Z"
assert 'type="application/atom+xml"' in result["index.html"].decode()
for bad, pattern in [(dict(domain="https://example.dev"), "Custom domain"), (dict(domain="me.github.io"), "Custom domain"),
                     (dict(analytics="goatcounter", analyticsId="bad code"), "site code"),
                     (dict(analytics="tracker"), "Choose GoatCounter"), (dict(google="<meta>"), "Google")]:
    refused(variant(seo=dict(build.settings(site), **bad)), pattern)
for value in (b"not a jpeg", b"\xff\xd8\xff\xe1" + b"\0" * 3000 + b"\xff\xd9"):
    try:
        build.card_image(value)
        raise AssertionError("card_image accepted an invalid file")
    except ValueError:
        pass
print("Passed feed, custom domain, verification, analytics, unlisted story and share card refusal scenarios.")
