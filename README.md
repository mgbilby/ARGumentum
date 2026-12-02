# ARGumentum

## Description

ARGumentum is an **Annotated Reading Generator** designed for educators and students in
Greco-Roman Classics. It is available online as a github.io site and can be downloaded and run locally as well.

## Uses

Select passages available in the Perseus Scaife viewer, adjust the layout, then output the passage in a printable format customized for typed or hand annotation.

Instructors can fork the repo and curate custom reading lists.


## Quick start: two options

1. Online app: visit github.io

2. Local offline app with git from command line:  
```
git clone https://github.com/mgbilby/ARGumentum
cd ARGumentum
python3 tools/build_library.py sync # (sync --all for entire corpus)
python3 -m http.server 8080 --bind 127.0.0.1
# open http://127.0.0.1:8080/
```

## Selecting readings: two options for general usage

1. Select Author then Work; then enter start and end points for the passage

2. Or, type the CTS_URN (Canonical Text Service Uniform Resource Number); then enter start and end points for the passage

- If you'd like to group multiple passages, use the "+" button and enter additional start and stop points

## Selecting instructor-curated passages

1. Select Group
2. Select Passage
3. Enter Student Name, Instructor, and Course info as needed before saving or printing

## Reader highlights

- Readings pull from PerseusTSV, an expert curated line-by-line distillation of Perseus Digital Library TEI-XML digital editions
- Single language or dual language layouts available
- screen layout corresponds with the printed layout (WYSIWYG)
- Adjust the font size in the notes block
- choose from several different page layout options to customize the reading and note-taking experience

## For More Information

Technical details may be found in **[SPECS.md](SPECS.md)**.