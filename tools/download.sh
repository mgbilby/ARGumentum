#!/bin/sh
# Download ARGumentum with its PerseusTSV data for local browser use.
#
# Fully client-side: after this script runs, serve the app directory with any
# static file server (python3 -m http.server) — no server-side logic, no API
# calls, and no GitHub authentication: every repo touched is public.
#
# Run from inside an ARGumentum clone (developer workflow): the clone itself
# is the app; only the public PerseusTSV repo is fetched. Run from anywhere
# else (end-user workflow): both public repos are cloned into the bundle
# directory (github.com/mgbilby/ARGumentum, github.com/mgbilby/PerseusTSV).
#
# Usage:
#   tools/download.sh              # app + curated subset texts
#   tools/download.sh --all        # app + every ingested PerseusTSV text
#   tools/download.sh --serve      # ... and serve on http://127.0.0.1:8080
set -e

ALL=""
SERVE=""
for arg in "$@"; do
  case $arg in
    --all) ALL="--all" ;;
    --serve) SERVE=1 ;;
    *) echo "unknown option: $arg" >&2; exit 2 ;;
  esac
done

script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
repo_root=$(dirname "$script_dir")
if [ -d "$repo_root/.git" ] && [ -f "$repo_root/index.html" ]; then
  APP="$repo_root"   # run from inside a clone: use it, never clone the app
fi

dest=${ARGUMENTUM_DIR:-argumentum-local}
mkdir -p "$dest"
dest=$(CDPATH= cd -- "$dest" && pwd)

[ -d "$dest/PerseusTSV/.git" ] || git clone --depth 1 https://github.com/mgbilby/PerseusTSV.git "$dest/PerseusTSV"
git -C "$dest/PerseusTSV" pull --ff-only

if [ -z "$APP" ]; then
  [ -d "$dest/app/.git" ] || git clone --depth 1 https://github.com/mgbilby/ARGumentum.git "$dest/app"
  git -C "$dest/app" pull --ff-only
  APP="$dest/app"
fi

cd "$APP"
PERSEUS_TSV_ROOT="$dest/PerseusTSV" python3 tools/build_library.py import-index
PERSEUS_TSV_ROOT="$dest/PerseusTSV" python3 tools/build_library.py sync $ALL

echo
echo "ARGumentum ready in $APP"
if [ -n "$SERVE" ]; then
  echo "Serving on http://127.0.0.1:8080 (Ctrl-C to stop)"
  python3 -m http.server 8080 --bind 127.0.0.1
else
  echo "To browse: cd $APP && python3 -m http.server 8080 --bind 127.0.0.1"
  echo "then open http://127.0.0.1:8080/ (plain http - never https)"
fi
