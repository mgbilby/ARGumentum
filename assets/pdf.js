/* ARGumentum — in-browser annotated-reading PDF generator (pdf-lib).
   Draws every glyph, rule line, and page break in exact PDF coordinates,
   so the output is identical in every browser and PDF viewer. Page 1's
   Name/Course/Instructor/Date blanks are real fillable AcroForm fields. */
"use strict";

const ARG_PDF = (() => {

  function b64ToBytes(b64) {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }

  /* deterministic text measurement from the embedded width tables */
  function measurer(widths) {
    return (text, size) => {
      let w = 0;
      for (const ch of text) {
        const u = widths[ch.codePointAt(0)];
        w += (u !== undefined ? u : 0.5) * size;
      }
      return w;
    };
  }

  /* Chicago bibliography: split <em>...</em> into italic segments, wrap as
     word tokens so the title stays italic across line breaks */
  function wrapBiblio(biblio, maxW, W) {
    const words = [];
    const re = /<em>([\s\S]*?)<\/em>|([^<]+)/g;
    let m;
    while ((m = re.exec(biblio || ""))) {
      const seg = m[1] !== undefined ? m[1] : m[2];
      const italic = m[1] !== undefined;
      for (const w of seg.split(/\s+/)) if (w) words.push({ text: w, italic });
    }
    const size = 8.5, spaceW = W.serif(" ", size);
    const lines = [[]];
    let used = 0;
    for (const w of words) {
      const measure = w.italic ? W.serifItalic : W.serif;
      const wW = measure(w.text, size);
      const add = lines[lines.length - 1].length ? spaceW + wW : wW;
      if (used + add > maxW && lines[lines.length - 1].length) {
        lines.push([]);
        used = 0;
      }
      const first = !lines[lines.length - 1].length;
      lines[lines.length - 1].push(w);
      used += first ? wW : spaceW + wW;
    }
    return lines.filter(l => l.length);
  }

  /* reserve: width already used on the first line (e.g. an inline speaker
     label), so the first wrapped line stays inside the column */
  function wrapText(text, maxW, size, widthOf, reserve) {
    const out = [];
    const firstW = maxW - (reserve || 0);
    for (const para of String(text).split("\n")) {
      const words = para.split(/\s+/).filter(Boolean);
      if (!words.length) continue;
      let line = "";
      for (const wd of words) {
        const cand = line ? line + " " + wd : wd;
        const w = out.length === 0 ? firstW : maxW;
        if (widthOf(cand, size) <= w) { line = cand; continue; }
        if (line) out.push(line);
        if (widthOf(wd, size) > w) {              /* hard-break over-long words */
          let piece = "";
          for (const ch of wd) {
            if (widthOf(piece + ch, size) > w) { out.push(piece); piece = ch; }
            else piece += ch;
          }
          line = piece;
        } else line = wd;
      }
      if (line) out.push(line);
    }
    return out;
  }

  /* one-line-per-element layout blocks derived from the selected rows */
  function buildBlocks(selected, textW, size, spacing, widthOfSerif, widthOfBold) {
    const lineH = size * spacing;
    const blocks = [];

    /* speaker runs: a change opens a run; one-line runs render inline */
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
        blocks.push({ type: "gap", after: row.after, before: row.before, h: 2 * lineH });
        lastSpeaker = "";
        continue;
      }
      let inline = "";
      if (row.speaker && row.speaker !== lastSpeaker) {
        if (runLen[k] === 1) inline = row.speaker;
        else blocks.push({ type: "speaker", name: row.speaker, h: lineH + 4 });
        lastSpeaker = row.speaker;
      }
      if (!row.speaker) lastSpeaker = "";
      /* the inline speaker label shares the first line; reserve its width */
      const reserve = inline
        ? widthOfBold(inline.toUpperCase(), size * 0.72) + size * 0.3 : 0;
      const lines = wrapText(row.text, textW, size, widthOfSerif, reserve);
      blocks.push({ type: "line", ref: row.ref, lines, inline, h: lines.length * lineH });
    }
    return blocks;
  }

  async function generate(opts) {
    const { PDFDocument, rgb } = PDFLib;
    const doc = await PDFDocument.create();
    const fontkit = (typeof window !== "undefined" && window.fontkit) ||
                    (typeof globalThis !== "undefined" && globalThis.fontkit);
    if (fontkit) doc.registerFontkit(fontkit);
    const F = {
      serif: await doc.embedFont(b64ToBytes(PDF_FONTS.serif.b64)),
      serifBold: await doc.embedFont(b64ToBytes(PDF_FONTS.serifBold.b64)),
      serifItalic: await doc.embedFont(b64ToBytes(PDF_FONTS.serifItalic.b64)),
      sans: await doc.embedFont(b64ToBytes(PDF_FONTS.sans.b64)),
    };
    const W = {
      serif: measurer(PDF_FONTS.serif.widths),
      serifBold: measurer(PDF_FONTS.serifBold.widths),
      serifItalic: measurer(PDF_FONTS.serifItalic.widths),
      sans: measurer(PDF_FONTS.sans.widths),
    };

    const paper = opts.paper === "a4" ? { w: 595.28, h: 841.89 } : { w: 612, h: 792 };
    const M = 43.2;                                   /* 0.6in */
    const size = opts.textFont || 12;
    const spacing = opts.spacing || 1.5;
    const lineH = size * spacing;
    const notesSize = opts.notesFont || 10;
    const notesLineH = notesSize * 1.6;               /* matches the web ruling */
    const contentW = paper.w - 2 * M;
    const gutterW = 1.9 * size;
    const gap = 13, dividerGap = 10.5;
    const notesW = 0.34 * contentW;
    const dividerX = M + gutterW + gap + (contentW - gutterW - gap - notesW - 1) + dividerGap / 2;
    const textX = M + gutterW + gap;
    const textW = dividerX - dividerGap / 2 - textX;
    const notesX = dividerX + dividerGap / 2 + 4;

    /* geometry of the fixed page furniture */
    const headH = 16;                                 /* running header */
    const mastH = 34;                                 /* masthead fields (page 1) */
    const colHeadH = 18;                              /* column headings */
    const footH = 16;                                  /* page number row */
    const bodyTop = p1 => paper.h - M - headH - 6 - (p1 ? mastH + colHeadH : 0);
    const bodyBottom = M + footH;

    const blocks = buildBlocks(opts.selected || [], textW, size, spacing, W.serif, W.serifBold);

    /* bibliography entry flows at the end of the text column, after one
       blank line, never bleeding into the notes column or the footer */
    if (opts.biblio) {
      const bibLines = wrapBiblio(String(opts.biblio), textW, W);
      if (bibLines.length) blocks.push({ type: "biblio", lines: bibLines, h: lineH + bibLines.length * 10.5 });
    }

    /* pass 1: flow blocks into pages (line blocks may split; a speaker label
       never dangles at a page bottom) */
    const pages = [];
    let cur = null;
    const newPage = () => {
      cur = { first: pages.length === 0, items: [] };
      pages.push(cur);
    };
    newPage();
    for (const b of blocks) {
      let h = b.h;
      while (true) {
        const top = bodyTop(cur.first);
        let used = cur.used || 0;
        if (used + h <= top - bodyBottom) { cur.items.push(b); cur.used = used + h; break; }
        if (b.type === "line") {
          /* split the wrapped lines across the page boundary */
          const room = Math.floor((top - bodyBottom - used) / lineH);
          if (room > 0) {
            cur.items.push({ ...b, lines: b.lines.slice(0, room), inline: b.inline, h: room * lineH });
            b.lines = b.lines.slice(room);
            b.inline = "";
            b.ref = "";   /* the number stays with the block's first part */
            b.h = b.lines.length * lineH;
            h = b.h;
          }
          newPage();
          continue;
        }
        if (cur.items.length && cur.items[cur.items.length - 1].type === "speaker") {
          cur.items.pop(); cur.used -= lineH + 4;   /* no dangling label */
        }
        newPage();
      }
    }

    /* masthead field geometry (mirrors the web blanks) */
    const mhSize = 8.5;
    const chW = 2.72;
    const fields = [
      { key: "name",      label: "Name:",            w: 9 * mhSize + 5 * chW },
      { key: "course",    label: "Course/Semester:", w: 6 * mhSize + 5 * chW },
      { key: "instructor",label: "Instructor:",      w: 6 * mhSize + 5 * chW },
      { key: "date",      label: "Date:",            w: 6 * mhSize },
    ];

    /* pass 2: draw */
    const form = doc.getForm();
    const gray = rgb(0.42, 0.38, 0.33);
    const faded = rgb(0.55, 0.52, 0.48);
    const ink = rgb(0.12, 0.12, 0.13);
    const rule = rgb(0.78, 0.76, 0.72);

    /* notes text flowed onto the ruled lines */
    const notesLines = wrapText(opts.notes || "", notesW - 6, notesSize, W.serif);
    let notesIdx = 0;

    pages.forEach((page, pi) => {
      const p = doc.addPage([paper.w, paper.h]);
      const top = bodyTop(page.first);
      const bottom = bodyBottom;

      /* running header */
      p.drawText(opts.runHeader || "", { x: M, y: paper.h - M - 8, size: 8, font: F.sans, color: gray });
      p.drawLine({ start: { x: M, y: paper.h - M - 12 }, end: { x: paper.w - M, y: paper.h - M - 12 }, thickness: 0.5, color: rule });

      if (page.first) {
        /* masthead: labels + fillable fields */
        let mx = M;
        const my = paper.h - M - headH - 22;
        for (const fd of fields) {
          p.drawText(fd.label, { x: mx, y: my, size: mhSize, font: F.sans, color: gray });
          mx += W.sans(fd.label, mhSize) + 3;
          const field = form.createTextField("arg_" + fd.key);
          field.setText((opts.fields && opts.fields[fd.key]) || "");
          field.addToPage(p, { x: mx, y: my - 3, width: fd.w, height: 14, borderColor: undefined, borderWidth: 0, backgroundColor: undefined });
          field.setFontSize(9);
          p.drawLine({ start: { x: mx, y: my - 4 }, end: { x: mx + fd.w, y: my - 4 }, thickness: 0.5, color: ink });
          mx += fd.w + 12;
        }
        /* column headings */
        p.drawText("ANNOTATABLE TEXT", { x: textX, y: top + 8, size: 8.5, font: F.sans, color: faded });
        p.drawText("NOTES", { x: notesX, y: top + 8, size: 8.5, font: F.sans, color: faded });
      }

      /* vertical divider + notes ruling, every page */
      p.drawLine({ start: { x: dividerX, y: bottom }, end: { x: dividerX, y: top }, thickness: 0.6, color: rgb(0.35, 0.35, 0.36), opacity: 0.55 });
      for (let y = top - 2; y >= bottom; y -= notesLineH) {
        p.drawLine({ start: { x: notesX, y }, end: { x: M + contentW, y }, thickness: 0.5, color: rule });
      }
      /* typed notes onto the rules */
      for (let y = top - notesLineH * 0.75; y >= bottom - notesLineH && notesIdx < notesLines.length; y -= notesLineH) {
        p.drawText(notesLines[notesIdx++], { x: notesX, y, size: notesSize, font: F.serif, color: ink });
      }

      /* text blocks */
      let y = top;
      for (const b of page.items) {
        if (b.type === "gap") {
          const label = `\u00b7 \u00b7 \u00b7  ${b.after} \u2192 ${b.before}`;
          p.drawText(label, { x: textX + 14, y: y - lineH, size: 9, font: F.serif, color: gray });
          y -= b.h;
          continue;
        }
        if (b.type === "speaker") {
          y -= 4;
          p.drawText(b.name.toUpperCase(), { x: textX + 12, y: y - size * 0.85, size: size * 0.85, font: F.serifBold, color: faded });
          y -= lineH;
          continue;
        }
        if (b.type === "biblio") {
          y -= lineH;   /* one blank line before the entry */
          const size = 8.5, spaceW = W.serif(" ", size);
          for (const line of b.lines) {
            y -= 10.5;
            let tx = textX;
            for (const tk of line) {
              const font = tk.italic ? F.serifItalic : F.serif;
              p.drawText(tk.text, { x: tx, y, size, font, color: faded });
              tx += (tk.italic ? W.serifItalic : W.serif)(tk.text, size) + spaceW;
            }
          }
          continue;
        }
        /* line block */
        b.lines.forEach((ln, i) => {
          const by = y - size * 0.85;
          if (i === 0 && b.ref) {
            p.drawText(String(b.ref).split(".").pop(), {
              x: M,
              y: by, size: 8.5, font: F.sans, color: faded,
            });
          }
          let tx = textX;
          if (i === 0 && b.inline) {
            const name = b.inline.toUpperCase();
            const nw = W.serifBold(name, size * 0.72);
            p.drawText(name, { x: tx, y: by, size: size * 0.72, font: F.serifBold, color: faded });
            tx += nw + size * 0.3;
          }
          p.drawText(ln, { x: tx, y: by, size, font: F.serif, color: ink });
          y -= lineH;
        });
      }

      /* page number, bottom-left of the text column */
      p.drawLine({ start: { x: M, y: M + footH - 4 }, end: { x: dividerX - dividerGap / 2, y: M + footH - 4 }, thickness: 0.5, color: rule });
      p.drawText(`Page ${pi + 1} of ${pages.length}`, { x: M, y: M + 2, size: 9, font: F.sans, color: faded });
    });

    doc.setTitle(opts.docTitle || "ARGumentum annotated reading");
    return doc.save();
  }

  return { generate };
})();
