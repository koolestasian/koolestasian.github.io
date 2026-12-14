# Edit my portfolio

Double-click **Portfolio studio** on your desktop. It opens the studio in your browser, with a visitor preview beside it. Both stay on this computer, and no terminal is needed. If the studio is already running, the icon reopens it. If its code has changed, for example after a `git pull`, the icon restarts it. It keeps running in the background until you sign out or restart. If it can't start, a message explains why.

The icon needs Python 3.12+ and a recent Chrome or Edge. To recreate it, run `python edit.py --shortcut` once. Without the icon, `python edit.py` runs the studio in a terminal at [127.0.0.1:4174](http://127.0.0.1:4174/), and Ctrl+C stops it.

## Feature something between classes

1. Choose **Projects → + Add project**. Enter a title, one sentence and an HTTPS link. For example, “Study timer” becomes `/study-timer.html`. Check that address before the first save. Renaming the project later keeps its URL.
2. Check **Feature on Home** and optionally give the button a short label. **Save & preview** checks and rebuilds the site locally. If something fails, fix the message and save again. The preview shows the last successful save.
3. Check **Home**, **Phone** and **Open site ↗**. Follow your new link yourself. The checks validate URLs and internal destinations, but don't contact external sites.

Use the arrows to reorder cards and Next links. **Hide as draft** takes the project, its About note, story and uploaded image out of public files on save. The homepage button falls back to Work. Open a hidden project to restore it. **Remove project** drops it entirely from the list.

## Change words or images

- **Profile** edits your name, introduction, location, local clock, About, portrait and contact details. **Site** edits the accent colors, page description, navigation, buttons and accessibility labels.
- Choose an image from outside this repo. Adjust zoom and position, then save. Only the framed WebP reaches disk. Choose the original again to reframe or replace it. Remove it to return to the illustration or photo-free layout.
- Open a project for its story, links, cover, About mention and any report or replay labels. Separate paragraphs with blank lines. Use `## A heading`, `[label](https://example.org/)`, `*emphasis*` and `{title}`. Leave `{{blocks}}`, `{#anchors}` and pinned evidence shortcuts in place.

**Undo** with **Discard edits** before saving or **Undo save** afterwards (up to ten local saves). Hidden projects and undo history live in ignored `.local/`. Back that up privately if moving computers. Everything committed to this public repo remains in Git history, even after hiding it. Keep originals and private notes outside the repo.

## Publish when ready

Click **Publish** in the studio header. It shows how many saved changes are waiting, for example **Publish · 2**, and reads **Live ✓** when the site already has your last save. Save first, since Publish only sends saved work.

The dialog lists what will go live and takes an optional note. **Publish now** checks a clean build from exactly the files Git will include, commits only `content/`, and pushes `main`. GitHub usually has it live in about a minute. Use **Watch the build ↗** to follow it, then check the [live site](https://koolestasian.github.io/) with Ctrl+Shift+R.

Publish stops without changing anything public if checks fail, if GitHub has newer commits (run `git pull` first), or if other files are staged. If the upload itself fails, your change stays as a local commit and **Publish** retries it.

To publish code changes, such as edits to `src/`, `build.py` or the studio, use a terminal instead. Review the diff, then run `python tests/fresh.py --staged` before committing and pushing.

[Pages](https://github.com/koolestasian/koolestasian.github.io/actions/workflows/pages.yml) builds, checks and publishes only `dist/`. To roll back a published update with a clean working tree, use `git revert <commit-hash>`, rebuild, review and push the revert.

<details>
<summary>Files, custom interactions and optional tests</summary>

- `content/site.json` holds public settings and projects in display order. `content/<slug>.story.txt` holds optional prose. `content/media/*.crop.webp` holds sanitized crops. Never edit generated `dist/`. Reload the editor after file edits. Restart it after changing Python.
- For a custom interaction put `{{demo}}` between blank lines in a story and add `src/<slug>-demo.html`. That trusted HTML fragment can include local controls and inline JavaScript. Use `$$` for a literal dollar sign. Stage the fragment too. Public source files stay public even if a project is hidden.
- `content/evidence.json` pins the linked repositories. To reproduce the replay, copy `src/budget_probe.py.txt` as `budget_probe.py` into a separate [teamsim checkout](https://github.com/koolestasian/teamsim/tree/d70053583170a960072337d7136a73a10113aca2). Run `python budget_probe.py` there and compare with `src/budget.json`. The page switches among captured runs.
- `python build.py` and `python tests/check.py` run offline. `python tests/fresh.py` compares a build from tracked and unignored working files with `dist/`. Add `--staged` to check exactly the index.
- With Node, Playwright and Chrome available, run `node tests/site.cjs` against the running preview. Set `AXE_PATH` to axe-core's `axe.min.js` for accessibility scans. `python tests/fresh.py --editor` exercises editing in a disposable Git copy. `python tests/publish.py` exercises Publish against a disposable repo and a local stand-in for GitHub. `python tests/launch.py` checks the desktop launcher. No real clipboard writes.
- The Seattle day and night scenes and project art were generated for this site. The illustrated student is fictional. DM Sans is self-hosted with its OFL license.

</details>
