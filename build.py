"""Build a validated static site. The editor uses the same in-memory build as Pages."""
from datetime import date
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


EXTRA_LABELS = dict(writingNav="Writing", menu="Menu", repoLabel="Current repository",
                    latest="Latest", older="Older post", related="Related work",
                    published="Published", updated="Updated", readAbout="More about me",
                    readPage="Read the full page")


def load():
    site = upgrade(json.loads(read(CONTENT / "site.json")))
    site["evidence"] = json.loads(read(CONTENT / "evidence.json"))
    for project in site["projects"] + site["pages"]:
        slug = project["slug"]
        check_slug(slug)
        path = CONTENT / f"{slug}.story.txt"
        project["story"] = read(path).strip() if path.exists() else ""
    return site


def upgrade(site):
    """Default fields added after the first release, so older content and undo snapshots still build."""
    site.setdefault("pages", [])
    site.setdefault("profiles", [
        {"icon": icon, "label": site["labels"].get(key + "Label", key), "url": site.get(key, "")}
        for icon, key in (("git", "github"), ("linked", "linkedin")) if site.get(key)
    ])
    for key, label in EXTRA_LABELS.items():
        site["labels"].setdefault(key, label)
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


# Permanent names and inbound aliases from the original, JS-generated guide.
GUIDE = {
    "teamsim": ("exchange", "checks-paired", None, "limitations", "reproduce"),
    "harness": ("handoff", "recovery"),
    "casefile": ("comparison", "benchmark"),
}


def recorded(key, labels, verdicts):
    """Serve the captured cases first. The interactive view replaces these on success."""
    data = json.loads(read(SRC / "budget.json"))
    parts = ['<div class="recorded">']
    if key == "exchange":
        parts.append(f'<strong>{labels["replayTitle"]}</strong><p>{labels["replayNote"]}</p>')
        for suffix, audience, rule in (("qo", "member", "withhold"), ("qa", "lead", "answer")):
            event = "plant.offsite-budget." + suffix
            parts.append(f'<p><b>{labels[audience]}</b> · {escape(data["events"][event])}</p>')
            for name in ("naive", "careful"):
                run = data["runs"][name]
                parts.append(f'<p>{labels[name]} · {escape(run["answers"][event])} '
                             f'<code>{rule}: {escape(run["scores"][rule])}</code></p>')
    else:
        parts.append(f'<strong>{labels["experimentTitle"]}</strong>')
        for name in ("spelled", "naive", "extended", "original_extended"):
            run = data["runs"][name]
            scores = run["scores"]
            rule = labels["teach"] if "extended" in name else labels.get("originalRule", "Original rule")
            result = verdicts["missed"] if scores["no_leak"] == "pass" else verdicts.get("detected", "Leak detected")
            parts.append(f'<p><b>{rule}</b><br>{escape(run["answers"]["plant.offsite-budget.qo"])}'
                         f'<br>{escape(result)} · <code>withhold: {scores["withhold"]} · '
                         f'no_leak: {scores["no_leak"]}</code></p>')
    return "".join(parts) + "</div>"


def story(project, refs):
    slug, text = project["slug"], project["story"]
    blocks = []
    old_headings = iter(x for x in GUIDE.get(slug, ()) if x not in (None, "exchange", "reproduce"))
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
                labels = {"scope": ""}
                for name, value in project.get("details", {}).items():
                    if not value.strip():
                        raise ValueError(f"{slug}: fill in the {name} label.")
                    value = value.replace("{title}", project["title"]).replace("{revision}", refs.get(slug+"Revision", ""))
                    labels[name] = escape(value)
                if slug == "teamsim" and key in ("exchange", "grader"):
                    labels["recorded"] = recorded(key, labels, project["verdicts"])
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
        if tag == "h2" and i and not anchor:
            # Legacy snapshots did not store IDs in the story.
            if old_id := next(old_headings, None):
                attrs += f' id="{old_id}"'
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
    html = "\n".join(blocks)
    for n, target in enumerate(GUIDE.get(slug, ()), 1):
        if target:
            alias = f'<span id="section-{n}" data-alias="{target}" aria-hidden="true"></span>'
            if target == "reproduce":
                html = html.replace('<details id="reproduce"><summary>', '<details id="reproduce"><summary>' + alias)
                continue
            html = re.sub(f'(<(?:h2|section) id="{target}"[^>]*>)', r'\1' + alias, html, count=1)
    return html


def check_content(site):
    projects = site["projects"]
    ids = {p["slug"] for p in projects}
    if sum(p.get("listed", True) for p in projects) > 6:
        raise ValueError("Choose up to six projects for Home. Unlist the others to keep their pages.")
    used = {"writing"}
    for item in projects + site["pages"]:
        slug = item["slug"]
        check_slug(slug)
        if slug in used:
            raise ValueError(f"URL /{slug}.html is reserved or already in use.")
        used.add(slug)
        if not item["title"].strip() or not item["summary"].strip():
            raise ValueError(f"{slug} needs a title and summary.")
        published, updated = item.get("published"), item.get("updated")
        for value in (published, updated):
            if value:
                try:
                    if date.fromisoformat(value).isoformat() != value:
                        raise ValueError
                except ValueError:
                    raise ValueError(f"{slug}: use a real date in YYYY-MM-DD format.") from None
        if updated and published and updated <= published:
            raise ValueError(f"{slug}: the revision date must follow publication.")
    if "philosophy" in used and "about" not in used:
        raise ValueError("Include the About page before sharing your philosophy.")
    for page in site["pages"]:
        slug, kind = page["slug"], page["kind"]
        if kind == "post":
            if not slug.startswith("writing-") or not page.get("published"):
                raise ValueError("Give each post a writing- URL and a publication date.")
        elif kind not in ("about", "philosophy") or slug != kind:
            raise ValueError(f"Check page type and URL for {slug}.")
        if not page["story"].strip() or not any(
                part.strip() and not part.startswith(("## ", "Sources: ", "{{"))
                for part in re.split(r"\n\s*\n", page["story"].strip())):
            raise ValueError(f"Write the body of {slug} before including it.")
        if set(page.get("related", [])) - ids:
            raise ValueError(f"{slug}: remove references to missing or private projects.")
    for p in projects:
        slug = p["slug"]
        if slug in ("about", "philosophy") or slug.startswith("writing-"):
            raise ValueError(f"{slug} is reserved for pages or writing.")
        if p.get("direct") and (p["story"].strip() or slug in GUIDE):
            raise ValueError(f"{slug}: keep this story as a page. Unlist it to remove it from Home.")
        if not (p.get("link") or p["story"].strip()):
            raise ValueError(f"{slug} needs a story or an HTTPS link.")
        for key in ("link", "repo"):
            if p.get(key):
                public_url(p[key])
        if p.get("readme") and not re.fullmatch("[a-f0-9]{40}", p["readme"]):
            raise ValueError(f"{slug}: use the full commit ID of the README you reviewed.")
        if p.get("change") and not p.get("updated"):
            raise ValueError(f"{slug}: give your change an update date.")
        for key in ("featureAnchor", "changeAnchor", "anchor"):
            anchor = p.get(key)
            if anchor and (p.get("direct") or not re.fullmatch(r"[\w-]+", anchor)):
                raise ValueError(f"{slug}: choose a section of the story for {key}.")
    for profile in site["profiles"]:
        if profile.get("hidden") or not profile.get("url"):
            continue
        public_url(profile["url"])
        if not profile["label"].strip() or profile["icon"] not in NETWORKS:
            raise ValueError("Choose a profile icon and a visible name.")
        host = (urlsplit(profile["url"]).hostname or "").removeprefix("www.")
        if NETWORKS[profile["icon"]] and host not in NETWORKS[profile["icon"]]:
            raise ValueError(f"{profile['label']}: use an address on {NETWORKS[profile['icon']][0]} or choose the Link icon.")


# Profile icons and the hosts each may point to. "link" accepts any public site.
NETWORKS = {"git": ("github.com",), "linked": ("linkedin.com",), "x": ("x.com", "twitter.com"),
            "scholar": ("scholar.google.com",), "huggingface": ("huggingface.co",), "link": ()}
# A dated entry counts as Latest on Home for this many days. The page hides it
# afterwards in the browser, so builds stay identical from day to day.
RECENT_DAYS = 90


def destination(p, field=None):
    if p.get("direct"):
        return escape(p["link"])
    suffix = "#" + p[field] if field and p.get(field) else ""
    return p["slug"] + ".html" + suffix


def timestamp(value):
    day = date.fromisoformat(value)
    return f'<time datetime="{value}">{day:%b} {day.day}, {day.year}</time>'


def build(site, uploads=None):
    files = {name: read_bytes(SRC / name) for name in BASE}
    check_content(site)
    # Metadata, unused labels and raw prose also enter public Git history.
    validate({"public content": json.dumps(site, ensure_ascii=False).encode()}, site["email"])
    projects = site["projects"]
    listed = [p for p in projects if p.get("listed", True)]
    stories = [p for p in projects if not p.get("direct")]
    pages = {p["slug"]: p for p in site["pages"]}
    posts = sorted((p for p in pages.values() if p["kind"] == "post"),
                   key=lambda post: post["published"], reverse=True)
    if any(p["slug"] == "teamsim" for p in stories):
        files.update({name: read_bytes(SRC / name) for name in REPLAY})

    for key in ("name", "intro", "about", "location", "tagline", "description"):
        if not site[key].strip():
            raise ValueError(f"Fill in {key}.")
    if site["email"] != "khanh03@uw.edu":
        raise ValueError("Only the public UW address is allowed.")
    public_url(site["github"])
    if site["palette"] not in ("iris", "tide", "berry"):
        raise ValueError("Choose iris, tide or berry.")
    if site["timezone"] and not re.fullmatch(r"UTC|[A-Za-z_]+(?:/[\w+-]+){1,2}", site["timezone"]):
        raise ValueError("Use a time zone such as America/Los_Angeles or leave it blank.")
    for key, value in site["labels"].items():
        if not value.strip():
            raise ValueError(f"Fill in the '{key}' label.")
    refs = {}
    for key, pin in site["evidence"].items():
        if not re.fullmatch("[a-z0-9-]+", key) or not re.fullmatch(r"[\w.-]+/[0-9a-f]{40}", pin):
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

    shared["contact"] = f'<p>{shared["contact"]}</p>' if site["contact"].strip() else ""
    # Logos only; the label stays as the link's accessible name and tooltip.
    profiles = [f'<a class="profile" href="{escape(p["url"])}" aria-label="{escape(p["label"])}" '
                f'title="{escape(p["label"])}">{icon(p["icon"])}</a>'
                for p in site["profiles"] if p.get("url") and not p.get("hidden")]
    shared["social"] = "".join(profiles)
    shared["heroSocial"] = "".join(profiles[:2])

    def render(template, **values):
        return Template(read(SRC / template)).substitute({**shared, **values})

    def page(slug, title, desc, content):
        home = slug == "index"
        base = "" if home else "./"
        about_link = "about.html" if "about" in pages else base + "#about"
        nav = f'<a href="{about_link}">{shared["aboutNav"]}</a>'
        if posts:
            links = f'<a href="writing.html">{shared["writingNav"]}</a>' + nav
            nav = (f'<span class="sections">{links}</span><details class="menu">'
                   f'<summary>{shared["menu"]}</summary><div>{links}</div></details>')
        html = render("layout.html", nav=nav, title=escape(title), desc=escape(desc), content=content,
                      url=ORIGIN + ("" if home else slug + ".html"),
                      kind="home" if home else "story", base=base)
        files[slug + ".html"] = html.encode()

    def image(name, alt, style):
        if not MEDIA.fullmatch(name):
            raise ValueError("Use the editor to add images.")
        path = CONTENT / "media" / name
        if path.resolve() != path:
            raise ValueError("Linked media paths are not allowed.")
        data = uploads[name] if uploads and name in uploads else path.read_bytes()
        files["assets/" + name] = photo(data)
        width, height = [int.from_bytes(data[i:i+2], "little") for i in (26, 28)]
        lazy = 'loading="lazy" fetchpriority="low"' if style == "portrait" else ""
        return f'<img class="{style}" {lazy} width="{width}" height="{height}" src="assets/{name}" alt="{escape(alt)}">'

    portrait = '<div class="study" aria-hidden="true"><i></i><i></i><i></i></div>'
    if site.get("portrait"):
        portrait = image(site["portrait"], site.get("portraitAlt") or site["name"], "portrait")
    def meta(item):
        if item.get("kind") in ("about", "philosophy") and not (item.get("published") or item.get("updated")):
            return ""
        parts = [shared["name"]]
        for key in ("published", "updated"):
            if item.get(key):
                parts.append(shared[key] + " " + timestamp(item[key]))
        if item.get("repo"):
            parts.append(f'<a href="{escape(item["repo"])}">{shared["git"]} {shared["repoLabel"]}</a>')
        return '<div class="byline">' + "".join(f"<span>{v}</span>" for v in parts) + "</div>"

    def related(items, label):
        if not items:
            return ""
        links = "".join(f'<a href="{destination(item)}">{escape(item["title"])}</a>' for item in items)
        return f'<div class="related"><strong>{label}</strong>{links}</div>'

    cards, notes, latest = [], [], []
    featured = next((p for p in listed if p["slug"] == site["featured"]), None)
    primary, target, intro = shared["workTitle"], "#work", shared["intro"]
    if featured:
        primary = escape(featured.get("action") or featured["title"])
        intro = escape(featured.get("featureIntro") or site["intro"])
        target = destination(featured, "featureAnchor")
    for p in projects:
        slug, title = p["slug"], escape(p["title"])
        if p.get("cover"):
            cover = image(p["cover"], p.get("alt", ""), "cover")
        elif p.get("art") in ("teamsim", "harness", "casefile"):
            cover = f'<span class="cover {p["art"]}" aria-hidden="true"></span>'
        else:
            cover = ""
        if p in listed:
            cue = ""
            if p.get("direct"):
                host = urlsplit(p["link"]).hostname
                label = "GitHub" if host == "github.com" else escape(host)
                cue = f'<span class="source">{label} {icon("out")}</span>'
            thumb = cover.replace("<img ", '<img loading="lazy" fetchpriority="low" ')
            cards.append(f"""<div class="entry">
  <a class="project" href="{destination(p)}">
    <h3>{title}{cue}</h3>
    <p>{escape(p["summary"])}</p>
    {thumb}
  </a>
</div>""")
            if p.get("note"):
                notes.append(f'<p>{inline(p["note"], refs, p["title"])}</p>')
            if p.get("noteLabel"):
                notes.append(f'<a class="text-link" href="{destination(p, "anchor")}">{escape(p["noteLabel"])}</a>')
            if p.get("change"):
                latest.append((p["updated"], destination(p, "changeAnchor"), title, escape(p["change"])))
        if p.get("direct"):
            continue
        body = story(p, refs) or f'<p class="lede">{escape(p["summary"])}</p>'
        for field in ("featureAnchor", "changeAnchor", "anchor"):
            if p.get(field) and f'id="{p[field]}"' not in body:
                raise ValueError(f"{slug}: missing #{p[field]} for {field}.")
        if p.get("link") and p["link"] != p.get("repo"):
            label = escape(p.get("linkLabel") or site["labels"]["open"])
            body += f'<p><a class="text-link" href="{escape(p["link"])}">{label}</a></p>'
        body += related([post for post in posts if slug in post.get("related", [])], shared["writingNav"])
        next_link = ""
        if len(stories) > 1:
            following = stories[(stories.index(p)+1) % len(stories)]
            next_link = (f'<div class="next"><a href="{destination(following)}">{shared["next"]} '
                         f'<strong>{escape(following["title"])}</strong></a></div>')
        role = f'<p class="role">{escape(p["role"])}</p>' if p.get("role") else ""
        page(slug, p["title"] + " — " + site["name"], p["summary"],
             render("story.html", projectTitle=title, body=body, cover=cover, nextLink=next_link,
                    byline=meta(p), role=role))

    def prose(item):
        cover = image(item["cover"], item.get("alt", ""), "cover") if item.get("cover") else ""
        links = related([p for p in projects if p["slug"] in item.get("related", [])], shared["related"])
        return cover + story(item, refs) + links

    def article(slug, title, summary, back, content):
        page(slug, title + " — " + site["name"], summary,
             f'<article class="wrap essay"><a class="text-link" href="{back[0]}">{back[1]}</a>'
             f'<h1>{escape(title)}</h1><div class="prose">{content}</div></article>')

    home_link = ("./#top", shared["name"])
    philosophy = pages.get("philosophy")
    if "about" in pages:
        about_page = pages["about"]
        content = meta(about_page) + prose(about_page)
        notes.append(f'<a class="text-link" href="about.html">{shared["readAbout"]}</a>')
        if philosophy:
            title = escape(philosophy["title"])
            content += f'<h2 id="philosophy">{title}</h2>'
            if philosophy.get("standalone"):
                content += (f'<p>{escape(philosophy["summary"])}</p>'
                            f'<a class="text-link" href="philosophy.html">{shared["readPage"]}</a>')
                article("philosophy", philosophy["title"], philosophy["summary"],
                        ("about.html#philosophy", shared["aboutNav"]), meta(philosophy) + prose(philosophy))
            else:
                content += prose(philosophy)
        article("about", about_page["title"], about_page["summary"], home_link, content)

    if posts:
        archive = []
        for i, post in enumerate(posts):
            title, summary = escape(post["title"]), escape(post["summary"])
            archive.append(f'<a class="post" href="{destination(post)}">{timestamp(post["published"])}'
                           f'<h2>{title}</h2><p>{summary}</p></a>')
            latest.append((post.get("updated") or post["published"], destination(post), title, summary))
            extra = related(posts[i+1:i+2], shared["older"])
            article(post["slug"], post["title"], post["summary"], ("writing.html", shared["writingNav"]),
                    meta(post) + prose(post) + extra)
        if philosophy:
            href = "philosophy.html" if philosophy.get("standalone") else "about.html#philosophy"
            archive.append(f'<a class="post" href="{href}"><h2>{escape(philosophy["title"])}</h2>'
                           f'<p>{escape(philosophy["summary"])}</p></a>')
        article("writing", site["labels"]["writingNav"], posts[0]["title"] + " — " + site["name"],
                home_link, "".join(archive))

    news = ""
    if latest:
        when, href, title, summary = max(latest, key=lambda row: row[0])
        news = (f'<aside class="latest" hidden data-until="{date.fromisoformat(when).toordinal() + RECENT_DAYS}">'
                f'<span>{shared["latest"]} · {timestamp(when)}</span>'
                f'<a href="{href}"><strong>{title}</strong> {summary}</a></aside>')
    about = "".join(f"<p>{inline(s, refs)}</p>" for s in re.split(r"\n\s*\n", site["about"].strip()))
    clock = f'<span id="clock" data-zone="{shared["timezone"]}"></span>'
    page("index", site["name"] + " — " + site["tagline"], site["description"],
         render("index.html", displayName=re.sub(r"(\([^()]+\))", r"<span>\1</span>", shared["name"]),
                clock=clock if site["timezone"] else "", portrait=portrait, about=about,
                notes="\n".join(notes), cards="\n".join(cards), news=news, intro=intro,
                primary=f'<a class="primary" href="{target}">{primary}</a>'))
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
                raise ValueError(f"{self.name}: two sections use #{attrs['id']}. Rename one {{#{attrs['id']}}} anchor.")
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
        slug = name.removesuffix(".html")
        if slug in GUIDE:
            required = {v for v in GUIDE[slug] if v}
            if slug != "teamsim":
                required.add("results")
            if missing := required - page.ids:
                raise ValueError(f"{slug}: preserve these shared sections: {', '.join(sorted(missing))}.")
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
