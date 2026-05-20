import { type McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { ghGet, ghPost, ghPut, handleApiError } from "../services/github.js";
import { ResponseFormat } from "../types.js";
import { DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE, CHARACTER_LIMIT } from "../constants.js";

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

export function registerPullRequestTools(server: McpServer): void {
  // ─── github_list_pull_requests ────────────────────────────────────────────

  server.registerTool(
    "github_list_pull_requests",
    {
      title: "List Pull Requests",
      description: `List pull requests in a GitHub repository.

Args:
  - owner (string): GitHub username or org
  - repo (string): Repository name
  - state ('open'|'closed'|'all'): Filter by state (default: 'open')
  - head (string, optional): Filter by head branch (format: "user:branch" or just "branch")
  - base (string, optional): Filter by base branch (e.g., "main")
  - sort ('created'|'updated'|'popularity'|'long-running'): Sort field (default: 'created')
  - direction ('asc'|'desc'): Sort direction (default: 'desc')
  - page (number): Page number (default: 1)
  - per_page (number): Results per page, 1–100 (default: 30)
  - response_format ('markdown'|'json'): Output format (default: 'markdown')

Returns: JSON schema: { prs: [{number, title, state, user, head, base, draft, created_at, url}], count, page, has_more }

Examples:
  - "Are there any open PRs in Rustynet?" → {owner:"Iwan-Teague", repo:"Rustynet"}
  - "Show merged PRs targeting main in rustytorrent" → {owner:"Iwan-Teague", repo:"rustytorrent", state:"closed", base:"main"}
  - "List all PRs including drafts" → {owner:"Iwan-Teague", repo:"Rustynet", state:"all"}`,
      inputSchema: z
        .object({
          ...OwnerRepo,
          state: z.enum(["open", "closed", "all"]).default("open"),
          head: z.string().optional().describe("Filter by head branch (e.g. 'user:feature-branch')"),
          base: z.string().optional().describe("Filter by base branch (e.g. 'main')"),
          sort: z.enum(["created", "updated", "popularity", "long-running"]).default("created"),
          direction: z.enum(["asc", "desc"]).default("desc"),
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
    async ({ owner, repo, state, head, base, sort, direction, page, per_page, response_format }) => {
      try {
        const data = await ghGet<
          Array<{
            number: number;
            title: string;
            state: string;
            user: { login: string };
            head: { label: string; ref: string };
            base: { label: string; ref: string };
            draft: boolean;
            created_at: string;
            updated_at: string;
            html_url: string;
          }>
        >(`/repos/${owner}/${repo}/pulls`, {
          state,
          ...(head ? { head } : {}),
          ...(base ? { base } : {}),
          sort,
          direction,
          page,
          per_page,
        });

        const prs = data.map((pr) => ({
          number: pr.number,
          title: pr.title,
          state: pr.state,
          draft: pr.draft,
          user: pr.user.login,
          head: pr.head.label,
          base: pr.base.ref,
          created_at: pr.created_at,
          updated_at: pr.updated_at,
          url: pr.html_url,
        }));

        const out = {
          prs,
          count: prs.length,
          page,
          per_page,
          has_more: prs.length === per_page,
          ...(prs.length === per_page ? { next_page: page + 1 } : {}),
        };

        if (response_format === ResponseFormat.JSON) {
          return { content: [{ type: "text", text: JSON.stringify(out, null, 2) }], structuredContent: out };
        }

        const lines = [
          `# Pull Requests: ${owner}/${repo}  (${state}, page ${page})`,
          "",
          ...prs.map(
            (pr) =>
              `- **#${pr.number}** ${pr.draft ? "[DRAFT] " : ""}${pr.title}  _${pr.user}, ${pr.head} → ${pr.base}, ${pr.created_at.slice(0, 10)}_`
          ),
        ];
        if (out.has_more) lines.push(`\n_More on page ${page + 1}_`);

        return { content: [{ type: "text", text: lines.join("\n") }], structuredContent: out };
      } catch (err) {
        return { content: [{ type: "text", text: handleApiError(err) }] };
      }
    }
  );

  // ─── github_get_pull_request ──────────────────────────────────────────────

  server.registerTool(
    "github_get_pull_request",
    {
      title: "Get Pull Request Details",
      description: `Get full details of a single pull request including description, reviewers, and merge status.

Args:
  - owner (string): GitHub username or org
  - repo (string): Repository name
  - pr_number (number): PR number
  - response_format ('markdown'|'json'): Output format (default: 'markdown')

Returns: number, title, state, draft, author, head/base branches, body, reviewer list, merge status, changed files count, additions/deletions, URL

Examples:
  - "Show me the details of PR #3 in Rustynet" → {owner:"Iwan-Teague", repo:"Rustynet", pr_number:3}
  - "Is PR #1 in rustytorrent mergeable?" → {owner:"Iwan-Teague", repo:"rustytorrent", pr_number:1}`,
      inputSchema: z
        .object({
          ...OwnerRepo,
          pr_number: z.number().int().min(1).describe("Pull request number"),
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
    async ({ owner, repo, pr_number, response_format }) => {
      try {
        const data = await ghGet<{
          number: number;
          title: string;
          state: string;
          draft: boolean;
          user: { login: string };
          head: { ref: string; sha: string; label: string };
          base: { ref: string; sha: string };
          body: string | null;
          requested_reviewers: Array<{ login: string }>;
          merged: boolean;
          mergeable: boolean | null;
          mergeable_state: string;
          additions: number;
          deletions: number;
          changed_files: number;
          commits: number;
          created_at: string;
          updated_at: string;
          html_url: string;
        }>(`/repos/${owner}/${repo}/pulls/${pr_number}`);

        const out = {
          number: data.number,
          title: data.title,
          state: data.state,
          draft: data.draft,
          author: data.user.login,
          head: data.head.label,
          base: data.base.ref,
          body: data.body,
          reviewers: data.requested_reviewers.map((r) => r.login),
          merged: data.merged,
          mergeable: data.mergeable,
          mergeable_state: data.mergeable_state,
          additions: data.additions,
          deletions: data.deletions,
          changed_files: data.changed_files,
          commits: data.commits,
          created_at: data.created_at,
          updated_at: data.updated_at,
          url: data.html_url,
        };

        if (response_format === ResponseFormat.JSON) {
          return { content: [{ type: "text", text: JSON.stringify(out, null, 2) }], structuredContent: out };
        }

        const lines = [
          `# PR #${out.number}: ${out.title}${out.draft ? " [DRAFT]" : ""}`,
          `**State**: ${out.state}${out.merged ? " (merged)" : ""}  **Author**: ${out.author}`,
          `**Branch**: \`${out.head}\` → \`${out.base}\``,
          `**Changes**: +${out.additions} -${out.deletions} in ${out.changed_files} files (${out.commits} commit${out.commits !== 1 ? "s" : ""})`,
          out.reviewers.length ? `**Reviewers**: ${out.reviewers.join(", ")}` : "",
          `**Mergeable**: ${out.mergeable ?? "unknown"} (${out.mergeable_state})`,
          `**Created**: ${out.created_at.slice(0, 10)}  **URL**: ${out.url}`,
          out.body ? `\n## Description\n\n${out.body.slice(0, 2000)}` : "",
        ]
          .filter((l) => l !== "")
          .join("\n");

        return { content: [{ type: "text", text: lines }], structuredContent: out };
      } catch (err) {
        return { content: [{ type: "text", text: handleApiError(err) }] };
      }
    }
  );

  // ─── github_get_pull_request_files ────────────────────────────────────────

  server.registerTool(
    "github_get_pull_request_files",
    {
      title: "Get Pull Request Changed Files",
      description: `List the files changed in a pull request, with patch diffs.

Args:
  - owner (string): GitHub username or org
  - repo (string): Repository name
  - pr_number (number): PR number
  - page (number): Page number (default: 1)
  - per_page (number): Files per page, 1–100 (default: 30)
  - response_format ('markdown'|'json'): Output format (default: 'markdown')

Returns: JSON schema: { files: [{filename, status, additions, deletions, patch}], count, page, has_more }

Note: GitHub paginates PR files in 30-file pages. Large PRs may require multiple calls.

Examples:
  - "What files did PR #2 in Rustynet change?" → {owner:"Iwan-Teague", repo:"Rustynet", pr_number:2}
  - "Show me the diff for PR #1 in rustytorrent" → {owner:"Iwan-Teague", repo:"rustytorrent", pr_number:1}`,
      inputSchema: z
        .object({
          ...OwnerRepo,
          pr_number: z.number().int().min(1).describe("Pull request number"),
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
    async ({ owner, repo, pr_number, page, per_page, response_format }) => {
      try {
        const data = await ghGet<
          Array<{
            filename: string;
            status: string;
            additions: number;
            deletions: number;
            changes: number;
            patch?: string;
          }>
        >(`/repos/${owner}/${repo}/pulls/${pr_number}/files`, { page, per_page });

        const files = data.map((f) => ({
          filename: f.filename,
          status: f.status,
          additions: f.additions,
          deletions: f.deletions,
          changes: f.changes,
          patch: f.patch,
        }));

        const out = {
          files,
          count: files.length,
          page,
          per_page,
          has_more: files.length === per_page,
          ...(files.length === per_page ? { next_page: page + 1 } : {}),
        };

        if (response_format === ResponseFormat.JSON) {
          const text = JSON.stringify(out, null, 2);
          const truncated = text.length > CHARACTER_LIMIT ? text.slice(0, CHARACTER_LIMIT) + "\n... [truncated]" : text;
          return { content: [{ type: "text", text: truncated }], structuredContent: out };
        }

        const lines = [
          `# PR #${pr_number} Changed Files  (page ${page})`,
          "",
          ...files.map((f) => [
            `### ${f.filename}  (${f.status}: +${f.additions} -${f.deletions})`,
            f.patch ? "```diff\n" + f.patch + "\n```" : "_No patch_",
          ].join("\n")),
        ];
        if (out.has_more) lines.push(`\n_More files on page ${page + 1}_`);

        let text = lines.join("\n\n");
        if (text.length > CHARACTER_LIMIT) {
          text = text.slice(0, CHARACTER_LIMIT) + "\n... [truncated — use response_format='json' or increase page]";
        }

        return { content: [{ type: "text", text }], structuredContent: out };
      } catch (err) {
        return { content: [{ type: "text", text: handleApiError(err) }] };
      }
    }
  );

  // ─── github_create_pull_request ───────────────────────────────────────────

  server.registerTool(
    "github_create_pull_request",
    {
      title: "Create Pull Request",
      description: `Create a new pull request in a GitHub repository.

Args:
  - owner (string): GitHub username or org
  - repo (string): Repository name
  - title (string): PR title
  - head (string): Branch containing changes (e.g. "feature/my-change", or "user:branch" for forks)
  - base (string): Branch to merge into (e.g. "main")
  - body (string, optional): PR description in Markdown
  - draft (boolean): Open as draft PR (default: false)
  - maintainer_can_modify (boolean): Allow maintainers to push to head branch (default: true)

Returns: PR number, title, state, URL

Examples:
  - "Open a PR to merge the relay-fix branch into main in Rustynet" → {owner:"Iwan-Teague", repo:"Rustynet", title:"fix: resolve relay session drops after 30s idle", head:"relay-fix", base:"main"}
  - "Create a draft PR for the metainfo branch in rustytorrent" → {owner:"Iwan-Teague", repo:"rustytorrent", title:"feat: Phase 1 metainfo parsing", head:"phase-1-metainfo", base:"main", draft:true}`,
      inputSchema: z
        .object({
          ...OwnerRepo,
          title: z.string().min(1).max(256).describe("PR title"),
          head: z.string().min(1).describe("Head branch (your changes)"),
          base: z.string().min(1).describe("Base branch (merge target, e.g. 'main')"),
          body: z.string().optional().describe("PR description in Markdown"),
          draft: z.boolean().default(false).describe("Open as draft PR"),
          maintainer_can_modify: z.boolean().default(true).describe("Allow maintainer push to head"),
        })
        .strict(),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async ({ owner, repo, title, head, base, body, draft, maintainer_can_modify }) => {
      try {
        const data = await ghPost<{
          number: number;
          title: string;
          state: string;
          html_url: string;
        }>(`/repos/${owner}/${repo}/pulls`, {
          title,
          head,
          base,
          ...(body ? { body } : {}),
          draft,
          maintainer_can_modify,
        });

        const out = { number: data.number, title: data.title, state: data.state, url: data.html_url };
        const text = `✅ Created PR #${out.number}: **${out.title}**${draft ? " [DRAFT]" : ""}\n${out.url}`;
        return { content: [{ type: "text", text }], structuredContent: out };
      } catch (err) {
        return { content: [{ type: "text", text: handleApiError(err) }] };
      }
    }
  );

  // ─── github_create_or_update_file ─────────────────────────────────────────

  server.registerTool(
    "github_create_or_update_file",
    {
      title: "Create or Update File",
      description: `Create a new file or update an existing file in a GitHub repository.

To UPDATE an existing file you MUST provide the current file's SHA (get it via github_get_file first).
To CREATE a new file, omit the sha parameter.

Args:
  - owner (string): GitHub username or org
  - repo (string): Repository name
  - path (string): File path (e.g. "src/main.rs")
  - message (string): Commit message
  - content (string): File content as a UTF-8 string (will be base64-encoded automatically)
  - branch (string, optional): Target branch (default: repo's default branch)
  - sha (string, optional): Current file SHA — required when updating an existing file
  - author_name (string, optional): Commit author name
  - author_email (string, optional): Commit author email

Returns: Commit SHA, file path, and URL

Examples:
  - "Create a new CHANGELOG.md in Rustynet" → {owner:"Iwan-Teague", repo:"Rustynet", path:"CHANGELOG.md", message:"docs: add CHANGELOG", content:"# Changelog\n\n## Unreleased\n"}
  - "Update src/error.rs in rustytorrent" → first call github_get_file to get the current SHA, then: {owner:"Iwan-Teague", repo:"rustytorrent", path:"src/error.rs", message:"fix: improve error messages", content:"<new content>", sha:"<sha from github_get_file>"}`,
      inputSchema: z
        .object({
          ...OwnerRepo,
          path: z.string().min(1).describe("File path, e.g. 'src/main.rs'"),
          message: z.string().min(1).describe("Commit message"),
          content: z.string().describe("File content as UTF-8 string"),
          branch: z.string().optional().describe("Target branch (default: default branch)"),
          sha: z.string().optional().describe("Current file SHA — required to update an existing file"),
          author_name: z.string().optional().describe("Commit author name"),
          author_email: z.string().optional().describe("Commit author email"),
        })
        .strict(),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ owner, repo, path, message, content, branch, sha, author_name, author_email }) => {
      try {
        const encoded = Buffer.from(content, "utf8").toString("base64");

        const payload: Record<string, unknown> = {
          message,
          content: encoded,
        };
        if (branch) payload.branch = branch;
        if (sha) payload.sha = sha;
        if (author_name && author_email) {
          payload.author = { name: author_name, email: author_email };
        }

        const data = await ghPut<{
          commit: { sha: string; html_url: string };
          content: { path: string; html_url: string };
        }>(`/repos/${owner}/${repo}/contents/${path}`, payload);

        const out = {
          commit_sha: data.commit.sha,
          path: data.content.path,
          commit_url: data.commit.html_url,
          file_url: data.content.html_url,
        };

        const action = sha ? "Updated" : "Created";
        const text = `✅ ${action} \`${out.path}\`\nCommit: \`${out.commit_sha.slice(0, 7)}\`\n${out.commit_url}`;
        return { content: [{ type: "text", text }], structuredContent: out };
      } catch (err) {
        return { content: [{ type: "text", text: handleApiError(err) }] };
      }
    }
  );

  // ─── github_create_branch ─────────────────────────────────────────────────

  server.registerTool(
    "github_create_branch",
    {
      title: "Create Branch",
      description: `Create a new branch in a GitHub repository from an existing branch or commit SHA.

Args:
  - owner (string): GitHub username or org
  - repo (string): Repository name
  - branch (string): Name for the new branch
  - from_ref (string): Existing branch name or commit SHA to branch from (e.g. "main", "abc1234")

Returns: New branch name and the SHA it points to

Examples:
  - "Create a feature branch off main in Rustynet" → {owner:"Iwan-Teague", repo:"Rustynet", branch:"feature/phase-10-cidr", from_ref:"main"}
  - "Branch rustytorrent from the current dev branch for phase 1 work" → {owner:"Iwan-Teague", repo:"rustytorrent", branch:"phase-1-metainfo", from_ref:"dev"}`,
      inputSchema: z
        .object({
          ...OwnerRepo,
          branch: z.string().min(1).describe("New branch name"),
          from_ref: z.string().min(1).describe("Existing branch or commit SHA to branch from"),
        })
        .strict(),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async ({ owner, repo, branch, from_ref }) => {
      try {
        // First resolve the SHA of from_ref
        const refData = await ghGet<{ object: { sha: string } }>(
          `/repos/${owner}/${repo}/git/ref/heads/${from_ref}`
        ).catch(() =>
          // May be a SHA already or a tag — try commits endpoint
          ghGet<{ sha: string }>(`/repos/${owner}/${repo}/commits/${from_ref}`)
        );

        const sha = "object" in refData ? refData.object.sha : refData.sha;

        const data = await ghPost<{ ref: string; object: { sha: string } }>(
          `/repos/${owner}/${repo}/git/refs`,
          { ref: `refs/heads/${branch}`, sha }
        );

        const out = { branch: branch, sha: data.object.sha, ref: data.ref };
        const text = `✅ Created branch \`${out.branch}\` from \`${from_ref}\` (${out.sha.slice(0, 7)})`;
        return { content: [{ type: "text", text }], structuredContent: out };
      } catch (err) {
        return { content: [{ type: "text", text: handleApiError(err) }] };
      }
    }
  );
}
