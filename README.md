# koolestasian.github.io

Source for [koolestasian.github.io](https://koolestasian.github.io/), the portfolio of Khanh (Kevin) Pham.

Each project can have a story page with its evidence attached: a pinned source commit, a reviewed README revision and, where it helps, an interactive demo. Projects without a page link straight to their repository.

## How it works

- `build.py` is a static site generator written with the Python standard library. It renders `content/` through the templates in `src/`, validates every page, link and asset, and writes `dist/`.
- `content/site.json` holds settings, profiles, pages and projects in display order. `content/<slug>.story.txt` holds the prose. `content/evidence.json` pins the linked repositories.
- Day and night Seattle scenes, light and dark themes, and layouts that adapt down to phone width. No frameworks, cookies or third-party requests unless cookie-free analytics is switched on in Studio. DM Sans is self-hosted.
- Each page gets its own title, description, canonical URL, JSON-LD and a 1200×630 share card drawn in Studio from the site's artwork. The build also writes `sitemap.xml`, `robots.txt`, `llms.txt` and, once there are posts, an Atom feed.
- On every push to `main`, the [Pages workflow](https://github.com/koolestasian/koolestasian.github.io/actions/workflows/pages.yml) builds, runs `tests/check.py` and publishes `dist/`.

```
python build.py          # build dist/
python tests/check.py    # validate the build (offline)
```

Requires Python 3.12+.

## Editing the site

`python edit.py` starts Portfolio studio at [127.0.0.1:4174](http://127.0.0.1:4174/), a local editor with a live visitor preview beside it. It binds to loopback only. `python edit.py --shortcut` adds a desktop launcher.

- **Projects:** add, reorder, choose what Home leads with, hide as draft, or remove.
- **Writing and pages:** draft posts, About and Philosophy. Drafts stay in the ignored `.local/` folder until included.
- **Profile and site:** name, portrait, public profiles, colors and navigation. Images are cropped to WebP before they reach disk.
- **Save & preview** writes to `content/`. **Undo save** reverts up to ten saves.
- **Publish** rebuilds from exactly what Git will include, commits `content/` only and pushes `main`. It stops without changing anything if checks fail or the remote has newer commits.

Code changes (`src/`, `build.py`, the studio) go through a normal commit. Run `python tests/fresh.py --staged` first to confirm the staged files build to the same output.

## Tests

| Command | Checks |
| --- | --- |
| `python tests/check.py` | Built pages, links and assets |
| `python tests/fresh.py` | A clean build of tracked files matches `dist/` (`--staged` for the index, `--editor` for studio edits in a disposable copy) |
| `python tests/publish.py` | Publish against a disposable repo and a local stand-in for GitHub |
| `python tests/launch.py` | The desktop launcher |
| `node tests/site.cjs` | Browser checks against the running preview (needs Playwright and Chrome; set `AXE_PATH` for accessibility scans) |

## Credits

The Seattle scenes and project art were generated for this site, and the illustrated student is fictional. DM Sans is used under the SIL Open Font License (`src/assets/OFL.txt`).
