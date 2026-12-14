# Edit my portfolio

Double-click **Portfolio studio** on your desktop. It opens the studio in your browser, with a visitor preview beside it. Both stay on this computer, and no terminal is needed. If the studio is already running, the icon reopens it. If its code has changed, for example after a `git pull`, the icon restarts it. It keeps running in the background until you sign out or restart. If it can't start, a message explains why.

The icon needs Python 3.12+ and a recent Chrome or Edge. To recreate it, run `python edit.py --shortcut` once. Without the icon, `python edit.py` runs the studio in a terminal at [127.0.0.1:4174](http://127.0.0.1:4174/), and Ctrl+C stops it.

## Choose what Home leads with

Open **Home**. **Home leads with** offers your introduction alone, a project, or one section of a project's story, listed by its heading. The homepage button opens exactly that place. A lead can have its own introduction and button text. Leave them empty to use the default introduction. Choose **Introduction only** to go back to the neutral start.

Home also shows its **Latest** line, if any. That is the newest dated project update or post. The site shows it for 90 days after its date, then hides it until something newer appears.

## Add or arrange projects

1. Choose **Projects → + Add project**. Enter a title, one sentence and an HTTPS link. Choose a **Placement**: a story page on Home, a story page kept off Home, or a repository link that opens straight from Home with no page here. For example, “Study timer” as a story becomes `/study-timer.html`. Check that address before the first save. Renaming the project later keeps its URL.
2. The preview beside the form updates as you type, in a private copy that stays where you scrolled. If an edit can't build yet, the caption says why and the preview waits. **Save & preview** writes your edits to this computer. If something fails, fix the message and save again.
3. Check **Night**, **Phone** and **Open site ↗**. Follow your new link yourself. The checks validate URLs and internal destinations, but don't contact external sites.

Home fits six projects. Studio warns past six, and saving asks you to move one off Home. Drag a project by its ⠿ grip, or use the arrows, to reorder cards and Next links. A published story can leave Home but keeps its URL. **Publication and updates** holds a dated “what changed” note, which can become the Latest line on Home. **Repository and evidence** holds the reviewed README revision and pinned source. **Hide as draft** takes the project, its About note, story, image and private source pin out of public files on save. Open a hidden project to restore it. **Remove project** drops it entirely from the list.

## Write posts, About and Philosophy

- **Writing → + New post** starts a private draft. Give it a title, a summary that says why to read it, the body and the real publication date. Add a revision date only for a substantial change. Link related projects. As you write, the preview shows the draft privately. **Preview edits** jumps to its page. Private previews expire 15 minutes after the last edit, or on the next save. **Include post** makes it public on the next save. The URL (`/writing-…html`) locks once included.
- The first included post adds **Writing** to the navigation and creates `/writing.html`, newest first. Until then, nothing about Writing appears on the site.
- **Pages → + Draft About** starts from your short bio. Include it once it tells more than Home does. Navigation then points About to `/about.html`. **Philosophy** starts as a section of About. Give it its own page when it grows. It needs an About page first.
- Drafts, their images and unfinished profiles stay in ignored `.local/` on this computer. Studio refuses empty pages, missing dates and links to hidden projects. Hiding a linked project removes the link and restores it with the project.

## Change words, images and profiles

- **Profile** edits your name, location, local clock, short About, portrait, contact invitation and public profiles. Use **+ X**, **+ Hugging Face**, **+ Google Scholar** or **+ Other link** and paste the exact public address. A profile stays private until it has a URL and **Show publicly** is checked. The first two public profiles appear beside your name, and all of them appear in Contact. The contact address is always your public UW email. **Site** edits the accent colors, page description, evidence sources, navigation, buttons and accessibility labels.
- Choose an image from outside this repo, or drop it onto the image field. Adjust zoom and position, then save. Only the framed WebP reaches disk. Choose the original again to reframe or replace it. Remove it to return to the illustration or photo-free layout.
- Open a project or post for its text. Separate paragraphs with blank lines. Use `## A heading`, `## {#an-id} A heading` for a section you want to link to, `[label](https://example.org/)`, `*emphasis*` and `{title}`. Leave `{{blocks}}`, `{#anchors}` and pinned evidence shortcuts in place.

**Undo** with **Discard edits** before saving or **Undo save** afterwards (up to ten local saves, including saves from earlier versions of Studio). If files changed outside Studio, the old history is kept as `.local/undo-….json` instead of being applied. Hidden projects, drafts and undo history live in ignored `.local/`. Back that up privately if moving computers. Everything committed to this public repo remains in Git history, even after hiding it. Keep originals and private notes outside the repo.

## Publish when ready

Click **Publish** in the studio header. It shows how many saved changes are waiting, for example **Publish · 2**, and reads **Live ✓** when the site already has your last save. Save first, since Publish only sends saved work.

The dialog lists what will go live and takes an optional note. **Publish now** checks a clean build from exactly the files Git will include, commits only `content/`, and pushes `main`. GitHub usually has it live in about a minute. Use **Watch the build ↗** to follow it, then check the [live site](https://koolestasian.github.io/) with Ctrl+Shift+R.

Publish stops without changing anything public if checks fail, if GitHub has newer commits (run `git pull` first), or if other files are staged. If the upload itself fails, your change stays as a local commit and **Publish** retries it.

To publish code changes, such as edits to `src/`, `build.py` or the studio, use a terminal instead. Review the diff, then run `python tests/fresh.py --staged` before committing and pushing.

[Pages](https://github.com/koolestasian/koolestasian.github.io/actions/workflows/pages.yml) builds, checks and publishes only `dist/`. To roll back a published update with a clean working tree, use `git revert <commit-hash>`, rebuild, review and push the revert.

<details>
<summary>Files, custom interactions and optional tests</summary>

- `content/site.json` holds public settings, profiles, pages and projects in display order. `content/<slug>.story.txt` holds optional prose, including `about`, `philosophy` and `writing-<slug>` pages. `content/media/*.crop.webp` holds sanitized crops. Never edit generated `dist/`. Reload the editor after file edits. Restart it after changing Python.
- For a custom interaction put `{{demo}}` between blank lines in a story and add `src/<slug>-demo.html`. That trusted HTML fragment can include local controls and inline JavaScript. Use `$$` for a literal dollar sign. Stage the fragment too. Public source files stay public even if a project is hidden.
- `content/evidence.json` pins the linked repositories. To reproduce the replay, copy `src/budget_probe.py.txt` as `budget_probe.py` into a separate [teamsim checkout](https://github.com/koolestasian/teamsim/tree/d70053583170a960072337d7136a73a10113aca2). Run `python budget_probe.py` there and compare with `src/budget.json`. The page switches among captured runs.
- `python build.py` and `python tests/check.py` run offline. `python tests/fresh.py` compares a build from tracked and unignored working files with `dist/`. Add `--staged` to check exactly the index.
- With Node, Playwright and Chrome available, run `node tests/site.cjs` against the running preview. Set `AXE_PATH` to axe-core's `axe.min.js` for accessibility scans. `python tests/fresh.py --editor` exercises editing in a disposable Git copy. `python tests/publish.py` exercises Publish against a disposable repo and a local stand-in for GitHub. `python tests/launch.py` checks the desktop launcher. No real clipboard writes.
- The Seattle day and night scenes and project art were generated for this site. The illustrated student is fictional. DM Sans is self-hosted with its OFL license.

</details>
