import { type McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { ghGet, handleApiError, decodeBase64 } from "../services/github.js";
import { ResponseFormat } from "../types.js";
import {
  CHARACTER_LIMIT,
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE,
} from "../constants.js";

// ─── Shared sub-schemas ───────────────────────────────────────────────────────

const OwnerRepo = {
  owner: z.string().min(1).describe("GitHub username or organization name"),
  repo: z.string().min(1).describe("Repository name"),
};

const FormatField = {
  response_format: z
    .nativeEnum(ResponseFormat)
    .default(ResponseFormat.MARKDOWN)
    .describe("Output format: 'markdown' for human-readable, 'json' for machine-readable"),
};

// ─── github_get_repo ─────────────────────────────────────────────────────────

export function registerRepoTools(server: McpServer): void {
  server.registerTool(
    "github_get_repo",
    {
      title: "Get Repository Info",
      description: `Fetch metadata for a GitHub repository.

Returns name, description, default branch, visibility, language, star/fork counts, topics, license, and URLs.

Args:
  - owner (string): GitHub username or org name
  - repo (string): Repository name
  - response_format ('markdown'|'json'): Output format (default: 'markdown')

Examples:
  - "Tell me about the rust-lang/rust repo" → {owner:"rust-lang", repo:"rust"}
  - "What language is vercel/next.js?" → {owner:"vercel", repo:"next.js"}`,
      inputSchema: z.object({ ...OwnerRepo, ...FormatField }).strict(),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ owner, repo, response_format }) => {
      try {
        const data = await ghGet<Record<string, unknown>>(
          `/repos/${owner}/${repo}`
        );

        const out = {
          full_name: data.full_name,
          description: data.description,
          visibility: data.visibility,
          default_branch: data.default_branch,
          language: data.language,
          stars: data.stargazers_count,
          forks: data.forks_count,
          open_issues: data.open_issues_count,
          topics: data.topics,
          license: (data.license as Record<string, unknown> | null)?.spdx_id ?? null,
          html_url: data.html_url,
          clone_url: data.clone_url,
          ssh_url: data.ssh_url,
          created_at: data.created_at,
          updated_at: data.updated_at,
        };

        if (response_format === ResponseFormat.JSON) {
          return { content: [{ type: "text", text: JSON.stringify(out, null, 2) }], structuredContent: out };
        }

        const text = [
          `# ${out.full_name}`,
          out.description ? `\n${out.description}` : "",
          "",
          `- **Visibility**: ${out.visibility}`,
          `- **Default branch**: ${out.default_branch}`,
          `- **Language**: ${out.language ?? "N/A"}`,
          `- **Stars**: ${out.stars}  **Forks**: ${out.forks}  **Open issues**: ${out.open_issues}`,
          out.topics && (out.topics as string[]).length
            ? `- **Topics**: ${(out.topics as string[]).join(", ")}`
            : "",
          `- **License**: ${out.license ?? "None"}`,
          `- **URL**: ${out.html_url}`,
          `- **Clone**: \`${out.clone_url}\``,
          `- **SSH**: \`${out.ssh_url}\``,
        ]
          .filter((l) => l !== "")
          .join("\n");

        return { content: [{ type: "text", text }], structuredContent: out };
      } catch (err) {
        return { content: [{ type: "text", text: handleApiError(err) }] };
      }
    }
  );

  // ─── github_list_branches ─────────────────────────────────────────────────

  server.registerTool(
    "github_list_branches",
    {
      title: "List Repository Branches",
      description: `List branches in a GitHub repository with pagination.

Returns branch names and the SHA of their latest commit.

Args:
  - owner (string): GitHub username or org
  - repo (string): Repository name
  - page (number): Page number, starting at 1 (default: 1)
  - per_page (number): Results per page, 1–100 (default: 30)
  - response_format ('markdown'|'json'): Output format (default: 'markdown')

Returns:
  JSON schema: { branches: [{name, sha, protected}], count, page, per_page, has_more }

Examples:
  - "What branches exist in Iwan-Teague/Rustynet?" → {owner:"Iwan-Teague", repo:"Rustynet"}
  - "Show me protected branches in myorg/myrepo" → {owner:"myorg", repo:"myrepo"}`,
      inputSchema: z
        .object({
          ...OwnerRepo,
          page: z.number().int().min(1).default(1).describe("Page number (default: 1)"),
          per_page: z
            .number()
            .int()
            .min(1)
            .max(MAX_PAGE_SIZE)
            .default(DEFAULT_PAGE_SIZE)
            .describe("Results per page (default: 30, max: 100)"),
          ...FormatField,
        })
        .strict(),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ owner, repo, page, per_page, response_format }) => {
      try {
        const data = await ghGet<
          Array<{ name: string; commit: { sha: string }; protected: boolean }>
        >(`/repos/${owner}/${repo}/branches`, { page, per_page });

        const branches = data.map((b) => ({
          name: b.name,
          sha: b.commit.sha,
          protected: b.protected,
        }));

        const out = {
          branches,
          count: branches.length,
          page,
          per_page,
          has_more: branches.length === per_page,
          ...(branches.length === per_page ? { next_page: page + 1 } : {}),
        };

        if (response_format === ResponseFormat.JSON) {
          return { content: [{ type: "text", text: JSON.stringify(out, null, 2) }], structuredContent: out };
        }

        const lines = [
          `# Branches: ${owner}/${repo}  (page ${page})`,
          "",
          ...branches.map(
            (b) =>
              `- **${b.name}** \`${b.sha.slice(0, 7)}\`${b.protected ? " 🔒" : ""}`
          ),
        ];
        if (out.has_more) lines.push(`\n_More results on page ${page + 1}_`);

        return { content: [{ type: "text", text: lines.join("\n") }], structuredContent: out };
      } catch (err) {
        return { content: [{ type: "text", text: handleApiError(err) }] };
      }
    }
  );

  // ─── github_list_commits ─────────────────────────────────────────────────

  server.registerTool(
    "github_list_commits",
    {
      title: "List Repository Commits",
      description: `List commits on a branch or path in a GitHub repository.

Args:
  - owner (string): GitHub username or org
  - repo (string): Repository name
  - sha (string, optional): Branch name, tag, or commit SHA to start from (default: repo's default branch)
  - path (string, optional): Only commits touching this file/directory path
  - author (string, optional): Filter by GitHub username or email
  - since (string, optional): ISO 8601 date — only commits after this date (e.g. "2024-01-01T00:00:00Z")
  - until (string, optional): ISO 8601 date — only commits before this date
  - page (number): Page number (default: 1)
  - per_page (number): Results per page, 1–100 (default: 30)
  - response_format ('markdown'|'json'): Output format (default: 'markdown')

Returns:
  JSON schema: { commits: [{sha, message, author, date, url}], count, page, per_page, has_more }

Examples:
  - "Show recent commits on Rustynet" → {owner:"Iwan-Teague", repo:"Rustynet"}
  - "What changed in src/daemon.rs recently?" → {owner:"Iwan-Teague", repo:"Rustynet", path:"crates/rustynetd/src/daemon.rs"}
  - "Commits by Iwan-Teague this year" → {owner:"Iwan-Teague", repo:"Rustynet", author:"Iwan-Teague", since:"2026-01-01T00:00:00Z"}`,
      inputSchema: z
        .object({
          ...OwnerRepo,
          sha: z.string().optional().describe("Branch, tag, or SHA (default: default branch)"),
          path: z.string().optional().describe("Filter to commits touching this path"),
          author: z.string().optional().describe("Filter by author username or email"),
          since: z.string().optional().describe("ISO 8601 start date, e.g. 2024-01-01T00:00:00Z"),
          until: z.string().optional().describe("ISO 8601 end date"),
          page: z.number().int().min(1).default(1),
          per_page: z.number().int().min(1).max(MAX_PAGE_SIZE).default(DEFAULT_PAGE_SIZE),
          ...FormatField,
        })
        .strict(),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ owner, repo, sha, path, author, since, until, page, per_page, response_format }) => {
      try {
        const data = await ghGet<
          Array<{
            sha: string;
            commit: {
              message: string;
              author: { name: string; email: string; date: string };
            };
            html_url: string;
            author: { login: string } | null;
          }>
        >(`/repos/${owner}/${repo}/commits`, {
          ...(sha ? { sha } : {}),
          ...(path ? { path } : {}),
          ...(author ? { author } : {}),
          ...(since ? { since } : {}),
          ...(until ? { until } : {}),
          page,
          per_page,
        });

        const commits = data.map((c) => ({
          sha: c.sha,
          short_sha: c.sha.slice(0, 7),
          message: c.commit.message.split("\n")[0], // first line only
          author_name: c.commit.author.name,
          author_login: c.author?.login ?? null,
          date: c.commit.author.date,
          url: c.html_url,
        }));

        const out = {
          commits,
          count: commits.length,
          page,
          per_page,
          has_more: commits.length === per_page,
          ...(commits.length === per_page ? { next_page: page + 1 } : {}),
        };

        if (response_format === ResponseFormat.JSON) {
          return { content: [{ type: "text", text: JSON.stringify(out, null, 2) }], structuredContent: out };
        }

        const lines = [
          `# Commits: ${owner}/${repo}${sha ? ` @ ${sha}` : ""}  (page ${page})`,
          "",
          ...commits.map(
            (c) =>
              `- \`${c.short_sha}\` **${c.message}** — ${c.author_login ?? c.author_name} on ${c.date.slice(0, 10)}`
          ),
        ];
        if (out.has_more) lines.push(`\n_More on page ${page + 1}_`);

        return { content: [{ type: "text", text: lines.join("\n") }], structuredContent: out };
      } catch (err) {
        return { content: [{ type: "text", text: handleApiError(err) }] };
      }
    }
  );

  // ─── github_get_commit ───────────────────────────────────────────────────

  server.registerTool(
    "github_get_commit",
    {
      title: "Get Commit Details",
      description: `Get full details of a single commit including changed files and diffs.

Args:
  - owner (string): GitHub username or org
  - repo (string): Repository name
  - commit_sha (string): Full or abbreviated commit SHA
  - response_format ('markdown'|'json'): Output format (default: 'markdown')

Returns: sha, message, author, stats (additions/deletions), list of changed files with patch diffs

Examples:
  - "What did commit abc1234 change?" → {owner:"Iwan-Teague", repo:"Rustynet", commit_sha:"abc1234"}
  - "Show me the diff for the latest commit" → first call github_list_commits to get the SHA, then use that SHA here`,
      inputSchema: z
        .object({
          ...OwnerRepo,
          commit_sha: z.string().min(7).describe("Full or abbreviated commit SHA"),
          ...FormatField,
        })
        .strict(),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ owner, repo, commit_sha, response_format }) => {
      try {
        const data = await ghGet<{
          sha: string;
          commit: {
            message: string;
            author: { name: string; email: string; date: string };
          };
          author: { login: string } | null;
          stats: { additions: number; deletions: number; total: number };
          files: Array<{
            filename: string;
            status: string;
            additions: number;
            deletions: number;
            patch?: string;
          }>;
          html_url: string;
        }>(`/repos/${owner}/${repo}/commits/${commit_sha}`);

        const out = {
          sha: data.sha,
          message: data.commit.message,
          author_name: data.commit.author.name,
          author_login: data.author?.login ?? null,
          date: data.commit.author.date,
          stats: data.stats,
          files: data.files.map((f) => ({
            filename: f.filename,
            status: f.status,
            additions: f.additions,
            deletions: f.deletions,
            patch: f.patch,
          })),
          url: data.html_url,
        };

        if (response_format === ResponseFormat.JSON) {
          const text = JSON.stringify(out, null, 2);
          const truncated = text.length > CHARACTER_LIMIT ? text.slice(0, CHARACTER_LIMIT) + "\n... [truncated]" : text;
          return { content: [{ type: "text", text: truncated }], structuredContent: out };
        }

        const lines = [
          `# Commit \`${out.sha.slice(0, 7)}\``,
          "",
          `**Message**: ${out.message.split("\n")[0]}`,
          `**Author**: ${out.author_login ?? out.author_name} on ${out.date.slice(0, 10)}`,
          `**Stats**: +${out.stats.additions} -${out.stats.deletions} (${out.stats.total} total)`,
          "",
          "## Changed Files",
          "",
          ...out.files.map(
            (f) => `### ${f.filename} (${f.status}: +${f.additions} -${f.deletions})\n${f.patch ? "```diff\n" + f.patch + "\n```" : "_No patch available_"}`
          ),
        ];

        let text = lines.join("\n");
        if (text.length > CHARACTER_LIMIT) {
          text = text.slice(0, CHARACTER_LIMIT) + "\n\n... [response truncated — use response_format='json' or inspect specific files]";
        }

        return { content: [{ type: "text", text }], structuredContent: out };
      } catch (err) {
        return { content: [{ type: "text", text: handleApiError(err) }] };
      }
    }
  );

  // ─── github_list_contents ────────────────────────────────────────────────

  server.registerTool(
    "github_list_contents",
    {
      title: "List Repository Contents",
      description: `List files and directories at a path in a GitHub repository.

Use this to explore the structure of a repo. For file content, use github_get_file.

Args:
  - owner (string): GitHub username or org
  - repo (string): Repository name
  - path (string): Directory path to list (default: "" for root)
  - ref (string, optional): Branch, tag, or commit SHA (default: repo's default branch)
  - response_format ('markdown'|'json'): Output format (default: 'markdown')

Returns:
  JSON schema: { path, ref, entries: [{name, type, size, sha, download_url}] }

Examples:
  - "What's in the root of Rustynet?" → {owner:"Iwan-Teague", repo:"Rustynet", path:""}
  - "List files in the crates/rustynetd/src folder" → {owner:"Iwan-Teague", repo:"Rustynet", path:"crates/rustynetd/src"}
  - "What's in the dev branch?" → {owner:"Iwan-Teague", repo:"Rustynet", path:"", ref:"dev"}`,
      inputSchema: z
        .object({
          ...OwnerRepo,
          path: z.string().default("").describe("Directory path to list (default: root)"),
          ref: z.string().optional().describe("Branch, tag, or SHA (default: default branch)"),
          ...FormatField,
        })
        .strict(),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ owner, repo, path, ref, response_format }) => {
      try {
        const data = await ghGet<
          Array<{
            name: string;
            type: "file" | "dir" | "symlink" | "submodule";
            size: number;
            sha: string;
            path: string;
            download_url: string | null;
          }>
        >(`/repos/${owner}/${repo}/contents/${path}`, ref ? { ref } : {});

        // If a single file was returned (not an array), redirect user to github_get_file
        if (!Array.isArray(data)) {
          return {
            content: [{
              type: "text",
              text: `'${path}' is a file, not a directory. Use github_get_file to read its content.`,
            }],
          };
        }

        const entries = data.map((e) => ({
          name: e.name,
          type: e.type,
          size: e.type === "file" ? e.size : null,
          sha: e.sha,
          path: e.path,
          download_url: e.download_url,
        }));

        // Sort: dirs first, then files
        entries.sort((a, b) => {
          if (a.type === "dir" && b.type !== "dir") return -1;
          if (a.type !== "dir" && b.type === "dir") return 1;
          return a.name.localeCompare(b.name);
        });

        const out = {
          owner,
          repo,
          path: path || "/",
          ref: ref ?? "default",
          entry_count: entries.length,
          entries,
        };

        if (response_format === ResponseFormat.JSON) {
          return { content: [{ type: "text", text: JSON.stringify(out, null, 2) }], structuredContent: out };
        }

        const lines = [
          `# Contents: ${owner}/${repo}/${path || ""}${ref ? ` @ ${ref}` : ""}`,
          "",
          ...entries.map((e) => {
            const icon = e.type === "dir" ? "📁" : "📄";
            const size = e.size != null ? ` (${e.size} B)` : "";
            return `${icon} **${e.name}**${size}`;
          }),
        ];

        return { content: [{ type: "text", text: lines.join("\n") }], structuredContent: out };
      } catch (err) {
        return { content: [{ type: "text", text: handleApiError(err) }] };
      }
    }
  );

  // ─── github_get_file ─────────────────────────────────────────────────────

  server.registerTool(
    "github_get_file",
    {
      title: "Get File Content",
      description: `Read the decoded text content of a file in a GitHub repository.

Returns the file's content as a UTF-8 string along with its SHA (needed for updates).

Args:
  - owner (string): GitHub username or org
  - repo (string): Repository name
  - path (string): Path to the file (e.g. "src/main.rs")
  - ref (string, optional): Branch, tag, or commit SHA (default: default branch)
  - response_format ('markdown'|'json'): Output format (default: 'markdown')

Returns:
  JSON schema: { path, ref, sha, size, encoding, content, download_url }

Note: GitHub limits file content API to files ≤1 MB. For larger files, use git clone instead.
The returned sha is needed as input to github_create_or_update_file when updating this file.

Examples:
  - "Read the Cargo.toml in Rustynet" → {owner:"Iwan-Teague", repo:"Rustynet", path:"Cargo.toml"}
  - "Show me src/main.rs on the dev branch" → {owner:"Iwan-Teague", repo:"rustytorrent", path:"src/main.rs", ref:"dev"}`,
      inputSchema: z
        .object({
          ...OwnerRepo,
          path: z.string().min(1).describe("Path to the file, e.g. 'src/main.rs'"),
          ref: z.string().optional().describe("Branch, tag, or SHA"),
          ...FormatField,
        })
        .strict(),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ owner, repo, path, ref, response_format }) => {
      try {
        const data = await ghGet<{
          name: string;
          path: string;
          sha: string;
          size: number;
          encoding: string;
          content: string;
          download_url: string | null;
        }>(`/repos/${owner}/${repo}/contents/${path}`, ref ? { ref } : {});

        if (Array.isArray(data)) {
          return {
            content: [{
              type: "text",
              text: `'${path}' is a directory. Use github_list_contents to browse it.`,
            }],
          };
        }

        const decoded = data.encoding === "base64" ? decodeBase64(data.content) : data.content;

        const out = {
          name: data.name,
          path: data.path,
          sha: data.sha,
          size: data.size,
          encoding: data.encoding,
          content: decoded,
          download_url: data.download_url,
        };

        if (response_format === ResponseFormat.JSON) {
          const text = JSON.stringify(out, null, 2);
          const truncated = text.length > CHARACTER_LIMIT ? text.slice(0, CHARACTER_LIMIT) + "\n... [truncated]" : text;
          return { content: [{ type: "text", text: truncated }], structuredContent: out };
        }

        const ext = path.split(".").pop() ?? "";
        let text = [
          `# ${data.name}  (sha: \`${data.sha.slice(0, 7)}\`, ${data.size} bytes)`,
          "",
          "```" + ext,
          decoded,
          "```",
        ].join("\n");

        if (text.length > CHARACTER_LIMIT) {
          text = text.slice(0, CHARACTER_LIMIT) + "\n... [truncated — file exceeds display limit]";
        }

        return { content: [{ type: "text", text }], structuredContent: out };
      } catch (err) {
        return { content: [{ type: "text", text: handleApiError(err) }] };
      }
    }
  );

  // ─── github_search_code ──────────────────────────────────────────────────

  server.registerTool(
    "github_search_code",
    {
      title: "Search Code in Repository",
      description: `Search for code within a GitHub repository using the GitHub code search API.

Args:
  - owner (string): GitHub username or org
  - repo (string): Repository name
  - query (string): Search terms (keywords, file extension, etc.)
  - page (number): Page number (default: 1)
  - per_page (number): Results per page, 1–100 (default: 30)
  - response_format ('markdown'|'json'): Output format (default: 'markdown')

Query examples:
  - "println" — find all files containing println
  - "TODO extension:rs" — Rust files with TODOs
  - "impl Display filename:types.rs" — in a specific file

Returns:
  JSON schema: { total_count, count, page, has_more, items: [{path, sha, url, text_matches}] }

Note: GitHub code search is authenticated-only and subject to rate limiting (10 req/min for unauthenticated, 30 for authenticated).

Examples:
  - "Find where run_daemon is defined in Rustynet" → {owner:"Iwan-Teague", repo:"Rustynet", query:"fn run_daemon"}
  - "Search for TODO comments in Rust files" → {owner:"Iwan-Teague", repo:"Rustynet", query:"TODO extension:rs"}
  - "Find all uses of TunnelBackend trait" → {owner:"Iwan-Teague", repo:"Rustynet", query:"TunnelBackend"}`,
      inputSchema: z
        .object({
          ...OwnerRepo,
          query: z.string().min(1).describe("Search query (keywords, extension:X, filename:Y)"),
          page: z.number().int().min(1).default(1),
          per_page: z.number().int().min(1).max(MAX_PAGE_SIZE).default(DEFAULT_PAGE_SIZE),
          ...FormatField,
        })
        .strict(),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async ({ owner, repo, query, page, per_page, response_format }) => {
      try {
        const fullQuery = `${query} repo:${owner}/${repo}`;
        const data = await ghGet<{
          total_count: number;
          incomplete_results: boolean;
          items: Array<{
            name: string;
            path: string;
            sha: string;
            html_url: string;
            text_matches?: Array<{ fragment: string }>;
          }>;
        }>("/search/code", {
          q: fullQuery,
          page,
          per_page,
        });

        const items = data.items.map((i) => ({
          name: i.name,
          path: i.path,
          sha: i.sha,
          url: i.html_url,
          fragments: i.text_matches?.map((m) => m.fragment) ?? [],
        }));

        const out = {
          total_count: data.total_count,
          incomplete_results: data.incomplete_results,
          count: items.length,
          page,
          per_page,
          has_more: data.total_count > page * per_page,
          ...(data.total_count > page * per_page ? { next_page: page + 1 } : {}),
          items,
        };

        if (response_format === ResponseFormat.JSON) {
          return { content: [{ type: "text", text: JSON.stringify(out, null, 2) }], structuredContent: out };
        }

        const lines = [
          `# Code Search: "${query}" in ${owner}/${repo}`,
          `Found ${out.total_count} result(s), showing ${items.length} (page ${page})`,
          "",
          ...items.map((i) => {
            const frags = i.fragments.length ? "\n  > " + i.fragments.slice(0, 2).join("\n  > ") : "";
            return `- **${i.path}**${frags}`;
          }),
        ];
        if (out.has_more) lines.push(`\n_More on page ${page + 1}_`);

        return { content: [{ type: "text", text: lines.join("\n") }], structuredContent: out };
      } catch (err) {
        return { content: [{ type: "text", text: handleApiError(err) }] };
      }
    }
  );
}
