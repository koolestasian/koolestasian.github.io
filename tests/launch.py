"""Exercise the desktop launcher (edit.py --launch) in a disposable copy: start, reuse, restart on new code."""
import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import time
from urllib.error import HTTPError
from urllib.request import Request, urlopen

sys.path.insert(0, str(Path(__file__).resolve().parent))
from fresh import copy_sources  # noqa: E402
from publish import free_pair  # noqa: E402

gui = Path(sys.executable).with_name("pythonw.exe")
python = str(gui if gui.exists() else sys.executable)


def launch(root, port):
    started = time.monotonic()
    subprocess.run([python, "edit.py", "--launch", "--no-open", "--port", str(port)], cwd=root, timeout=60)
    return time.monotonic() - started


def studio(root):
    for _ in range(100):
        try:
            info = json.loads((root / ".local" / "studio.json").read_text())
            with urlopen(f"http://127.0.0.1:{info['port']}/health", timeout=1) as res:
                return info, json.loads(res.read())["version"]
        except (OSError, ValueError, KeyError):
            time.sleep(0.1)
    raise AssertionError("Studio did not answer: " + (root / ".local" / "studio.log").read_text())


def main():
    with TemporaryDirectory() as tmp:
        root = Path(tmp).resolve()
        copy_sources(root)
        port = free_pair()
        first = subprocess.Popen([python, "edit.py", "--launch", "--no-open", "--port", str(port)], cwd=root)
        try:
            info, version = studio(root)
            assert info["port"] == port

            # Opening the icon again reuses the running studio.
            assert launch(root, port) < 10
            again, same = studio(root)
            assert (again["pid"], same) == (info["pid"], version)

            # After a code change, the icon restarts the studio and an old tab is told to reload.
            css = root / "editor" / "editor.css"
            css.write_text(css.read_text() + "\n/* changed */\n")
            second = subprocess.Popen([python, "edit.py", "--launch", "--no-open", "--port", str(port)], cwd=root)
            first.wait(30)
            for _ in range(100):
                info2, version2 = studio(root)
                if info2["pid"] != info["pid"]:
                    break
                time.sleep(0.1)
            assert info2["pid"] == second.pid and version2 != version
            host = f"127.0.0.1:{info2['port']}"
            old = Request(f"http://{host}/load", data=b"{}", method="POST",
                          headers={"Origin": "http://" + host, "X-Editor": info["token"]})
            try:
                urlopen(old)
                raise AssertionError("Old token accepted")
            except HTTPError as error:
                assert error.code == 403

            # A busy port moves the studio to the next free pair instead of failing.
            urlopen(Request(f"http://{host}/quit", data=b"{}", method="POST", headers={
                "Origin": "http://" + host, "X-Editor": info2["token"], "Content-Type": "application/json"})).read()
            second.wait(30)
            import socket
            with socket.socket() as blocker:
                # Like an older studio: a listening server that set SO_REUSEADDR.
                blocker.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
                blocker.bind(("127.0.0.1", port))
                blocker.listen()
                third = subprocess.Popen([python, "edit.py", "--launch", "--no-open", "--port", str(port)], cwd=root)
                info3, _ = studio(root)
                assert info3["port"] == port + 2 and info3["pid"] == third.pid
            host = f"127.0.0.1:{info3['port']}"
            urlopen(Request(f"http://{host}/quit", data=b"{}", method="POST", headers={
                "Origin": "http://" + host, "X-Editor": info3["token"], "Content-Type": "application/json"})).read()
            third.wait(30)
        finally:
            for proc in [first, locals().get("second"), locals().get("third")]:
                if proc and proc.poll() is None:
                    proc.kill()
    print("Passed launcher: start, reuse, restart on code change, stale tab notice and busy ports")


if __name__ == "__main__":
    main()
