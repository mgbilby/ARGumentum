#!/usr/bin/env bash
# Wire the checked-in hooks into this clone (one-time, per clone).
# Enforcement lives in hooks/pre-push (not bypassable with --no-verify).
cd "$(dirname "$0")/.." || exit 1
git config core.hooksPath hooks
chmod +x hooks/pre-push hooks/pre-commit
echo "hooks wired: git config core.hooksPath hooks"
