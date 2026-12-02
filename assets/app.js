/* ARGumentum — library page (client-side only). */
"use strict";

function readerURL(urn, ranges, title, flows, lang) {
  const p = new URLSearchParams();
  p.set("urn", urn);
  if (ranges && ranges.length) p.set("ranges", ranges.join(","));
  if (flows && flows.some(f => f === "page")) p.set("flow", flows.join(","));
  if (title) p.set("title", title);
  if (lang) p.set("lang", lang);
  return "reader.html?" + p.toString();
}

function diglotURL(urn, ranges, title, flows) {
  return readerURL(urn, ranges, title, flows).replace("reader.html", "diglot.html");
}

function refComponentsJs(ref) {
  return ref.split(".").map(x => {
    const m = x.match(/^(\d+)([a-zA-Z]*)$/);
    return m ? [parseInt(m[1], 10), m[2] || ""] : [NaN, x];
  });
}

function compareRefsJs(a, b) {
  const A = refComponentsJs(a), B = refComponentsJs(b);
  const n = Math.max(A.length, B.length);
  for (let i = 0; i < n; i++) {
    const x = A[i], y = B[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    const xl = isNaN(x[0]), yl = isNaN(y[0]);   /* label vs numeric level */
    if (xl !== yl) return xl ? 1 : -1;          /* numeric levels first */
    if (x[0] !== y[0] && !xl) return x[0] < y[0] ? -1 : 1;
    if (x[1] !== y[1]) return x[1] < y[1] ? -1 : 1;
  }
  return 0;
}

/* languages: English first (default), then the ancient texts, then other
   translations; a language appears in dropdowns only when the index lists
   an edition */
const ARG_LANGS = ["eng", "grc", "lat", "fre", "ger", "ita"];

/* cascading selector: author -> work -> lang -> extent rows */
const sel = {
  rows: [],
  author: "",
  work: "",
  lang: "",
  refs: [],        // refs of the active edition text
  depth: 0,
  selections: [],  // per row: {start, end}
  corpus: "entire",
  classUrns: null,  // Set of work URNs in the curated class list
  subsets: [],      // [{name, entries:[{id, portion}]}] from subsets/*.csv
  abbrevs: null      // cached abbreviations.tsv map
};

/* ------------------------------------- class list (curated subsets) */

/* editions visible in the author/work dropdowns and URN autocomplete:
   the whole corpus, or just the works in the curated class list */
function corpusRows() {
  if (sel.corpus !== "class list" || !sel.classUrns || !sel.classUrns.size) return sel.rows;
  return sel.rows.filter(r => sel.classUrns.has(r.work_urn));
}

function parseCsvLine(line) {
  const out = [];
  let cur = "", inQ = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (inQ) {
      if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (c === '"') inQ = false;
      else cur += c;
    } else if (c === '"') inQ = true;
    else if (c === ",") { out.push(cur); cur = ""; }
    else cur += c;
  }
  out.push(cur);
  return out.map(s => s.trim());
}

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

/* range token semantics shared with the readers: "a-b" merges the start's
   prefix into a short end ("1.1-187" -> 1.1..1.187); a bare token spans the
   whole unit it names ("4.3" -> all of poem 4.3) */
function parseRangeTokenJs(token, allRefs) {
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

/* curated class list: the subsets (subsets/*.csv) and the works they reference;
   options sort by the numeric prefix of the filenames */
async function loadClassList() {
  const abbrevs = await loadAbbreviations();
  const ordered = Object.keys(abbrevs).sort((a, b) => b.length - a.length);
  const urns = new Set();
  const subsets = [];
  let list;
  try { list = await (await fetch("subsets/index.json")).json(); }
  catch (e) { return { urns, subsets }; }
  for (const name of list) {
    let text;
    try { text = await (await fetch("subsets/" + name)).text(); }
    catch (e) { continue; }
    const entries = [];
    for (const line of text.split("\n").slice(1)) {
      if (!line.trim()) continue;
      const cols = parseCsvLine(line);
      if (!cols[0] || !cols[1]) continue;
      entries.push({ id: cols[0], portion: cols[1] });
      for (const abbr of ordered) {
        if (cols[1].startsWith(abbr)) { urns.add(abbrevs[abbr].work_urn); break; }
      }
    }
    subsets.push({ name: name.replace(/_selections\.csv$/, ""), entries });
  }
  const byFileNumber = (a, b) => {
    const na = parseInt((a.name.match(/^(\d+)/) || [])[1], 10);
    const nb = parseInt((b.name.match(/^(\d+)/) || [])[1], 10);
    if (!isNaN(na) && !isNaN(nb) && na !== nb) return na - nb;
    return a.name.localeCompare(b.name);
  };
  subsets.sort(byFileNumber);
  return { urns, subsets };
}

async function loadIndex() {
  const status = document.getElementById("selector-status");
  try {
    const idx = await argLoadIndex();
    sel.rows = idx.editions;
    sel.indexCounts = idx.counts;
  } catch (e) {
    status.textContent = "Library index missing \u2014 run: python3 tools/build_library.py import-index";
    return;
  }
  status.remove();

  const classList = await loadClassList();
  sel.classUrns = classList.urns;
  sel.subsets = classList.subsets;

  const dCorpus = document.getElementById("sel-corpus");
  const dSubsets = document.getElementById("sel-subsets");
  const passageList = document.getElementById("passage-list");
  const corpusNote = document.getElementById("corpus-note");
  const haveSubsets = sel.subsets.length > 0;
  if (!haveSubsets) {
    /* no subset files found: drop "class list" and hide the subset dropdown */
    const opt = [...dCorpus.options].find(o => o.value === "class list");
    if (opt) opt.remove();
    dSubsets.remove();
  }
  let storedCorpus = null;
  try { storedCorpus = localStorage.getItem("argumentum:corpus"); } catch (e) {}
  sel.corpus = storedCorpus || "entire";
  if (![...dCorpus.options].some(o => o.value === sel.corpus)) sel.corpus = "entire";
  dCorpus.value = sel.corpus;
  dCorpus.classList.toggle("placeholder", storedCorpus === null);   /* gray only before the first selection */

  function syncCorpusNote() {
    if (corpusNote) corpusNote.hidden =
      !(sel.corpus === "class list" && (!sel.classUrns || !sel.classUrns.size));
  }
  syncCorpusNote();

  function fillSubsets() {
    dSubsets.innerHTML = "";
    const ph = document.createElement("option");
    ph.value = "";
    ph.textContent = "subset";
    dSubsets.appendChild(ph);
    for (const c of sel.subsets) {
      const opt = document.createElement("option");
      opt.value = c.name;
      opt.textContent = c.name.replace(/^(\d+)\.(.)/, "$1. $2");
      dSubsets.appendChild(opt);
    }
    dSubsets.value = "";
    dSubsets.classList.add("placeholder");
  }

  function showSubsetUI(show) {
    if (!dSubsets.isConnected) return;
    dSubsets.hidden = !show;
    if (show) {
      fillSubsets();
    } else {
      dSubsets.value = "";
      passageList.innerHTML = "";
      passageList.hidden = true;
    }
  }
  showSubsetUI(sel.corpus === "class list");

  dCorpus.addEventListener("change", () => {
    sel.corpus = dCorpus.value;
    dCorpus.classList.remove("placeholder");   /* black once selected */
    try { localStorage.setItem("argumentum:corpus", sel.corpus); } catch (e) {}
    syncCorpusNote();
    showSubsetUI(sel.corpus === "class list");
    sel.author = ""; sel.work = ""; sel.lang = "";
    fill(dWork, []);
    fill(dLang, []);
    sel.ed = "";
    fill(dEd, []);
    row1.innerHTML = "";
    extras.innerHTML = "";
    rows.length = 0;
    sel.selections = [];
    dAdd.disabled = true;
    updateOpen();
    fill(dAuthor, uniq(corpusRows().map(r => r.author).filter(Boolean))
      .map(a => ({ value: a, label: a })));
  });

  dSubsets.addEventListener("change", () => {
    dSubsets.classList.toggle("placeholder", !dSubsets.value);
    passageList.innerHTML = "";
    const subset = sel.subsets.find(c => c.name === dSubsets.value);
    if (!subset) { passageList.hidden = true; return; }
    for (const e of subset.entries) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "passage-item";
      btn.innerHTML = `<span class="pid"></span><span class="pportion"></span>`;
      btn.querySelector(".pid").textContent = e.id + ".";
      btn.querySelector(".pportion").textContent = e.portion;
      btn.addEventListener("click", () => applyPassage(e.portion));
      passageList.appendChild(btn);
    }
    passageList.hidden = false;
  });

  /* set a selection row's extent slots from a start/end ref pair */
  function setRowExtents(rowEl, range) {
    for (const side of ["s", "e"]) {
      const comps = (side === "s" ? range.start : range.end).split(".");
      const slots = [...rowEl.querySelectorAll(`[data-side="${side}"]`)]
        .sort((a, b) => +a.dataset.level - +b.dataset.level);
      slots.forEach((slot, lvl) => {
        slot.value = comps[lvl] || "";
        slot.classList.toggle("placeholder", !slot.value);
        /* fire the cascade so the child dropdown's options are rebuilt under
           this prefix; without it a value outside the default book's list
           silently fails and the range stays incomplete */
        slot.dispatchEvent(new Event("change"));
      });
    }
  }

  /* pick a class-list passage: cross-populate author, work, lang (eng
     preferred), and start/stop extents; multi-part portions ("+") get
     one selection row each */
  async function applyPassage(portion) {
    if (!sel.abbrevs) sel.abbrevs = await loadAbbreviations();
    const ordered = Object.keys(sel.abbrevs).sort((a, b) => b.length - a.length);
    let meta = null;
    for (const abbr of ordered) {
      if (portion.startsWith(abbr)) {
        meta = sel.abbrevs[abbr];
        portion = portion.slice(abbr.length).trim();
        break;
      }
    }
    if (!meta) return;
    const tokens = portion.replace(/\s*\([^)]*\)\s*$/, "")
      .split("+").map(s => s.trim()).filter(Boolean);
    const workRow = corpusRows().find(r => r.work_urn === meta.work_urn) ||
                    sel.rows.find(r => r.work_urn === meta.work_urn);
    if (!workRow) return;

    sel.author = workRow.author;
    dAuthor.value = sel.author;
    dAuthor.classList.toggle("placeholder", !sel.author);
    fill(dWork, uniq(corpusRows().filter(r => !sel.author || r.author === sel.author)
      .map(r => r.work_title).filter(Boolean)).map(w => ({ value: w, label: w })));
    sel.work = workRow.work_title;
    dWork.value = sel.work;
    dWork.classList.toggle("placeholder", !sel.work);

    const recs = workRecords();
    const available = uniq(recs.map(r => r.lang).filter(l => ARG_LANGS.includes(l)));
    const langs = ARG_LANGS.filter(l => available.includes(l));
    fill(dLang, langs.map(l => ({ value: l, label: l })));
    sel.lang = langs.includes("eng") ? "eng"
      : (langs.find(l => l === "grc" || l === "lat") || langs[0] || "");
    dLang.value = sel.lang;
    dLang.classList.toggle("placeholder", !sel.lang);
    fillEditions();

    await rebuildExtents();
    for (let i = 1; i < tokens.length; i++) addRow(false);
    for (let i = 0; i < tokens.length && i < rows.length; i++) {
      const range = parseRangeTokenJs(tokens[i], sel.refs);
      if (!range) continue;
      setRowExtents(rows[i].el, range);
      sel.selections[i] = rows[i].collect();
    }
    updateOpen();
  }

  const dAuthor = document.getElementById("sel-author");
  const dWork = document.getElementById("sel-work");
  const dLang = document.getElementById("sel-lang");
  const dEd = document.getElementById("sel-ed");
  const dAdd = document.getElementById("sel-add");
  const dOpen = document.getElementById("sel-open");
  const row1 = document.getElementById("extent-row1");
  const extras = document.getElementById("extra-rows");

  const uniq = xs => [...new Set(xs)].sort((a, b) => a.localeCompare(b));

  function fill(d, options) {
    const current = d.value;
    const phText = d.dataset.placeholder || d.getAttribute("aria-label") || "";
    d.innerHTML = "";
    if (phText) {
      const ph = document.createElement("option");
      ph.value = "";
      ph.textContent = phText;
      d.appendChild(ph);
    }
    for (const o of options) {
      const opt = document.createElement("option");
      opt.value = o.value;
      opt.textContent = o.label;
      d.appendChild(opt);
    }
    d.value = options.some(o => o.value === current) ? current : "";
    d.classList.toggle("placeholder", !d.value);
    d.disabled = options.length === 0;
  }

  function workRecords() {
    return corpusRows().filter(r =>
      (!sel.author || r.author === sel.author) &&
      (!sel.work || r.work_title === sel.work));
  }

  /* ordered editions for the work/lang; ancient language first */
  function editionRecords(lang) {
    const recs = workRecords();
    const ordered = [];
    const push = r => { if (r && !ordered.includes(r)) ordered.push(r); };
    for (const r of recs) if (lang && r.lang === lang) push(r);
    for (const r of recs) if (r.kind === "edition" && (r.lang === "grc" || r.lang === "lat")) push(r);
    for (const r of recs) if (r.kind === "translation" && r.lang === "eng") push(r);
    for (const r of recs) push(r);
    return ordered;
  }

  /* the ancient (grc/lat) edition of the work defines the app's authoritative
     citation scheme ("line"), even when a translation is selected */
  function authoritativePrimary() {
    return editionRecords("")[0];
  }

  async function loadRefs() {
    const primary = authoritativePrimary() || editionRecords(sel.lang)[0];
    if (!primary) { sel.refs = []; sel.depth = 0; return; }
    try {
      const tsvRows = await argLoadTextRows(primary.cts_urn);
      sel.refs = tsvRows.map(r => r.ref);
    } catch (e) {
      sel.refs = [];
    }
    sel.depth = sel.refs[0] ? sel.refs[0].split(".").length : 0;
  }

  /* level names by citation depth: prefer the edition's layer_names from
     the index (never hardcode depth or unit names per corpus); a trailing
     "line" layer is the verse leaf, prose suffixes are not a level */
  function levelNames() {
    const primary = authoritativePrimary() || null;
    const layers = (primary && primary.layers) || [];
    if (!layers.length) {
      if (sel.depth <= 1) return ["line"];
      if (sel.depth === 2) return ["book", "line"];
      if (sel.depth === 3) return ["book", "poem", "line"];
      return ["book", "chapter", "section"];
    }
    return layers.slice(0, 3);
  }

  /* distinct values of a level component, optionally under a parent prefix */
  function levelValues(level, parentPrefix) {
    const vals = new Set();
    for (const ref of sel.refs) {
      const comps = ref.split(".");
      if (parentPrefix && !ref.startsWith(parentPrefix + ".")) continue;
      if (comps.length > level) vals.add(comps[level]);
    }
    return [...vals].sort(compareRefsJs);
  }

  /* first and last full refs under a prefix (null for line level) */
  function spanUnder(prefixComps) {
    if (!prefixComps.length) {
      return { first: sel.refs[0], last: sel.refs[sel.refs.length - 1] };
    }
    const prefix = prefixComps.join(".");
    const under = sel.refs.filter(r => r === prefix || r.startsWith(prefix + "."));
    if (!under.length) return null;
    return { first: under[0], last: under[under.length - 1] };
  }

  function makeExtentSelect(label, options) {
    const wrap = document.createElement("span");
    wrap.className = "extent-field";
    const d = document.createElement("select");
    d.className = "extent-select placeholder";
    const ph = document.createElement("option");
    ph.value = "";
    ph.textContent = label;
    d.appendChild(ph);
    for (const o of options) {
      const opt = document.createElement("option");
      opt.value = o;
      opt.textContent = o;
      d.appendChild(opt);
    }
    d.classList.add("placeholder");
    d.addEventListener("change", () => d.classList.toggle("placeholder", !d.value));
    wrap.appendChild(d);
    return { wrap, select: d };
  }

  function makeAmp() {
    const amp = document.createElement("span");
    amp.className = "amp";
    amp.textContent = "&";
    return amp;
  }

  function makeFlowSelect() {
    const wrap = document.createElement("span");
    wrap.className = "extent-field";
    const lab = document.createElement("label");
    lab.textContent = "layout";
    const d = document.createElement("select");
    d.className = "extent-select";
    d.title = "Reflow this selection continuously, or break at a page boundary";
    for (const [v, t] of [["concat", "concatenate"], ["page", "paginate"]]) {
      const opt = document.createElement("option");
      opt.value = v;
      opt.textContent = t;
      d.appendChild(opt);
    }
    d.value = "concat";
    wrap.appendChild(lab);
    wrap.appendChild(d);
    return { wrap, select: d };
  }

  function makeRemoveBtn(onClick) {
    const b = document.createElement("button");
    b.className = "add-range-btn";
    b.textContent = "\u00d7";
    b.title = "Remove this selection";
    b.addEventListener("click", onClick);
    return b;
  }

  /* build the adaptive extent boxes for one selection row */
  function buildExtentBoxes(container, onChange, showSide) {
    container.innerHTML = "";
    const names = levelNames();
    const box = document.createElement("span");
    box.className = "extent-group";

    /* rebuild every level below `level` under the parent prefix chosen so
       far, so the dropdowns list exactly the TSV's ref components */
    function fillChildren(slots, level) {
      if (level + 1 >= slots.length) return;
      const parentPrefix = slots.slice(0, level + 1).map(s => s.value)
        .filter(Boolean).join(".");
      const values = levelValues(level + 1, parentPrefix || null);
      const child = slots[level + 1];
      child.innerHTML = "";
      const ph = document.createElement("option");
      ph.value = "";
      ph.textContent = names[level + 1];
      child.appendChild(ph);
      for (const v of values) {
        const opt = document.createElement("option");
        opt.value = v;
        opt.textContent = v;
        child.appendChild(opt);
      }
      child.value = values[0] || "";
      child.classList.toggle("placeholder", !child.value);
      fillChildren(slots, level + 1);
    }

    function buildSide(side) {
      const slots = [];
      const sideWrap = document.createElement("span");
      sideWrap.className = "extent-side-wrap";
      if (showSide) {
        const el = document.createElement("span");
        el.className = "extent-side";
        el.textContent = side === "s" ? "start" : "end";
        sideWrap.appendChild(el);
      }
      names.forEach((name, level) => {
        const values = levelValues(level, null);
        const { wrap, select } = makeExtentSelect(name, values);
        select.dataset.side = side;
        select.dataset.level = String(level);
        sideWrap.appendChild(wrap);
        slots.push(select);
      });
      /* filtering + defaulting: children take the parent's value */
      names.forEach((name, level) => {
        slots[level].addEventListener("change", () => {
          fillChildren(slots, level);
          onChange();
        });
      });
      box.appendChild(sideWrap);
      return slots;
    }

    const startSlots = buildSide("s");
    const endSlots = buildSide("e");
    container.appendChild(box);

    /* sensible defaults: first unit .. last unit. Child slots get their
       options rebuilt under the chosen parent, so start and end both list
       every unit one at a time */
    (function setDefaults() {
      if (startSlots.length === 1) {
        startSlots[0].value = sel.refs[0] || "";
        endSlots[0].value = sel.refs[sel.refs.length - 1] || "";
      } else {
        const firstBook = levelValues(0, null)[0];
        const lastBook = levelValues(0, null).slice(-1)[0];
        startSlots[0].value = firstBook || "";
        endSlots[0].value = lastBook || "";
        fillChildren(startSlots, 0);
        fillChildren(endSlots, 0);
        /* end side defaults to the last unit under its parent */
        const lastLevel = endSlots.length - 1;
        if (lastLevel > 0) {
          const endPrefix = endSlots.slice(0, lastLevel).map(s => s.value)
            .filter(Boolean).join(".");
          const lastVals = levelValues(lastLevel, endPrefix || null);
          endSlots[lastLevel].value = lastVals.slice(-1)[0] || "";
        }
      }
      container.querySelectorAll(".extent-select").forEach(s =>
        s.classList.toggle("placeholder", !s.value));
    })();

    function collect() {
      const read = slots => slots.map(s => s.value).filter(Boolean);
      const sComps = read(startSlots);
      const eComps = read(endSlots);
      const sSpan = spanUnder(sComps);
      const eSpan = spanUnder(eComps);
      return {
        start: sSpan ? sSpan.first : null,
        end: eSpan ? eSpan.last : null,
        complete: sComps.length === names.length && eComps.length === names.length,
      };
    }
    return { collect };
  }

  /* selection rows: row 1 plain; extra rows get & + layout dropdown + remove */
  const rows = [];   // {el, collect, flow}

  function addRow(first) {
    const rowEl = document.createElement("span");
    rowEl.className = "selection-row" + (first ? " first-row" : "");
    if (!first) rowEl.appendChild(makeAmp());
    const slots = document.createElement("span");
    slots.className = "extent-slots";
    rowEl.appendChild(slots);

    let flowSelect = null;
    if (!first) {
      const flow = makeFlowSelect();
      flowSelect = flow.select;
      rowEl.appendChild(flow.wrap);
    }

    const idx = rows.length;
    const remove = first ? null : makeRemoveBtn(() => {
      rows.splice(idx, 1);
      rowEl.remove();
      sel.selections.splice(idx, 1);
      updateOpen();
    });
    if (remove) rowEl.appendChild(remove);

    const target = first ? row1 : extras;
    target.appendChild(rowEl);

    const built = buildExtentBoxes(slots, () => {
      sel.selections[idx] = built.collect();
      updateOpen();
    }, first);
    sel.selections[idx] = built.collect();
    rows.push({ el: rowEl, collect: built.collect, flowSelect });
    updateOpen();
  }

  function updateOpen() {
    const ready = sel.work && sel.lang &&
      sel.selections.length && sel.selections.every(s => s.start && s.end);
    dOpen.disabled = !ready;
    const dOpenDiglot = document.getElementById("sel-open-diglot");
    if (dOpenDiglot) dOpenDiglot.disabled = !ready;
  }

  async function rebuildExtents() {
    await loadRefs();
    /* drop extra rows; rebuild row 1 */
    extras.innerHTML = "";
    while (rows.length > 1) rows.pop();
    sel.selections.length = 1;
    row1.innerHTML = "";
    rows.length = 0;
    addRow(true);
    dAdd.disabled = sel.depth === 0;
    updateOpen();
  }

  dAuthor.addEventListener("change", () => {
    sel.author = dAuthor.value;
    dAuthor.classList.toggle("placeholder", !dAuthor.value);
    sel.work = "";
    fill(dWork, uniq(corpusRows().filter(r => !sel.author || r.author === sel.author)
      .map(r => r.work_title).filter(Boolean)).map(w => ({ value: w, label: w })));
    sel.lang = "";
    fill(dLang, []);
    sel.ed = "";
    fill(dEd, []);
    row1.innerHTML = "";
    extras.innerHTML = "";
    rows.length = 0;
    sel.selections = [];
    dAdd.disabled = true;
    updateOpen();
  });

  dWork.addEventListener("change", () => {
    sel.work = dWork.value;
    dWork.classList.toggle("placeholder", !dWork.value);
    const recs = workRecords();
    const available = uniq(recs.map(r => r.lang).filter(l => ARG_LANGS.includes(l)));
    const langs = ARG_LANGS.filter(l => available.includes(l));
    fill(dLang, langs.map(l => ({ value: l, label: l })));
    dLang.value = langs[0] || "";
    dLang.classList.toggle("placeholder", !dLang.value);
    sel.lang = dLang.value;
    fillEditions();
    rebuildExtents();
  });

  dLang.addEventListener("change", () => {
    dLang.classList.toggle("placeholder", !dLang.value);
    sel.lang = dLang.value;
    fillEditions();
    rebuildExtents();
  });

  dEd.addEventListener("change", () => {
    dEd.classList.toggle("placeholder", !dEd.value);
    sel.ed = dEd.value;
    updateOpen();
  });

  /* edition/translation choices for the current work, the lang-preferred
     edition first; empty until a work is chosen */
  function fillEditions() {
    const opts = editionRecords(sel.lang).map(r => ({
      value: r.cts_urn,
      label: r.cts_urn.split(":").pop().split(".").pop(),
    }));
    fill(dEd, opts);
    if (opts.length) {
      dEd.value = opts[0].value;
      sel.ed = dEd.value;
      dEd.classList.toggle("placeholder", false);
    } else {
      sel.ed = "";
    }
  }

  dAdd.addEventListener("click", () => addRow(false));

  dOpen.addEventListener("click", async () => {
    const chosen = (sel.ed && workRecords().find(r => r.cts_urn === sel.ed)) || null;
    const primary = chosen || editionRecords(sel.lang)[0];
    if (!primary) return;
    const status = document.getElementById("selector-status");
    const flows = rows.map((r, i) => (i > 0 && r.flowSelect) ? r.flowSelect.value : "concat");
    try {
      dOpen.disabled = true;
      if (status) { status.hidden = false; status.textContent = "generating pdf…"; }

      const rowsOfEdition = await argLoadTextRows(primary.cts_urn);
      const allRefs = rowsOfEdition.map(r => r.ref);
      let selRanges = sel.selections.filter(s => s.start && s.end)
        .map((s, i) => {
          const r = parseRangeTokenJs(`${s.start}-${s.end}`, allRefs);
          return r ? { ...r, flow: flows[i] === "page" ? "page" : "concat" } : null;
        })
        .filter(Boolean);
      if (!selRanges.length) {
        selRanges = [{ start: allRefs[0] || "1", end: allRefs[allRefs.length - 1] || "1", flow: "concat" }];
      }
      const selected = ARG_GEN.selectLines(rowsOfEdition, selRanges);
      if (!selected.length) throw new Error("no lines in the selected passage");

      const rangeText = selRanges.map(ARG_GEN.rangeLabel).join(" & ");
      const biblio = await ARG_GEN.biblio(primary.cts_urn, primary.author, primary.work_title);
      const bytes = await ARG_PDF.generate({
        selected,
        runHeader: `${ARG_GEN.shortUrn(primary.cts_urn)} · ${(primary.author || "").toUpperCase()} · ` +
                  `${(primary.work_title || "").toUpperCase()} · ${rangeText}`,
        docTitle: `${primary.author ? primary.author + ", " : ""}${primary.work_title} ${rangeText}`,
        paper: (document.getElementById("paper-size") || {}).value || "letter",
        textFont: parseInt((document.getElementById("text-font-select") || {}).value, 10) || 12,
        spacing: parseFloat((document.getElementById("spacing-select") || {}).value) || 1.5,
        notesFont: parseInt((document.getElementById("notes-font-select") || {}).value, 10) || 10,
        notes: "",
        fields: { name: "", course: "", instructor: "", date: "" },
        biblio,
      });
      ARG_GEN.download(bytes,
        ARG_GEN.fileName(primary.author, primary.work_title, selRanges));
      if (status) status.textContent = "";
    } catch (e) {
      if (status) status.textContent = e.message;
    } finally {
      dOpen.disabled = false;
    }
  });

  const dOpenDiglot = document.getElementById("sel-open-diglot");
  if (dOpenDiglot) dOpenDiglot.addEventListener("click", () => {
    const primary = editionRecords(sel.lang)[0];
    if (!primary) return;
    const ranges = sel.selections.filter(s => s.start && s.end)
      .map(s => `${s.start}-${s.end}`);
    const flows = rows.map((r, i) => (i > 0 && r.flowSelect) ? r.flowSelect.value : "concat");
    location.href = diglotURL(primary.cts_urn, ranges, primary.work_title, flows, sel.lang);
  });

  /* initial dropdowns: author -> work -> lang cascade */
  fill(dAuthor, uniq(corpusRows().map(r => r.author).filter(Boolean))
    .map(a => ({ value: a, label: a })));
  fill(dWork, []);
  fill(dLang, []);
}



/* ---------------------------------------------- jump to a text by URN */
function wireUrnJump() {
  const input = document.getElementById("urn-jump");
  const list = document.getElementById("urn-jump-list");
  if (!input || !list) return;
  let items = [], active = -1;

  function close() { list.hidden = true; items = []; active = -1; }

  function pick(r) {
    close();
    input.value = "";
    /* fill the selectors with the chosen work; generate from there */
    const dAuthor = document.getElementById("sel-author");
    const dWork = document.getElementById("sel-work");
    dAuthor.value = r.author || "";
    dAuthor.dispatchEvent(new Event("change"));
    dWork.value = r.work_title || r.label || "";
    dWork.dispatchEvent(new Event("change"));
  }

  function render() {
    if (!items.length) { close(); return; }
    list.innerHTML = "";
    items.forEach((r, i) => {
      const div = document.createElement("button");
      div.type = "button";
      div.className = "urn-jump-item" + (i === active ? " active" : "");
      div.innerHTML = `<span class="uj-urn"></span><span class="uj-label"></span>`;
      div.querySelector(".uj-urn").textContent = r.cts_urn.split(":").pop();
      div.querySelector(".uj-label").textContent =
        (r.author ? r.author + ", " : "") + (r.work_title || r.label || "") + " [" + r.lang + "]";
      div.addEventListener("mousedown", (e) => { e.preventDefault(); pick(r); });
      list.appendChild(div);
    });
    list.hidden = false;
  }

  function search(q) {
    q = q.trim().toLowerCase();
    if (q.length < 2) { close(); return; }
    /* every matching edition is its own suggestion — ancient editions and
       translations alike (rank: exact/prefix urn, then work urn, then label;
       within a score, ancient grc/lat editions first) */
    const rank = r => (r.kind === "edition" && (r.lang === "grc" || r.lang === "lat")) ? 0
      : (r.kind === "translation" && r.lang === "eng") ? 1 : 2;
    const scored = [];
    const seen = new Set();
    for (const r of corpusRows()) {
      if (seen.has(r.cts_urn)) continue;
      const urn = r.cts_urn.split(":").pop(), workUrn = r.work_urn.split(":").pop();
      const label = (r.work_title || r.label || "").toLowerCase();
      let score = -1;
      if (urn === q || urn.startsWith(q)) score = 0;
      else if (urn.includes(q) || workUrn.includes(q)) score = 1;
      else if (label.includes(q)) score = 2;
      if (score >= 0) { seen.add(r.cts_urn); scored.push([score, rank(r), r.cts_urn, r]); }
    }
    scored.sort((x, y) => x[0] - y[0] || x[1] - y[1] || (x[2] < y[2] ? -1 : 1));
    items = scored.slice(0, 10).map(x => x[3]);
    active = items.length ? 0 : -1;
    render();
  }

  input.addEventListener("input", () => search(input.value));
  input.addEventListener("keydown", (e) => {
    if (list.hidden) {
      if (e.key === "Enter") search(input.value);
      return;
    }
    if (e.key === "ArrowDown") { active = Math.min(active + 1, items.length - 1); render(); e.preventDefault(); }
    else if (e.key === "ArrowUp") { active = Math.max(active - 1, 0); render(); e.preventDefault(); }
    else if (e.key === "Enter" && active >= 0) { e.preventDefault(); pick(items[active]); }
    else if (e.key === "Escape") close();
  });
  input.addEventListener("blur", () => setTimeout(close, 150));
}

/* ------------------------------------------------ offline preparation */
function wireOfflineButton() {
  const btn = document.getElementById("offline-btn");
  const status = document.getElementById("offline-status");
  if (!btn) return;
  if (typeof caches === "undefined") {
    status.textContent = "Offline storage needs http:// — run a local server or use the published site.";
    btn.remove();
    return;
  }
  btn.addEventListener("click", async () => {
    btn.disabled = true;
    status.textContent = "Fetching sources…";
    const lists = [[argIndexUrl(), "data/editions.jsonl"], "data/abbreviations.tsv"];
    for (const r of sel.rows) {
      if ((r.kind === "edition" && (r.lang === "grc" || r.lang === "lat")) ||
          (r.kind === "translation" && r.lang === "eng")) {
        lists.push(argTextUrlCandidates(r.cts_urn));
      }
    }
    try {
      const result = await argCacheForOffline(lists);
      status.textContent = result.failed
        ? `Cached ${result.cached}/${result.total} sources (${result.failed} not available` +
          (ARG_TSV_REMOTE ? " — retry)." : " — run tools/build_library.py sync to add more).")
        : `All ${result.total} sources cached for offline use.`;
    } catch (e) {
      status.textContent = e.message;
    }
    btn.disabled = false;
  });
}

(async function init() {
  await loadIndex();
  wireUrnJump();
  wireOfflineButton();
})();