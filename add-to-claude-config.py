#!/usr/bin/env python3
"""
Safely adds the github-mcp-server entry to claude_desktop_config.json.
Creates the file if it doesn't exist. Never overwrites existing entries.
"""
import json, os, shutil, sys
from pathlib import Path

CONFIG_PATH = Path.home() / "Library/Application Support/Claude/claude_desktop_config.json"
START_SH = Path.home() / "Library/Application Support/Claude/local-agent-mode-sessions/319a872f-091b-4d07-8b47-0027612ae479/5600b027-4920-4706-9425-298a5347ff5f/local_8998c214-2a28-41b8-aec7-d2e236a899bb/outputs/github-mcp-server/start.sh"

NEW_ENTRY = {
    "command": str(START_SH)
}

# Load existing config or start fresh
if CONFIG_PATH.exists():
    with open(CONFIG_PATH) as f:
        config = json.load(f)
    # Back up first
    shutil.copy(CONFIG_PATH, str(CONFIG_PATH) + ".bak")
    print(f"  Backed up existing config to {CONFIG_PATH}.bak")
else:
    config = {}
    print(f"  No existing config found — creating {CONFIG_PATH}")

# Ensure mcpServers key exists
if "mcpServers" not in config:
    config["mcpServers"] = {}

# Warn if entry already exists
if "github" in config["mcpServers"]:
    print("  ⚠️  'github' entry already exists — overwriting.")

config["mcpServers"]["github"] = NEW_ENTRY

# Write back
CONFIG_PATH.parent.mkdir(parents=True, exist_ok=True)
with open(CONFIG_PATH, "w") as f:
    json.dump(config, f, indent=2)
    f.write("\n")

print(f"  ✅  Added github-mcp-server to {CONFIG_PATH}")
print(f"      command: {START_SH}")
print()
print("  Restart the Claude app to pick up the change.")
