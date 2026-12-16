# koolestasian.github.io

Source for [koolestasian.github.io](https://koolestasian.github.io/), the portfolio of Khanh (Kevin) Pham.

Each project can have a story page with its evidence attached: a pinned source commit, a reviewed README revision and, where it helps, an interactive demo. Projects without a page link straight to their repository.

## How it works

- `build.py` is a Python static site generator. It renders `content/` through the templates in `src/`, validates every page, link and asset, and writes `dist/`.
- `content/site.json` holds settings, profiles, pages and projects in display order. `content/<slug>.story.txt` holds the prose. `content/evidence.json` pins the linked repositories.
- Day and night Seattle scenes, light and dark themes, and layouts that adapt down to phone width. No frameworks, cookies or third-party requests unless cookie-free analytics is switched on in Studio. DM Sans is self-hosted.
- Each page gets its own title, description, canonical URL, JSON-LD and a 1200×630 share card drawn in Studio from the site's artwork. The build also writes `sitemap.xml`, `robots.txt`, `llms.txt` and, once there are posts, an Atom feed.
- On every push to `main`, the [Pages workflow](https://github.com/koolestasian/koolestasian.github.io/actions/workflows/pages.yml) builds, runs `tests/check.py` and publishes `dist/`.

```
python -m pip install -r requirements.txt
python build.py          # build dist/
python tests/check.py    # validate the build (offline)
```

Requires Python 3.12+. Install the dependencies with the Python interpreter that runs Studio.

## Editing the site

`python edit.py` starts Portfolio studio at [127.0.0.1:4174](http://127.0.0.1:4174/), a local editor with a live visitor preview beside it. It binds to loopback only. `python edit.py --shortcut` adds a desktop launcher.

- **Projects:** add, reorder, choose what Home leads with, hide as draft, or remove.
- **Writing and pages:** draft posts, About and Philosophy. Drafts stay in the ignored `.local/` folder until included.
- **Profile and site:** name, portrait, public profiles, colors and navigation. Images are cropped to WebP before they reach disk.
- **Save & preview** writes to `content/`. **Undo save** reverts up to ten saves.
- **Publish** rebuilds from exactly what Git will include, commits `content/` only and pushes `main`. It stops without changing anything if checks fail or the remote has newer commits.

Code changes (`src/`, `build.py`, the studio) go through a normal commit. Run `python tests/fresh.py --staged` first to confirm the staged files build to the same output.

## Writing technical posts

Open **Writing → + New post** and give the post a title. The CodeMirror pane edits Markdown directly. The other pane runs the same build as Pages. A draft preview substitutes the title for an empty summary and today's date for an empty publication date. Fill in both before inclusion.

- Use **Table**, **Code** or **Math** to insert a starter block. Use a language after the opening fence, such as `python`, `js`, `rust` or `sql`. Unrecognized languages display as escaped code.
- Use `$x^2$` in a sentence or `$$` on separate lines around a display equation. Escape a literal dollar sign as `\$`.
- Paste or drop a PNG, JPEG, WebP or standalone static SVG into **Post body**, or use **Image**. The upload limit is 8 MB per image and 24 megapixels for raster images. Studio strips raster metadata. Replace the selected “Describe the image” before saving an included post. Empty brackets are appropriate for decoration. Draft previews allow placeholders. Put an optional caption between the quotes. A standalone image becomes a figure.
- Each upload starts in `.local/post-images/`. On save, Studio copies referenced images of included posts to `content/media/posts/<slug>/`. The site and Atom feed use `assets/posts/<slug>/`. Keep the local cache for drafts and undo.
- Use `## {#results} Results` or `{#results} Paragraph` and link with `[Results](#results)`. Existing `{{block}}` includes stay on their own between blank lines. A single opening line starting with `> ` (also after a headline) retains the original lead styling. Subsequent quotes use Markdown blockquotes.
- Raw HTML and inline SVG pass through to the preview, site and feed. Only paste markup you trust. Use a fenced code block when showing markup as an example. Use a `viewBox` and `currentColor` for diagrams that adapt to the page width and theme.

`writing.py` parses Markdown with markdown-it-py and the dollar-math plugin. Prism and KaTeX run at build time in MiniRacer. Only pages with equations load the self-hosted KaTeX stylesheet. Node is needed for browser tests and for changing the bundled libraries. To regenerate them, run `pnpm install --frozen-lockfile --ignore-scripts` and `pnpm run bundle` with Node 24 and pnpm 11. Include the generated `editor/codemirror.js`, `vendor/` and lockfile in code changes. Third-party notices are in `vendor/LICENSES.txt`.

The pizza post uses a standalone `{{lab}}` block. Keep it once in the body. The script, CSS and Python download ship only while that post is included. Change the surrounding writing in Studio. Review its custom share card when editing the title. If retiring a linked post, first update posts linking to it. Run `node tests/pizza.cjs` against a loopback preview using the same PREVIEW setting as the site tests.

Large uploaded post images keep their original URLs. The build adds smaller WebP sources when they save bytes. Studio removes analytics scripts from its visitor previews. Published analytics settings stay under Site.

## Tests

| Command | Checks |
| --- | --- |
| `python tests/check.py` | Built pages, links and assets |
| `python tests/fresh.py` | A clean build of tracked files matches `dist/` (`--staged` for the index, `--editor` for studio edits in a disposable copy) |
| `python tests/fresh.py --writing` | Existing posts and a temporary technical post in Chrome with Playwright, including uploads, feed, preview, themes, staged build and undo |
| `python tests/publish.py` | Publish against a disposable repo and a local stand-in for GitHub |
| `python tests/launch.py` | The desktop launcher |
| `node tests/site.cjs` | Browser checks against the running preview (needs Playwright and Chrome; set `AXE_PATH` for accessibility scans) |

## Credits

The Seattle scenes and project art were generated for this site, and the illustrated student is fictional. DM Sans is used under the SIL Open Font License (`src/assets/OFL.txt`).
