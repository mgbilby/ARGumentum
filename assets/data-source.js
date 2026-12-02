/* ARGumentum — live data layer.
   Wholly downstream of PerseusTSV: this app never parses TEI-XML and only
   consumes PerseusTSV's converted data — the edition index (vendored as
   data/editions.jsonl from PerseusTSV's data_index.jsonl) and the
   line-per-row TSVs under data/texts/ (synced verbatim from the PerseusTSV
   clone by tools/build_library.py). Everything fetched is cached for
   offline use. */
"use strict";

const ARG_CACHE_NAME = "argumentum-v1";

/* PerseusTSV data source switches. The public repo
   github.com/mgbilby/PerseusTSV is published, so the app fetches live from
   its raw URLs — pinned to the v0.0.1 release tag so data never shifts
   under a running app; bump the tag to move to a newer release. Set either
   to null to fall back to local syncs — the index from the vendored
   data/editions.jsonl and texts from data/texts/ (verbatim copies produced
   by tools/build_library.py from a local PerseusTSV clone). */
const ARG_INDEX_REMOTE = "https://raw.githubusercontent.com/mgbilby/PerseusTSV/v0.0.1/data_index.jsonl";
const ARG_TSV_REMOTE = "https://raw.githubusercontent.com/mgbilby/PerseusTSV/v0.0.1/data";

/* fetch with an offline-first cache layer (Cache Storage when available) */
async function argFetch(url) {
  if (typeof caches !== "undefined" && caches && caches.match) {
    try {
      const hit = await caches.match(url);
      if (hit) return hit;
    } catch (e) { /* cache unavailable */ }
  }
  const res = await fetch(url);
  if (res.ok && typeof caches !== "undefined" && caches && caches.open) {
    try {
      const cache = await caches.open(ARG_CACHE_NAME);
      cache.put(url, res.clone());
    } catch (e) { /* ignore cache write failures */ }
  }
  return res;
}

/* ------------------------------------------------------- edition index

   data/editions.jsonl mirrors PerseusTSV's data_index.jsonl: one JSON
   object per line, no header. Keyed fields: status, cts_urn, kind, lang,
   work_urn, label, plus xml_layers / tsv_layers / layer_names from
   PerseusTSV tools/layer_count.py (levels joined by "|", alternative unit
   names within a level joined by "+"; mixed-ontology editions carry the
   literal value "complex" — no per-level structure, see PerseusTSV
   index/complex_layering.jsonl). status vocabulary: "ingested" (use),
   "to-process" (pending/partial), "skip" (upstream-refused). */

const ARG_INDEX_USE = "ingested";

/* upstream conversion is known partial (alpha-n letter/fragment units
   dropped pending an upstream/PerseusTSV decision) */
const ARG_PARTIAL_EDITIONS = new Set([
  "urn:cts:greekLit:tlg1389.tlg001.perseus-grc2",
  "urn:cts:greekLit:tlg2003.tlg013.perseus-grc2",
  "urn:cts:greekLit:tlg2003.tlg017.perseus-grc2",
]);

/* load the edition index: only status "ingested" rows are returned, each
   enriched with work_title/author fallbacks and the parsed layer_names. */
function argIndexUrl() {
  return ARG_INDEX_REMOTE || "data/editions.jsonl";
}

async function argLoadIndex(url) {
  const res = await argFetch(url || argIndexUrl());
  if (!res.ok) throw new Error(`edition index not available (${res.status})`);
  const rows = (await res.text()).trim().split("\n").map(JSON.parse);
  const counts = {};
  const editions = [];
  for (const row of rows) {
    counts[row.status] = (counts[row.status] || 0) + 1;
    if (row.status !== ARG_INDEX_USE) continue;
    row.work_title = row.work_title || row.label || row.work_urn.split(":").pop();
    row.author = row.author || "";
    row.partial = ARG_PARTIAL_EDITIONS.has(row.cts_urn);
    /* layer_names "complex" (mixed ontology) carries no per-level structure;
       the walked hierarchy (layer_names, TSV refs) is always what the app
       shows — declared schemes are never consulted */
    row.layers = row.layer_names === "complex"
      ? []
      : (row.layer_names || "").split("|").filter(Boolean);
    editions.push(row);
  }
  return { editions, counts, total: rows.length };
}

/* breadcrumb components for a ref against an edition's layer_names: ref
   component i belongs to layer i. A trailing alphabetic run on a numeric
   component is the prose suffix ("660b"), never a hierarchy level, so it
   stays attached to its component. */
function argRefBreadcrumbs(ref, layerNames) {
  const comps = String(ref).split(".");
  const names = (layerNames || "").split("|").filter(Boolean);
  return comps.map((c, i) =>
    `${names[i] || `level ${i + 1}`} ${c}`.trim());
}

/* parse PerseusTSV's converted line-per-row TSV (ref\tspeaker\ttext) */
function argParseTextTsv(text, tsvPath) {
  const lines = text.split("\n").filter(Boolean);
  const cols = lines[0].split("\t");
  if (cols[0] !== "ref") throw new Error(`unexpected TSV shape: ${tsvPath}`);
  return lines.slice(1).map(line => {
    const v = line.split("\t");
    return { ref: v[0] || "", speaker: v[1] || "", text: v[2] || "" };
  });
}

/* candidate URLs for an edition's TSV, in fetch order: local sync first
   (tools/build_library.py), then the published PerseusTSV repo */
function argTextUrlCandidates(urn) {
  const stem = urn.split(":").pop();
  const urls = ["data/texts/" + stem + ".tsv"];
  const m = urn.match(/^urn:cts:([A-Za-z]+):([\w.\-]+)$/);
  if (ARG_TSV_REMOTE && m) {
    const group = m[2].split(".")[0], work = m[2].split(".")[1];
    urls.push(`${ARG_TSV_REMOTE}/${m[1]}/${group}/${work}/${stem}.tsv`);
  }
  return urls;
}

/* load line rows for an edition URN from PerseusTSV's converted TSV —
   byte-identical copies of PerseusTSV's own TSVs, never re-derived
   client-side (no TEI parsing happens in this app) */
async function argLoadTextRows(urn) {
  let lastStatus = 0, lastPath = "";
  for (const url of argTextUrlCandidates(urn)) {
    const res = await argFetch(url);
    if (res.ok) return argParseTextTsv(await res.text(), url);
    lastStatus = res.status;
    lastPath = url;
  }
  throw new Error(`no PerseusTSV text for ${urn} (${lastStatus} at ${lastPath}) — ` +
    "run: python3 tools/build_library.py sync");
}

/* pre-cache sources for offline use. Each item is a URL or an ordered list
   of candidate URLs (argTextUrlCandidates shape); the first candidate that
   fetches successfully is cached, and only items with no working candidate
   count as failed. Returns {cached, failed, total}. */
async function argCacheForOffline(items) {
  if (typeof caches === "undefined" || !caches || !caches.open) {
    throw new Error("Offline storage is not available in this browser context (serve over http/https).");
  }
  const cache = await caches.open(ARG_CACHE_NAME);
  let cached = 0, failed = 0, done = 0;
  const total = items.length;
  const BATCH = 24;
  for (let i = 0; i < items.length; i += BATCH) {
    await Promise.all(items.slice(i, i + BATCH).map(async item => {
      const candidates = Array.isArray(item) ? item : [item];
      for (const url of candidates) {
        try {
          const res = await fetch(url, { cache: "no-cache" });
          if (res.ok) { await cache.put(url, res); cached++; done++; return; }
        } catch (e) { /* try the next candidate */ }
      }
      failed++; done++;
    }));
  }
  return { cached, failed, total, done };
}
