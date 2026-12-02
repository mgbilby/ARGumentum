# ARGumentum — Roadmap

Status: in development. Features below are parked, not abandoned; their code
is retained in the repo so the threads can be picked back up.

## Dual-language (diglot) reading mode — on hold for a future release

The dual-pane view (`diglot.html`, `assets/diglot.js`, and the related
`diglotURL` helper in `assets/app.js`) is temporarily deprecated as a user
option:

- The "Open dual pane" button has been removed from the library page.
- The single/dual mode toggle has been removed from the reader toolbar.
- The page remains reachable by direct URL (`diglot.html?<same params as
  reader.html>`) for development and testing; the files stay in the repo.

To restore it in a future release: re-add the `sel-open-diglot` button to
`index.html` and the `mode-dual` toggle button to `reader.html` — the
JavaScript is already in place and guarded for their absence.

## Digital reading view (single pane) - deprecated

ARGumentum is now a high-quality pdf generator: the library page builds the
reading and downloads the pdf directly, so the digital staging view is no
longer a user path.

- `reader.html`, `assets/reader.js`, and the reader entry points
  (`readerURL` in `assets/app.js`) are parked, not deleted; the files stay in
  the repo for a future release that wants a digital reading mode again.
- The "Open single pane" button on the library page became "generate pdf";
  all reader options (text font, notes font, paper size) moved to the
  library page, and the language/edition dropdowns already live there.
- The masthead fields (Name, Course/Semester, Instructor, Date) are
  fillable AcroForm fields in the generated pdf itself.
- Shared generation helpers (passage selection, bibliography, filename,
  download) live in `assets/generate.js` (`ARG_GEN`).

To restore a digital view: re-add an "Open single pane" button to
`index.html` pointing at the parked `reader.html`, and rewire
`readerURL` in `assets/app.js`.
