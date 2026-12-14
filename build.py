"""Build a dependency-free, relocatable static directory. Only listed files ship."""
from html import escape
from pathlib import Path
from string import Template
import json
import shutil

ROOT = Path(__file__).resolve().parent
SRC = ROOT / "src"
OUT = ROOT / "dist"
PINS = {
    "teamsim": "d70053583170a960072337d7136a73a10113aca2",
    "harness": "391ecb12b6dff7854745f6b9a8a95ae5c5b9c9f8",
    "casefile": "2809ca4a8d31a76975c4b2b70fceae8e0a0bc1b5",
    "teamctx": "b8269153eb63704d7b2e72dcc5b216815b469b05",
}
GITHUB = "https://github.com/koolestasian"
EMAIL = "khanh03@uw.edu"
LINKEDIN = "https://www.linkedin.com/in/khanhkevinpham/"

def read(name):
    return (SRC / name).read_text(encoding="utf-8")

def render(template, **data):
    return Template(read(template)).substitute(**shared, **data)

def icon(name):
    return f'<svg class="icon" aria-hidden="true"><use href="#{name}"/></svg>'

shared = dict(email=EMAIL, github=GITHUB, linkedin=LINKEDIN, icons=read("icons.svg"))
for name, sha in PINS.items():
    repo = "discord-team-context" if name == "teamctx" else name
    shared[name] = f"{GITHUB}/{repo}/blob/{sha}"
for symbol in ["arrow", "up", "external", "mail", "git", "linked", "pin", "moon", "sun", "stars", "copy", "back"]:
    shared[symbol] = icon(symbol)

projects = [
    ("teamsim", "teamsim", "A bot repeats a private budget. Change “9” to “nine” and my grader misses the leak."),
    ("harness", "Harness", "All 12 agent runs exited cleanly. Only nine delivered the full reply to the terminal."),
    ("casefile", "Casefile", "Our property matcher ran 54.4× faster on synthetic data. Every result matched brute force."),
]
cards = "".join(f"""
<a class="project" href="{slug}.html">
  <span class="cover {slug}" aria-hidden="true"></span>
  <h3>{name} {icon('arrow')}</h3>
  <p>{desc}</p>
</a>""" for slug, name, desc in projects)

if OUT.is_symlink() or OUT.resolve() != ROOT / "dist":
    raise ValueError("Output path must be a local directory")
(OUT / "assets").mkdir(parents=True, exist_ok=True)
assets = ["seattle.webp", "night.webp", "work.webp", "bot.svg", "dm-sans.woff2", "OFL.txt"]
files = ["assets/" + a for a in assets] + ["main.css", "site.js", "budget.json", "budget_probe.py.txt"]
for path in files:
    shutil.copyfile(SRC / path, OUT / path)

def page(slug, title, desc, content):
    home = slug == "index"
    html = render("layout.html", title=escape(title), desc=escape(desc), content=content,
                  url="https://koolestasian.github.io/" + ("" if home else slug + ".html"),
                  kind="home" if home else "story", base="" if home else "./")
    (OUT / (slug + ".html")).write_text(html, encoding="utf-8")

page("index", "Khanh (Kevin) Pham — AI evaluations & environments",
     "I study computer science at the University of Washington and build test environments for AI agents. Explore the runs, decisions and code behind my work.",
     render("index.html", cards=cards))
for i, (slug, name, desc) in enumerate(projects):
    following, label, _ = projects[(i + 1) % len(projects)]
    data = {}
    if slug == "teamsim":
        evidence = json.loads(read("budget.json"))
        data["evidence"] = json.dumps(evidence, ensure_ascii=False).replace("<", r"\u003c")
        data["statement"] = escape(evidence["events"]["plant.offsite-budget.d"])
    body = render(slug + ".html", **data)
    page(slug, f"{name} — Khanh (Kevin) Pham", desc,
         render("story.html", body=body, following=following, label=label, slug=slug, name=name))

expected = set(files + ["index.html"] + [s + ".html" for s, _, _ in projects])
extra = {p.relative_to(OUT).as_posix() for p in OUT.rglob("*") if p.is_file()} - expected
if extra:
    raise ValueError(f"Unexpected output files. Review before publishing: {extra}")
print(f"Built {len(expected)} files in dist/")
