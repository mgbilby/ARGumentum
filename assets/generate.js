/* ARGumentum — shared helpers for building and generating the reading PDF
   from the library page (the web reader is deprecated; see ROADMAP.md). */
"use strict";

const ARG_GEN = (() => {

  /* -------------------------------------------------- passage selection */

  /* numeric-aware comparison of dotted refs ("12.10" > "12.9") */
  function compareRefs(a, b) {
    const pa = String(a).split("."), pb = String(b).split(".");
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
      const x = parseInt(pa[i], 10), y = parseInt(pb[i], 10);
      if (isNaN(x) || isNaN(y)) {
        const c = (pa[i] || "").localeCompare(pb[i] || "");
        if (c) return c;
        continue;
      }
      if (x !== y) return x - y;
    }
    return 0;
  }

  function refInRange(ref, start, end) {
    return compareRefs(ref, start) >= 0 && compareRefs(ref, end) <= 0;
  }

  /* rows of each range in document order, with gap markers between ranges */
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

  /* short work URN: tlgNNNN.tlgNNNN */
  function shortUrn(urn) {
    const parts = (urn || "").split(":").pop().split(".");
    return parts.slice(0, 2).join(".");
  }

  /* "1.27.1-1.36.1" style label; collapses a shared prefix */
  function rangeLabel(r) {
    if (r.start === r.end) return r.start;
    const sp = r.start.split("."), ep = r.end.split(".");
    if (sp.slice(0, -1).join(".") === ep.slice(0, -1).join(".")) {
      return `${r.start}–${ep[ep.length - 1]}`;
    }
    return `${r.start} – ${r.end}`;
  }

  /* -------------------------------------------------- bibliography */

  /* minimal BibTeX reader for bibliography/corpus.bib */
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

  function textOf(xml, re) {
    const m = xml.match(re);
    return m ? m[1].replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim() : "";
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

  function canonicalXmlUrl(urn) {
    const m = (urn || "").match(/^urn:cts:(greekLit|latinLit):([^.]+)\.([^.]+)\.(.+)$/);
    if (!m) return "";
    const repo = m[1] === "latinLit" ? "canonical-latinLit" : "canonical-greekLit";
    return `https://raw.githubusercontent.com/PerseusDL/${repo}/master/data/${m[2]}/${m[3]}/${m[2]}.${m[3]}.${m[4]}.xml`;
  }

  function chicagoFromTei(xml, fallbackAuthor, fallbackTitle) {
    const head = (xml.match(/<teiHeader>[\s\S]*?<\/teiHeader>/) || [""])[0];
    if (!head) return "";
    const monogr = (head.match(/<sourceDesc>[\s\S]*?<\/sourceDesc>/) || [head])[0];
    const author = textOf(monogr, /<author>([^<]*)<\/author>/) ||
                   textOf(head, /<author>([^<]*)<\/author>/) || fallbackAuthor || "";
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
    if (!title) title = fallbackTitle || "";
    const translator = textOf(monogr, /<editor[^>]*role="translator">([^<]*)<\/editor>/) ||
                      textOf(head, /<editor[^>]*role="translator">([^<]*)<\/editor>/);
    const series = textOf(monogr, /<series>[\s\S]*?<title>([^<]*)<\/title>/);
    const place = textOf(monogr, /<pubPlace>([^<]*)<\/pubPlace>/);
    const publisher = textOf(monogr, /<publisher>([^<]*)<\/publisher>/);
    const date = textOf(monogr, /<imprint>[\s\S]*?<date>([^<]*)<\/date>/)
                   .replace(/(\d{4})-(\d{1,4})/, "$1\u2013$2");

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

  let bibData = null;

  /* Chicago entry for an edition URN: corpus.bib first, then the canonical
     TEI header, then index metadata */
  async function biblio(urn, author, title) {
    const cacheKey = "argumentum:bib:" + urn;
    try {
      const cached = JSON.parse(localStorage.getItem(cacheKey) || "null");
      if (cached) return cached;
    } catch (e) { /* ignore */ }

    let entry = "";
    if (bibData === null) {
      try {
        const res = await fetch("bibliography/corpus.bib");
        bibData = res.ok ? parseBibtex(await res.text()) : {};
      } catch (e) { bibData = {}; }
    }
    const fields = bibData[(urn || "").split(":").pop()];
    if (fields) entry = chicagoFromFields({ author, ...fields }, title);
    if (!entry) {
      const url = canonicalXmlUrl(urn);
      if (url) {
        try {
          const res = await fetch(url);
          if (res.ok) entry = chicagoFromTei((await res.text()).slice(0, 30000), author, title);
        } catch (e) { /* offline or missing */ }
      }
    }
    if (!entry) {
      const bits = [author ? author + "." : ""];
      if (title) bits.push(`<em>${title}</em>.`);
      bits.push("Perseus Digital Library.");
      entry = bits.filter(Boolean).join(" ");
    }
    try { localStorage.setItem(cacheKey, JSON.stringify(entry)); } catch (e) {}
    return entry;
  }

  /* -------------------------------------------------- download */

  function safeName(s) {
    return String(s || "").trim().replace(/\s+/g, "-").replace(/[^\w.-]+/g, "");
  }

  /* author-book-start-end.pdf (e.g. Homer-Iliad-12.1-12.229.pdf) */
  function fileName(author, title, ranges) {
    const first = ranges[0] ? ranges[0].start : "";
    const last = ranges.length ? ranges[ranges.length - 1].end : "";
    const base = [safeName(author), safeName(title)];
    if (first) base.push(first);
    if (last && last !== first) base.push(last);
    return base.filter(Boolean).join("-") + ".pdf";
  }

  function download(bytes, name) {
    const blob = new Blob([bytes], { type: "application/pdf" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  return { selectLines, shortUrn, rangeLabel, biblio, fileName, download };
})();
