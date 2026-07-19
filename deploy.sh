#!/usr/bin/env bash
# ============================================================
#  deploy.sh  -  One-command deploy from laptop to phone.
#               (Mac / Linux version of deploy.bat)
#
#  What it does: commits your latest changes and pushes them to
#  GitHub. GitHub Pages then rebuilds the site (~1 min), and your
#  installed phone app updates itself next time you open it.
#
#  Usage:
#     ./deploy.sh                     # prompts for a message
#     ./deploy.sh "fixed the filter"  # message inline
#
#  First time, make it runnable:  chmod +x deploy.sh
#
#  Reusable: copy this file into any git-backed project folder
#  and it will deploy that project too.
# ============================================================
set -e

# Move to the folder this script lives in.
cd "$(dirname "$0")"

# Make sure this is a git repo.
if ! git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  echo "[X] This folder is not a git repository."
  exit 1
fi

BRANCH="$(git branch --show-current)"
[ -z "$BRANCH" ] && BRANCH="master"

# Commit message: argument, else prompt, else timestamp.
MSG="$*"
if [ -z "$MSG" ]; then
  read -r -p "Describe what changed (or press Enter for an auto message): " MSG
fi
[ -z "$MSG" ] && MSG="Update $(date '+%Y-%m-%d %H:%M')"

echo
echo "============================================"
echo "  Deploying to phone"
echo "  Branch:  $BRANCH"
echo "  Message: $MSG"
echo "============================================"
echo

git add -A
if ! git commit -m "$MSG"; then
  echo "[i] Nothing new to commit - pushing any unpushed commits instead."
fi

echo
echo "Pushing to GitHub..."
git push -u origin "$BRANCH"

# Derive the GitHub Pages URL from the remote.
REMOTE="$(git remote get-url origin)"
PAGESURL="$(echo "$REMOTE" | sed -E 's#.*github.com[:/]+([^/]+)/([^/.]+)(\.git)?.*#https://\1.github.io/\2/#' | tr '[:upper:]' '[:lower:]')"

echo
echo "============================================"
echo "  Done - pushed to GitHub!"
echo
echo "  Live in ~1 minute at:"
echo "      $PAGESURL"
echo
echo "  On your phone: reopen the installed app - it updates"
echo "  itself. First time, open that URL in Chrome/Safari and"
echo "  choose 'Add to Home screen'."
echo "============================================"
