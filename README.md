# github-mcp-server

A custom [Model Context Protocol](https://modelcontextprotocol.io) server that gives AI agents read/write access to the GitHub REST API. Browse repos, read files, manage issues and pull requests, create branches, and commit code — all from within Claude or any MCP-compatible agent.

Built in TypeScript on the [MCP SDK](https://github.com/modelcontextprotocol/typescript-sdk). Auth is handled via macOS Keychain — your token never touches a config file.

---

## Quick start

### 1. Get a GitHub Personal Access Token

Go to **GitHub → Settings → Developer settings → Personal access tokens → Tokens (classic)** and create a token with:

- **`repo`** — full repository access (required for private repos)
- **`read:org`** — optional, needed to list org-level repos

### 2. Build

```bash
npm install
npm run build
```

### 3. Store your token in macOS Keychain

```bash
security add-generic-password \
  -s github-mcp-server \
  -a github-token \
  -w ghp_YOUR_TOKEN_HERE
```

The `start.sh` launcher reads this at runtime. Your token never appears in any config file or environment variable on disk.

### 4. Add to Claude Desktop

```bash
python3 add-to-claude-config.py
```

This writes the following entry to `~/Library/Application Support/Claude/claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "github": {
      "command": "/path/to/github-mcp-server/start.sh"
    }
  }
}
```

**Restart Claude Desktop** to pick up the server. You should see `github` appear in your connected MCP tools.

### 5. Verify

Ask Claude: *"List the branches in rust-lang/rust"* — if you get branch names back, it's working.

---

## Tools reference

All tools accept an optional `response_format` parameter: `"markdown"` (default, human-readable) or `"json"` (structured, for programmatic use).

### Repositories

| Tool | What it does | Key args |
|------|-------------|----------|
| `github_get_repo` | Metadata — description, language, stars, license, URLs | `owner`, `repo` |
| `github_list_branches` | All branches with HEAD sha and protection status | `owner`, `repo` |
| `github_list_commits` | Paginated commit history with author, date, message | `owner`, `repo`, `branch?`, `page?` |
| `github_get_commit` | Full details for one commit including diff stats | `owner`, `repo`, `sha` |
| `github_list_contents` | Directory listing at any path/ref | `owner`, `repo`, `path?`, `branch?` |
| `github_get_file` | Decoded file content + SHA | `owner`, `repo`, `path`, `branch?` |
| `github_search_code` | Search code — supports `extension:X`, `filename:Y` qualifiers | `owner`, `repo`, `query` |
| `github_create_or_update_file` | Create or update a file (commits it immediately) | `owner`, `repo`, `path`, `content`, `message`, `branch?`, `sha?` |
| `github_create_branch` | Create a branch from any base ref | `owner`, `repo`, `branch`, `from_branch?` |

### Issues

| Tool | What it does | Key args |
|------|-------------|----------|
| `github_list_issues` | List issues — filter by state, labels, assignee | `owner`, `repo`, `state?`, `labels?` |
| `github_get_issue` | Full issue detail including body and comment count | `owner`, `repo`, `issue_number` |
| `github_create_issue` | Open a new issue | `owner`, `repo`, `title`, `body?`, `labels?` |
| `github_update_issue` | Edit title, body, state, labels, or assignees | `owner`, `repo`, `issue_number`, …fields |
| `github_add_issue_comment` | Post a comment on an issue | `owner`, `repo`, `issue_number`, `body` |

### Pull Requests

| Tool | What it does | Key args |
|------|-------------|----------|
| `github_list_pull_requests` | List PRs — filter by state, base/head branch | `owner`, `repo`, `state?`, `base?` |
| `github_get_pull_request` | Full PR detail — description, merge status, review state | `owner`, `repo`, `pull_number` |
| `github_get_pull_request_files` | Files changed in a PR with patch diffs | `owner`, `repo`, `pull_number` |
| `github_create_pull_request` | Open a new PR | `owner`, `repo`, `title`, `head`, `base`, `body?`, `draft?` |

---

## Using this with an AI agent

### Telling an agent to use the MCP

Include something like this in your agent's system prompt or task description:

```
You have access to an MCP server called "github".
Use it to examine the following repos (owner: <your-github-username>):
  - Rustynet, rustytorrent, rustyfin, rustyjack

For each repo:
1. Call github_get_repo for top-level metadata
2. Call github_list_contents with path "" to see the root structure
3. Call github_get_file on Cargo.toml and README.md
4. Call github_list_commits to summarise recent activity
5. Call github_list_issues to see any open work items

Summarise what each project is, its current state, and any open issues.
```

### Common one-off tasks

**Read a file:**
> Use `github_get_file` with `owner="myuser"`, `repo="Rustynet"`, `path="Cargo.toml"` to read the workspace manifest.

**Search for a function:**
> Use `github_search_code` with `owner="myuser"`, `repo="Rustynet"`, `query="fn run_daemon"` to find where the daemon entry point is defined.

**Open an issue:**
> Use `github_create_issue` with `owner="myuser"`, `repo="rustytorrent"`, `title="Implement Phase 1: metainfo parsing"`, `body="Parse .torrent bencoded dict into a Metainfo struct using serde-bencode."`.

**Commit a file directly:**
> Use `github_create_or_update_file` with the file path, base64-encoded content, a commit message, and the target branch.

---

## HTTP transport

For remote or multi-client deployments, run with `TRANSPORT=http`:

```bash
TRANSPORT=http ./start.sh
# Server listens on http://localhost:3000
```

Configure your MCP client to POST to `http://localhost:3000/mcp`.

---

## Development

```bash
npm run dev      # tsx watch — rebuilds on save
npm run build    # tsc → dist/
```

### Project structure

```
src/
├── index.ts              # Entry point — server setup, transport selection
├── types.ts              # ResponseFormat enum and shared types
├── constants.ts          # Page size defaults, character limits
├── services/
│   └── github.ts         # ghGet() — authenticated REST helper + error handling
└── tools/
    ├── repos.ts           # Repo, branch, commit, file, search, write tools
    ├── issues.ts          # Issue CRUD + comments
    └── pulls.ts           # PR tools
```

---

## Response formats

Every tool accepts `response_format`:

- **`markdown`** (default) — formatted for chat readability, with headers and bold labels
- **`json`** — raw structured output for programmatic use or piping into other tools

---

## Rate limits

| Endpoint type | Limit |
|---------------|-------|
| General REST API | 5,000 requests/hour |
| Code search | 30 requests/minute |

All error responses from the server include actionable guidance on what went wrong.

---

## Security

- Token is read from macOS Keychain at startup — never written to disk, env files, or config
- Read-only tools are annotated `readOnlyHint: true`; write tools (`create_*`, `update_*`, `create_or_update_file`) are annotated `destructiveHint: true`
- Server runs as a local process in stdio mode — no network exposure
