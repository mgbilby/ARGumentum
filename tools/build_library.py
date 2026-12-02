#!/usr/bin/env python3
"""ARGumentum build-time data tooling.

ARGumentum is wholly downstream of PerseusTSV and never parses TEI-XML:
it only consumes PerseusTSV's converted data. This script vendors that
data into the app:

  - data/editions.jsonl  verbatim copy of PerseusTSV's data_index.jsonl
  - data/texts/<urn>.tsv verbatim copies of PerseusTSV's converted TSVs
    (data/<ns>/<group>/<work>/<urn>.tsv in the PerseusTSV clone)

Usage:
  python3 tools/build_library.py import-index [--index PATH]
                                               # vendor PerseusTSV data_index.jsonl
  python3 tools/build_library.py sync --urn urn:cts:latinLit:phi0690.phi003.perseus-lat2
  python3 tools/build_library.py sync --file mylist.txt   # one URN per line
  python3 tools/build_library.py sync                    # curated subset primaries
  python3 tools/build_library.py check-subsets         # validate subsets/*.csv resolve

No third-party packages required (stdlib only).
"""
import argparse
import json
import os
import re
import shutil
import sys
import tempfile
import time
import urllib.request
import xml.etree.ElementTree as ET

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_DIR = os.path.join(REPO_ROOT, "data")
TEXTS_DIR = os.path.join(DATA_DIR, "texts")
SUBSETS_DIR = os.path.join(REPO_ROOT, "subsets")

CTI = "http://chs.harvard.edu/xmlns/cts"
XML_LANG = "{http://www.w3.org/XML/1998/namespace}lang"

def text_tsv_path(urn):
    """Local TSV path for a URN (mirrors the app's data/texts loader)."""
    return os.path.join(TEXTS_DIR, urn.split(":").pop() + ".tsv")

# subset abbreviation -> work URN (title/author used for display)
ABBREVIATIONS = [
    ("abbrev", "work_urn", "title", "author"),
    ("Hom. Il.", "urn:cts:greekLit:tlg0012.tlg001", "Iliad", "Homer"),
    ("Hom. Od.", "urn:cts:greekLit:tlg0012.tlg002", "Odyssey", "Homer"),
    ("Eur. Cyc.", "urn:cts:greekLit:tlg0006.tlg001", "Cyclops", "Euripides"),
    ("Eur. Alc.", "urn:cts:greekLit:tlg0006.tlg002", "Alcestis", "Euripides"),
    ("Eur. Med.", "urn:cts:greekLit:tlg0006.tlg003", "Medea", "Euripides"),
    ("Eur. Heracl.", "urn:cts:greekLit:tlg0006.tlg004", "Heracleidae", "Euripides"),
    ("Eur. Hipp.", "urn:cts:greekLit:tlg0006.tlg005", "Hippolytus", "Euripides"),
    ("Eur. Andr.", "urn:cts:greekLit:tlg0006.tlg006", "Andromache", "Euripides"),
    ("Eur. Hec.", "urn:cts:greekLit:tlg0006.tlg007", "Hecuba", "Euripides"),
    ("Eur. Supp.", "urn:cts:greekLit:tlg0006.tlg008", "Suppliants", "Euripides"),
    ("Eur. HF", "urn:cts:greekLit:tlg0006.tlg009", "Heracles", "Euripides"),
    ("Eur. Ion", "urn:cts:greekLit:tlg0006.tlg010", "Ion", "Euripides"),
    ("Eur. Tro.", "urn:cts:greekLit:tlg0006.tlg011", "Trojan Women", "Euripides"),
    ("Eur. El.", "urn:cts:greekLit:tlg0006.tlg012", "Electra", "Euripides"),
    ("Eur. IT", "urn:cts:greekLit:tlg0006.tlg013", "Iphigenia in Tauris", "Euripides"),
    ("Eur. Hel.", "urn:cts:greekLit:tlg0006.tlg014", "Helen", "Euripides"),
    ("Eur. Phoen.", "urn:cts:greekLit:tlg0006.tlg015", "Phoenician Women", "Euripides"),
    ("Eur. Or.", "urn:cts:greekLit:tlg0006.tlg016", "Orestes", "Euripides"),
    ("Eur. Bacch.", "urn:cts:greekLit:tlg0006.tlg017", "Bacchae", "Euripides"),
    ("Eur. IA", "urn:cts:greekLit:tlg0006.tlg018", "Iphigenia in Aulis", "Euripides"),
    ("Eur. Rhes.", "urn:cts:greekLit:tlg0006.tlg019", "Rhesus", "Euripides"),
    ("Soph. Trach.", "urn:cts:greekLit:tlg0011.tlg001", "Trachiniae", "Sophocles"),
    ("Soph. Ant.", "urn:cts:greekLit:tlg0011.tlg002", "Antigone", "Sophocles"),
    ("Soph. Aj.", "urn:cts:greekLit:tlg0011.tlg003", "Ajax", "Sophocles"),
    ("Soph. OT", "urn:cts:greekLit:tlg0011.tlg004", "Oedipus Tyrannus", "Sophocles"),
    ("Soph. El.", "urn:cts:greekLit:tlg0011.tlg005", "Electra", "Sophocles"),
    ("Soph. Phil.", "urn:cts:greekLit:tlg0011.tlg006", "Philoctetes", "Sophocles"),
    ("Soph. OC", "urn:cts:greekLit:tlg0011.tlg007", "Oedipus at Colonus", "Sophocles"),
    ("Aesch. Supp.", "urn:cts:greekLit:tlg0085.tlg001", "Suppliants", "Aeschylus"),
    ("Aesch. Pers.", "urn:cts:greekLit:tlg0085.tlg002", "Persians", "Aeschylus"),
    ("Aesch. PB", "urn:cts:greekLit:tlg0085.tlg003", "Prometheus Bound", "Aeschylus"),
    ("Aesch. Seven", "urn:cts:greekLit:tlg0085.tlg004", "Seven Against Thebes", "Aeschylus"),
    ("Aesch. Ag.", "urn:cts:greekLit:tlg0085.tlg005", "Agamemnon", "Aeschylus"),
    ("Aesch. Cho.", "urn:cts:greekLit:tlg0085.tlg006", "Libation Bearers", "Aeschylus"),
    ("Aesch. Eum.", "urn:cts:greekLit:tlg0085.tlg007", "Eumenides", "Aeschylus"),
    ("Verg. A.", "urn:cts:latinLit:phi0690.phi003", "Aeneid", "Vergil"),
    ("Hor. Carm.", "urn:cts:latinLit:phi0893.phi001", "Odes", "Horace"),
    ("Ov. Met.", "urn:cts:latinLit:phi0959.phi006", "Metamorphoses", "Ovid"),
]

def http_get(url, retries=3):
    last = None
    for attempt in range(retries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "ARGumentum-builder/0.1"})
            with urllib.request.urlopen(req, timeout=60) as r:
                return r.read()
        except Exception as e:  # noqa: BLE001
            last = e
            time.sleep(1.5 * (attempt + 1))
    raise RuntimeError(f"failed to fetch {url}: {last}")


def gh_api(url):
    req = urllib.request.Request(url, headers={"User-Agent": "ARGumentum-builder/0.1"})
    token = os.environ.get("GH_TOKEN") or os.environ.get("GITHUB_TOKEN")
    if token:
        req.add_header("Authorization", f"Bearer {token}")
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.load(r)


def repo_for(ns):
    return "PerseusDL/canonical-greekLit" if ns == "greekLit" else "PerseusDL/canonical-latinLit"


def parse_group_name(root):
    name, eng = "", ""
    for gn in root.findall(f"{{{CTI}}}groupname"):
        name = gn.text or name
        if gn.get(XML_LANG) == "eng":
            eng = gn.text or ""
    return eng or name


def parse_work(w, work_lang=""):
    title = ""
    for t in w.findall(f"{{{CTI}}}title"):
        if t.get(XML_LANG) == "eng":
            title = t.text or ""
            break
        title = title or (t.text or "")
    versions = []
    for child in w:
        tag = child.tag.split("}")[-1]
        if tag not in ("edition", "translation"):
            continue
        label_el = child.find(f"{{{CTI}}}label")
        desc_el = child.find(f"{{{CTI}}}description")
        versions.append({
            "kind": tag,
            "urn": child.get("urn", ""),
            "lang": child.get(XML_LANG, "") or work_lang or guess_lang(child.get("urn", "")),
            "label": (label_el.text or "").strip() if label_el is not None else "",
            "description": (desc_el.text or "").strip().replace("\n", " ") if desc_el is not None else "",
        })
    return title, versions


def fetch_work_inventory(ns, group_id, work_id):
    """Return (author, [(work_id, title, [versions])]) for one work."""
    url = f"{SOURCES[ns]}/data/{group_id}/{work_id}/__cts__.xml"
    root = ET.fromstring(http_get(url))
    if not root.tag.endswith("}work"):
        return "", []
    gname_url = f"{SOURCES[ns]}/data/{group_id}/__cts__.xml"
    author = parse_group_name(ET.fromstring(http_get(gname_url)))
    work_lang = root.get(XML_LANG, "")
    title, versions = parse_work(root, work_lang)
    return author, [(work_id, title, versions)]


def guess_lang(urn):
    m = re.search(r"-(eng|fre|ger|ita|grc|lat|heb|arc|mul)", urn)
    return m.group(1) if m else ""


def list_dir(ns, path="data"):
    items = gh_api(f"https://api.github.com/repos/{repo_for(ns)}/contents/{path}")
    return [i["name"] for i in items if i["type"] == "dir"]


def collect_index(targets):
    """targets: list of (ns, group_id) or (ns, 'group.work')."""
    rows = []
    for ns, target in targets:
        try:
            if "." in target:
                g, w = target.rsplit(".", 1)
                author, works = fetch_work_inventory(ns, g, w)
            else:
                author, works = "", []
                for wid in list_dir(ns, f"data/{target}"):
                    a, ws = fetch_work_inventory(ns, target, wid)
                    author = author or a
                    works.extend(ws)
        except Exception as e:  # noqa: BLE001
            print(f"  ! {ns}:{target}: {e}", file=sys.stderr)
            continue
        for _work_id, title, versions in works:
            for v in versions:
                rows.append({
                    "cts_urn": v["urn"],
                    "kind": v["kind"],
                    "lang": v["lang"],
                    "work_urn": f"urn:cts:{ns}:{target}",
                    "work_title": title,
                    "author": author,
                    "label": v["label"],
                    "source": re.sub(r"\s+", " ", v["description"])[:220],
                })
        print(f"  + {ns}:{target} {author}: {len(works)} work(s)")
    return rows


PINNED_INDEX_RE = re.compile(r'ARG_INDEX_REMOTE\s*=\s*"([^"]+)"')


def pinned_index_url():
    """The PerseusTSV index URL the app itself is pinned to
    (ARG_INDEX_REMOTE in assets/data-source.js) - single source of truth."""
    src = os.path.join(REPO_ROOT, "assets", "data-source.js")
    try:
        with open(src, encoding="utf-8") as f:
            m = PINNED_INDEX_RE.search(f.read())
    except OSError:
        return None
    return m.group(1) if m else None


def import_index(index_path):
    """Vendor PerseusTSV's data_index.jsonl as data/editions.jsonl.

    One {status, cts_urn, kind, lang, work_urn, label} JSON object per line,
    no header; copied verbatim so the app consumes the upstream index as-is
    (the loaders filter status==="ingested" and read layer fields).

    Source order: --index PATH, a local PerseusTSV clone, then the pinned
    remote index (so CI runners with no clone can refresh the vendor).
    """
    if not index_path:
        try:
            index_path = os.path.join(perseus_tsv_root(), "data_index.jsonl")
        except SystemExit:
            index_path = None
    if index_path and os.path.exists(index_path):
        pass
    else:
        url = pinned_index_url()
        if not url:
            raise SystemExit(
                "data_index.jsonl not found: no --index, no PerseusTSV clone, "
                "and no pinned ARG_INDEX_REMOTE in assets/data-source.js")
        print(f"fetching pinned index: {url}")
        fd, index_path = tempfile.mkstemp(suffix=".jsonl")
        with urllib.request.urlopen(url) as r, os.fdopen(fd, "wb") as out:
            shutil.copyfileobj(r, out)
    lines = []
    with open(index_path, encoding="utf-8") as f:
        for line in f:
            if line.strip():
                json.loads(line)          # validate JSONL shape
                lines.append(line if line.endswith("\n") else line + "\n")
    dest = os.path.join(DATA_DIR, "editions.jsonl")
    with open(dest, "w", encoding="utf-8") as f:
        f.writelines(lines)
    print(f"wrote {dest} ({len(lines)} editions)")


def write_tsv(path, rows, cols):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        f.write("\t".join(cols) + "\n")
        for r in rows:
            f.write("\t".join(str(r.get(c, "")).replace("\t", " ").replace("\n", " ") for c in cols) + "\n")
    print(f"wrote {path} ({len(rows)} rows)")


def write_abbreviations():
    write_tsv(os.path.join(DATA_DIR, "abbreviations.tsv"),
              [dict(zip(ABBREVIATIONS[0], row)) for row in ABBREVIATIONS[1:]],
              list(ABBREVIATIONS[0]))


def write_subset_index():
    names = sorted(fn for fn in os.listdir(SUBSETS_DIR) if fn.endswith(".csv"))
    path = os.path.join(SUBSETS_DIR, "index.json")
    with open(path, "w", encoding="utf-8") as f:
        json.dump(names, f, indent=2)
    print(f"wrote {path}")


# ---------------------------------------------------------------- text sync

def perseus_tsv_root():
    """Locate the PerseusTSV clone (sibling of this repo, or $PERSEUS_TSV_ROOT)."""
    env = os.environ.get("PERSEUS_TSV_ROOT")
    if env:
        return env
    parent = os.path.dirname(REPO_ROOT)
    for name in ("github__mgbplusllms__PerseusTSV", "PerseusTSV"):
        cand = os.path.join(parent, name)
        if os.path.exists(os.path.join(cand, "data_index.jsonl")):
            return cand
    raise SystemExit(
        "PerseusTSV clone not found next to this repo - set PERSEUS_TSV_ROOT")


def perseus_tsv_path(urn):
    """Path of a converted edition TSV inside the PerseusTSV clone.

    Layout: data/<ns>/<group>/<work>/<version>.tsv, e.g.
    data/greekLit/tlg0001/tlg001/tlg0001.tlg001.perseus-grc2.tsv
    """
    m = re.match(r"^urn:cts:([A-Za-z]+):([\w.\-]+)$", urn)
    if not m:
        raise ValueError("unsupported URN: " + urn)
    ns, version = m.group(1), m.group(2)
    group, work = version.split(".")[:2]
    return os.path.join(perseus_tsv_root(), "data", ns, group, work, version + ".tsv")


def sync_text(version_urn):
    """Copy PerseusTSV's converted TSV verbatim into data/texts/<urn>.tsv."""
    src_path = perseus_tsv_path(version_urn)
    if not os.path.exists(src_path):
        raise FileNotFoundError(f"not converted upstream: {src_path}")
    os.makedirs(TEXTS_DIR, exist_ok=True)
    dest = text_tsv_path(version_urn)
    shutil.copyfile(src_path, dest)
    with open(dest, encoding="utf-8") as f:
        n = sum(1 for _ in f) - 1
    print(f"synced {dest} ({n} rows)")
    return dest


def load_index_rows():
    """Ingested edition rows from data/editions.jsonl (PerseusTSV data_index.jsonl)."""
    path = os.path.join(DATA_DIR, "editions.jsonl")
    if not os.path.exists(path):
        raise SystemExit("data/editions.jsonl missing - run: "
                         "python3 tools/build_library.py import-index")
    rows = []
    with open(path, encoding="utf-8") as f:
        for line in f:
            if not line.strip():
                continue
            row = json.loads(line)
            if row.get("status") == "ingested":
                rows.append(row)
    return rows


def ensure_texts():
    """Sync every primary text referenced by the curated subsets."""
    primaries = {}
    for r in load_index_rows():
        if r.get("kind") == "edition" and r.get("lang") in ("grc", "lat"):
            primaries.setdefault(r["work_urn"], r["cts_urn"])
    to_sync = []
    for _abbr, work_urn, _title, _author in ABBREVIATIONS[1:]:
        if os.path.exists(text_tsv_path(work_urn)):
            continue
        to_sync.append(primaries.get(work_urn, work_urn))
    if not to_sync:
        print("all subset texts present")
        return
    print(f"syncing {len(to_sync)} texts...")
    for u in to_sync:
        try:
            sync_text(u)
        except Exception as e:  # noqa: BLE001
            print(f"  ! {u}: {e}", file=sys.stderr)


# ---------------------------------------------------------------- validation

def load_abbreviations():
    path = os.path.join(DATA_DIR, "abbreviations.tsv")
    abbrev = {}
    if not os.path.exists(path):
        return abbrev
    with open(path, encoding="utf-8") as f:
        next(f)
        for line in f:
            parts = line.rstrip("\n").split("\t")
            if len(parts) >= 2:
                abbrev[parts[0]] = parts[1]
    return abbrev


def check_subsets():
    abbrev = load_abbreviations()
    ok = True
    for fn in sorted(os.listdir(SUBSETS_DIR)):
        if not fn.endswith(".csv"):
            continue
        unresolved, missing_refs = [], []
        with open(os.path.join(SUBSETS_DIR, fn), encoding="utf-8") as f:
            for row in f:
                row = row.strip()
                if not row or row.startswith("id,"):
                    continue
                portion = row.split(",", 1)[1] if "," in row else row
                if "|" in portion:
                    portion = portion.split("|")[0].strip()
                found = False
                for a in sorted(abbrev, key=len, reverse=True):
                    if portion.startswith(a):
                        found = True
                        urn = abbrev[a]
                        tsv = text_tsv_path(urn)
                        if os.path.exists(tsv):
                            first = portion[len(a):].strip().split()[0]
                            start = first.split("-")[0]
                            with open(tsv, encoding="utf-8") as tf:
                                next(tf)
                                refs = [line.split("\t")[0] for line in tf if line.strip()]
                            if not any(r == start or r.startswith(start + ".") for r in refs):
                                missing_refs.append((portion, start))
                        break
                if not found:
                    unresolved.append(portion)
        if unresolved or missing_refs:
            ok = False
            for p in unresolved:
                print(f"  ! {fn}: no abbreviation matches {p!r}")
            for p, s in missing_refs:
                print(f"  ! {fn}: {p!r}: start ref {s} missing from text file")
        else:
            print(f"  ok {fn}")
    return ok


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("cmd", choices=["import-index", "sync", "check-subsets"])
    ap.add_argument("--index", help="path to PerseusTSV data_index.jsonl (import-index)")
    ap.add_argument("--urn", action="append", default=[], help="edition URN to sync")
    ap.add_argument("--file", help="file with one edition URN per line")
    ap.add_argument("--all", action="store_true", help="sync every ingested edition")
    args = ap.parse_args()

    if args.cmd == "import-index":
        import_index(args.index)
    elif args.cmd == "sync":
        urns = list(args.urn)
        if args.all:
            urns = [r["cts_urn"] for r in load_index_rows()]
        elif args.file:
            with open(args.file, encoding="utf-8") as f:
                urns += [line.strip() for line in f if line.strip() and not line.startswith("#")]
        if urns:
            for urn in urns:
                sync_text(urn)
        else:
            ensure_texts()
    elif args.cmd == "check-subsets":
        sys.exit(0 if check_subsets() else 1)


if __name__ == "__main__":
    main()
