"""Loopback-only editor. No repo browser, arbitrary path writes or Git operations."""
import argparse
import base64
import copy
import hashlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import mimetypes
import secrets
import threading
from urllib.parse import urlsplit
import webbrowser

from build import ROOT, CONTENT, MEDIA, build, check_slug, load, photo, read, write_output

LOCAL = ROOT / ".local"
ARCHIVE = LOCAL / "hidden.json"
UNDO = LOCAL / "undo.json"
SITE = CONTENT / "site.json"
TOKEN = secrets.token_hex(24)
LOCK = threading.Lock()
PREFIX = "data:image/webp;base64,"


def encode(value):
    return (json.dumps(value, indent=2, ensure_ascii=False) + "\n").encode()


def digest(data):
    return hashlib.sha256(data).hexdigest()


def checked(path):
    if path.resolve() != path or path.is_symlink():
        raise ValueError(f"Refusing a linked path: {path.name}")
    return path


def pictures(site):
    yield site, "portrait"
    for project in site["projects"]:
        yield project, "cover"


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


def state():
    site = load()
    for obj, field in pictures(site):
        if name := obj.get(field):
            if not MEDIA.fullmatch(name):
                raise ValueError("Reimport image with the editor.")
            data = checked(CONTENT / "media" / name).read_bytes()
            obj[field] = PREFIX + base64.b64encode(photo(data)).decode()
    hidden = json.loads(read(ARCHIVE)) if ARCHIVE.exists() else []
    return {"site": site, "hidden": hidden}


def prepare(model):
    # Hidden records and original filenames never enter public content.
    site = copy.deepcopy(model["site"])
    uploads = {}
    for obj, field in pictures(site):
        if value := obj.get(field):
            if not value.startswith(PREFIX):
                raise ValueError("Choose an image to crop.")
            data = photo(base64.b64decode(value[len(PREFIX):], validate=True))
            obj[field] = digest(data)[:20] + ".crop.webp"
            uploads[obj[field]] = data
    generated = build(site, uploads)
    paths = {CONTENT / "media" / key: data for key, data in uploads.items()}
    used = set()
    for p in site["projects"]:
        used.add(p["slug"])
        story = p.pop("story").strip()
        if story:
            paths[CONTENT / (p["slug"] + ".story.txt")] = (story + "\n").encode()
    for p in model["hidden"]:
        check_slug(p["slug"])
        if p["slug"] in used:
            raise ValueError(f"URL '{p['slug']}' is already in use. Check hidden projects too.")
        used.add(p["slug"])
    if model["hidden"]:
        paths[ARCHIVE] = encode(model["hidden"])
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


def response(model):
    history = json.loads(read(UNDO)) if UNDO.exists() else []
    rev = revision(model)
    return {**model, "revision": rev, "undo": bool(history and history[-1]["after"] == rev)}


def change(action, payload):
    current = state()
    rev = revision(current)
    if payload["revision"] != rev:
        raise ValueError("Files changed since you opened this tab. Copy your edits, then reload.")
    history = json.loads(read(UNDO)) if UNDO.exists() else []
    if history and history[-1]["after"] != rev:
        history = []
    if action == "/undo":
        if not history:
            raise ValueError("No matching save to undo. Reload the editor.")
        model = history.pop()["before"]
    else:
        model = {"site": payload["site"], "hidden": payload["hidden"]}
        for obj, field in pictures(model["site"]):
            if obj.get(field):
                obj[field] = clean_crop(obj[field])
        for project in model["hidden"]:
            if project.get("cover"):
                project["cover"] = clean_crop(project["cover"])
        for project in model["site"]["projects"]:
            project["story"] = project.get("story", "").strip()
        if revision(model) != rev:
            history.append({"before": current, "after": revision(model)})

    new, files = prepare(model)
    old, _ = prepare(current)
    # Only remove previously managed stories/crops. Refuse to overwrite unrelated files.
    previous = {}
    for path in set(old) | set(new) | {UNDO}:
        checked(path)
        previous[path] = path.read_bytes() if path.exists() else None
        if path not in old and path != UNDO and previous[path] not in (None, new[path]):
            raise ValueError(f"{path.name} already exists. Choose another URL.")
    new[UNDO] = encode(history[-10:]) if history else None
    changed = []
    try:
        for path, data in previous.items():
            if data != new.get(path):
                replace(path, new.get(path))
                changed.append(path)
        if revision(state()) != revision(model):
            raise ValueError("Could not verify saved files.")
        write_output(files)
    except Exception:
        for path in reversed(changed):
            replace(path, previous[path])
        raise
    return response(model), files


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
                "frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if self.headers.get("Host") != self.server.host:
            return self.send_error(403)
        key = urlsplit(self.path).path.removeprefix("/") or "index.html"
        if self.server.editor:
            if key not in ("index.html", "editor.css", "editor.js"):
                return self.send_error(404)
            data = read(ROOT / "editor" / key).replace("@TOKEN@", TOKEN).replace("@PREVIEW@", preview).encode()
        else:
            data = visitor.files.get(key)
            if data is None:
                return self.send_error(404)
        kind = {"js": "text/javascript", "webp": "image/webp", "css": "text/css",
                "html": "text/html", "txt": "text/plain; charset=utf-8"}.get(key.split(".")[-1])
        self.send(data, kind or mimetypes.guess_type(key)[0] or "application/octet-stream")

    def do_POST(self):
        if (not self.server.editor or self.path not in ("/load", "/save", "/undo")
                or self.headers.get("Host") != self.server.host
                or self.headers.get("Origin") != "http://" + self.server.host
                or self.headers.get("X-Editor") != TOKEN):
            return self.send_error(403)
        try:
            size = int(self.headers["Content-Length"])
            if not 0 < size <= 32_000_000:
                raise ValueError("This edit exceeds 32 MB. Reduce image sizes.")
            payload = json.loads(self.rfile.read(size))
            with LOCK:
                if self.path == "/load":
                    result = response(state())
                    visitor.files = build(load())
                else:
                    result, visitor.files = change(self.path, payload)
            self.send(encode(result))
        except (ValueError, OSError, KeyError, TypeError, AttributeError) as error:
            self.send(encode({"error": str(error)}), status=400)


def server(port, editor):
    http = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    http.editor = editor
    http.host = "127.0.0.1:" + str(http.server_port)
    return http


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=4174)
    parser.add_argument("--no-open", action="store_true")
    args = parser.parse_args()
    try:
        app = server(args.port, True)
        visitor = server(args.port + 1, False)
        preview = "http://" + visitor.host
        visitor.files = build(load())
        write_output(visitor.files)
    except (OSError, ValueError, KeyError) as error:
        raise SystemExit(f"Cannot start editor: {error}") from error
    threading.Thread(target=visitor.serve_forever, daemon=True).start()
    url = "http://" + app.host + "/"
    print(f"Edit {url}    Preview {preview}/    Ctrl+C to stop", flush=True)
    if not args.no_open:
        webbrowser.open(url)
    try:
        app.serve_forever()
    except KeyboardInterrupt:
        pass
