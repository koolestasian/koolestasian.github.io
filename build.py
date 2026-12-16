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

from writing import POST_IMAGE, VENDOR, render_body, responsive_images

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
# Share cards: 1200x630 JPEGs that Studio renders from the site's artwork.
CARD = re.compile(r"[0-9a-f]{20}\.card\.jpg")
CARD_SIZE = (1200, 630)
CARD_VERSION = 2
# Search, sharing and AI-assistant settings. Every key is optional; blank turns a feature off.
SEO = dict(domain="", title="", description="", role="", school="", topics="", google="", bing="",
           indexnow="", analytics="", analyticsId="", card="", cardKey="", cardAlt="")
# Crawlers named in robots.txt. All are allowed; naming them makes the choice explicit.
# Tokens from each provider's crawler documentation, checked 2026-12-14.
CRAWLERS = [
    ("Search engines", ["Googlebot", "bingbot", "Applebot", "DuckDuckBot"]),
    ("AI search indexes", ["OAI-SearchBot", "Claude-SearchBot", "PerplexityBot", "DuckAssistBot",
                           "meta-webindexer", "Amzn-SearchBot", "MistralAI-Index"]),
    ("Fetches a person asks an assistant to make", ["ChatGPT-User", "Claude-User", "Perplexity-User",
                                                    "Meta-ExternalFetcher", "Amzn-User", "MistralAI-User"]),
    ("AI training", ["GPTBot", "ClaudeBot", "Google-Extended", "Applebot-Extended", "Meta-ExternalAgent",
                     "CCBot", "Amazonbot", "MistralAI-Training"]),
]
# Privacy-friendly analytics, off until a provider and site code are set in Studio.
ANALYTICS = {
    "goatcounter": (r"[a-z0-9][a-z0-9-]{1,49}", "https://gc.zgo.at/count.js",
                    '<script data-goatcounter="https://{id}.goatcounter.com/count" async src="https://gc.zgo.at/count.js"></script>'),
    "cloudflare": (r"[0-9a-f]{32}", "https://static.cloudflareinsights.com/beacon.min.js",
                   '<script defer src="https://static.cloudflareinsights.com/beacon.min.js" data-cf-beacon=\'{{"token": "{id}"}}\'></script>'),
}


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
                    readPage="Read the full page", allPosts="All", categories="Categories")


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
    site.setdefault("categories", [])
    site.setdefault("profiles", [
        {"icon": icon, "label": site["labels"].get(key + "Label", key), "url": site.get(key, "")}
        for icon, key in (("git", "github"), ("linked", "linkedin")) if site.get(key)
    ])
    for key, label in EXTRA_LABELS.items():
        site["labels"].setdefault(key, label)
    seo = site.setdefault("seo", {})
    for key, value in SEO.items():
        seo.setdefault(key, value)
    return site


def settings(site):
    """Search and sharing settings with defaults, also for undo snapshots saved before they existed."""
    return {**SEO, **site.get("seo", {})}


def site_origin(site):
    domain = settings(site)["domain"].strip().lower()
    if not domain:
        return ORIGIN
    if (not re.fullmatch(r"(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}", domain)
            or domain.endswith((".local", ".localhost", ".github.io"))):
        raise ValueError("Custom domain: enter a name such as example.com, without https:// or a path.")
    return f"https://{domain}/"


def card_image(data):
    """Accept only a baseline 1200x630 JPEG with no metadata segments (EXIF, XMP, ICC or comments)."""
    size, i = None, 2
    if data[:2] != b"\xff\xd8" or data[-2:] != b"\xff\xd9" or not 2_000 < len(data) < 1_500_000:
        raise ValueError("Make the share card again in Studio. Expected a 1200x630 JPEG.")
    while i + 4 <= len(data):
        marker, length = data[i:i+2], int.from_bytes(data[i+2:i+4], "big")
        if marker[0] != 0xFF or length < 2:
            break
        if marker[1] == 0xC0:
            size = (int.from_bytes(data[i+7:i+9], "big"), int.from_bytes(data[i+5:i+7], "big"))
        elif marker[1] == 0xDA:
            if size == CARD_SIZE:
                return data
            break
        elif marker[1] == 0xE0 and data[i+4:i+9] != b"JFIF\0" or marker[1] not in (0xC4, 0xDB, 0xDD, 0xE0):
            break
        i += 2 + length
    raise ValueError("Make the share card again in Studio. Expected a metadata-free 1200x630 JPEG.")


def card_key(site, item=None):
    """Fingerprint of what an automatic card shows. Studio computes the same value to know when to redraw."""
    seo = settings(site)
    if item is None:
        inputs = ["site", site["name"], seo["role"] or site["description"], "scene"]
    else:
        art = "cover" if item.get("cover") else item.get("art") or "scene"
        inputs = [item.get("kind") or "project", item["title"], item["summary"], art]
    inputs += [urlsplit(site_origin(site)).hostname, site["palette"], CARD_VERSION]
    text = json.dumps(inputs, ensure_ascii=False, separators=(",", ":"))
    return hashlib.sha256(text.encode()).hexdigest()[:16]


def names(full):
    """'Khanh (Kevin) Pham' is also known as 'Khanh Pham' and 'Kevin Pham'."""
    match = re.fullmatch(r"\s*(\S+)\s+\(([^()]+)\)\s+(.+?)\s*", full)
    return [f"{match[1]} {match[3]}", f"{match[2]} {match[3]}"] if match else []


def markdown(text, refs):
    """Story text is already close to Markdown. Expand evidence shortcuts and drop section IDs."""
    def link(m):
        label, target = m.groups()
        if target.startswith("$"):
            key, _, rest = target[1:].partition("/")
            target = refs[key] + "/" + rest
        return f"[{label}]({target})"
    text = re.sub(r"\[([^\]]+)\]\(([^)]+)\)", link, text)
    return re.sub(r"(?m)^(## )?\{#[\w-]+\} ", r"\1", text)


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
    slug = project["slug"]
    used = []

    def custom_block(key):
        used.append(key)
        if slug == "teamsim" and key == "statement":
            event = json.loads(read(SRC / "budget.json"))["events"]["plant.offsite-budget.d"]
            return f"<blockquote>{escape(event)}</blockquote>"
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
        return Template(read(path)).substitute({**refs, **labels})

    old_headings = (x for x in GUIDE.get(slug, ()) if x not in (None, "exchange", "reproduce"))
    blocks = [render_body(project, refs, custom_block, old_headings)]
    if slug == "teamsim":
        for key in ("statement", "exchange", "grader", "reproduce"):
            if used.count(key) != 1:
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
    # Blog categories: the owner's own list. The ID stays fixed so links to a filter keep working.
    categories, names = set(), set()
    for category in site.get("categories", []):
        cid, name = category.get("id", ""), category.get("name", "").strip()
        if not re.fullmatch("[a-z0-9]+(-[a-z0-9]+)*", cid) or len(cid) > 40:
            raise ValueError("Add categories in Studio so each one gets a valid ID.")
        if not name or len(name) > 40:
            raise ValueError("Give each category a name of up to 40 characters.")
        if cid in categories or name.casefold() in names:
            raise ValueError(f"Category '{name}' is listed twice. Give each category its own name.")
        categories.add(cid)
        names.add(name.casefold())
    for page in site["pages"]:
        if page.get("category") and (page["kind"] != "post" or page["category"] not in categories):
            raise ValueError(f"{page['slug']}: choose one of your categories or none.")
    for page in site["pages"]:
        if page["kind"] == "philosophy" and not page.get("standalone") and "about" not in used:
            raise ValueError("Include the About page before adding a Philosophy section, or give it a separate page.")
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
            "scholar": ("scholar.google.com",), "huggingface": ("huggingface.co",), "league": ("op.gg",), "link": ()}
# A dated entry counts as Latest on Home for this many days. The page hides it
# afterwards in the browser, so builds stay identical from day to day.
RECENT_DAYS = 90


def destination(p, field=None):
    if p.get("direct"):
        return escape(p["link"])
    suffix = "#" + p[field] if field and p.get(field) else ""
    return p["slug"] + ".html" + suffix


def dated(item):
    """Schema.org dates for an item, when it has them."""
    result = {}
    if item.get("published"):
        result["datePublished"] = item["published"]
    if item.get("updated") or item.get("published"):
        result["dateModified"] = item.get("updated") or item["published"]
    return result


def timestamp(value):
    day = date.fromisoformat(value)
    return f'<time datetime="{value}">{day:%b} {day.day}, {day.year}</time>'


def build(site, uploads=None, *, draft_images=None, preview=False):
    files = {name: read_bytes(SRC / name) for name in BASE}
    check_content(site)
    # Metadata, unused labels and raw prose also enter public Git history.
    validate({"public content": json.dumps(site, ensure_ascii=False).encode()}, site["email"])
    projects = site["projects"]
    listed = [p for p in projects if p.get("listed", True)]
    stories = [p for p in projects if not p.get("direct")]
    pages = {p["slug"]: p for p in site["pages"]}
    philosophy = pages.get("philosophy")
    standalone = philosophy and philosophy.get("standalone")
    # Home's About section can be switched off once the About page carries the bio.
    home_about = site.get("aboutOnHome", True)
    if not isinstance(home_about, bool):
        raise ValueError("aboutOnHome must be true or false.")
    posts = sorted((p for p in pages.values() if p["kind"] == "post"),
                   key=lambda post: post["published"], reverse=True)
    # Category name by ID, in the owner's order. Only categories a public post uses appear on the site.
    topics = {c["id"]: c["name"].strip() for c in site.get("categories", [])}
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

    seo, origin = settings(site), site_origin(site)
    for key, pattern, problem in (("google", r"[\w-]{10,100}", "Google Search Console token"),
                                  ("bing", r"[0-9A-Fa-f]{32}", "Bing Webmaster token"),
                                  ("indexnow", r"[A-Za-z0-9-]{8,128}", "IndexNow key")):
        if seo[key] and not re.fullmatch(pattern, seo[key]):
            raise ValueError(f"Check the {problem}. Paste only the code, not the whole tag.")
    if seo["analytics"]:
        if seo["analytics"] not in ANALYTICS:
            raise ValueError("Choose GoatCounter, Cloudflare or no analytics.")
        if not re.fullmatch(ANALYTICS[seo["analytics"]][0], seo["analyticsId"]):
            raise ValueError("Analytics: paste the site code your analytics service shows.")
    for key, limit in (("title", 90), ("description", 300), ("role", 160)):
        if len(seo[key]) > limit:
            raise ValueError(f"Shorten the search {key} to {limit} characters.")
    for item in projects + site["pages"]:
        if len(item.get("seoTitle", "")) > 90 or len(item.get("seoDescription", "")) > 300:
            raise ValueError(f"{item['slug']}: shorten the search title or description.")
    plain_name = site["name"]
    person_ref = {"@type": "Person", "@id": origin + "#person", "name": plain_name, "url": origin,
                  "description": seo["role"] or site["description"]}
    public_profiles = [p["url"] for p in site["profiles"] if p.get("url") and not p.get("hidden")]
    x_handle = next((urlsplit(u).path.strip("/") for u in public_profiles
                     if urlsplit(u).hostname in ("x.com", "twitter.com") and urlsplit(u).path.strip("/")), "")
    listing = []  # (url, lastmod) for the sitemap, in page order

    def card(name, owner):
        if not CARD.fullmatch(name):
            raise ValueError(f"{owner}: make the share card again in Studio.")
        path = CONTENT / "media" / name
        if path.resolve() != path:
            raise ValueError("Linked media paths are not allowed.")
        data = uploads[name] if uploads and name in uploads else read_bytes(path)
        files["assets/" + name] = card_image(data)
        return origin + "assets/" + name

    default_card = card(seo["card"], "Site") if seo["card"] else ""

    def page(slug, title, desc, content, item=None, schema=None):
        home = slug == "index"
        base = "" if home else "./"
        about_link = "about.html" if "about" in pages else base + "#about" if home_about else ""
        nav = f'<a href="{about_link}">{shared["aboutNav"]}</a>' if about_link else ""
        if posts or standalone:
            links = f'<a href="writing.html">{shared["writingNav"]}</a>' if posts else ""
            if standalone:
                links += f'<a href="philosophy.html">{escape(philosophy["title"])}</a>'
            links += nav
            nav = (f'<span class="sections">{links}</span><details class="menu">'
                   f'<summary>{shared["menu"]}</summary><div>{links}</div></details>')
        item = item or {}
        title, desc = item.get("seoTitle") or title, item.get("seoDescription") or desc
        url = origin + ("" if home else slug + ".html")
        post = item.get("kind") == "post"
        image = card(item["card"], slug) if item.get("card") else default_card
        alt = item.get("cardAlt") or (seo["cardAlt"] if image == default_card else "") or (
            f"{item['title']} · {plain_name}" if item else plain_name)
        tags = [("og:site_name", plain_name), ("og:type", "article" if post else "website"),
                ("og:url", url), ("og:title", title), ("og:description", desc)]
        if image:
            tags += [("og:image", image), ("og:image:type", "image/jpeg"), ("og:image:width", "1200"),
                     ("og:image:height", "630"), ("og:image:alt", alt)]
        else:  # Content from before share cards existed.
            tags += [("og:image", origin + "assets/seattle.webp"), ("og:image:alt", site["labels"]["shareAlt"])]
        if post:
            tags.append(("article:published_time", item["published"]))
            if item.get("updated"):
                tags.append(("article:modified_time", item["updated"]))
        meta = [f'<meta property="{k}" content="{escape(v)}">' for k, v in tags]
        meta.append('<meta name="twitter:card" content="summary_large_image">')
        if 'class="katex"' in content:
            if "katex/katex.css" not in files:
                files["katex/katex.css"] = read_bytes(VENDOR / "katex/katex.css")
                for path in (VENDOR / "katex/fonts").glob("*.woff2"):
                    files["katex/fonts/" + path.name] = read_bytes(path)
            meta.append('<link rel="stylesheet" href="katex/katex.css">')
        if slug == "writing-pizza":
            for asset in ("pizza.css", "pizza.js", "pizza.py.txt", "assets/pizza.svg"):
                files[asset] = read_bytes(SRC / asset)
            meta.extend(['<link rel="stylesheet" href="pizza.css">', '<script defer src="pizza.js"></script>'])
        if image:
            meta.extend([f'<meta name="twitter:image" content="{escape(image)}">',
                         f'<meta name="twitter:image:alt" content="{escape(alt)}">'])
        if x_handle:
            meta.append(f'<meta name="twitter:creator" content="@{escape(x_handle)}">')
        if home:
            if seo["google"]:
                meta.append(f'<meta name="google-site-verification" content="{escape(seo["google"])}">')
            if seo["bing"]:
                meta.append(f'<meta name="msvalidate.01" content="{escape(seo["bing"])}">')
        if posts:
            meta.append(f'<link rel="alternate" type="application/atom+xml" title="{escape(plain_name)} · '
                        f'{shared["writingNav"]}" href="{origin}feed.xml">')
        graph = schema or {"@type": "WebPage"}
        graph = {"@context": "https://schema.org", **graph, "@id": url, "url": url,
                 "name": title, "description": desc, "inLanguage": "en",
                 "isPartOf": {"@type": "WebSite", "@id": origin + "#website", "url": origin, "name": plain_name}}
        if image:
            graph["image"] = image
        data = json.dumps(graph, ensure_ascii=False, indent=1).replace("<", "\\u003c")
        meta.append(f'<script type="application/ld+json">\n{data}\n</script>')
        if seo["analytics"]:
            meta.append(ANALYTICS[seo["analytics"]][2].format(id=seo["analyticsId"]))
        html = render("layout.html", nav=nav, title=escape(title), desc=escape(desc), content=content,
                      url=url, meta="\n".join("  " + line for line in meta),
                      kind="home" if home else "story", base=base)
        files[slug + ".html"] = html.encode()
        listing.append((url, item.get("updated") or item.get("published") or ""))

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
        if item.get("category"):
            parts.append(f'<a href="writing.html#topic-{item["category"]}">{escape(topics[item["category"]])}</a>')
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
            if (p.get("note") or p.get("noteLabel")) and not home_about:
                raise ValueError(f"{p['title']} has a note for the About section on Home, which is hidden. "
                                 "Show the section again or clear the note.")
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
        about = {"@type": "CreativeWork", "name": p["title"], "description": p["summary"]}
        if p.get("repo"):
            about.update({"@type": "SoftwareSourceCode", "codeRepository": p["repo"]})
        page(slug, p["title"] + " — " + site["name"], p["summary"],
             render("story.html", projectTitle=title, body=body, cover=cover, nextLink=next_link,
                    byline=meta(p), role=role),
             p, {"@type": "WebPage", "author": person_ref, "about": about, **dated(p)})

    def prose(item):
        cover = image(item["cover"], item.get("alt", ""), "cover") if item.get("cover") else ""
        links = related([p for p in projects if p["slug"] in item.get("related", [])], shared["related"])
        body = story(item, refs)
        if not preview and re.search(r'<img\b[^>]*\balt="\s*Describe the image\s*"', body, re.I):
            raise ValueError(f"{item['slug']}: replace “Describe the image” in each image or use [] for decoration.")
        if "assets/posts/" in body:
            for tag, url in Targets(item["slug"], body).links:
                match = POST_IMAGE.fullmatch(url)
                if not match or tag != "img":
                    continue
                if match[1] != item["slug"]:
                    raise ValueError("Insert the image under this post's URL name.")
                if url in files:
                    continue
                path = CONTENT / "media" / url.removeprefix("assets/")
                if not path.exists() and draft_images:
                    path = draft_images / match[2]
                if not path.exists():
                    raise ValueError(f"Missing image {match[2]}. Drop it into the post again.")
                data = read_bytes(path)
                if not match[2].startswith(hashlib.sha256(data).hexdigest()[:20]):
                    raise ValueError(f"Image {match[2]} changed. Insert it again.")
                files[url] = data
            body = responsive_images(body, files)
        return cover + body + links

    def article(slug, title, summary, content, item=None, schema=None, *, back=None):
        back_link = f'<a class="text-link" href="{back[0]}">{back[1]}</a>' if back else ""
        page(slug, title + " — " + site["name"], summary,
             f'<article class="wrap essay">{back_link}'
             f'<h1>{escape(title)}</h1><div class="prose">{content}</div></article>', item, schema)

    if standalone:
        article("philosophy", philosophy["title"], philosophy["summary"],
                meta(philosophy) + prose(philosophy), philosophy,
                {"@type": "WebPage", "author": person_ref, **dated(philosophy)})
    if "about" in pages:
        about_page = pages["about"]
        content = meta(about_page) + prose(about_page)
        notes.append(f'<a class="text-link" href="about.html">{shared["readAbout"]}</a>')
        if philosophy and not standalone:
            content += f'<h2 id="philosophy">{escape(philosophy["title"])}</h2>' + prose(philosophy)
        article("about", about_page["title"], about_page["summary"], content,
                about_page, {"@type": "AboutPage", "mainEntity": person_ref, **dated(about_page)})

    bodies = {}
    if posts:
        archive = []
        for i, post in enumerate(posts):
            title, summary = escape(post["title"]), escape(post["summary"])
            cid = post.get("category", "")
            tag, data = "", ""
            if cid:
                tag, data = f' · <span class="topic">{escape(topics[cid])}</span>', f' data-topic="{cid}"'
            archive.append(f'<a class="post" href="{destination(post)}"{data}>'
                           f'<span class="when">{timestamp(post["published"])}{tag}</span>'
                           f'<h2>{title}</h2><p>{summary}</p></a>')
            latest.append((post.get("updated") or post["published"], destination(post), title, summary))
            extra = related(posts[i+1:i+2], shared["older"])
            bodies[post["slug"]] = prose(post)
            content = bodies[post["slug"]]
            if post["slug"] == "writing-pizza":
                widget = read(SRC / "writing-pizza-lab.html").strip()
                if content.count(widget) != 1:
                    raise ValueError("Keep one {{lab}} block between blank lines in the pizza post.")
                bodies[post["slug"]] = content.replace(widget,
                    f'<p><a href="{origin}writing-pizza.html">Try the attendance simulator</a></p>')
            actions = ('<div class="post-actions"><button hidden type="button" data-copy-post>Copy link</button>'
                       '<a href="feed.xml">Follow via Atom</a><span role="status"></span></div>')
            section = {"articleSection": topics[cid]} if cid else {}
            article(post["slug"], post["title"], post["summary"],
                    meta(post) + content + actions + extra, post,
                    {"@type": "BlogPosting", "headline": post["title"][:110], "author": person_ref,
                     "mainEntityOfPage": origin + post["slug"] + ".html", **section, **dated(post)},
                    back=("writing.html", shared["writingNav"]))
        # Filters for categories in use, in the owner's order. site.js hides the other posts;
        # without scripts every post stays listed with its category.
        used = [cid for cid in topics if any(post.get("category") == cid for post in posts)]
        filters = ""
        if used:
            links = [f'<a href="writing.html" data-topic="" aria-current="true">{shared["allPosts"]} '
                     f'<span>{len(posts)}</span></a>']
            # The anchor sits on the count, so arriving from a post does not draw a focus ring.
            links += [f'<a href="#topic-{cid}" data-topic="{cid}">{escape(topics[cid])} '
                      f'<span id="topic-{cid}">{sum(post.get("category") == cid for post in posts)}</span></a>'
                      for cid in used]
            filters = f'<nav class="topics" aria-label="{shared["categories"]}">{"".join(links)}</nav>'
        article("writing", site["labels"]["writingNav"], posts[0]["title"] + " — " + site["name"],
                filters + "".join(archive), None,
                {"@type": "CollectionPage", "author": person_ref, "hasPart": [
                    {"@type": "BlogPosting", "headline": post["title"][:110], "url": origin + post["slug"] + ".html",
                     "datePublished": post["published"]} for post in posts]})

    news = ""
    if latest:
        when, href, title, _ = max(latest, key=lambda row: row[0])
        # Under the hero actions, where visitors see it before scrolling. Styled like the location line.
        news = (f'<aside class="latest" hidden data-until="{date.fromisoformat(when).toordinal() + RECENT_DAYS}">'
                f'<span>{shared["latest"]} · {timestamp(when)}</span><a href="{href}">{title}</a></aside>')
    about = "".join(f"<p>{inline(s, refs)}</p>" for s in re.split(r"\n\s*\n", site["about"].strip()))
    clock = f'<span id="clock" data-zone="{shared["timezone"]}"></span>'
    person = {**person_ref, "alternateName": names(plain_name), "email": "mailto:" + site["email"],
              "sameAs": public_profiles,
              "homeLocation": {"@type": "Place", "name": site["location"]}}
    if seo["school"]:
        person["affiliation"] = {"@type": "CollegeOrUniversity", "name": seo["school"]}
    if topics := [t.strip() for t in seo["topics"].split(",") if t.strip()]:
        person["knowsAbout"] = topics
    if site.get("portrait"):
        person["image"] = origin + "assets/" + site["portrait"]
    page("index", seo["title"] or site["name"] + " — " + site["tagline"], seo["description"] or site["description"],
         render("index.html", displayName=re.sub(r"(\([^()]+\))", r"<span>\1</span>", shared["name"]),
                clock=clock if site["timezone"] else "", cards="\n".join(cards), news=news, intro=intro,
                aboutSection=render("home-about.html", portrait=portrait, about=about,
                                    notes="\n".join(notes)).rstrip() if home_about else "",
                primary=f'<a class="primary" href="{target}">{primary}</a>'),
         None, {"@type": "ProfilePage", "mainEntity": person})
    files.update(discovery(site, seo, origin, listing, refs, posts, bodies))
    fingerprint(files)
    validate(files, site["email"], origin)
    return files


def discovery(site, seo, origin, listing, refs, posts, bodies):
    """Files for crawlers, feed readers and AI assistants, generated from the same content as the pages."""
    out = {}
    listing = sorted(listing, key=lambda row: row[0] != origin)  # Home first, then page order.
    rows = "".join(f"  <url><loc>{escape(url)}</loc>" + (f"<lastmod>{day}</lastmod>" if day else "") + "</url>\n"
                   for url, day in listing)
    out["sitemap.xml"] = ('<?xml version="1.0" encoding="UTF-8"?>\n'
                          '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + rows + "</urlset>\n")
    robots = [f"# {site['name']}. Search engines and AI assistants may crawl, quote and link to this site.",
              "User-agent: *", "Allow: /", ""]
    for label, agents in CRAWLERS:
        robots += [f"# {label}"] + [f"User-agent: {agent}" for agent in agents] + ["Allow: /", ""]
    out["robots.txt"] = "\n".join(robots + [f"Sitemap: {origin}sitemap.xml"]) + "\n"

    # llms.txt (llmstxt.org): a plain summary with links to every public page. Drafts never reach `site`.
    lines = [f"# {site['name']}", "", f"> {seo['description'] or site['description']}", ""]
    if seo["role"]:
        lines += [seo["role"], ""]
    lines += [markdown(site["intro"].strip(), refs), ""]
    lines += [markdown(part.strip(), refs) + "\n" for part in re.split(r"\n\s*\n", site["about"].strip())]
    contact = [f"Email: [{site['email']}](mailto:{site['email']})"]
    contact += [f"[{p['label']}]({p['url']})" for p in site["profiles"] if p.get("url") and not p.get("hidden")]
    lines += [f"Based in {site['location']}. " + " · ".join(contact), ""]
    lines += ["## Projects", ""]
    for p in site["projects"]:
        if p.get("listed", True):
            url = p["link"] if p.get("direct") else origin + p["slug"] + ".html"
            kind = " (repository)" if p.get("direct") else ""
            lines.append(f"- [{p['title']}]({url}){kind}: {p.get('seoDescription') or p['summary']}")
    pages = {p["slug"]: p for p in site["pages"]}
    topics = {c["id"]: c["name"].strip() for c in site.get("categories", [])}
    if posts:
        lines += ["", "## Writing", ""]
        lines += [f"- [{post['title']}]({origin}{post['slug']}.html): {post.get('seoDescription') or post['summary']}"
                  f" ({', '.join(filter(None, [topics.get(post.get('category', ''), ''), post['published']]))})"
                  for post in posts]
        lines.append(f"- [Atom feed]({origin}feed.xml)")
    lines += ["", "## Pages", "", f"- [Home]({origin}): {seo['title'] or site['name']}"]
    if "about" in pages:
        lines.append(f"- [{pages['about']['title']}]({origin}about.html): {pages['about']['summary']}")
    if "philosophy" in pages and pages["philosophy"].get("standalone"):
        lines.append(f"- [{pages['philosophy']['title']}]({origin}philosophy.html): {pages['philosophy']['summary']}")
    lines.append(f"- [Sitemap]({origin}sitemap.xml)")
    out["llms.txt"] = "\n".join(lines).rstrip() + "\n"

    if posts:
        def stamp(day):
            return day + "T00:00:00Z"
        newest = max(post.get("updated") or post["published"] for post in posts)
        entries = "".join(
            f'  <entry>\n    <title>{escape(post["title"])}</title>\n'
            f'    <link href="{origin}{post["slug"]}.html"/>\n    <id>{origin}{post["slug"]}.html</id>\n'
            f'    <published>{stamp(post["published"])}</published>\n'
            f'    <updated>{stamp(post.get("updated") or post["published"])}</updated>\n'
            f'    <summary>{escape(post["summary"])}</summary>\n'
            + (f'    <category term="{post["category"]}" label="{escape(topics[post["category"]])}"/>\n'
               if post.get("category") else "") +
            f'    <content type="html" xml:base="{origin}">{escape(bodies[post["slug"]])}</content>\n  </entry>\n'
            for post in posts)
        out["feed.xml"] = (f'<?xml version="1.0" encoding="utf-8"?>\n<feed xmlns="http://www.w3.org/2005/Atom">\n'
                           f'  <title>{escape(site["name"])} · {escape(site["labels"]["writingNav"])}</title>\n'
                           f'  <link href="{origin}writing.html"/>\n  <link rel="self" href="{origin}feed.xml"/>\n'
                           f'  <id>{origin}writing.html</id>\n  <updated>{stamp(newest)}</updated>\n'
                           f'  <author><name>{escape(site["name"])}</name><uri>{origin}</uri></author>\n'
                           + entries + "</feed>\n")
    if seo["domain"]:
        out["CNAME"] = urlsplit(origin).hostname + "\n"
    if seo["indexnow"]:
        out[seo["indexnow"] + ".txt"] = seo["indexnow"] + "\n"
    return {name: text.encode() for name, text in out.items()}


def fingerprint(files):
    """Version stylesheet and script URLs so a deploy never pairs new pages with cached old code."""
    versions = {name: hashlib.sha256(files[name]).hexdigest()[:10]
                for name in ("main.css", "katex/katex.css", "site.js", "whistler.js", "replay.js", "pizza.css", "pizza.js") if name in files}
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
        if tag == "link" and attrs.get("rel") in ("canonical", "alternate"):
            return
        for key in ("href", "src"):
            if key in attrs:
                self.links.append((tag, attrs[key]))


def validate(files, email, origin=ORIGIN):
    pages = {}
    scripts = {source for _, source, _ in ANALYTICS.values()}
    for name, data in files.items():
        if name.endswith((".webp", ".woff2", ".jpg", ".png")):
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
            if tag == "a" and link == "mailto:" + email or tag == "script" and link in scripts:
                continue
            if tag == "a" and link.startswith("https://") and not link.startswith(origin):
                public_url(link)
                continue
            url = urlsplit(link.removeprefix(origin))
            target = url.path or ("index.html" if link.startswith(origin) else name)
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
