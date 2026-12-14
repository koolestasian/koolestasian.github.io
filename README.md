# Kevin Pham's portfolio

[Visit the site](https://koolestasian.github.io/) or [replay the teamsim experiment](https://koolestasian.github.io/teamsim.html).

Three short case studies on evaluating agent behavior, detecting missing replies and checking a faster algorithm against a reference implementation.

## Run locally

From this folder, use Python 3.12 or newer. The build uses only the standard library.

```powershell
python build.py
python -m http.server 4173 --bind 127.0.0.1 --directory dist
```

Open [the loopback preview](http://127.0.0.1:4173/). Leave the server running while you browse. After an edit, run the build again and refresh. Ctrl+C stops the server in its terminal.

## Publishing

Pushes to `main` trigger the [Pages workflow](https://github.com/koolestasian/koolestasian.github.io/actions/workflows/pages.yml). It builds the site, runs `tests/check.py` and publishes only `dist/` to GitHub Pages. The static pages load assets locally, and the theme preference stays in the browser.

The day and night scenes and project art were generated for this site. The illustrated person is fictional. The robot icon is drawn in SVG. DM Sans is self-hosted with its OFL license.

## Edit and verify

- `build.py` holds public contact information, repository revisions and the project summaries. Edit `src/index.html`, `src/layout.html`, `src/story.html` and the project templates for page content. Build output is replaceable.
- `src/budget.json` is the captured output of `src/budget_probe.py.txt`. The first two runs use the public example bots. The remaining three isolate an alternate spelling, a second accepted form, and the unchanged response with that form enabled. The browser switches among recorded values. The page remains readable without JavaScript.
- To reproduce the data, download [teamsim at d700535](https://github.com/koolestasian/teamsim/tree/d70053583170a960072337d7136a73a10113aca2) into a separate directory. Copy the text script into its root as `budget_probe.py`. Run `python budget_probe.py` there and compare the printed JSON with `src/budget.json`. The published Harness and Casefile numbers come from their linked reports.
- Run `python tests/check.py` after building. With the server running, Chrome installed and Node able to resolve Playwright, run `node tests/site.cjs`. Set `AXE_PATH` to a local axe-core `axe.min.js` to include accessibility scans. Browser tests use an isolated profile and mock clipboard writes.
- Set `LIVE_SITE=1` to run the browser checks on the published site.
