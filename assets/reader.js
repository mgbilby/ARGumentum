/* ARGumentum — annotated reading page (client-side only).
   WYSIWYG: the on-screen sheet matches the printed page width, so measured
   pagination on screen equals the printed pagination. */
"use strict";

/* ---------------------------------------------------------------- utils */

/* CTS refs: components are number + optional letter suffix ("62a"); compare
   numerically, then suffix alphabetically ("62" < "62a" < "62b" < "63"). */
function refComponents(ref) {
  return ref.split(".").map(x => {
    const m = x.match(/^(\d+)([a-zA-Z]*)$/);
    return m ? [parseInt(m[1], 10), m[2] || ""] : [NaN, x];
  });
}

function compareRefs(a, b) {
  const A = refComponents(a), B = refComponents(b);
  const n = Math.max(A.length, B.length);
  for (let i = 0; i < n; i++) {
    const x = A[i] || [0, ""], y = B[i] || [0, ""];
    const xl = isNaN(x[0]), yl = isNaN(y[0]);   /* label vs numeric level */
    if (xl !== yl) return xl ? 1 : -1;          /* numeric levels first */
    if (x[0] !== y[0] && !xl) return x[0] < y[0] ? -1 : 1;
    if (x[1] !== y[1]) return x[1] < y[1] ? -1 : 1;
  }
  return 0;
}

function refInRange(ref, start, end) {
  if (ref === start) return true;   /* exact start always belongs, label or numeric */
  if (compareRefs(ref, start) < 0) return false;
  if (!end) return true;
  if (compareRefs(ref, end) <= 0) return true;
  const e = refComponents(end), r = refComponents(ref);
  if (r.length > e.length) {
    if (r.slice(0, e.length).every((c, i) => c[0] === e[i][0] && c[1] === e[i][1])) return true;
  }
  return false;
}

function parseRangeToken(token, allRefs) {
  token = token.trim();
  const m = token.match(/^([\w.]+)(?:\s*-\s*([\w.]+))?$/);
  if (!m) return null;
  const startRaw = m[1];
  let endRaw = m[2];
  if (!endRaw) {
    const hasDeeper = allRefs.some(r => r.startsWith(startRaw + "."));
    const exact = allRefs.includes(startRaw);
    if (hasDeeper && !exact) {
      const prefix = startRaw + ".";
      const refs = allRefs.filter(r => r.startsWith(prefix));
      return refs.length ? { start: refs[0], end: refs[refs.length - 1] } : null;
    }
    endRaw = startRaw;
  } else if (!endRaw.includes(".") && startRaw.includes(".")) {
    endRaw = startRaw.split(".").slice(0, -1).join(".") + "." + endRaw;
  }
  return { start: startRaw, end: endRaw };
}

function selectLines(rows, ranges) {
  const out = [];
  for (const range of ranges) {
    const inRange = rows.filter(r => refInRange(r.ref, range.start, range.end));
    if (inRange.length) {
      if (out.length) {
        out.push({ gap: true, flow: range.flow || "concat",
                   after: out[out.length - 1].ref, before: inRange[0].ref });
      }
      out.push(...inRange);
    }
  }
  return out;
}

/* ---------------------------------------------------------------- state */

const state = {
  urn: null,
  edition: null,
  lang: "",
  title: "",
  author: "",
  source: "",
  rows: [],
  ranges: [],
  notes: "",          // single notes block text
  notesFont: 10,      // pt
  layerNames: "",     // layer_names from the index ("book|line")
  partial: false,     // upstream conversion known incomplete
  index: [],
};

/* ancient text first, then translations by preference; a language shows in
   the dropdown only when the index lists an edition of that language */
const ARG_LANGS = ["grc", "lat", "eng", "fre", "ger", "ita"];

const LS_PREFIX = "argumentum:notes:";
const LS_FIELDS = "argumentum:header-fields";
const LS_PAPER = "argumentum:paper";
const LS_TEXTFONT = "argumentum:text-font";

const PAPER = {
  letter: { w: 8.5, h: 11 },
  a4: { w: 8.27, h: 11.69 },
};
const MARGIN_IN = 0.6;

function notesKey() { return LS_PREFIX + state.edition; }

function loadNotes() {
  state.notes = "";
  state.notesFont = 10;
  try {
    const saved = JSON.parse(localStorage.getItem(notesKey()) || "null");
    if (saved && typeof saved.text === "string") {
      state.notes = saved.text;
      state.notesFont = saved.font || 10;
      return;
    }
    if (saved && typeof saved === "object") {
      /* migrate the original per-line notes into the single block */
      state.notes = Object.keys(saved).sort(compareRefs)
        .map(k => saved[k]).filter(Boolean).join("\n");
    }
  } catch (e) { /* ignore */ }
}

let saveTimer = null;
function saveNotes() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    localStorage.setItem(notesKey(), JSON.stringify({ text: state.notes, font: state.notesFont }));
  }, 250);
}

function saveHeaderFields() {
  const data = {};
  for (const id of ["f-name", "f-course", "f-instructor"]) {
    data[id] = document.getElementById(id).value;
  }
  localStorage.setItem(LS_FIELDS, JSON.stringify(data));
}

function loadHeaderFields() {
  try {
    const data = JSON.parse(localStorage.getItem(LS_FIELDS) || "{}");
    for (const [id, val] of Object.entries(data)) {
      const el = document.getElementById(id);
      if (el && val) el.value = val;
    }
  } catch (e) { /* ignore */ }
}

/* ---------------------------------------------------------------- data */

async function loadIndexRows() {
  if (state.index.length) return;
  try {
    const idx = await argLoadIndex();
    state.index = idx.editions;
  } catch (e) { state.index = []; }
}

function editionCandidates(urn, lang) {
  const candidates = state.index.filter(r =>
    r.cts_urn === urn || r.work_urn === urn);
  const ordered = [];
  const push = r => { if (r && !ordered.includes(r)) ordered.push(r); };
  for (const r of candidates) if (lang && r.lang === lang) push(r);
  for (const r of candidates) if (r.kind === "edition" && (r.lang === "grc" || r.lang === "lat")) push(r);
  for (const r of candidates) if (r.kind === "translation" && r.lang === "eng") push(r);
  for (const r of candidates) push(r);
  return ordered.map(r => r.cts_urn);
}

function resolveEdition(urn, lang) {
  return editionCandidates(urn, lang)[0] || urn;
}

async function loadEdition(urn, lang) {
  await loadIndexRows();
  let loaded = null;
  for (const candidate of editionCandidates(urn, lang)) {
    try {
      loaded = await argLoadTextRows(candidate);
      state.edition = candidate;
      break;
    } catch (e) { /* try the next candidate edition */ }
  }
  if (!loaded) {
    const wanted = resolveEdition(urn, lang);
    throw new Error(`no text source for ${wanted}. Run the offline-source ` +
      "preparation on the library page, or check your connection.");
  }
  state.rows = loaded;   /* TSV order is document order; keep it (labels like
                            "front" would not survive a global ref sort) */
  state.biblio = undefined;
  const rec = state.index.find(r => r.cts_urn === state.edition);
  if (rec) {
    state.title = rec.work_title || "";
    state.author = rec.author || "";
    state.source = rec.source || "";
    state.lang = rec.lang || "";
    state.layerNames = rec.layers && rec.layers.length ? rec.layer_names : "";
    state.partial = rec.partial || false;
  }
  renderLangSelect();
  renderEditionSelect();
}

function renderLangSelect() {
  const sel = document.getElementById("lang-select");
  const self = state.index.find(x => x.cts_urn === state.edition) || {};
  const versions = state.index.filter(r => r.work_urn === self.work_urn);
  const langs = [...new Set(versions.map(v => v.lang).filter(Boolean))]
    .filter(l => ARG_LANGS.includes(l));
  const order = ARG_LANGS.filter(l => langs.includes(l));
  sel.innerHTML = "";
  for (const l of order) {
    const opt = document.createElement("option");
    opt.value = l;
    opt.textContent = l;
    if (l === state.lang) opt.selected = true;
    sel.appendChild(opt);
  }
  sel.style.display = order.length ? "" : "none";
}

/* edition selector: every edition/translation of the current work, the
   loaded one first; hidden when the work has only one */
function renderEditionSelect() {
  const sel = document.getElementById("edition-select");
  if (!sel) return;
  const self = state.index.find(x => x.cts_urn === state.edition) || {};
  const versions = state.index.filter(r => r.work_urn === self.work_urn);
  const ordered = [];
  const push = r => { if (r && !ordered.includes(r)) ordered.push(r); };
  for (const r of versions) if (r.lang === state.lang) push(r);
  for (const r of versions) push(r);
  sel.innerHTML = "";
  for (const r of ordered) {
    const opt = document.createElement("option");
    opt.value = r.cts_urn;
    opt.textContent = r.cts_urn.split(":").pop().split(".").pop();
    if (r.cts_urn === state.edition) opt.selected = true;
    sel.appendChild(opt);
  }
  sel.style.display = ordered.length > 1 ? "" : "none";
}

/* ------------------------------------------------------- page geometry */

function paperSize() {
  return localStorage.getItem(LS_PAPER) || "letter";
}

function applyPaperSize(size) {
  size = size || paperSize();
  const p = PAPER[size] || PAPER.letter;
  localStorage.setItem(LS_PAPER, size);
  let style = document.getElementById("page-size-style");
  if (!style) {
    style = document.createElement("style");
    style.id = "page-size-style";
    document.head.appendChild(style);
  }
  style.textContent =
    `@page { size: ${size} portrait; margin: ${MARGIN_IN}in; }\n` +
    `.page-wrap { width: ${(p.w - 2 * MARGIN_IN).toFixed(2)}in; }`;
  document.getElementById("paper-size").value = size;
}

function pageContentHeightPx() {
  const p = PAPER[paperSize()] || PAPER.letter;
  return Math.floor((p.h - 2 * MARGIN_IN) * 96);
}

function applyTextFont() {
  const sel = document.getElementById("text-font-select");
  state.textFont = parseInt(sel.value, 10) || 12;
  try { localStorage.setItem(LS_TEXTFONT, sel.value); } catch (e) {}
  document.documentElement.style.setProperty("--text-font", state.textFont + "pt");
  schedulePaginate();
}

function applyNotesFont() {
  const sel = document.getElementById("notes-font-select");
  state.notesFont = parseInt(sel.value, 10) || 10;
  document.getElementById("notes-block").style.fontSize = state.notesFont + "pt";
  saveNotes();
}

/* pagination: measure the actual layout, then wrap each logical page in a
   fixed-height .page-sheet so the digital staging view breaks exactly where
   the printed page does — hard breaks for both text and notes columns */
function paginate() {
  const host = document.getElementById("line-rows");
  const pageHead = document.getElementById("page-head");
  const gridHeading = document.querySelector(".grid-heading");
  const gridBody = document.querySelector(".grid-body");
  const notesPane = document.querySelector(".notes-pane");
  const notesBlock = document.getElementById("notes-block");
  const annotationGrid = document.querySelector(".annotation-grid");

  unwrapSheets(host, notesPane, notesBlock, gridHeading, gridBody);

  const contentH = pageContentHeightPx();
  const footReserve = 34;
  const head1 = pageHead.offsetHeight + (gridHeading ? gridHeading.offsetHeight : 0);
  const headN = Math.max(head1 - 120, 40);   // later pages: no masthead/title

  const rows = Array.from(host.children);
  let pages = [[]];
  let used = 0;
  let budget = contentH - head1 - footReserve;

  for (const row of rows) {
    if (row.dataset.gap === "page") {
      if (used > 0) {
        pages.push([]);
        budget = contentH - headN - footReserve;
        used = 0;
      }
      row.remove();
      continue;
    }
    const h = row.offsetHeight + 1;
    if (used > 0 && used + h > budget) {
      pages.push([]);
      budget = contentH - headN - footReserve;
      used = 0;
    }
    pages[pages.length - 1].push(row);
    used += h;
  }
  if (!pages[pages.length - 1].length) pages.pop();

  if (pages.length) {
    /* page 1 shares the printed page with the masthead (#page-head above
       the grid), so its sheet is shorter and has no running header */
    const headOnly = head1 - (gridHeading ? gridHeading.offsetHeight : 0);
    pages.forEach((rowsInPage, i) => {
      const h = i === 0 ? contentH - headOnly : contentH;
      const sheet = makeSheet(rowsInPage, i, h, gridHeading, notesBlock);
      annotationGrid.appendChild(sheet);
    });
    if (gridHeading) gridHeading.style.display = "none";
    if (gridBody) gridBody.style.display = "none";
  }

  document.getElementById("page-count").textContent = String(pages.length);
}

/* move rows back out of any previous .page-sheet elements, restore the
   live notes block to its pane, and unhide the original grid */
function unwrapSheets(host, notesPane, notesBlock, gridHeading, gridBody) {
  document.querySelectorAll(".page-sheet").forEach(sheet => {
    const text = sheet.querySelector(".page-text");
    if (text) {
      Array.from(text.children).forEach(el => host.appendChild(el));
    }
    sheet.remove();
  });
  if (notesBlock && notesPane && notesBlock.parentNode !== notesPane) {
    notesPane.appendChild(notesBlock);
  }
  if (gridHeading) gridHeading.style.display = "";
  if (gridBody) gridBody.style.display = "";
}

/* build one fixed-height page sheet: running header, column headings,
   body grid (text | divider | ruled notes), and a "Page N" footer */
function makeSheet(rowsInPage, index, height, gridHeading, notesBlock) {
  const sheet = document.createElement("div");
  sheet.className = "page-sheet";
  sheet.style.height = height + "px";

  if (index > 0) {
    const rh = document.createElement("div");
    rh.className = "page-running-header";
    rh.textContent = document.getElementById("running-header").textContent;
    sheet.appendChild(rh);
  }

  if (gridHeading) sheet.appendChild(gridHeading.cloneNode(true));

  const body = document.createElement("div");
  body.className = "page-body";
  const text = document.createElement("div");
  text.className = "page-text";
  rowsInPage.forEach(el => text.appendChild(el));
  const divider = document.createElement("div");
  divider.className = "divider";
  const notes = document.createElement("div");
  notes.className = "page-notes";
  if (index === 0 && notesBlock) {
    notesBlock.style.minHeight = "";
    notes.appendChild(notesBlock);
  }
  body.appendChild(text);
  body.appendChild(divider);
  body.appendChild(notes);
  sheet.appendChild(body);

  const pe = document.createElement("div");
  pe.className = "page-end";
  pe.textContent = `Page ${index + 1}`;
  sheet.appendChild(pe);

  return sheet;
}

/* ---------------------------------------------------------------- UI */

function fmtRefBreadcrumbs(ref) {
  return state.layerNames ? argRefBreadcrumbs(ref, state.layerNames).join(" · ") : ref;
}

function fmtRange(r) {
  const s = r.start, e = r.end;
  if (s === e) return fmtRefBreadcrumbs(s);
  const sParts = s.split("."), eParts = e.split(".");
  if (sParts.slice(0, -1).join(".") === eParts.slice(0, -1).join(".")) {
    return `${fmtRefBreadcrumbs(s)}–${eParts[eParts.length - 1]}`;
  }
  return `${fmtRefBreadcrumbs(s)} – ${fmtRefBreadcrumbs(e)}`;
}

/* short work URN: tlgNNNN.tlgNNNN (e.g. tlg0085.tlg005) */
function shortUrn(urn) {
  const parts = (urn || "").split(":").pop().split(".");
  return parts.slice(0, 2).join(".");
}

/* reader status line (errors only; hidden otherwise) */
function setReaderStatus(msg) {
  const el = document.getElementById("reading-title");
  if (!el) return;
  el.textContent = msg;
  el.hidden = !msg;
}

/* citation-style label used as the printed document title */
function printTitle() {
  const title = state.title || (state.urn || "").split(":").pop() || "ARGumentum";
  let label = `${state.author ? state.author + ", " : ""}${title}`;
  if (state.ranges.length) label += ` ${state.ranges.map(fmtRange).join(" & ")}`;
  return label;
}

function renderTitleRow() {
  const title = state.title || state.urn.split(":").pop();
  setReaderStatus("");
  document.title = `ARGumentum — ${title}`;

  const host = document.getElementById("range-rows");
  host.innerHTML = "";
  state.ranges.forEach((r, i) => {
    const row = document.createElement("span");
    row.className = "range-row";
    if (i > 0) {
      const amp = document.createElement("span");
      amp.className = "amp";
      amp.textContent = "&";
      row.appendChild(amp);
    }
    const start = document.createElement("input");
    start.value = r.start;
    start.setAttribute("aria-label", `range ${i + 1} start`);
    start.size = 5;
    const dash = document.createElement("span");
    dash.textContent = "–";
    const end = document.createElement("input");
    end.value = r.end;
    end.setAttribute("aria-label", `range ${i + 1} end`);
    end.size = 5;
    const apply = () => {
      r.start = start.value.trim();
      r.end = end.value.trim();
      updateURL();
      renderText();
    };
    start.addEventListener("change", apply);
    end.addEventListener("change", apply);
    row.appendChild(start);
    row.appendChild(dash);
    row.appendChild(end);
    const add = document.createElement("button");
    add.className = "add-range-btn";
    add.textContent = "+";
    add.title = "Add another passage range";
    add.addEventListener("click", () => {
      const last = state.ranges[state.ranges.length - 1];
      const nextStart = last ? last.end : "";
      state.ranges.push({ start: nextStart, end: nextStart, flow: "concat" });
      renderTitleRow();
    });
    row.appendChild(add);
    if (state.ranges.length > 1) {
      const del = document.createElement("button");
      del.className = "add-range-btn";
      del.textContent = "×";
      del.title = "Remove this range";
      del.addEventListener("click", () => {
        state.ranges.splice(i, 1);
        renderTitleRow();
        renderText();
      });
      row.appendChild(del);
    }
    host.appendChild(row);
  });
}

function makeGapMarker(gap) {
  if (gap.flow === "page") {
    const marker = document.createElement("div");
    marker.className = "page-break-marker";
    marker.dataset.gap = "page";
    return marker;
  }
  const gapEl = document.createElement("div");
  gapEl.className = "gap-marker";
  gapEl.innerHTML = `<em>· · ·</em>&nbsp; <span>${gap.after} → ${gap.before}</span>`;
  return gapEl;
}

function makeLineRow(row, inlineSpeaker) {
  const div = document.createElement("div");
  div.className = "line-row";
  div.dataset.ref = row.ref;

  const ln = document.createElement("span");
  ln.className = "ln";
  ln.textContent = row.ref.split(".").pop();

  const txt = document.createElement("span");
  txt.className = "line-text";
  if (inlineSpeaker) {
    const sp = document.createElement("span");
    sp.className = "inline-speaker";
    sp.textContent = inlineSpeaker;
    txt.appendChild(sp);
  }
  txt.appendChild(document.createTextNode(row.text));

  div.appendChild(ln);
  div.appendChild(txt);
  return div;
}

/* speaker name on its own offset row, only when the speaker changes */
function makeSpeakerRow(name) {
  const div = document.createElement("div");
  div.className = "speaker-row";
  div.innerHTML = `<span></span><span class="speaker-name"></span>`;
  div.querySelector(".speaker-name").textContent = name;
  return div;
}

function renderText() {
  const host = document.getElementById("line-rows");
  const notesBlock = document.getElementById("notes-block");
  const notesPane = document.querySelector(".notes-pane");
  const gridHeading = document.querySelector(".grid-heading");
  const gridBody = document.querySelector(".grid-body");
  unwrapSheets(host, notesPane, notesBlock, gridHeading, gridBody);
  host.innerHTML = "";

  if (!state.ranges.length) {
    state.ranges = [{
      start: state.rows[0] ? state.rows[0].ref : "1",
      end: state.rows.length ? state.rows[state.rows.length - 1].ref : "1",
      flow: "concat",
    }];
    renderTitleRow();
  }

  const selected = selectLines(state.rows, state.ranges.filter(r => r.start && r.end));
  /* speakers are always shown when the TSV speaker column is populated */
  const showSpeakers = true;

  /* PerseusTSV attributes speakers per line, so a speech can change speaker
     on every line (rapid dialogue). A change opens a speaker run: runs of
     two or more lines get a stacked speaker row; a one-line run gets a
     compact inline label so the text stays readable. */
  const runLen = new Array(selected.length).fill(0);
  for (let k = selected.length - 1; k >= 0; k--) {
    const row = selected[k];
    if (row.gap || !row.speaker) continue;
    if (k + 1 < selected.length && !selected[k + 1].gap &&
        selected[k + 1].speaker === row.speaker) runLen[k] = runLen[k + 1] + 1;
    else runLen[k] = 1;
  }

  let lastSpeaker = "";
  for (let k = 0; k < selected.length; k++) {
    const row = selected[k];
    if (row.gap) {
      host.appendChild(makeGapMarker(row));
      lastSpeaker = "";
      continue;
    }
    let inlineSpeaker = "";
    if (showSpeakers && row.speaker && row.speaker !== lastSpeaker) {
      if (runLen[k] === 1) inlineSpeaker = row.speaker;
      else host.appendChild(makeSpeakerRow(row.speaker));
      lastSpeaker = row.speaker;
    }
    if (!row.speaker) lastSpeaker = "";
    host.appendChild(makeLineRow(row, inlineSpeaker));
  }

  document.getElementById("work-crumb").textContent =
    [shortUrn(state.urn), state.author, state.title || state.urn]
      .filter(Boolean).join(" · ");

  document.getElementById("running-header").textContent =
    `${shortUrn(state.urn)} · ${(state.author || "").toUpperCase()} · ${(state.title || "").toUpperCase()} · ` +
    `${state.ranges.map(fmtRange).join(" & ")}`;

  renderBibliography();
  updateURL();
  schedulePaginate();
  ensureBibliography();
}

/* ------------------------------------------------ bibliography */

/* Chicago-style entry for the edition the reading was taken from. Sourced
   from the canonical Perseus TEI header (titleStmt + sourceDesc/biblStruct),
   cached per URN in localStorage. */
function canonicalXmlUrl(urn) {
  const m = (urn || "").match(/^urn:cts:(greekLit|latinLit):([^.]+)\.([^.]+)\.(.+)$/);
  if (!m) return "";
  const repo = m[1] === "latinLit" ? "canonical-latinLit" : "canonical-greekLit";
  return `https://raw.githubusercontent.com/PerseusDL/${repo}/master/data/${m[2]}/${m[3]}/${m[2]}.${m[3]}.${m[4]}.xml`;
}

function textOf(xml, re) {
  const m = xml.match(re);
  return m ? m[1].replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim() : "";
}

/* minimal BibTeX reader for bibliography/corpus.bib: @book entries keyed by
   the edition URN tail */
function parseBibtex(text) {
  const out = {};
  const re = /@book\{([^,\s]+),([\s\S]*?)\n\}/g;
  let m;
  while ((m = re.exec(text))) {
    const fields = {};
    const fre = /(\w+)\s*=\s*\{([\s\S]*?)\}(?=,\s*(?:\n|$))/g;
    let f;
    while ((f = fre.exec(m[2]))) fields[f[1].toLowerCase()] = f[2].trim();
    out[m[1]] = fields;
  }
  return out;
}

/* Chicago Manual of Style 17 entry from corpus.bib fields */
function chicagoFromFields(f, fallbackTitle) {
  const author = f.author || "";
  const title = f.title || fallbackTitle || "";
  const translator = f.translator || "";
  const series = f.series || "";
  const address = f.address || "";
  const publisher = f.publisher || "";
  const year = f.year || "";

  const parts = [];
  if (author) parts.push(author + ".");
  if (title) parts.push(`<em>${title}</em>.`);
  if (translator) parts.push(`Translated by ${translator}.`);
  if (series) parts.push(series + ".");
  if (address && publisher) parts.push(`${address}: ${publisher}${year ? ", " + year + "." : "."}`);
  else if (publisher) parts.push(publisher + (year ? ", " + year + "." : "."));
  else if (year) parts.push(year + ".");
  if (parts.length < 2) return "";
  if (!publisher) parts.push("Perseus Digital Library.");
  return parts.join(" ");
}

/* build a Chicago Manual of Style 17 bibliography entry from a TEI header */
function chicagoFromTei(xml) {
  const head = (xml.match(/<teiHeader>[\s\S]*?<\/teiHeader>/) || [""])[0];
  if (!head) return "";
  const monogr = (head.match(/<sourceDesc>[\s\S]*?<\/sourceDesc>/) || [head])[0];
  const author = textOf(monogr, /<author>([^<]*)<\/author>/) ||
                 textOf(head, /<author>([^<]*)<\/author>/) || state.author || "";
  let title = "";
  const titles = monogr.match(/<title>([^<]*)<\/title>/);
  if (titles) title = titles[1].trim();
  if (!title) {
    const ts = head.match(/<titleStmt>[\s\S]*?<\/titleStmt>/);
    if (ts) {
      const t = ts[0].match(/<title>([^<]*)<\/title>/);
      if (t) title = t[1].trim();
    }
  }
  if (!title) title = state.title || "";
  const translator = textOf(monogr, /<editor[^>]*role="translator">([^<]*)<\/editor>/) ||
                    textOf(head, /<editor[^>]*role="translator">([^<]*)<\/editor>/);
  const series = textOf(monogr, /<series>[\s\S]*?<title>([^<]*)<\/title>/);
  const place = textOf(monogr, /<pubPlace>([^<]*)<\/pubPlace>/);
  const publisher = textOf(monogr, /<publisher>([^<]*)<\/publisher>/);
  const date = textOf(monogr, /<imprint>[\s\S]*?<date>([^<]*)<\/date>/)
                 .replace(/(\d{4})-(\d{1,4})/, "$1–$2");

  const parts = [author + "."];
  if (title) parts.push(`<em>${title}</em>.`);
  if (translator) parts.push(`Translated by ${translator}.`);
  if (series) parts.push(`${series}.`);
  if (place && publisher) parts.push(`${place}: ${publisher}${date ? ", " + date + "." : "."}`);
  else if (publisher) parts.push(publisher + (date ? ", " + date + "." : "."));
  else if (date) parts.push(date + ".");
  if (parts.length < 2) return "";
  return parts.join(" ");
}

async function ensureBibliography() {
  if (state.biblio !== undefined) return;
  const cacheKey = "argumentum:bib:" + state.urn;
  let entry = null;
  try { entry = JSON.parse(localStorage.getItem(cacheKey) || "null"); } catch (e) {}
  if (entry === null) {
    /* 1. corpus bibliography (bibliography/corpus.bib, tools/build_bibliography.py) */
    if (state.bibData === undefined) {
      try {
        const res = await fetch("bibliography/corpus.bib");
        state.bibData = res.ok ? parseBibtex(await res.text()) : {};
      } catch (e) { state.bibData = {}; }
    }
    const fields = state.bibData[(state.urn || "").split(":").pop()];
    if (fields) entry = chicagoFromFields({ author: state.author, ...fields }, state.title);
    /* 2. canonical Perseus TEI header, fetched live */
    if (!entry) {
      const url = canonicalXmlUrl(state.urn);
      if (url) {
        try {
          const res = await fetch(url);
          if (res.ok) {
            const xml = (await res.text()).slice(0, 30000);
            entry = chicagoFromTei(xml);
          }
        } catch (e) { /* offline or missing */ }
      }
    }
    if (!entry) {
      /* fallback: index metadata only */
      const bits = [state.author ? state.author + "." : ""];
      if (state.title) bits.push(`<em>${state.title}</em>.`);
      bits.push("Perseus Digital Library.");
      entry = bits.filter(Boolean).join(" ");
    }
    try { localStorage.setItem(cacheKey, JSON.stringify(entry)); } catch (e) {}
  }
  state.biblio = entry;
  renderBibliography();
  schedulePaginate();
}

/* append the entry at the very end of the annotatable-text column: when
   pages are already wrapped, that is the last sheet's text column */
function renderBibliography() {
  document.querySelectorAll(".bibliography-entry").forEach(el => el.remove());
  if (!state.biblio) return;
  const div = document.createElement("div");
  div.className = "bibliography-entry";
  div.innerHTML = state.biblio;
  const pageTexts = document.querySelectorAll(".page-sheet .page-text");
  const host = pageTexts.length ? pageTexts[pageTexts.length - 1]
                                : document.getElementById("line-rows");
  host.appendChild(div);
}

let paginateTimer = null;
function schedulePaginate() {
  clearTimeout(paginateTimer);
  paginateTimer = setTimeout(() => {
    paginate();
    const notes = document.getElementById("notes-block");
    const pane = document.getElementById("text-pane");
    if (notes && pane && !document.querySelector(".page-sheet")) {
      notes.style.minHeight = pane.offsetHeight + "px";
    }
  }, 60);
}

function updateURL() {
  const p = new URLSearchParams();
  p.set("urn", state.urn);
  if (state.ranges.length) {
    p.set("ranges", state.ranges.map(r => r.start === r.end ? r.start : `${r.start}-${r.end}`).join(","));
  }
  if (state.title) p.set("title", state.title);
  if (state.lang) p.set("lang", state.lang);
  if (state.ranges.some(r => r.flow === "page")) {
    p.set("flow", state.ranges.map(r => r.flow || "concat").join(","));
  }
  window.history.replaceState(null, "", "reader.html?" + p.toString());
}

/* ---------------------------------------------------------------- init */

let savedTitle = "";

async function init() {
  const params = new URLSearchParams(location.search);
  const dateField = document.getElementById("f-date");
  dateField.value = new Date().toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
  loadHeaderFields();
  for (const id of ["f-name", "f-course", "f-instructor"]) {
    document.getElementById(id).addEventListener("input", saveHeaderFields);
  }

  /* reading-mode toggle: same passage, diglot page (landscape).
     The dual-pane mode is temporarily deprecated — see ROADMAP.md — so the
     toggle may not be present; the diglot page is only reached by direct URL. */
  const modeDual = document.getElementById("mode-dual");
  if (modeDual) modeDual.addEventListener("click", () => {
    location.href = "diglot.html" + location.search;
  });

  /* Browsers print <title> (and the URL) in their default page header; while
     printing, show a clean citation-style label so the header reads like a
     proper document (the URL remains unless Headers & Footers is set to blank
     in the print dialog). */
  window.addEventListener("beforeprint", () => {
    savedTitle = document.title;
    document.title = printTitle();
    schedulePaginate();
  });
  window.addEventListener("afterprint", () => {
    if (savedTitle) document.title = savedTitle;
  });

  let urn = params.get("urn");
  let rangeTokens = (params.get("ranges") || "").split(",").map(s => s.trim()).filter(Boolean);
  state.lang = params.get("lang") || "";

  const portion = params.get("portion");
  if (!urn && portion) {
    const resolved = resolvePortion(portion, await loadAbbreviations());
    if (resolved) {
      urn = resolved.urn;
      if (!rangeTokens.length) rangeTokens = resolved.tokens;
    }
  }

  document.getElementById("edition-select").addEventListener("change", async (ev) => {
    const urn = ev.target.value;
    if (!urn || urn === state.edition) return;
    try {
      await loadEdition(urn, "");
      state.ranges = [{
        start: state.rows[0] ? state.rows[0].ref : "1",
        end: state.rows.length ? state.rows[state.rows.length - 1].ref : "1",
        flow: "concat",
      }];
      loadNotes();
      applyNotesFont();
      document.getElementById("notes-block").innerText = state.notes;
      renderTitleRow();
      renderText();
    } catch (e) {
      document.getElementById("line-rows").innerHTML = `<p class="empty-note">${e.message}</p>`;
    }
  });

  document.getElementById("lang-select").addEventListener("change", async (ev) => {
    state.lang = ev.target.value;
    try {
      await loadEdition(state.urn, state.lang);
      state.ranges = [{
        start: state.rows[0] ? state.rows[0].ref : "1",
        end: state.rows.length ? state.rows[state.rows.length - 1].ref : "1",
        flow: "concat",
      }];
      loadNotes();
      applyNotesFont();
      document.getElementById("notes-block").innerText = state.notes;
      renderText();
    } catch (e) {
      document.getElementById("line-rows").innerHTML = `<p class="empty-note">${e.message}</p>`;
    }
  });

  if (!urn) {
    setReaderStatus("No passage selected — go back to the library.");
    return;
  }
  state.urn = urn;

  try {
    await loadEdition(urn, state.lang);
  } catch (e) {
    setReaderStatus("Text unavailable");
    document.getElementById("line-rows").innerHTML =
      `<p class="empty-note">${e.message}</p>`;
    return;
  }

  if (params.get("title")) state.title = params.get("title");
  loadNotes();

  if (!rangeTokens.length && state.rows.length) {
    rangeTokens = [`${state.rows[0].ref}-${state.rows[state.rows.length - 1].ref}`];
  }
  const flowTokens = (params.get("flow") || "").split(",").map(s => s.trim());
  state.ranges = rangeTokens
    .map(t => parseRangeToken(t, state.rows.map(r => r.ref)))
    .filter(Boolean)
    .map((r, i) => ({ ...r, flow: flowTokens[i] === "page" ? "page" : "concat" }));

  applyPaperSize();
  applyNotesFont();
  const textFontSel = document.getElementById("text-font-select");
  try {
    const storedTextFont = localStorage.getItem(LS_TEXTFONT);
    if (storedTextFont && [...textFontSel.options].some(o => o.value === storedTextFont)) textFontSel.value = storedTextFont;
  } catch (e) {}
  applyTextFont();
  textFontSel.addEventListener("change", () => { applyTextFont(); renderText(); });
  document.getElementById("notes-font-select").addEventListener("change", applyNotesFont);
  document.getElementById("paper-size").addEventListener("change", () => {
    applyPaperSize(document.getElementById("paper-size").value);
    renderText();
  });
  /* generate the PDF directly with pdf-lib: identical output in every
     browser, ruled notes on every page, fillable masthead fields */
  async function generatePDF() {
    try {
      const selected = selectLines(state.rows, state.ranges.filter(r => r.start && r.end));
      const bytes = await ARG_PDF.generate({
        selected,
        runHeader: document.getElementById("running-header").textContent,
        docTitle: `${state.author ? state.author + ", " : ""}${state.title} ` +
          `${state.ranges.map(fmtRange).join(" & ")}`,
        paper: paperSize(),
        textFont: state.textFont || 12,
        spacing: 1.5,
        notesFont: state.notesFont || 10,
        notes: document.getElementById("notes-block").innerText,
        biblio: (state.biblio || "").replace(/<\/?em>/g, ""),
        fields: {
          name: document.getElementById("f-name").value,
          course: document.getElementById("f-course").value,
          instructor: document.getElementById("f-instructor").value,
          date: document.getElementById("f-date").value,
        },
      });
      const blob = new Blob([bytes], { type: "application/pdf" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = ("ARGumentum " + (state.title || "reading") + ".pdf").replace(/\s+/g, " ");
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    } catch (e) {
      setReaderStatus("PDF generation failed: " + e.message);
    }
  }
  document.getElementById("print-btn").addEventListener("click", generatePDF);
  document.getElementById("clear-headers").addEventListener("click", () => {
    ["f-name", "f-course", "f-instructor"].forEach(id => {
      document.getElementById(id).value = "";
    });
    saveHeaderFields();
  });
  document.getElementById("clear-notes").addEventListener("click", () => {
    if (!confirm("Clear all notes for this work?")) return;
    state.notes = "";
    document.getElementById("notes-block").innerText = "";
    saveNotes();
  });

  const notesBlock = document.getElementById("notes-block");
  if (state.notes) notesBlock.innerText = state.notes;
  notesBlock.addEventListener("input", () => {
    state.notes = notesBlock.innerText;
    saveNotes();
  });

  renderTitleRow();
  renderText();
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(schedulePaginate);
  }
  window.addEventListener("resize", schedulePaginate);
}

/* ------------------------------- subset deep-link helpers */

async function loadAbbreviations() {
  const abbrevs = {};
  try {
    const text = await (await fetch("data/abbreviations.tsv")).text();
    const lines = text.split("\n").filter(l => l.trim());
    for (const line of lines.slice(1)) {
      const [abbr, urn, title, author] = line.split("\t");
      if (abbr) abbrevs[abbr] = { work_urn: urn, title, author };
    }
  } catch (e) { /* optional */ }
  return abbrevs;
}

function resolvePortion(portion, abbrevs) {
  const entries = Object.entries(abbrevs).sort((a, b) => b[0].length - a[0].length);
  for (const [abbr, meta] of entries) {
    if (portion.startsWith(abbr)) {
      const rest = portion.slice(abbr.length).trim();
      const cleaned = rest.replace(/\s*\([^)]*\)\s*$/, "");
      const tokens = cleaned.split("+").map(s => s.trim()).filter(Boolean);
      return { abbr, rest, tokens, urn: meta.work_urn, title: meta.title };
    }
  }
  return null;
}

init();
