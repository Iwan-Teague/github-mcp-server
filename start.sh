#!/bin/bash
# github-mcp-server launcher
# Reads GITHUB_TOKEN from macOS Keychain — never stores it in plain text.

TOKEN=$(security find-generic-password -s "github-mcp-server" -a "github-token" -w 2>/dev/null)

if [ -z "$TOKEN" ]; then
  echo "ERROR: GitHub token not found in Keychain." >&2
  echo "Run this once to add it:" >&2
  echo "  security add-generic-password -s github-mcp-server -a github-token -w YOUR_TOKEN" >&2
  exit 1
fi

exec GITHUB_TOKEN="$TOKEN" node "$(dirname "$0")/dist/index.js" "$@"
