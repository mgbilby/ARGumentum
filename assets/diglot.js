/* ARGumentum — dual-language (diglot) reading page (client-side only).
   Ancient text left, translation right, landscape pages. The diglot page
   accepts the same URL parameters as reader.html (portion / urn / ranges /
   lang / title / flow) plus trans=<edition URN> to pin a translation.
   Small helpers mirror reader.js; text loading comes from data-source.js. */
"use strict";

/* ---------------------------------------------------------------- utils */

/* CTS refs: number + optional letter suffix ("62a"); numeric then suffix. */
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
  transEdition: null,
  lang: "",
  title: "",
  author: "",
  source: "",
  transSource: "",
  rows: [],
  transRows: [],
  ranges: [],
  notes: "",          // single notes block text (shared with the reader)
  notesFont: 10,      // pt
  layerNames: "",     // layer_names from the index ("book|line")
  partial: false,     // upstream conversion known incomplete
  index: [],
};

/* ancient text first, then translations by preference; fre/ger/ita appear
   in the translation dropdown once Perseus indexes such editions */
const ARG_LANGS = ["grc", "lat", "eng", "fre", "ger", "ita"];

const LS_PREFIX = "argumentum:notes:";
const LS_FIELDS = "argumentum:header-fields";
const LS_PAPER = "argumentum:paper";
const LS_SPACING = "argumentum:spacing";

/* landscape geometry: width = the long edge, height = the short edge */
const PAPER_LANDSCAPE = {
  letter: { w: 11, h: 8.5 },
  a4: { w: 11.69, h: 8.27 },
};
const MARGIN_IN = 0.6;
const MAX_UNIT_LINES = 22;   /* split oversized alignment blocks beyond this */

/* the diglot and the single reader share one notes block per edition */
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

function applyNotesFont() {
  const sel = document.getElementById("notes-font-select");
  state.notesFont = parseInt(sel.value, 10) || 10;
  document.getElementById("notes-block").style.fontSize = state.notesFont + "pt";
  saveNotes();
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

async function loadEdition(urn, lang) {
  /* the diglot left column is always the original (grc/lat) edition;
     a non-ancient lang from the URL never displaces it */
  if (lang !== "grc" && lang !== "lat") lang = "";
  await loadIndexRows();
  const candidates = state.index.filter(r => r.work_urn === urn || r.cts_urn === urn)
    .sort((a, b) => {
      const rank = r => (lang && r.lang === lang) ? 0
        : (r.kind === "edition" && (r.lang === "grc" || r.lang === "lat")) ? 1 : 2;
      return rank(a) - rank(b);
    });
  let loaded = null;
  for (const cand of candidates) {
    try {
      loaded = await argLoadTextRows(cand.cts_urn);
      state.edition = cand.cts_urn;
      break;
    } catch (e) { /* try the next candidate edition */ }
  }
  if (!loaded) {
    throw new Error(`no text source for ${urn}. Run the offline-source ` +
      "preparation on the library page, or check your connection.");
  }
  state.rows = loaded;   /* TSV order is document order; keep it (labels like
                            "front" would not survive a global ref sort) */
  const rec = state.index.find(r => r.cts_urn === state.edition);
  if (rec) {
    state.title = rec.work_title || "";
    state.author = rec.author || "";
    state.source = rec.source || "";
    state.lang = rec.lang || "";
    state.layerNames = rec.layers && rec.layers.length ? rec.layer_names : "";
    state.partial = rec.partial || false;
  }
}

/* the middle column defaults to English and can never be the same
   edition as the left column */
function translationCandidates() {
  const workUrn = (state.index.find(x => x.cts_urn === state.edition) || {}).work_urn;
  const order = ["eng", "fre", "ger", "ita"];
  const rank = r => {
    const i = order.indexOf(r.lang);
    return i < 0 ? order.length : i;
  };
  return state.index.filter(r =>
      r.kind === "translation" && order.includes(r.lang) && r.work_urn === workUrn &&
      r.cts_urn !== state.edition)
    .sort((a, b) => rank(a) - rank(b));
}

async function loadTranslation(urn) {
  if (!urn) { state.transRows = []; state.transEdition = null; return; }
  state.transRows = await argLoadTextRows(urn);
  state.transEdition = urn;
  const rec = state.index.find(r => r.cts_urn === urn);
  state.transSource = rec ? (rec.label || rec.source || "") : "";
}

/* ------------------------------------------------------- alignment */

/* Pair ancient rows with translation text.
   1) If most ancient refs appear verbatim among the translation refs
      (verse translations), pair line-by-line on the shared refs.
   2) Otherwise group both texts by first ref component (book) and map
      translation rows onto ancient lines proportionally by character
      position, yielding units of {lines, trans}. */
function alignUnits(anc, trans) {
  if (!anc.length) return [];
  if (!trans.length) return anc.map(r => ({ lines: [r], trans: "" }));

  const tByRef = new Map(trans.map(r => [r.ref, r.text]));
  const exact = anc.filter(r => tByRef.has(r.ref)).length;
  if (exact >= 0.6 * anc.length) {
    return anc.map(r => ({ lines: [r], trans: tByRef.get(r.ref) || "" }));
  }

  const dotted = rows => rows.length && rows[0].ref.includes(".");
  const groupByFirst = rows => {
    if (!dotted(rows)) return new Map([["", rows]]);
    const m = new Map();
    for (const r of rows) {
      const k = r.ref.split(".")[0];
      if (!m.has(k)) m.set(k, []);
      m.get(k).push(r);
    }
    return m;
  };
  const ag = groupByFirst(anc), tg = groupByFirst(trans);
  const out = [];
  for (const key of ag.keys()) {
    out.push(...proportionalUnits(ag.get(key), tg.get(key) || []));
  }
  return out;
}

function proportionalUnits(arows, trows) {
  if (!trows.length) return arows.map(r => ({ lines: [r], trans: "" }));
  if (!arows.length) return [];

  let cumA = 0, cumT = 0;
  const totalA = arows.reduce((s, r) => s + r.text.length + 1, 0) || 1;
  const totalT = trows.reduce((s, r) => s + r.text.length + 1, 0) || 1;
  const fracA = arows.map(r => { const f = cumA / totalA; cumA += r.text.length + 1; return f; });
  const fracT = trows.map(r => { const f = cumT / totalT; cumT += r.text.length + 1; return f; });

  /* ancient index where each translation row's text begins: the last
     ancient line starting at or before the translation row's fraction */
  function anchor(frac) {
    let idx = 0;
    for (let j = 0; j < fracA.length; j++) {
      if (fracA[j] <= frac + 1e-9) idx = j; else break;
    }
    return idx;
  }

  const out = [];
  let cursor = 0;
  for (let i = 0; i < trows.length; i++) {
    const start = anchor(fracT[i]);
    if (start < cursor) {
      /* two translation rows map inside one line interval: keep both texts
         with the lines already assigned */
      if (out.length) out[out.length - 1].trans += " " + trows[i].text;
      continue;
    }
    let end = i + 1 < trows.length ? anchor(fracT[i + 1]) : arows.length;
    end = Math.max(end, start + 1);
    if (start >= arows.length) {
      if (out.length) out[out.length - 1].trans += " " + trows[i].text;
      cursor = start;
      continue;
    }
    const lines = arows.slice(Math.min(start, arows.length - 1), Math.min(end, arows.length));
    out.push(...splitUnit(lines, trows[i].text));
    cursor = Math.min(end, arows.length);
  }
  if (cursor < arows.length) {
    out.push({ lines: arows.slice(cursor), trans: "" });
  }
  return out;
}

/* split units so neither side overflows a printed page */
function splitUnit(lines, text) {
  if (lines.length <= MAX_UNIT_LINES) return [{ lines, trans: text }];
  const nChunks = Math.ceil(lines.length / MAX_UNIT_LINES);
  const sentences = text.split(/(?<=[.!?:;…])\s+/).filter(Boolean);
  const chunks = [];
  const per = Math.ceil(lines.length / nChunks);
  for (let i = 0; i < nChunks; i++) {
    chunks.push({ lines: lines.slice(i * per, (i + 1) * per), trans: "" });
  }
  if (sentences.length >= nChunks) {
    const perS = Math.ceil(sentences.length / nChunks);
    chunks.forEach((c, i) => { c.trans = sentences.slice(i * perS, (i + 1) * perS).join(" "); });
  } else {
    /* not enough sentence boundaries: divide the raw text by word count */
    const words = text.split(/\s+/).filter(Boolean);
    const perW = Math.ceil(words.length / nChunks);
    chunks.forEach((c, i) => { c.trans = words.slice(i * perW, (i + 1) * perW).join(" "); });
  }
  return chunks;
}

/* ------------------------------------------------------- page geometry */

function paperSize() {
  return localStorage.getItem(LS_PAPER) || "letter";
}

function applyPaperSize(size) {
  size = size || paperSize();
  const p = PAPER_LANDSCAPE[size] || PAPER_LANDSCAPE.letter;
  localStorage.setItem(LS_PAPER, size);
  let style = document.getElementById("page-size-style");
  if (!style) {
    style = document.createElement("style");
    style.id = "page-size-style";
    document.head.appendChild(style);
  }
  style.textContent =
    `@page { size: ${size} landscape; margin: ${MARGIN_IN}in; }\n` +
    `.diglot-wrap { width: ${(p.w - 2 * MARGIN_IN).toFixed(2)}in; }`;
  document.getElementById("paper-size").value = size;
}

function pageContentHeightPx() {
  const p = PAPER_LANDSCAPE[paperSize()] || PAPER_LANDSCAPE.letter;
  return Math.floor((p.h - 2 * MARGIN_IN) * 96);
}

function applyLineSpacing() {
  const sel = document.getElementById("spacing-select");
  const v = parseFloat(sel.value) || 1.15;
  localStorage.setItem(LS_SPACING, sel.value);
  document.getElementById("diglot-rows").style.setProperty("--line-spacing", v);
}

/* pagination: measure actual layout and insert page breaks where the
   printed landscape page would fill up */
function paginate() {
  const host = document.getElementById("diglot-rows");
  const pageHead = document.getElementById("page-head");
  const gridHeading = document.querySelector(".diglot-heading");

  host.querySelectorAll(".page-end, .page-running-header, .page-diglot-heading")
    .forEach(el => el.remove());

  const contentH = pageContentHeightPx();
  const footReserve = 34;
  const head1 = pageHead.offsetHeight + (gridHeading ? gridHeading.offsetHeight : 0);
  const headN = Math.max(head1 - 120, 40);

  const units = Array.from(host.querySelectorAll(".unit, .gap-marker, .page-break-marker"));
  let page = 1, used = 0;
  let budget = contentH - head1 - footReserve;

  for (const el of units) {
    if (el.dataset.gap === "page") {
      if (used > 0) {
        page = closePage(host, page, false);
        budget = contentH - headN - footReserve;
        used = 0;
      }
      el.remove();
      continue;
    }
    const h = el.offsetHeight + 1;
    if (used > 0 && used + h > budget) {
      page = closePage(host, page, false);
      budget = contentH - headN - footReserve;
      used = 0;
    }
    host.appendChild(el);
    used += h;
  }
  if (used > 0) closePage(host, page, true);

  document.getElementById("page-count").textContent = String(page);
}

function closePage(host, page, last) {
  const pe = document.createElement("div");
  pe.className = "page-end";
  pe.textContent = `Page ${page}`;
  host.appendChild(pe);
  if (!last) {
    const rh = document.createElement("div");
    rh.className = "page-running-header";
    rh.textContent = document.getElementById("running-header").textContent;
    host.appendChild(rh);
    const srcHeading = document.querySelector(".diglot-heading");
    if (srcHeading) {
      const clone = srcHeading.cloneNode(true);
      clone.classList.add("page-diglot-heading");
      host.appendChild(clone);
    }
  }
  return page + 1;
}

/* ---------------------------------------------------------------- UI */

function fmtRefBreadcrumbs(ref) {
  return state.layerNames ? argRefBreadcrumbs(ref, state.layerNames).join(" \u00b7 ") : ref;
}

function fmtRange(r) {
  const s = r.start, e = r.end;
  if (s === e) return fmtRefBreadcrumbs(s);
  const sParts = s.split("."), eParts = e.split(".");
  if (sParts.slice(0, -1).join(".") === eParts.slice(0, -1).join(".")) {
    return `${fmtRefBreadcrumbs(s)}\u2013${eParts[eParts.length - 1]}`;
  }
  return `${fmtRefBreadcrumbs(s)} \u2013 ${fmtRefBreadcrumbs(e)}`;
}

/* citation-style label used as the printed document title */
function printTitle() {
  const title = state.title || (state.urn || "").split(":").pop() || "ARGumentum";
  let label = `${state.author ? state.author + ", " : ""}${title}`;
  if (state.ranges.length) label += ` ${state.ranges.map(fmtRange).join(" & ")}`;
  return label;
}

function renderTitleRow() {
  const title = state.title || (state.urn || "").split(":").pop();
  setReaderStatus("");
  document.title = `ARGumentum \u2014 ${title} (dual-language)`;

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
    dash.textContent = "\u2013";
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
      del.textContent = "\u00d7";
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

function renderTransSelect() {
  const sel = document.getElementById("trans-select");
  sel.innerHTML = "";
  const cands = translationCandidates();
  for (const c of cands) {
    const opt = document.createElement("option");
    opt.value = c.cts_urn;
    opt.textContent = `${(c.label || c.cts_urn.split(":").pop())} [${c.lang}]`;
    if (c.cts_urn === state.transEdition) opt.selected = true;
    sel.appendChild(opt);
  }
  sel.style.display = cands.length ? "" : "none";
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
  gapEl.innerHTML = `<em>\u00b7 \u00b7 \u00b7</em>&nbsp; <span>${gap.after} \u2192 ${gap.before}</span>`;
  return gapEl;
}

function makeUnit(unit) {
  const div = document.createElement("div");
  div.className = "unit";

  const left = document.createElement("div");
  left.className = "unit-ancient";
  for (const row of unit.lines) {
    if (row._spShow && !row._spInline) {
      const sp = document.createElement("div");
      sp.className = "speaker-row";
      sp.innerHTML = `<span></span><span class="speaker-name"></span>`;
      sp.querySelector(".speaker-name").textContent = row.speaker;
      left.appendChild(sp);
    }
    const line = document.createElement("div");
    line.className = "line-row";
    line.dataset.ref = row.ref;
    const ln = document.createElement("span");
    ln.className = "ln";
    ln.textContent = row.ref.split(".").pop();
    const txt = document.createElement("span");
    txt.className = "line-text";
    if (row._spInline) {
      const sp = document.createElement("span");
      sp.className = "inline-speaker";
      sp.textContent = row.speaker;
      txt.appendChild(sp);
    }
    txt.appendChild(document.createTextNode(row.text));
    line.appendChild(ln);
    line.appendChild(txt);
    left.appendChild(line);
  }

  const right = document.createElement("div");
  right.className = "unit-trans";
  right.appendChild(document.createTextNode(unit.trans));

  div.appendChild(left);
  div.appendChild(right);
  return div;
}

function renderText() {
  const host = document.getElementById("diglot-rows");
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
  const showSpeakers = document.getElementById("show-speakers").checked;

  /* speaker flags: flag lines where the speaker changes; gaps reset it.
     PerseusTSV attributes speakers per line, so a speech can change speaker
     on every line (rapid dialogue): a run of two or more lines gets a
     stacked speaker row, a one-line run gets a compact inline label. */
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
    if (row.gap) { lastSpeaker = ""; continue; }
    row._spShow = showSpeakers && !!row.speaker && row.speaker !== lastSpeaker;
    row._spInline = row._spShow && runLen[k] === 1;
    if (row.speaker) lastSpeaker = row.speaker;
  }

  const units = alignUnits(selected.filter(r => !r.gap), state.transRows);

  /* gap markers land before the unit that opens the next range */
  const gapBefore = new Map();
  let pendingGap = null;
  for (const row of selected) {
    if (row.gap) { pendingGap = row; continue; }
    if (pendingGap) gapBefore.set(row.ref, makeGapMarker(pendingGap));
    pendingGap = null;
  }

  for (const u of units) {
    const gap = u.lines.length && gapBefore.get(u.lines[0].ref);
    if (gap) host.appendChild(gap);
    host.appendChild(makeUnit(u));
  }

  document.getElementById("citation-crumb").textContent =
    `${state.author ? state.author + ", " : ""}${state.title}` +
    ` ${state.ranges.map(fmtRange).join(" & ")}` +
    (state.transSource ? ` — tr. ${state.transSource}` : "") +
    (state.partial ? " — incomplete text (units pending upstream conversion)" : "");
  document.getElementById("work-crumb").textContent =
    [shortUrn(state.urn), state.author, state.title || state.urn]
      .filter(Boolean).join(" \u00b7 ");

  document.getElementById("running-header").textContent =
    `${shortUrn(state.urn)} \u00b7 ${(state.author || "").toUpperCase()} \u00b7 ${(state.title || "").toUpperCase()} \u00b7 ` +
    `${state.ranges.map(fmtRange).join(" & ")}`;

  renderTransSelect();
  updateURL();
  schedulePaginate();
}

let paginateTimer = null;
function schedulePaginate() {
  clearTimeout(paginateTimer);
  paginateTimer = setTimeout(() => {
    paginate();
    const notes = document.getElementById("notes-block");
    const main = document.querySelector(".diglot-main");
    if (notes && main) notes.style.minHeight = main.offsetHeight + "px";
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
  if (state.transEdition) p.set("trans", state.transEdition);
  if (state.ranges.some(r => r.flow === "page")) {
    p.set("flow", state.ranges.map(r => r.flow || "concat").join(","));
  }
  window.history.replaceState(null, "", "diglot.html?" + p.toString());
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

  /* mode toggle: same passage, other reading mode */
  document.getElementById("mode-single").addEventListener("click", () => {
    location.href = "reader.html" + location.search;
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

  if (!urn) {
    setReaderStatus("No passage selected \u2014 go back to the library.");
    return;
  }
  state.urn = urn;

  try {
    await loadEdition(urn, state.lang);
  } catch (e) {
    setReaderStatus("Text unavailable");
    document.getElementById("diglot-rows").innerHTML =
      `<p class="empty-note">${e.message}</p>`;
    return;
  }

  if (params.get("title")) state.title = params.get("title");
  loadNotes();

  try {
    let transUrn = params.get("trans");
    if (transUrn === state.edition) transUrn = "";   /* never the same version twice */
    await loadTranslation(transUrn || (translationCandidates()[0] || {}).cts_urn);
  } catch (e) {
    state.transRows = [];
    state.transEdition = null;
  }

  if (!rangeTokens.length && state.rows.length) {
    rangeTokens = [`${state.rows[0].ref}-${state.rows[state.rows.length - 1].ref}`];
  }
  const flowTokens = (params.get("flow") || "").split(",").map(s => s.trim());
  state.ranges = rangeTokens
    .map(t => parseRangeToken(t, state.rows.map(r => r.ref)))
    .filter(Boolean)
    .map((r, i) => ({ ...r, flow: flowTokens[i] === "page" ? "page" : "concat" }));

  applyPaperSize();
  applyLineSpacing();

  document.getElementById("lang-select").value = ["grc", "lat"].includes(state.lang) ? state.lang : (state.lang || "grc");

  applyNotesFont();

  document.getElementById("spacing-select").addEventListener("change", () => {
    applyLineSpacing();
    renderText();
  });
  document.getElementById("notes-font-select").addEventListener("change", applyNotesFont);
  document.getElementById("paper-size").addEventListener("change", () => {
    applyPaperSize(document.getElementById("paper-size").value);
    renderText();
  });
  document.getElementById("show-speakers").addEventListener("change", renderText);
  document.getElementById("print-btn").addEventListener("click", () => window.print());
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
  document.getElementById("trans-select").addEventListener("change", async (ev) => {
    try {
      await loadTranslation(ev.target.value);
    } catch (e) {
      state.transRows = [];
      state.transEdition = null;
    }
    renderText();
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
      try {
        const transUrn = (translationCandidates()[0] || {}).cts_urn;
        await loadTranslation(transUrn);
      } catch (e) { state.transRows = []; state.transEdition = null; }
      loadNotes();
      applyNotesFont();
      const notesBlock = document.getElementById("notes-block");
      notesBlock.innerText = state.notes;
      renderText();
    } catch (e) {
      document.getElementById("diglot-rows").innerHTML =
        `<p class="empty-note">${e.message}</p>`;
    }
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
