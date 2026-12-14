"""Exercise the studio's Publish button against a disposable repo and a local stand-in for GitHub."""
import json
import os
from pathlib import Path
import re
import socket
import subprocess
import sys
from tempfile import TemporaryDirectory
import time
from urllib.error import HTTPError
from urllib.request import Request, urlopen

sys.path.insert(0, str(Path(__file__).resolve().parent))
from fresh import copy_sources  # noqa: E402


def git(cwd, *args):
    return subprocess.run(["git", *args], cwd=cwd, check=True, capture_output=True, text=True).stdout


def free_pair():
    for port in range(46100, 46900, 2):
        with socket.socket() as a, socket.socket() as b:
            try:
                a.bind(("127.0.0.1", port))
                b.bind(("127.0.0.1", port + 1))
                return port
            except OSError:
                continue
    raise SystemExit("No free ports for the test editor")


class Studio:
    def __init__(self, root, port):
        self.base = f"http://127.0.0.1:{port}"
        self.proc = subprocess.Popen([os.environ.get("STUDIO_PYTHON", sys.executable), "edit.py", "--no-open", "--port", str(port)], cwd=root,
                                     stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
        for _ in range(100):
            try:
                page = urlopen(self.base + "/").read().decode()
                break
            except OSError:
                time.sleep(0.1)
        else:
            raise SystemExit("Studio did not start: " + (self.proc.stdout.read() if self.proc.poll() else ""))
        self.token = re.search(r'name="token" content="(\w+)"', page)[1]

    def post(self, route, body=None, ok=True):
        req = Request(self.base + "/" + route, data=json.dumps(body or {}).encode(), method="POST", headers={
            "Content-Type": "application/json", "X-Editor": self.token, "Origin": self.base})
        try:
            with urlopen(req, timeout=400) as res:
                data, status = json.loads(res.read()), res.status
        except HTTPError as error:
            data, status = json.loads(error.read() or b"{}"), error.code
        assert (status == 200) == ok, (route, status, data)
        return data

    def save(self, change):
        model = self.post("load")
        change(model["site"])
        return self.post("save", model)


def main():
    with TemporaryDirectory() as tmp:
        tmp = Path(tmp).resolve()
        root, remote, other = tmp / "site", tmp / "github.git", tmp / "other"
        root.mkdir()
        copy_sources(root)
        git(tmp, "init", "-q", "--bare", "-b", "main", str(remote))
        git(root, "init", "-q", "-b", "main")
        git(root, "config", "user.name", "Test")
        git(root, "config", "user.email", "test@example.invalid")
        git(root, "add", "-A")
        git(root, "commit", "-qm", "Start")
        git(root, "remote", "add", "origin", str(remote))
        git(root, "push", "-q", "-u", "origin", "main")
        studio = Studio(root, free_pair())
        try:
            # Nothing saved yet: nothing to publish, and Publish says so.
            assert studio.post("changes") == {"files": [], "ahead": 0}
            rev = studio.post("load")["revision"]
            assert "Nothing new" in studio.post("publish", {"revision": rev}, ok=False)["error"]

            # A routine save shows up as one pending file.
            saved = studio.save(lambda s: s.update(intro=s["intro"] + " Testing publish."))
            assert [f["path"] for f in studio.post("changes")["files"]] == ["content/site.json"]

            # Requests without the session token or from another origin are refused.
            bad = Request(studio.base + "/publish", data=b"{}", method="POST",
                          headers={"Origin": "https://evil.example", "X-Editor": studio.token})
            try:
                urlopen(bad)
                raise AssertionError("Cross-origin publish was accepted")
            except HTTPError as error:
                assert error.code == 403

            # A stale tab cannot publish.
            assert "changed since" in studio.post("publish", {"revision": rev}, ok=False)["error"]

            # Other staged work is never swept into a publish.
            (root / "README.md").write_text("changed\n")
            git(root, "add", "README.md")
            error = studio.post("publish", {"revision": saved["revision"]}, ok=False)["error"]
            assert "Other files are staged" in error, error
            git(root, "reset", "-q", "README.md")
            git(root, "checkout", "-q", "--", "README.md")

            # A failed staged-build check must preserve the owner's staged content.
            git(root, "add", "content/site.json")
            staged = git(root, "write-tree")
            css = root / "src/main.css"
            css.write_bytes(css.read_bytes() + b"\n/* local design work */\n")
            failure = studio.post("publish", {"revision": saved["revision"]}, ok=False)["error"]
            assert "Checks failed" in failure, failure
            assert git(root, "write-tree") == staged, "Failed check lost staged content"
            git(root, "checkout", "-q", "--", "src/main.css")
            git(root, "reset", "-q", "--", "content")

            # If GitHub moved ahead, Publish asks for a pull instead of overwriting.
            git(tmp, "clone", "-q", str(remote), str(other))
            git(other, "-c", "user.name=T", "-c", "user.email=t@example.invalid", "commit", "-q", "--allow-empty", "-m", "Elsewhere")
            git(other, "push", "-q")
            assert "git pull" in studio.post("publish", {"revision": saved["revision"]}, ok=False)["error"]
            git(root, "pull", "-q", "--ff-only")

            # A real publish commits content/ only, with the note, and pushes main.
            result = studio.post("publish", {"revision": saved["revision"], "message": "  Feature   test  "})
            assert [f["path"] for f in result["files"]] == ["content/site.json"]
            head = git(remote, "log", "-1", "--format=%s%n%h")
            assert head.split() == ["Feature", "test", result["commit"]], head
            assert git(remote, "show", "--name-only", "--format=", "main").split() == ["content/site.json"]
            assert studio.post("changes") == {"files": [], "ahead": 0}

            # If the push fails, the commit is kept and Publish can retry it.
            studio.save(lambda s: s.update(intro=s["intro"] + " Again."))
            hook = remote / "hooks" / "pre-receive"
            hook.write_text("#!/bin/sh\necho rejected for test >&2\nexit 1\n", newline="\n")
            hook.chmod(0o755)
            rev = studio.post("load")["revision"]
            error = studio.post("publish", {"revision": rev}, ok=False)["error"]
            assert "Saved as local commit" in error, error
            hook.unlink()
            assert studio.post("changes")["ahead"] == 1
            studio.post("publish", {"revision": rev})
            assert git(remote, "log", "-1", "--format=%s", "main").strip() == "Update portfolio"
            assert studio.post("changes") == {"files": [], "ahead": 0}
        finally:
            studio.proc.terminate()
            studio.proc.wait(10)
    print("Passed publish: content-only commits, checks, stale tabs, staged work, remote changes, origin and push retry")


if __name__ == "__main__":
    main()
