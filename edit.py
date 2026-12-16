"""Loopback-only editor. No repo browser or arbitrary path writes.
Its only Git operation is Publish: commit content/ alone and push main."""
import argparse
import base64
import copy
import hashlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import mimetypes
import os
import secrets
import socket
import subprocess
import sys
import threading
import time
from pathlib import Path
from urllib.parse import urlsplit
from urllib.request import Request, urlopen
import webbrowser

from html.parser import HTMLParser
import re
from writing import POST_IMAGE, VENDOR, clean_image

from build import (
    ROOT, CONTENT, GUIDE, MEDIA, ORIGIN, build, check_slug, load, photo, read, upgrade, write_output,
    CARD, card_image, site_origin,
)

LOCAL = ROOT / ".local"
DRAFT_IMAGES = LOCAL / "post-images"
ARCHIVE = LOCAL / "hidden.json"
PROFILES = LOCAL / "profiles.json"
EVIDENCE = CONTENT / "evidence.json"
UNDO = LOCAL / "undo.json"
SITE = CONTENT / "site.json"
TOKEN = secrets.token_hex(24)
STYLE_NONCE = secrets.token_hex(24)
LOCK = threading.Lock()
PREFIX = "data:image/webp;base64,"
JPEG = "data:image/jpeg;base64,"
JFIF = b"\xff\xe0\x00\x10JFIF\x00\x01\x01\x00\x00\x01\x00\x01\x00\x00"
# Artwork and font the share-card renderer in Studio draws with (same origin, so the canvas can export).
CARD_ART = {"art/" + name: ROOT / "src" / "assets" / name for name in ("seattle.webp", "work.webp", "dm-sans.woff2")}


def encode(value):
    return (json.dumps(value, indent=2, ensure_ascii=False) + "\n").encode()


def digest(data):
    return hashlib.sha256(data).hexdigest()


def checked(path):
    if path.resolve() != path or path.is_symlink():
        raise ValueError(f"Refusing a linked path: {path.name}")
    return path


def entries(site):
    yield from site["projects"]
    yield from site["pages"]


def pictures(site):
    yield site, "portrait"
    if "seo" in site:
        yield site["seo"], "card"
    for project in entries(site):
        yield project, "cover"
        if not project.get("direct"):
            yield project, "card"


def media(field):
    """Data URL prefix, validator, file pattern and suffix for an image field."""
    if field == "card":
        return JPEG, card_image, CARD, ".card.jpg"
    return PREFIX, photo, MEDIA, ".crop.webp"


def clean_card(value):
    if not value.startswith(JPEG):
        raise ValueError("Make the share card again.")
    data = base64.b64decode(value[len(JPEG):], validate=True)
    # Keep the image data only: Chrome may add a color profile, uploads may carry EXIF.
    parts, i = [b"\xff\xd8", JFIF], 2
    while i + 4 <= len(data) and data[i] == 0xFF:
        marker, length = data[i+1], int.from_bytes(data[i+2:i+4], "big")
        if marker == 0xDA:
            parts.append(data[i:])
            return JPEG + base64.b64encode(card_image(b"".join(parts))).decode()
        if marker in (0xC0, 0xC4, 0xDB, 0xDD):
            parts.append(data[i:i+2+length])
        elif not (0xE0 <= marker <= 0xEF or marker == 0xFE):
            break
        i += 2 + length
    raise ValueError("Make the share card again. Studio expects a baseline JPEG.")


def clean_crop(value):
    if not value.startswith(PREFIX):
        raise ValueError("Choose an image to crop.")
    data = base64.b64decode(value[len(PREFIX):], validate=True)
    # Chrome includes an sRGB profile on canvas exports. Keep only the pixels.
    offset = 12
    while offset + 8 <= len(data):
        size = int.from_bytes(data[offset+4:offset+8], "little")
        end = offset + 8 + size + size % 2
        if data[offset:offset+4] == b"VP8 ":
            chunk = b"WEBP" + data[offset:end]
            result = photo(b"RIFF" + len(chunk).to_bytes(4, "little") + chunk)
            return PREFIX + base64.b64encode(result).decode()
        offset = end
    raise ValueError("Please choose a JPEG, PNG or WebP and crop it again.")


def upload_image(payload):
    slug = payload["slug"]
    check_slug(slug)
    if not slug.startswith("writing-"):
        raise ValueError("Give the post a writing- URL name first.")
    raw = base64.b64decode(payload["data"], validate=True)
    data, extension = clean_image(raw, payload.get("svg"))
    name = digest(data)[:20] + "." + extension
    replace(DRAFT_IMAGES / name, data)
    return {"url": f"assets/posts/{slug}/{name}"}


def state():
    site = load()
    for obj, field in pictures(site):
        if name := obj.get(field):
            prefix, valid, pattern, _ = media(field)
            if not pattern.fullmatch(name):
                raise ValueError("Reimport image with the editor.")
            data = checked(CONTENT / "media" / name).read_bytes()
            obj[field] = prefix + base64.b64encode(valid(data)).decode()
    if PROFILES.exists():
        for index, profile in json.loads(read(PROFILES)):
            site["profiles"].insert(index, profile)
    hidden = json.loads(read(ARCHIVE)) if ARCHIVE.exists() else []
    return {"site": site, "hidden": hidden}


def prepare(model, *, preview=False):
    # Hidden records and original filenames never enter public content.
    site = copy.deepcopy(model["site"])
    profiles = site["profiles"]
    private = [[i, p] for i, p in enumerate(profiles) if p.get("hidden") or not p.get("url")]
    site["profiles"] = [p for p in profiles if not p.get("hidden") and p.get("url")]
    uploads = {}
    for p in entries(site):
        if p.get("direct"):  # Repository links have no page, so no share card.
            for key in ("card", "cardKey", "cardAlt"):
                p.pop(key, None)
    for obj, field in pictures(site):
        if value := obj.get(field):
            prefix, valid, _, suffix = media(field)
            if not value.startswith(prefix):
                raise ValueError("Choose an image to crop.")
            data = valid(base64.b64decode(value[len(prefix):], validate=True))
            obj[field] = digest(data)[:20] + suffix
            uploads[obj[field]] = data
    generated = build(site, uploads, draft_images=DRAFT_IMAGES, preview=preview)
    paths = {CONTENT / "media" / key: data for key, data in uploads.items()}
    for url, data in generated.items():
        if POST_IMAGE.fullmatch(url):
            paths[CONTENT / "media" / url.removeprefix("assets/")] = data
    used = {"writing"}
    for p in entries(site):
        if any(key in p for key in ("draftPin", "wasFeatured", "position", "locked", "references")):
            raise ValueError("Remove private draft fields before including the item.")
        used.add(p["slug"])
        story = p.pop("story").strip()
        if story:
            paths[CONTENT / (p["slug"] + ".story.txt")] = (story + "\n").encode()
    for p in model["hidden"]:
        slug = p["slug"]
        check_slug(slug)
        reserved = slug in ("about", "philosophy") or slug.startswith("writing-")
        if (not p.get("kind") and reserved) or (p.get("kind") == "post" and not slug.startswith("writing-")):
            raise ValueError("Reserve about, philosophy and writing- URLs for pages and posts.")
        if slug in used:
            raise ValueError(f"URL '{p['slug']}' is already in use. Check private drafts too.")
        used.add(p["slug"])
    if model["hidden"]:
        paths[ARCHIVE] = encode(model["hidden"])
    if private:
        paths[PROFILES] = encode(private)
    paths[EVIDENCE] = encode(site.pop("evidence"))
    paths[SITE] = encode(site)
    return paths, generated


def replace(path, data):
    checked(path)
    if data is None:
        path.unlink(missing_ok=True)
        return
    path.parent.mkdir(exist_ok=True, parents=True)
    temp = checked(path.with_suffix(".tmp-" + secrets.token_hex(6)))
    temp.write_bytes(data)
    temp.replace(path)


def revision(model):
    return digest(json.dumps(model, sort_keys=True, ensure_ascii=False).encode())


def history_for(model, rev):
    if not UNDO.exists():
        return []
    history = json.loads(read(UNDO))
    if not history or history[-1]["after"] == rev:
        return history
    # Before pages and profiles existed, the revision excluded the evidence
    # file and defaulted fields. Migrate only an exact match to the old model.
    raw = json.loads(read(SITE))
    if "pages" in raw or "profiles" in raw or PROFILES.exists():
        return []
    old = copy.deepcopy(model)
    old_site = old["site"]
    for key in ("pages", "profiles", "evidence"):
        old_site.pop(key)
    old_site["labels"] = raw["labels"]
    for record in reversed(history):
        if record["after"] != revision(old):
            return []
        record["after"] = rev
        before = record["before"]
        old = copy.deepcopy(before)
        upgrade(before["site"])["evidence"] = model["site"]["evidence"]
        rev = revision(before)
    return history


class Labels(HTMLParser):
    """Name each linkable section of a built story by its heading, summary or opening words."""
    def __init__(self, ids, html):
        super().__init__()
        self.ids, self.open, self.found = ids, [], {}
        self.feed(html)

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if attrs.get("id") in self.ids and "data-alias" not in attrs:
            self.open.append([attrs["id"], tag, 0, []])
        for item in self.open:
            item[2] += tag == item[1]

    def handle_endtag(self, tag):
        for item in list(self.open):
            item[2] -= tag == item[1]
            if not item[2]:
                self.open.remove(item)
                words = item[3][0] if item[1] in ("section", "details", "div") and item[3] else " ".join(item[3])
                self.found[item[0]] = words if len(words) <= 64 else words[:61].rsplit(" ", 1)[0] + "…"

    def handle_data(self, data):
        for item in self.open:
            if text := " ".join(data.split()):
                item[3].append(text)


def sections(files, site):
    """Stable section IDs per saved story, for pickers instead of typed URL fragments."""
    result = {}
    for p in site["projects"]:
        page = files.get(p["slug"] + ".html")
        if not page or p.get("direct"):
            continue
        ids = [m for m in re.findall(r"\{#([\w-]+)\}", p["story"])]
        ids += [i for i in GUIDE.get(p["slug"], ()) if i] + ["results"]
        labels = Labels(set(ids), page.decode()).found
        order = list(dict.fromkeys(i for i in re.findall(r' id="([\w-]+)"', page.decode()) if i in labels))
        result[p["slug"]] = [[i, labels[i]] for i in order]
    return result


def response(model, files):
    rev = revision(model)
    return {**model, "origin": site_origin(model["site"]), "defaultOrigin": ORIGIN, "revision": rev, "undo": bool(history_for(model, rev)),
            "sections": sections(files, model["site"])}


def cleaned(payload):
    model = {"site": payload["site"], "hidden": payload["hidden"]}
    for obj, field in pictures(model["site"]):
        if obj.get(field):
            obj[field] = clean_card(obj[field]) if field == "card" else clean_crop(obj[field])
    for draft in model["hidden"]:
        if draft.get("cover"):
            draft["cover"] = clean_crop(draft["cover"])
        if draft.get("card"):
            draft["card"] = clean_card(draft["card"])
    for item in entries(model["site"]):
        item["story"] = item.get("story", "").strip()
    return model


def private_preview(payload):
    # Build the selected draft and current edits only in RAM. Each refresh
    # revokes the previous URL. A save also revokes it, as does a restart.
    _, files = prepare(cleaned(payload), preview=True)
    prefix = "draft-" + secrets.token_urlsafe(24) + "/"
    visitor.snapshot = (prefix, time.monotonic() + 900, files)
    return {"prefix": "/" + prefix}


def change(action, payload):
    current = state()
    rev = revision(current)
    if payload["revision"] != rev:
        raise ValueError("Files changed since you opened this tab. Copy your edits, then reload.")
    history = history_for(current, rev)
    stale = UNDO.exists() and not history
    if action == "/undo":
        if not history:
            raise ValueError("No matching save to undo. Reload the editor.")
        model = history.pop()["before"]
    else:
        model = cleaned(payload)
        # An existing story may be unlisted, but switching it to a bare
        # repository link would silently drop a public URL.
        old_stories = {p["slug"] for p in current["site"]["projects"] if not p.get("direct")}
        old_stories.update(p["slug"] for p in current["hidden"]
                           if p.get("locked") and not p.get("kind") and not p.get("direct"))
        for p in model["site"]["projects"]:
            if p["slug"] in old_stories and p.get("direct"):
                raise ValueError("Keep this saved story URL. Unlist the project to remove it from Home.")
        if revision(model) != rev:
            history.append({"before": current, "after": revision(model)})

    new, files = prepare(model)
    old, _ = prepare(current)
    # Hiding a published post or deleting an image must also work on a fresh checkout.
    # Keep the bytes outside Git for draft previews and undo before removing public copies.
    for path in old.keys() - new.keys():
        if path.is_relative_to(CONTENT / "media" / "posts"):
            replace(DRAFT_IMAGES / path.name, old[path])
    # Only remove previously managed stories/crops. Refuse to overwrite unrelated files.
    previous = {}
    for path in set(old) | set(new) | {UNDO}:
        checked(path)
        previous[path] = path.read_bytes() if path.exists() else None
        if path not in old and path != UNDO and previous[path] not in (None, new[path]):
            raise ValueError(f"{path.name} already exists. Choose another URL.")
    new[UNDO] = encode(history[-10:]) if history else None
    if stale:
        # A code/content upgrade can invalidate Undo. Retain the old local
        # snapshots privately without applying them over unrelated changes.
        backup = LOCAL / ("undo-" + digest(previous[UNDO])[:16] + ".json")
        if not backup.exists():
            replace(backup, previous[UNDO])
    changed = []
    try:
        for path, data in previous.items():
            # A text file that differs only in line endings (e.g. saved by a Windows editor) is unchanged.
            same = data and path.suffix in (".json", ".txt") and data.replace(b"\r\n", b"\n") == new.get(path)
            if data != new.get(path) and not same:
                replace(path, new.get(path))
                changed.append(path)
        if revision(state()) != revision(model):
            raise ValueError("Could not verify saved files.")
        write_output(files)
    except Exception:
        for path in reversed(changed):
            replace(path, previous[path])
        raise
    return response(model, files), files


QUIET = {"creationflags": subprocess.CREATE_NO_WINDOW} if os.name == "nt" else {}
STUDIO = LOCAL / "studio.json"


def code_version():
    """Changes whenever the studio's own code does, so the desktop launcher restarts a stale studio."""
    files = [ROOT / "edit.py", ROOT / "build.py", ROOT / "writing.py", VENDOR / "typeset.js",
             *sorted((ROOT / "editor").glob("*.*"))]
    return digest(b"".join(path.read_bytes() for path in files))[:16]


def console_python():
    # pythonw has no console. Child scripts run under python.exe in a hidden console instead.
    exe = Path(sys.executable)
    plain = exe.with_name("python.exe")
    return str(plain) if exe.name.lower() == "pythonw.exe" and plain.exists() else sys.executable


BRANCH = "main"
ACTIONS = "https://github.com/koolestasian/koolestasian.github.io/actions/workflows/pages.yml"


def git(*args, timeout=60, check=True):
    env = {**os.environ, "GIT_TERMINAL_PROMPT": "0", "GCM_INTERACTIVE": "never"}
    try:
        result = subprocess.run(["git", *args], cwd=ROOT, env=env, capture_output=True, stdin=subprocess.DEVNULL,
                                text=True, encoding="utf-8", errors="replace", timeout=timeout, **QUIET)
    except FileNotFoundError:
        raise ValueError("Git is not installed or not on PATH.") from None
    except subprocess.TimeoutExpired:
        raise ValueError(f"git {args[0]} took too long. Check your connection and try again.") from None
    if check and result.returncode:
        detail = (result.stderr or result.stdout).strip().splitlines()[-3:]
        raise ValueError(f"git {args[0]} failed: " + " ".join(detail))
    return result


def pending_changes():
    """What Publish would send: changed files under content/ and commits not yet on GitHub."""
    if Path(git("rev-parse", "--show-toplevel").stdout.strip()).resolve() != ROOT:
        raise ValueError("Publishing needs this folder to be its own Git repository.")
    branch = git("branch", "--show-current").stdout.strip()
    if branch != BRANCH:
        raise ValueError(f"Switch to the {BRANCH} branch to publish. This folder is on '{branch or 'no branch'}'.")
    files = []
    status = git("status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all", "--", "content")
    for line in status.stdout.split("\0"):
        if line[3:].startswith("content/"):
            files.append({"status": line[:2].strip()[:1], "path": line[3:]})
    ahead = git("rev-list", "--count", f"origin/{BRANCH}..HEAD", check=False)
    return {"files": files, "ahead": int(ahead.stdout.strip() or 0) if not ahead.returncode else 0}


def publish(payload):
    if payload.get("revision") != revision(state()):
        raise ValueError("Files changed since you opened this tab. Copy your edits, then reload.")
    note = " ".join(str(payload.get("message") or "").split())[:120] or "Update portfolio"
    pending_changes()  # Right repository and branch before touching the network.
    if git("diff", "--cached", "--name-only", "--", ".", ":(exclude)content").stdout.strip():
        raise ValueError("Other files are staged for commit. Publish only sends content/. "
                         "Commit or unstage those files in a terminal first.")
    git("fetch", "--quiet", "origin", BRANCH, timeout=90)
    if git("merge-base", "--is-ancestor", f"origin/{BRANCH}", "HEAD", check=False).returncode:
        raise ValueError("GitHub has changes this computer doesn't. Run 'git pull' in this folder, then publish.")
    before = pending_changes()
    if not before["files"] and not before["ahead"]:
        raise ValueError("Nothing new to publish. The live site already has your last save.")
    if before["files"]:
        # The preview and dist/ reflect the last save. Prove Git's copy rebuilds them exactly.
        files = build(load())
        write_output(files)
        visitor.files = files
        original = git("write-tree").stdout.strip()
        git("add", "-A", "--", "content")
        checking = git("write-tree").stdout.strip()
        try:
            check = subprocess.run([console_python(), "tests/fresh.py", "--staged"], cwd=ROOT, stdin=subprocess.DEVNULL,
                                   capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=300, **QUIET)
            if check.returncode:
                detail = (check.stderr or check.stdout).strip().splitlines()[-2:]
                raise ValueError("Checks failed, nothing was published: " + " ".join(detail))
        except (OSError, ValueError, subprocess.TimeoutExpired) as error:
            # Restore only our staging changes. Leave a concurrent edit alone.
            if git("write-tree").stdout.strip() == checking:
                git("restore", "--staged", f"--source={original}", "--", "content")
            raise ValueError(str(error)) from error
        if git("write-tree").stdout.strip() != checking:
            raise ValueError("Staged files changed during the checks. Review them before publishing.")
        git("commit", "-q", "-m", note)  # Exactly the index fresh.py just checked: content/ only.
    commit = git("rev-parse", "--short", "HEAD").stdout.strip()
    pushed = git("push", "origin", BRANCH, timeout=120, check=False)
    if pushed.returncode:
        detail = (pushed.stderr or pushed.stdout).strip().splitlines()[-2:]
        raise ValueError(f"Saved as local commit {commit}, but GitHub refused the push: {' '.join(detail)} "
                         "Fix that, then click Publish again.")
    return {"commit": commit, "files": before["files"], "actions": ACTIONS, "live": site_origin(load())}


REPORTER = b"""<script>(()=>{if(parent===window)return;
const y=+new URLSearchParams(location.search).get("y")||0,go=()=>scrollTo({top:y,behavior:"instant"});
if(y){history.scrollRestoration="manual";addEventListener("DOMContentLoaded",go);addEventListener("load",go)}
const say=k=>parent.postMessage({studio:k,y:Math.round(scrollY),path:location.pathname},"@STUDIO@");
let t;addEventListener("scroll",()=>{clearTimeout(t);t=setTimeout(()=>say("scroll"),120)},{passive:true});
addEventListener("load",()=>setTimeout(()=>say("page"),y?60:0))})()</script>"""


class Handler(BaseHTTPRequestHandler):
    def handle(self):
        try:
            super().handle()
        except ConnectionError:
            pass  # The preview navigated away during a response.

    def log_message(self, *args):
        pass

    def send(self, data, kind="application/json", status=200):
        self.send_response(status)
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(data)))
        if self.server.editor:
            self.send_header("Content-Security-Policy",
                f"default-src 'self'; img-src 'self' data: blob: {preview}; frame-src {preview}; "
                f"style-src 'self' 'nonce-{STYLE_NONCE}'; "
                "frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if self.headers.get("Host") != self.server.host:
            return self.send_error(403)
        key = urlsplit(self.path).path.removeprefix("/") or "index.html"
        if self.server.editor and key == "health":
            return self.send(encode({"studio": True, "version": VERSION}))
        if self.server.editor:
            if key in CARD_ART:
                data = CARD_ART[key].read_bytes()
                kind = "font/woff2" if key.endswith(".woff2") else "image/webp"
                return self.send(data, kind)
            if key not in ("index.html", "editor.css", "editor.js", "codemirror.js"):
                return self.send_error(404)
            data = read(ROOT / "editor" / key)
            if key == "index.html":
                data = data.replace("@TOKEN@", TOKEN).replace("@PREVIEW@", preview).replace("@STYLE@", STYLE_NONCE)
            data = data.encode()
        else:
            prefix, expires, files = visitor.snapshot
            if prefix and key.startswith(prefix) and time.monotonic() < expires:
                key = key[len(prefix):] or "index.html"  # Also names the type: /draft-…/ is HTML.
                data = files.get(key)
            else:
                data = visitor.files.get(key)
            if data is None:
                return self.send_error(404)
            theme = re.search(r"[?&]theme=(day|night)\b", self.path)
            if theme and key.endswith(".html"):
                night = "true" if theme[1] == "night" else "false"
                data = data.replace(b"</head>", b'<script>document.documentElement.classList.toggle("night",'
                                    + night.encode() + b")</script></head>", 1)
            if key.endswith(".html"):
                # Keep preview impressions and unpublished paths off analytics services.
                data = re.sub(rb'<script [^>]*src="https://(?:gc\.zgo\.at/count\.js|static\.cloudflareinsights\.com/beacon\.min\.js)"[^>]*></script>', b'', data)
                # Preview only, never dist/: inside Studio, report the page and scroll
                # position so live refreshes keep the visitor's place.
                data = data.replace(b"</head>", REPORTER.replace(b"@STUDIO@", studio.encode()) + b"</head>", 1)
        kind = {"js": "text/javascript", "webp": "image/webp", "css": "text/css",
                "html": "text/html", "txt": "text/plain; charset=utf-8"}.get(key.split(".")[-1])
        self.send(data, kind or mimetypes.guess_type(key)[0] or "application/octet-stream")

    def do_POST(self):
        if (not self.server.editor or self.path not in ("/load", "/save", "/undo", "/preview", "/changes", "/publish", "/quit", "/image")
                or self.headers.get("Host") != self.server.host
                or self.headers.get("Origin") != "http://" + self.server.host
                or self.headers.get("X-Editor") != TOKEN):
            return self.send_error(403)
        try:
            size = int(self.headers["Content-Length"])
            if size <= 0:
                raise ValueError("Expected a request body.")
            # Only save and preview carry post bodies. Their length is unrestricted.
            if self.path not in ("/save", "/preview") and size > 32_000_000:
                raise ValueError("This request exceeds 32 MB.")
            payload = json.loads(self.rfile.read(size))
            if self.path == "/quit":
                with LOCK:  # Never stop in the middle of a save or publish.
                    self.send(encode({"stopping": True}))
                    threading.Thread(target=self.server.shutdown, daemon=True).start()
                return
            with LOCK:
                if self.path == "/load":
                    visitor.files = build(load())
                    result = response(state(), visitor.files)
                elif self.path == "/preview":
                    result = private_preview(payload)
                elif self.path == "/image":
                    result = upload_image(payload)
                elif self.path == "/changes":
                    result = pending_changes()
                elif self.path == "/publish":
                    result = publish(payload)
                else:
                    result, visitor.files = change(self.path, payload)
                    visitor.snapshot = ("", 0, {})
            self.send(encode(result))
        except (ValueError, OSError, KeyError, TypeError, AttributeError, subprocess.SubprocessError) as error:
            self.send(encode({"error": str(error)}), status=400)


class Exclusive(ThreadingHTTPServer):
    # Windows lets SO_REUSEADDR sockets share a port with another program. Claim it outright instead.
    allow_reuse_address = os.name != "nt"

    def server_bind(self):
        if os.name == "nt":
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        super().server_bind()


def server(port, editor):
    http = Exclusive(("127.0.0.1", port), Handler)
    http.editor = editor
    http.host = "127.0.0.1:" + str(http.server_port)
    return http


def alert(text):
    """The desktop launcher has no terminal, so problems appear in a dialog."""
    print(text, flush=True)
    if os.name == "nt":
        import ctypes
        ctypes.windll.user32.MessageBoxW(None, text, "Portfolio studio", 0x10)


def running_studio():
    """Ask the studio recorded in .local/studio.json, if any, which code it runs."""
    try:
        info = json.loads(read(STUDIO))
        with urlopen(f"http://127.0.0.1:{int(info['port'])}/health", timeout=2) as res:
            health = json.loads(res.read())
        return (info if health.get("studio") else None), health.get("version")
    except (OSError, ValueError, KeyError, TypeError):
        return None, None


def stop(info):
    host = f"127.0.0.1:{info['port']}"
    req = Request(f"http://{host}/quit", data=b"{}", method="POST", headers={
        "Content-Type": "application/json", "Origin": "http://" + host, "X-Editor": info["token"]})
    try:
        urlopen(req, timeout=30).read()
    except OSError:
        pass
    for _ in range(50):
        try:
            urlopen(f"http://{host}/health", timeout=1)
            time.sleep(0.1)
        except OSError:
            return


def open_ports(first):
    """The usual ports, or the next free pair if another program holds them."""
    for port in range(first, first + 40, 2):
        try:
            return server(port, True), server(port + 1, False)
        except OSError:
            continue
    raise OSError(f"Ports {first}-{first + 40} are all busy.")


def shortcut():
    """Put a Portfolio studio icon on the Windows desktop that runs this file without a terminal."""
    if os.name != "nt":
        raise SystemExit("The desktop shortcut is for Windows.")
    gui = Path(sys.executable).with_name("pythonw.exe")
    script = f"""
$desktop = [Environment]::GetFolderPath('Desktop')
$link = (New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path $desktop 'Portfolio studio.lnk'))
$link.TargetPath = '{gui}'
$link.Arguments = '"{ROOT / 'edit.py'}" --launch'
$link.WorkingDirectory = '{ROOT}'
$link.IconLocation = '{ROOT / 'editor' / 'studio.ico'},0'
$link.Description = 'Edit, preview and publish your portfolio'
$link.Save()
Write-Output (Join-Path $desktop 'Portfolio studio.lnk')
"""
    made = subprocess.run(["powershell", "-NoProfile", "-NonInteractive", "-Command", script],
                          capture_output=True, text=True, check=True)
    print("Created " + made.stdout.strip())


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=4174)
    parser.add_argument("--no-open", action="store_true")
    parser.add_argument("--launch", action="store_true", help="Desktop icon: reuse or restart the studio, no terminal")
    parser.add_argument("--shortcut", action="store_true", help="Add a Portfolio studio icon to the Windows desktop")
    args = parser.parse_args()
    if args.shortcut:
        shortcut()
        raise SystemExit
    VERSION = code_version()
    if args.launch:
        LOCAL.mkdir(exist_ok=True)
        sys.stdout = sys.stderr = open(LOCAL / "studio.log", "a", encoding="utf-8", buffering=1)
        info, version = running_studio()
        if info and version == VERSION:
            if not args.no_open:
                webbrowser.open(f"http://127.0.0.1:{info['port']}/")
            raise SystemExit
        if info:
            stop(info)  # The studio's code changed since it started. Restart it.
    try:
        app, visitor = open_ports(args.port) if args.launch else (server(args.port, True), server(args.port + 1, False))
        preview, studio = "http://" + visitor.host, "http://" + app.host
        visitor.snapshot = ("", 0, {})
        visitor.files = build(load())
        write_output(visitor.files)
    except (OSError, ValueError, KeyError) as error:
        if args.launch:
            alert(f"Portfolio studio could not start.\n\n{error}")
        raise SystemExit(f"Cannot start editor: {error}") from error
    threading.Thread(target=visitor.serve_forever, daemon=True).start()
    url = "http://" + app.host + "/"
    LOCAL.mkdir(exist_ok=True)
    STUDIO.write_text(json.dumps({"pid": os.getpid(), "port": app.server_port, "token": TOKEN}), encoding="utf-8")
    print(f"Edit {url}    Preview {preview}/    Ctrl+C to stop", flush=True)
    if not args.no_open:
        webbrowser.open(url)
    try:
        app.serve_forever()
    except KeyboardInterrupt:
        pass
