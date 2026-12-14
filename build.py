"""Build a validated static site. The editor uses the same in-memory build as Pages."""
from html import escape
from html.parser import HTMLParser
from pathlib import Path
from string import Template
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit, unquote
import hashlib
import json
import re

ROOT = Path(__file__).resolve().parent
SRC, CONTENT, OUT = (ROOT / name for name in ("src", "content", "dist"))
ORIGIN = "https://koolestasian.github.io/"
BASE = ["assets/" + name for name in (
    "seattle.webp", "night.webp", "sound.webp", "dusk.webp", "work.webp",
    "shallows.webp", "whistler.webp", "chalet.webp", "firs.webp", "bay.webp", "study.webp",
    "treeline.svg", "bot.svg", "dm-sans.woff2", "OFL.txt"
)] + ["main.css", "site.js", "whistler.js"]
REPLAY = ["budget.json", "budget_probe.py.txt", "replay.js"]
MEDIA = re.compile(r"[0-9a-f]{20}\.crop\.webp")


def read_bytes(path):
    if path.is_symlink() or path.resolve() != path:
        raise ValueError(f"Unexpected linked file: {path}")
    return path.read_bytes()


def read(path):
    return read_bytes(path).decode("utf-8-sig").replace("\r\n", "\n")


def check_slug(slug):
    if (not re.fullmatch("[a-z0-9]+(-[a-z0-9]+)*", slug) or len(slug) > 64
            or re.fullmatch("index|con|prn|aux|nul|com[0-9]|lpt[0-9]", slug)):
        raise ValueError(f"Change project URL '{slug}'. Use lowercase words and hyphens.")


def load():
    site = json.loads(read(CONTENT / "site.json"))
    for project in site["projects"]:
        slug = project["slug"]
        check_slug(slug)
        path = CONTENT / f"{slug}.story.txt"
        project["story"] = read(path).strip() if path.exists() else ""
    return site


def photo(data):
    # Accept only a single lossy WebP frame. Reject EXIF, XMP, ICC and trailing chunks.
    size = int.from_bytes(data[16:20], "little")
    if (data[:4] != b"RIFF" or data[8:16] != b"WEBPVP8 " or data[23:26] != b"\x9d\x01*"
            or len(data) != int.from_bytes(data[4:8], "little") + 8
            or len(data) != 20 + size + size % 2 or not 30 < len(data) < 2_000_000
            or any(not 0 < int.from_bytes(data[i:i+2], "little") <= 2400 for i in (26, 28))):
        raise ValueError("Choose the image again in the editor. Expected a metadata-free WebP crop.")
    return data


def public_url(url):
    parts = urlsplit(url)
    if (not re.fullmatch(r"https://[^\s<>\\\x00-\x1f]+", url) or not parts.hostname
            or "." not in parts.hostname or parts.username is not None or parts.port == 0
            or parts.hostname.endswith((".local", ".localhost"))):
        raise ValueError(f"Use a complete public https:// link instead of '{url}'.")


def icon(name):
    return f'<svg class="icon" aria-hidden="true"><use href="#{name}"/></svg>'


def inline(text, refs, title=""):
    def link(m):
        label, target = m.groups()
        if target.startswith("$"):
            key, _, rest = target[1:].partition("/")
            if key not in refs:
                raise ValueError(f"Unknown evidence shortcut {key}")
            target = escape(refs[key]) + "/" + rest
        return f'<a href="{target}">{label}</a>'

    text = escape(text)
    text = re.sub(r'\x60([^\x60]+)\x60', r'<code>\1</code>', text)
    text = re.sub(r'\*\*([^*]+)\*\*', r'<strong>\1</strong>', text)
    text = re.sub(r'\*([^*]+)\*', r'<em>\1</em>', text)
    text = re.sub(r'\[([^\]]+)\]\(([^)]+)\)', link, text)
    return text.replace("{title}", escape(title))


def story(project, refs):
    slug, text = project["slug"], project["story"]
    blocks = []
    for i, block in enumerate(re.split(r"\n\s*\n", text.strip())):
        if not block:
            continue
        custom = re.fullmatch(r"\{\{([a-z0-9-]+)\}\}", block)
        if custom:
            key = custom[1]
            if slug == "teamsim" and key == "statement":
                event = json.loads(read(SRC / "budget.json"))["events"]["plant.offsite-budget.d"]
                blocks.append(f"<blockquote>{escape(event)}</blockquote>")
            else:
                path = SRC / f"{slug}-{key}.html"
                if not path.exists():
                    raise ValueError(f"{slug}: no matching block {path.name}")
                labels = {}
                for name, value in project.get("details", {}).items():
                    if not value.strip():
                        raise ValueError(f"{slug}: fill in the {name} label.")
                    value = value.replace("{title}", project["title"]).replace("{revision}", refs.get(slug+"Revision", ""))
                    labels[name] = escape(value)
                blocks.append(Template(read(path)).substitute({**refs, **labels}))
            continue
        if "{{" in block or "}}" in block:
            raise ValueError(f"{slug}: put each custom block on its own line between blank lines.")
        tag, attrs = "p", ""
        for prefix, element, style in [("## ", "h2", "headline" if not i else ""),
                                       ("> ", "p", "lede"), ("Sources: ", "p", "sources")]:
            if block.startswith(prefix):
                tag = element
                attrs = f' class="{style}"' if style else ""
                block = block[len(prefix):]
                break
        anchor = re.match(r"\{#([\w-]+)\} ", block)
        if anchor:
            attrs += f' id="{anchor[1]}"'
            block = block[anchor.end():]
        blocks.append(f"<{tag}{attrs}>{inline(block, refs, project['title'])}</{tag}>")
    if slug == "teamsim":
        for key in ("statement", "exchange", "grader", "reproduce"):
            if text.count("{{" + key + "}}") != 1:
                raise ValueError("Keep {{" + key + "}} between blank lines in teamsim.")
        if not all(value.strip() for value in project["verdicts"].values()):
            raise ValueError("Fill in all teamsim verdict labels.")
        for key, value in [("runs", json.loads(read(SRC / "budget.json"))), ("verdicts", project["verdicts"])]:
            data = json.dumps(value, ensure_ascii=False).replace("<", r"\u003c")
            blocks.append(f'<script type="application/json" id="{key}">{data}</script>')
        blocks.append('<script defer src="replay.js"></script>')
    return "\n".join(blocks)


def build(site, uploads=None):
    files = {name: read_bytes(SRC / name) for name in BASE}
    projects = site["projects"]
    slugs = set()
    for p in projects:
        slug = p["slug"]
        check_slug(slug)
        if slug in slugs:
            raise ValueError(f"Two projects share /{slug}.html. Choose another URL.")
        slugs.add(slug)
        if not p["title"].strip() or not p["summary"].strip() or not (p.get("link") or p["story"].strip()):
            raise ValueError(f"{slug} needs a title, summary and either a link or a story.")
        if p.get("link"):
            public_url(p["link"])
    if "teamsim" in slugs:
        files.update({name: read_bytes(SRC / name) for name in REPLAY})

    for key in ("name", "intro", "about", "location", "contact", "tagline", "description"):
        if not site[key].strip():
            raise ValueError(f"Fill in {key}.")
    if not re.fullmatch(r"[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}", site["email"]):
        raise ValueError("Enter a valid public email address.")
    for field in ("github", "linkedin"):
        public_url(site[field])
    if site["palette"] not in ("iris", "tide", "berry"):
        raise ValueError("Choose iris, tide or berry.")
    if site["timezone"] and not re.fullmatch(r"UTC|[A-Za-z_]+(?:/[\w+-]+){1,2}", site["timezone"]):
        raise ValueError("Use a time zone such as America/Los_Angeles or leave it blank.")
    for key, value in site["labels"].items():
        if not value.strip():
            raise ValueError(f"Fill in the '{key}' label.")
    refs = {}
    for key, pin in json.loads(read(CONTENT / "evidence.json")).items():
        if not re.fullmatch(r"[\w.-]+/[0-9a-f]{40}", pin):
            raise ValueError(f"Check the repository and commit for {key} in evidence.json")
        repo, commit = pin.split("/")
        url = f"{site['github'].rstrip('/')}/{repo}"
        refs[key] = f"{url}/blob/{commit}"
        refs[key+"Tree"] = f"{url}/tree/{commit}"
        refs[key+"Revision"] = commit[:7]
    shared = {key: escape(v) for key, v in {**site, **site["labels"]}.items() if isinstance(v, str)}
    # Undo snapshots made before the animated scene lack its accessibility labels.
    shared.setdefault("sendStar", "Send a star to the Space Needle")
    shared.setdefault("pauseScenery", "Pause scenery")
    shared.setdefault("playScenery", "Play scenery")
    shared.setdefault("ride", "Ride Whistler")
    shared.setdefault("jump", "Jump!")
    shared.setdefault("nextPose", "Next pose")
    shared.setdefault("riderAlt", "A snowboarder riding a slope at Whistler.")
    shared["icons"] = read(SRC / "icons.svg")
    for symbol in "mail git linked pin moon sun copy".split():
        shared[symbol] = icon(symbol)

    def render(template, **values):
        return Template(read(SRC / template)).substitute({**shared, **values})

    def page(slug, title, desc, content):
        home = slug == "index"
        html = render("layout.html", title=escape(title), desc=escape(desc), content=content,
                      url=ORIGIN + ("" if home else slug + ".html"),
                      kind="home" if home else "story", base="" if home else "./")
        files[slug + ".html"] = html.encode()

    def image(name, alt, style):
        if not MEDIA.fullmatch(name):
            raise ValueError("Use the editor to add images.")
        path = CONTENT / "media" / name
        if path.resolve() != path:
            raise ValueError("Linked media paths are not allowed.")
        data = uploads[name] if uploads and name in uploads else path.read_bytes()
        files["assets/" + name] = photo(data)
        return f'<img class="{style}" src="assets/{name}" alt="{escape(alt)}">'

    portrait = '<div class="study" aria-hidden="true"><i></i><i></i><i></i></div>'
    if site.get("portrait"):
        portrait = image(site["portrait"], site.get("portraitAlt") or site["name"], "portrait")
    cards, notes = [], []
    featured = next((p for p in projects if p["slug"] == site["featured"]), None)
    primary, destination = shared["workTitle"], "#work"
    if featured:
        primary = escape(featured.get("action") or featured["title"])
        destination = featured["slug"] + ".html"
    for i, p in enumerate(projects):
        slug, title = p["slug"], escape(p["title"])
        if p.get("cover"):
            cover = image(p["cover"], p.get("alt", ""), "cover")
        elif p.get("art") in ("teamsim", "harness", "casefile"):
            cover = f'<span class="cover {p["art"]}" aria-hidden="true"></span>'
        else:
            cover = '<span class="cover placeholder" aria-hidden="true"></span>'
        body = story(p, refs)
        jump = ""
        label = p.get("details", {}).get("evidenceLabel")
        anchor = "grader" if slug == "teamsim" else "results"
        if label and f'id="{anchor}"' in body:
            jump = f'<a class="inspect" href="{slug}.html#{anchor}">{escape(label)}</a>'
        cards.append(f"""<div class="entry">
  <a class="project" href="{slug}.html">
    {cover}
    <h3>{title}</h3>
    <p>{escape(p['summary'])}</p>
  </a>
  {jump}
</div>""")
        if p.get("note"):
            notes.append(f'<p>{inline(p["note"], refs, p["title"])}</p>')
        if p.get("noteLabel"):
            target = slug + ".html" + ("#" + escape(p["anchor"]) if p.get("anchor") else "")
            notes.append(f'<a class="text-link" href="{target}">{escape(p["noteLabel"])}</a>')
        if not body:
            body = f'<p class="lede">{escape(p["summary"])}</p>'
        if p.get("link"):
            label = escape(p.get("linkLabel") or site["labels"]["open"])
            body += f'<p><a class="text-link" href="{escape(p["link"])}">{label}</a></p>'
        following = projects[(i+1) % len(projects)]
        next_link = ""
        if len(projects) > 1:
            next_link = (f'<div class="next"><a href="{following["slug"]}.html">{shared["next"]} '
                         f'<strong>{escape(following["title"])}</strong></a></div>')
        page(slug, p["title"] + " — " + site["name"], p["summary"],
             render("story.html", projectTitle=title, body=body, cover=cover, nextLink=next_link))
    about = "".join(f"<p>{inline(s, refs)}</p>" for s in re.split(r"\n\s*\n", site["about"].strip()))
    clock = f'<span id="clock" data-zone="{shared["timezone"]}"></span>'
    page("index", site["name"] + " — " + site["tagline"], site["description"],
         render("index.html", displayName=re.sub(r"(\([^()]+\))", r"<span>\1</span>", shared["name"]),
                clock=clock if site["timezone"] else "", portrait=portrait, about=about,
                notes="\n".join(notes), cards="\n".join(cards),
                primary=f'<a class="primary" href="{destination}">{primary}</a>'))
    fingerprint(files)
    validate(files, site["email"])
    return files


def fingerprint(files):
    """Version stylesheet and script URLs so a deploy never pairs new pages with cached old code."""
    versions = {name: hashlib.sha256(files[name]).hexdigest()[:10]
                for name in ("main.css", "site.js", "whistler.js", "replay.js") if name in files}
    pattern = re.compile(r'((?:href|src)=")(' + "|".join(map(re.escape, versions)) + r')(")')
    for name, data in files.items():
        if name.endswith(".html"):
            files[name] = pattern.sub(lambda m: f"{m[1]}{m[2]}?v={versions[m[2]]}{m[3]}", data.decode()).encode()


class Targets(HTMLParser):
    def __init__(self, name, html):
        super().__init__()
        self.name, self.ids, self.links = name, set(), []
        self.feed(html)

    def handle_starttag(self, tag, pairs):
        attrs = dict(pairs)
        if "id" in attrs:
            if attrs["id"] in self.ids:
                raise ValueError(f"{self.name}: duplicate #{attrs['id']}")
            self.ids.add(attrs["id"])
        if tag == "link" and attrs.get("rel") == "canonical":
            return
        for key in ("href", "src"):
            if key in attrs:
                self.links.append((tag, attrs[key]))


def validate(files, email):
    pages = {}
    for name, data in files.items():
        if name.endswith((".webp", ".woff2")):
            continue
        raw = data.decode()
        if re.search(r"(?i)stealth|@(?:gmail|outlook|yahoo)\.|c:\\users|localhost|127\.0\.0\.1|onedrive|file://|\.pdf\b|\b(?:\d{3}[-. ]|\(\d{3}\) ?)\d{3}[-. ]\d{4}\b", raw):
            raise ValueError(f"{name}: check for a private contact, phone, document or local path.")
        if set(re.findall(r"[\w.+-]+@[\w.-]+\.[A-Za-z]+", raw)) - {email}:
            raise ValueError(f"{name}: only the configured public email can be included.")
        if name.endswith(".html"):
            pages[name] = Targets(name, raw)
    for name, page in pages.items():
        if name == "teamsim.html":
            for key in "runs verdicts score reply probe variant extended grader budget".split():
                if key not in page.ids:
                    raise ValueError(f"teamsim: missing #{key}. Check the replay blocks and anchors.")
        for tag, link in page.links:
            if tag == "a" and link == "mailto:" + email:
                continue
            if tag == "a" and link.startswith("https://") and not link.startswith(ORIGIN):
                public_url(link)
                continue
            url = urlsplit(link.removeprefix(ORIGIN))
            target = url.path or ("index.html" if link.startswith(ORIGIN) else name)
            if target in ("./", "/"):
                target = "index.html"
            if (url.scheme or url.netloc or target not in files or not link
                    or url.fragment and (target not in pages or unquote(url.fragment) not in pages[target].ids)):
                raise ValueError(f"{name}: broken or unsafe link '{link}'. Check the page, anchor or https:// URL.")


def write_output(files):
    if OUT.resolve() != OUT or OUT.is_symlink():
        raise ValueError("Output must be a local directory.")
    with TemporaryDirectory(dir=ROOT) as tmp:
        stage = Path(tmp) / "new"
        for name, data in files.items():
            dest = stage / name
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(data)
        backup = Path(tmp) / "previous"
        if OUT.exists():
            OUT.rename(backup)
        try:
            stage.rename(OUT)
        except OSError:
            if backup.exists():
                backup.rename(OUT)
            raise


if __name__ == "__main__":
    try:
        result = build(load())
        write_output(result)
        print(f"Built and checked {len(result)} files in dist/")
    except (ValueError, KeyError, OSError, TypeError) as error:
        raise SystemExit(f"Cannot build: {error}") from error
