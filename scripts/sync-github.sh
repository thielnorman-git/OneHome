#!/usr/bin/env bash
set -euo pipefail

MSG="${1:-chore: sync OneHome updates}"
git status -sb
git add -A
if git diff --cached --quiet; then
  echo "Nothing to commit — workspace is clean."
  exit 0
fi
git commit -m "$MSG"
git pull --rebase origin main
git push -u origin main
echo "Synced cleanly to GitHub (origin/main)."
