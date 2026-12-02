# Roadmap snippets

Parked code and logic removed from the live app, kept here for possible future
use. Each snippet notes the commit where it was removed and how to restore it.

## Line spacing control (single / 1.15 / 1.5 / double)

Removed from the single-pane reader toolbar because it interfered with the
per-page `.page-sheet` paginator (row budgets changed after wrapping, and the
sheet footer positions drifted). Restore together with a paginator pass that
re-measures after `--line-spacing` changes.

### HTML (reader.html, toolbar row 1)

```html
<label>line spacing
  <select id="spacing-select" aria-label="Line spacing">
    <option value="1.0">single</option>
    <option value="1.15" selected>1.15</option>
    <option value="1.5">1.5</option>
    <option value="2.0">double</option>
  </select></label>
```

### JS (assets/reader.js)

```js
const LS_SPACING = "argumentum:spacing";

function applyLineSpacing() {
  const sel = document.getElementById("spacing-select");
  const v = parseFloat(sel.value) || 1.15;
  localStorage.setItem(LS_SPACING, sel.value);
  document.getElementById("line-rows").style.setProperty("--line-spacing", v);
}

// at init:
applyLineSpacing();
document.getElementById("spacing-select").addEventListener("change", () => {
  applyLineSpacing();
  renderText();
});

// in generatePDF(), pass the user's choice through:
//   spacing: parseFloat(document.getElementById("spacing-select").value) || 1.15,
```

### CSS (assets/app.css)

```css
:root { --line-spacing: 1.15; }
.line-row { line-height: var(--line-spacing); }
/* .gap-marker also used line-height: var(--line-spacing) */
```

Both are still present in app.css (`--line-spacing`, now at 1.5) and its
`line-height` uses, so the PDF generator and the reader both currently use
the fixed 1.5 spacing.
