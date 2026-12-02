# ARGumentum — Specifications

## Architecture

| Aspect | Detail |
|---|---|
| App type | Static, client-side; all interaction in the browser |
| Hosting | github.io; GitHub Actions used only at app-generation time, never per user interaction |
| Text storage | None in this repo; passages fetched live at runtime |
| Sources | [PerseusTSV](https://github.com/mgbilby/PerseusTSV) (public) — wholly downstream; the app never parses TEI-XML and only consumes PerseusTSV's converted data |
| Text rows | `ref/speaker/text` TSVs verbatim from PerseusTSV (`data/texts/`, synced by `tools/build_library.py sync`); no client-side conversion |
| Caching | Cache Storage (`argumentum-v1`); the home page **Download** button caches the index and every available source text (local syncs, or the published PerseusTSV repo once `ARG_TSV_REMOTE` is set) |
| Local clone mode | If `data/texts/<urn>.tsv` files exist, they are used before the network |
| Local data | `data/texts/` is gitignored — generated locally, never committed |

## Repository layout

| Path | Purpose |
|---|---|
| `index.html` | Library page: the whole app — cascading selector (author / work / lang / ed / extents), pdf options (text font, notes font, paper), generate-pdf button, URN quick-jump, offline-prep button |
| `reader.html` | Digital reading page — deprecated (see ROADMAP.md); files kept for a future digital mode |
| `diglot.html` | Dual-language (diglot) reading page: landscape pages, ancient text left, English translation center, ruled Notes column right; single ↔ dual toggle buttons in both readers |
| `assets/data-source.js` | Edition index loader (`data/editions.jsonl`, JSONL) + text TSV fetch + Cache Storage offline layer |
| `data/editions.jsonl` | Vendored PerseusTSV `data_index.jsonl` (status/kind/lang/label + layer fields; only `status: ingested` rows are used) |
| `assets/app.js` | Library page logic (cascading selector, URN quick-jump, pdf generation) |
| `assets/reader.js` | Reader logic — deprecated with `reader.html` (see ROADMAP.md) |
| `assets/diglot.js` | Diglot logic: text↔translation alignment (exact refs, else proportional by character position), landscape pagination, notes block |
| `assets/app.css` | Styling (Scaife-inspired palette; Noto Serif/Sans) |
| `assets/pdf.js` | In-browser annotated-reading PDF generator (pdf-lib): exact-coordinate layout, ruled notes on every page, fillable Name/Course/Instructor/Date AcroForm fields; output is identical in every browser |
| `bibliography/corpus.bib` | Single BibTeX file with the corpus bibliography (extracted by idempotent `tools/build_bibliography.py` from local canonical Perseus clones: TEI headers first, `__cts__.xml` fallback); the generator parses it client-side and falls back to fetching the canonical TEI header, then to index metadata |
| `assets/generate.js` | Shared generation helpers (`ARG_GEN`): passage selection, Chicago 17 bibliography from `corpus.bib`, author-book-start-end.pdf filename, download |
| `assets/pdf-fonts.js` | Subsetted, base64-embedded DejaVu Serif/Serif-Bold/Sans with per-codepoint width tables (regenerate: `tools/make_pdf_assets.py`) |
| `assets/vendor/` | Vendored `pdf-lib` + `@pdf-lib/fontkit` browser builds |
| `data/editions.jsonl` | Vendored PerseusTSV `data_index.jsonl`: one JSON object per edition (status, cts_urn, kind, lang, work_urn, label, author, layer fields) |
| `data/abbreviations.tsv` | Subset abbreviations (Hom. Il.) → CTS work URNs |
| `subsets/*.csv` | Curated reading assignments (edit these to customize) |
| `tools/build_library.py` | Build-time tooling: vendors PerseusTSV data (index + text TSVs) into the app |
| `tools/setup-hooks.sh` | One-time wiring of the checked-in git hooks into a clone |
| `hooks/pre-push` | Enforces commit-identity rules at push time (author and committer must be mgbilby; no co-author/generated trailers); NOT bypassable with `--no-verify` |
| `hooks/pre-commit` | Same check at commit time (best-effort; `--no-verify` skips it) |
| `AGENTS.md` | Commit rules for automated agents (authorship, branch, no PRs/Issues) |

## CTS citation schemes

| Work type | Scheme | Examples |
|---|---|---|
| Epic / poetry | `book.line` | Homer, Vergil, Ovid |
| Lyric / odes | `book.poem.line` | Horace |
| Drama (one level) | `line` | Aeschylus, Sophocles, Euripides |
| Prose | `book.card` (+ `.a/.b` suffix for multi-paragraph units) | translations |

Line numbers therefore match the primary source editions.

## Dual-language (diglot) page

| Aspect | Behavior |
|---|---|
| Page | `diglot.html`; same deep links as the reader (`portion=`, `urn=`+`ranges=`, `title=`, `flow=`) plus `trans=<edition URN>` to pin a translation |
| Orientation | Landscape Letter (11×8.5) or A4; `@page size` matches; WYSIWYG |
| Layout | Ancient text \| rule \| translation \| rule \| ruled Notes column; notes are one continuous editable block per edition, shared with the single reader |
| Translation | English translation by default (auto-picked); the dropdown lists every indexed translation, preferencing eng, then fre/ger/ita — labeled with the language code |
| Alignment | Line-by-line on shared refs (verse translations); otherwise translation paragraphs are mapped onto ancient lines proportionally by character position within each book, split at sentence boundaries so no block exceeds a page |
| Mode toggle | Toolbar buttons in `reader.html` and `diglot.html` switch modes preserving the passage; "Open dual pane" on the library page |

## Deployment modes (all client-side, zero server responses)

| Mode | How it works |
|---|---|
| github.io page (published) | The published `mgbilby/ARGumentum` pages site; `ARG_INDEX_REMOTE` / `ARG_TSV_REMOTE` in `assets/data-source.js` are set to the published `mgbilby/PerseusTSV` raw URLs, pinned to the `v0.0.1` release tag, so texts/index fetch live from a stable pin (static files only). Cache Storage offline-prep works as usual. |
| Local download | `tools/download.sh` clones both public repos, vendors index + texts via `tools/build_library.py`, optionally serves on `http://127.0.0.1:8080` (`--serve`); `--all` syncs every ingested edition instead of just the curated subsets. |
| Developer clone | Sibling PerseusTSV clone (or `PERSEUS_TSV_ROOT`); `import-index` + `sync` refresh the vendored data. |

Every fetch targets a static file (JSONL index, TSVs, HTML/JS/CSS); no API
or server-side computation is involved at runtime.

## Running locally

| Step | Command / URL |
|---|---|
| Serve | `python3 -m http.server 8080 --bind 127.0.0.1` from the app directory |
| Library | `http://127.0.0.1:8080/` (plain `http://` — a TLS request to the HTTP server only produces 400 noise) |
| Passage deep link | `http://127.0.0.1:8080/reader.html?portion=Hom.+Il.+1.1-187` |
| Diglot deep link | `http://127.0.0.1:8080/diglot.html?portion=Hom.+Il.+1.1-187` |
| Direct URN link | `reader.html?urn=<work-urn>&ranges=1.1-209&lang=lat` |

- A local web server is required; browsers block `fetch()` on `file://` pages.
- Texts come from the vendored PerseusTSV TSVs (see Deployment modes); the
  offline-preparation button caches them in the browser.

## Build-time tooling (`tools/build_library.py`)

| Command | Effect |
|---|---|
| `import-index` | Vendor PerseusTSV's `data_index.jsonl` as `data/editions.jsonl` |
| `sync [--urn U] [--file F]` | Copy PerseusTSV's converted TSVs verbatim into `data/texts/`; with no URNs, syncs the curated subset primaries |
| `check-subsets` | Validate that subset entries resolve |

- The PerseusTSV clone is located as a sibling of this repo (or set `PERSEUS_TSV_ROOT`).
- `data/texts/` is gitignored — synced locally, never committed.
- PerseusTSV is now published at [github.com/mgbilby/PerseusTSV](https://github.com/mgbilby/PerseusTSV);
  `ARG_INDEX_REMOTE` / `ARG_TSV_REMOTE` in `assets/data-source.js` point at its
  raw URLs, pinned to the `v0.0.1` release tag, so the app fetches live from a
  stable pin — bump the tag to adopt a newer release, or set either to `null`
  to fall back to local syncs only.

## Curating a custom subset (instructor workflow)

1. Fork the repo.
2. Add a CSV to `subsets/` with columns `id,portion[,theme]`, using the
   abbreviations in `data/abbreviations.tsv`
   (e.g. `1,Verg. A. 1.1-209`, `2,Hor. Carm. 1.9 + 1.11 (48 lines)`).
3. Link a passage from your page or LMS as
   `reader.html?portion=Verg.+A.+1.1-209`
   (or `?urn=<work-urn>&ranges=1.1-209&lang=lat`); the text is fetched live
   on first open.

## Reader layout (per page)

| Zone | Behavior |
|---|---|
| Header row | Name / Course-Semester / Instructor (fillable) / Date (auto-populated); persists locally |
| Title row | "Annotated Reading of [work] [start]–[end] by [author]"; `+` appends another selection row (each with a concatenate \| paginate choice); `×` removes |
| Annotation grid | Annotatable text (left, with gutter line-number column) \| vertical rule \| notes block (right, single block, own font size 8–14pt, ruled paper) |
| Footer | `Page N` (measured pagination matching print) + citation crumb |

## Reader behavior

| Feature | Behavior |
|---|---|
| Extent selection | Adaptive: 1 level → line/line; 2 levels → book/line; 3 levels → book/poem (+line); nested choices filter by parent |
| Language | `grc \| lat \| eng` selector; switches among indexed editions/translations of the same work; fre/ger/ita translations appear automatically when Perseus indexes them (none exist in the canonical CTS repos yet) |
| Paper size | 8.5×11 (Letter) or A4; on-screen sheet = printed content width (WYSIWYG); `@page size` matches |
| Line spacing | Dropdown (1.0 / 1.15 / 1.5 / 2.0); text reflows; pagination re-measures automatically |
| Pagination | Measured from real layout; printed `Page N` footers match; running header repeats per page |
| Concatenate \| paginate | Per extra selection: reflow continuously, or break at a page boundary |
| Notes | Single continuous block, own font size (8–14pt), autosaved (`localStorage`), ruled paper for hand annotation |
| Line guides | Subtle row guides under text lines aid alignment in print |
| Speakers | Drama only; shown once on an offset row when the speaker changes |
| Print | Firefox title/URL blanking handled; pagination matches on-screen measurement |

## Commit-rule enforcement

| Layer | Mechanism | Strength |
|---|---|---|
| Instructions | `AGENTS.md` (run `tools/setup-hooks.sh` after cloning) | Advisory — followed by well-behaved agents |
| Local clone | `hooks/pre-commit` + `hooks/pre-push` via `git config core.hooksPath hooks` | `pre-push` cannot be skipped with `--no-verify`; rejects pushes whose new commits are not authored AND committed by mgbilby, or carry co-author/generated trailers |
| Server-side | GitHub rulesets (Settings → Rules → Rulesets): block force-push + deletion on `main`/`mistral-dev`, restrict `main` pushes to the owner, block `vibe/*` branch creation | Requires the repo to be public or GitHub Pro; enable when the repo is published for github.io |
| Repository settings | Issues and PRs disabled (Settings → General) | Already done |

- Texts: Perseus Digital Library / Open Greek and Latin corpora (CC BY-SA),
  converted to TSV by [PerseusTSV](https://github.com/mgbilby/PerseusTSV).
- The CTS URN of each edition is preserved in `data/editions.jsonl`;
  cite Perseus accordingly.

## Roadmap

- [x] Single-language annotated reading mode
- [x] Dual-language (diglot) mode: ancient text left, translation center, ruled Notes column right
      (landscape pages; translation URNs already indexed in `data/editions.jsonl`)
