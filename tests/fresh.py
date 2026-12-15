"""Build in isolation from Git's file set, without staging or changing the owner's files."""
import argparse
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory

root = Path(__file__).resolve().parents[1]


def run(cwd, *cmd):
    return subprocess.run(cmd, cwd=cwd, check=True, stdout=subprocess.PIPE).stdout


def snapshot(path):
    return {f.relative_to(path): f.read_bytes() for f in path.rglob("*") if f.is_file()}


def copy_sources(dest, staged=False):
    if staged:
        run(root, "git", "checkout-index", "--all", "--prefix=" + dest.as_posix() + "/")
        return
    names = run(root, "git", "ls-files", "-z", "--cached", "--others", "--exclude-standard")
    for name in names.decode().split("\0"):
        if not name:
            continue
        src = root / name
        if src.resolve() != src:
            raise ValueError(f"Refusing linked path {name}")
        if src.is_file():
            (dest / name).parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(src, dest / name)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--staged", action="store_true", help="Check exactly the Git index")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--editor", action="store_true", help="Run destructive editing tests only in a temporary repo")
    mode.add_argument("--writing", action="store_true", help="Test rich posts and image uploads in a temporary copy")
    args = parser.parse_args()
    with TemporaryDirectory() as tmp:
        dest = Path(tmp).resolve()
        copy_sources(dest, args.staged)
        for name in (".local", "preview", "dist", "screenshots"):
            if (dest / name).exists():
                raise SystemExit(f"Unexpected public directory {name}")
        for script in ("build.py", "tests/check.py"):
            subprocess.run([sys.executable, script], cwd=dest, check=True)
        fresh, current = snapshot(dest / "dist"), snapshot(root / "dist")
        if fresh != current:
            names = sorted(str(n) for n in fresh.keys() | current.keys() if fresh.get(n) != current.get(n))
            raise SystemExit("Git copy differs from dist/ in " + ", ".join(names[:8]) +
                             ". Rebuild and check for missing or unstaged files.")
        print("Fresh Git copy matches dist/ byte for byte.", flush=True)
        if args.editor or args.writing:
            import os
            run(dest, "git", "init", "-q")
            run(dest, "git", "add", "-A")
        if args.writing:
            from publish import Studio, free_pair
            port = free_pair()
            studio = Studio(dest, port)
            try:
                subprocess.run(["node", "tests/writing.cjs", str(port)], cwd=dest, check=True,
                               env={**os.environ, "TEST_COPY": str(dest), "PYTHON": sys.executable})
            finally:
                studio.proc.terminate()
                studio.proc.wait()
        if args.editor:
            subprocess.run(["node", "tests/editor.cjs"], cwd=dest, check=True,
                           env={**os.environ, "TEST_COPY": str(dest), "PYTHON": sys.executable})
