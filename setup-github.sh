#!/bin/bash
set -e

# ── Config ────────────────────────────────────────────────────────────────────
REPO_NAME="github-mcp-server"
GITHUB_USER="Iwan-Teague"
GIT_NAME="Iwan Teague"
GIT_EMAIL="teague.iwan@outlook.com"

# ── Read token from Keychain ──────────────────────────────────────────────────
TOKEN=$(security find-generic-password -s "github-mcp-server" -a "github-token" -w 2>/dev/null)
if [ -z "$TOKEN" ]; then
  echo "❌  Token not found in Keychain."
  echo "    Run: security add-generic-password -s github-mcp-server -a github-token -w YOUR_TOKEN"
  exit 1
fi

# ── Create GitHub repo ────────────────────────────────────────────────────────
echo "→ Creating repo $GITHUB_USER/$REPO_NAME on GitHub..."
RESPONSE=$(curl -s -w "\n%{http_code}" -X POST https://api.github.com/user/repos \
  -H "Authorization: Bearer $TOKEN" \
  -H "Accept: application/vnd.github+json" \
  -H "X-GitHub-Api-Version: 2022-11-28" \
  -d "{\"name\":\"$REPO_NAME\",\"description\":\"MCP server for full GitHub API access — repos, files, issues, PRs, and more\",\"private\":false,\"auto_init\":false}")

HTTP_CODE=$(echo "$RESPONSE" | tail -1)
BODY=$(echo "$RESPONSE" | head -1)

if [ "$HTTP_CODE" != "201" ]; then
  MSG=$(echo "$BODY" | python3 -c "import sys,json; print(json.load(sys.stdin).get('message','unknown'))" 2>/dev/null || echo "$BODY")
  echo "❌  GitHub API error ($HTTP_CODE): $MSG"
  exit 1
fi
echo "✅  Repo created."

# ── Git init, commit, push ────────────────────────────────────────────────────
DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$DIR"

git init -b main
git config user.name  "$GIT_NAME"
git config user.email "$GIT_EMAIL"
git add .
git commit -m "Initial commit: github-mcp-server"

REMOTE="https://$TOKEN@github.com/$GITHUB_USER/$REPO_NAME.git"
git remote add origin "$REMOTE"
git push -u origin main

echo ""
echo "✅  Pushed to https://github.com/$GITHUB_USER/$REPO_NAME"

# Clean up the remote URL so the token isn't stored in .git/config
git remote set-url origin "https://github.com/$GITHUB_USER/$REPO_NAME.git"
echo "🔒  Remote URL sanitised (token removed from .git/config)."

# Self-destruct this script
rm -- "$0"
