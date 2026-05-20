import { type McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { ghGet, ghPost, ghPatch, handleApiError } from "../services/github.js";
import { ResponseFormat } from "../types.js";
import { DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE } from "../constants.js";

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

function formatIssueMarkdown(i: {
  number: number;
  title: string;
  state: string;
  user: { login: string };
  labels: Array<{ name: string }>;
  assignees: Array<{ login: string }>;
  created_at: string;
  updated_at: string;
  body: string | null;
  html_url: string;
  comments: number;
}): string {
  const lines = [
    `## #${i.number}: ${i.title}`,
    `**State**: ${i.state}  **Author**: ${i.user.login}  **Comments**: ${i.comments}`,
    `**Created**: ${i.created_at.slice(0, 10)}  **Updated**: ${i.updated_at.slice(0, 10)}`,
  ];
  if (i.labels.length) lines.push(`**Labels**: ${i.labels.map((l) => l.name).join(", ")}`);
  if (i.assignees.length) lines.push(`**Assignees**: ${i.assignees.map((a) => a.login).join(", ")}`);
  lines.push(`**URL**: ${i.html_url}`);
  if (i.body) lines.push("", i.body.slice(0, 2000));
  return lines.join("\n");
}

export function registerIssueTools(server: McpServer): void {
  // ─── github_list_issues ───────────────────────────────────────────────────

  server.registerTool(
    "github_list_issues",
    {
      title: "List Repository Issues",
      description: `List issues in a GitHub repository with filtering and pagination.

Note: GitHub's issues API also returns pull requests. Use github_list_pull_requests for PRs only.

Examples:
  - "What open issues are there in Rustynet?" → {owner:"Iwan-Teague", repo:"Rustynet"}
  - "Show closed issues labelled 'bug' in rustytorrent" → {owner:"Iwan-Teague", repo:"rustytorrent", state:"closed", labels:"bug"}
  - "List all issues assigned to Iwan-Teague" → {owner:"Iwan-Teague", repo:"Rustynet", assignee:"Iwan-Teague", state:"all"}

Args:
  - owner (string): GitHub username or org
  - repo (string): Repository name
  - state ('open'|'closed'|'all'): Filter by state (default: 'open')
  - labels (string, optional): Comma-separated label names to filter by
  - assignee (string, optional): Filter by assignee login, or 'none' / '*'
  - milestone (string, optional): Milestone number or 'none' / '*'
  - sort ('created'|'updated'|'comments'): Sort field (default: 'created')
  - direction ('asc'|'desc'): Sort direction (default: 'desc')
  - page (number): Page number (default: 1)
  - per_page (number): Results per page, 1–100 (default: 30)
  - response_format ('markdown'|'json'): Output format (default: 'markdown')

Returns: JSON schema: { issues: [{number, title, state, user, labels, assignees, created_at, comments, url}], count, page, has_more }`,
      inputSchema: z
        .object({
          ...OwnerRepo,
          state: z.enum(["open", "closed", "all"]).default("open").describe("Issue state filter"),
          labels: z.string().optional().describe("Comma-separated label names"),
          assignee: z.string().optional().describe("Filter by assignee login, 'none', or '*'"),
          milestone: z.string().optional().describe("Milestone number, 'none', or '*'"),
          sort: z.enum(["created", "updated", "comments"]).default("created"),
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
    async ({ owner, repo, state, labels, assignee, milestone, sort, direction, page, per_page, response_format }) => {
      try {
        const data = await ghGet<
          Array<{
            number: number;
            title: string;
            state: string;
            user: { login: string };
            labels: Array<{ name: string }>;
            assignees: Array<{ login: string }>;
            created_at: string;
            updated_at: string;
            body: string | null;
            html_url: string;
            comments: number;
            pull_request?: unknown; // PRs are included in this endpoint
          }>
        >(`/repos/${owner}/${repo}/issues`, {
          state,
          ...(labels ? { labels } : {}),
          ...(assignee ? { assignee } : {}),
          ...(milestone ? { milestone } : {}),
          sort,
          direction,
          page,
          per_page,
        });

        // Exclude pull requests
        const issues = data
          .filter((i) => !i.pull_request)
          .map((i) => ({
            number: i.number,
            title: i.title,
            state: i.state,
            user: { login: i.user.login },
            labels: i.labels,
            assignees: i.assignees,
            created_at: i.created_at,
            updated_at: i.updated_at,
            body: i.body,
            html_url: i.html_url,
            comments: i.comments,
          }));

        const out = {
          issues,
          count: issues.length,
          page,
          per_page,
          has_more: data.length === per_page,
          ...(data.length === per_page ? { next_page: page + 1 } : {}),
        };

        if (response_format === ResponseFormat.JSON) {
          return { content: [{ type: "text", text: JSON.stringify(out, null, 2) }], structuredContent: out };
        }

        const lines = [
          `# Issues: ${owner}/${repo}  (${state}, page ${page})`,
          "",
          ...issues.map(
            (i) =>
              `- **#${i.number}** ${i.title}  _${i.user.login}, ${i.created_at.slice(0, 10)}_${i.labels.length ? "  [" + i.labels.map((l) => l.name).join(", ") + "]" : ""}`
          ),
        ];
        if (out.has_more) lines.push(`\n_More on page ${page + 1}_`);

        return { content: [{ type: "text", text: lines.join("\n") }], structuredContent: out };
      } catch (err) {
        return { content: [{ type: "text", text: handleApiError(err) }] };
      }
    }
  );

  // ─── github_get_issue ────────────────────────────────────────────────────

  server.registerTool(
    "github_get_issue",
    {
      title: "Get Issue Details",
      description: `Get full details of a single GitHub issue including body and metadata.

Args:
  - owner (string): GitHub username or org
  - repo (string): Repository name
  - issue_number (number): Issue number (not the ID — the number shown in the GitHub UI)
  - response_format ('markdown'|'json'): Output format (default: 'markdown')

Returns: number, title, state, author, labels, assignees, milestone, body, comment count, URL

Examples:
  - "Show me the details of issue #12 in Rustynet" → {owner:"Iwan-Teague", repo:"Rustynet", issue_number:12}
  - "What's the description of rustytorrent issue #3?" → {owner:"Iwan-Teague", repo:"rustytorrent", issue_number:3}`,
      inputSchema: z
        .object({
          ...OwnerRepo,
          issue_number: z.number().int().min(1).describe("Issue number"),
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
    async ({ owner, repo, issue_number, response_format }) => {
      try {
        const data = await ghGet<{
          number: number;
          title: string;
          state: string;
          user: { login: string };
          labels: Array<{ name: string }>;
          assignees: Array<{ login: string }>;
          created_at: string;
          updated_at: string;
          body: string | null;
          html_url: string;
          comments: number;
        }>(`/repos/${owner}/${repo}/issues/${issue_number}`);

        if (response_format === ResponseFormat.JSON) {
          return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }], structuredContent: data };
        }

        return { content: [{ type: "text", text: formatIssueMarkdown(data) }], structuredContent: data };
      } catch (err) {
        return { content: [{ type: "text", text: handleApiError(err) }] };
      }
    }
  );

  // ─── github_create_issue ─────────────────────────────────────────────────

  server.registerTool(
    "github_create_issue",
    {
      title: "Create Issue",
      description: `Create a new issue in a GitHub repository.

Args:
  - owner (string): GitHub username or org
  - repo (string): Repository name
  - title (string): Issue title
  - body (string, optional): Issue body in Markdown
  - labels (string[], optional): Label names to apply
  - assignees (string[], optional): GitHub usernames to assign
  - milestone (number, optional): Milestone number to attach to

Returns: Created issue number, title, URL, and state

Examples:
  - "Open an issue in rustytorrent to implement metainfo parsing" → {owner:"Iwan-Teague", repo:"rustytorrent", title:"Implement Phase 1: metainfo parsing", body:"Parse .torrent bencoded dict into a Metainfo struct using serde-bencode."}
  - "File a bug in Rustynet about relay disconnects" → {owner:"Iwan-Teague", repo:"Rustynet", title:"Relay session drops unexpectedly after 30s idle", labels:["bug"]}`,
      inputSchema: z
        .object({
          ...OwnerRepo,
          title: z.string().min(1).max(256).describe("Issue title"),
          body: z.string().optional().describe("Issue body in Markdown"),
          labels: z.array(z.string()).optional().describe("Label names to apply"),
          assignees: z.array(z.string()).optional().describe("GitHub usernames to assign"),
          milestone: z.number().int().optional().describe("Milestone number"),
        })
        .strict(),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async ({ owner, repo, title, body, labels, assignees, milestone }) => {
      try {
        const data = await ghPost<{
          number: number;
          title: string;
          state: string;
          html_url: string;
        }>(`/repos/${owner}/${repo}/issues`, {
          title,
          ...(body ? { body } : {}),
          ...(labels ? { labels } : {}),
          ...(assignees ? { assignees } : {}),
          ...(milestone != null ? { milestone } : {}),
        });

        const out = { number: data.number, title: data.title, state: data.state, url: data.html_url };
        const text = `✅ Created issue #${out.number}: **${out.title}**\n${out.url}`;
        return { content: [{ type: "text", text }], structuredContent: out };
      } catch (err) {
        return { content: [{ type: "text", text: handleApiError(err) }] };
      }
    }
  );

  // ─── github_update_issue ─────────────────────────────────────────────────

  server.registerTool(
    "github_update_issue",
    {
      title: "Update Issue",
      description: `Update an existing GitHub issue — change title, body, state, labels, or assignees.

Args:
  - owner (string): GitHub username or org
  - repo (string): Repository name
  - issue_number (number): Issue number
  - title (string, optional): New title
  - body (string, optional): New body in Markdown
  - state ('open'|'closed'): Change issue state
  - labels (string[], optional): Replace all labels with this list
  - assignees (string[], optional): Replace all assignees with this list
  - milestone (number|null, optional): Set or clear milestone (null to remove)

Returns: Updated issue number, title, state, URL

Examples:
  - "Close issue #7 in Rustynet" → {owner:"Iwan-Teague", repo:"Rustynet", issue_number:7, state:"closed"}
  - "Add the 'enhancement' label to rustytorrent issue #2" → {owner:"Iwan-Teague", repo:"rustytorrent", issue_number:2, labels:["enhancement"]}
  - "Assign issue #5 in Rustynet to Iwan-Teague" → {owner:"Iwan-Teague", repo:"Rustynet", issue_number:5, assignees:["Iwan-Teague"]}`,
      inputSchema: z
        .object({
          ...OwnerRepo,
          issue_number: z.number().int().min(1).describe("Issue number"),
          title: z.string().min(1).max(256).optional().describe("New title"),
          body: z.string().optional().describe("New body in Markdown"),
          state: z.enum(["open", "closed"]).optional().describe("New state"),
          labels: z.array(z.string()).optional().describe("Replace all labels"),
          assignees: z.array(z.string()).optional().describe("Replace all assignees"),
          milestone: z.number().int().nullable().optional().describe("Milestone number or null to clear"),
        })
        .strict(),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ owner, repo, issue_number, title, body, state, labels, assignees, milestone }) => {
      try {
        const payload: Record<string, unknown> = {};
        if (title != null) payload.title = title;
        if (body != null) payload.body = body;
        if (state != null) payload.state = state;
        if (labels != null) payload.labels = labels;
        if (assignees != null) payload.assignees = assignees;
        if (milestone !== undefined) payload.milestone = milestone;

        const data = await ghPatch<{
          number: number;
          title: string;
          state: string;
          html_url: string;
        }>(`/repos/${owner}/${repo}/issues/${issue_number}`, payload);

        const out = { number: data.number, title: data.title, state: data.state, url: data.html_url };
        const text = `✅ Updated issue #${out.number}: **${out.title}** (${out.state})\n${out.url}`;
        return { content: [{ type: "text", text }], structuredContent: out };
      } catch (err) {
        return { content: [{ type: "text", text: handleApiError(err) }] };
      }
    }
  );

  // ─── github_add_issue_comment ────────────────────────────────────────────

  server.registerTool(
    "github_add_issue_comment",
    {
      title: "Add Issue Comment",
      description: `Post a comment on a GitHub issue or pull request.

Args:
  - owner (string): GitHub username or org
  - repo (string): Repository name
  - issue_number (number): Issue or PR number
  - body (string): Comment text in Markdown

Returns: Comment ID and URL

Examples:
  - "Comment on Rustynet issue #4 that the fix is in progress" → {owner:"Iwan-Teague", repo:"Rustynet", issue_number:4, body:"Fix is in progress on the relay-fix branch — should be ready for review soon."}
  - "Add a note to PR #1 in rustytorrent explaining the approach" → {owner:"Iwan-Teague", repo:"rustytorrent", issue_number:1, body:"Used serde-bencode for parsing rather than a hand-rolled parser — keeps it simple and well-tested."}`,
      inputSchema: z
        .object({
          ...OwnerRepo,
          issue_number: z.number().int().min(1).describe("Issue or PR number"),
          body: z.string().min(1).describe("Comment text in Markdown"),
        })
        .strict(),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async ({ owner, repo, issue_number, body }) => {
      try {
        const data = await ghPost<{ id: number; html_url: string }>(
          `/repos/${owner}/${repo}/issues/${issue_number}/comments`,
          { body }
        );

        const out = { id: data.id, url: data.html_url };
        const text = `✅ Comment posted on #${issue_number}\n${out.url}`;
        return { content: [{ type: "text", text }], structuredContent: out };
      } catch (err) {
        return { content: [{ type: "text", text: handleApiError(err) }] };
      }
    }
  );
}
