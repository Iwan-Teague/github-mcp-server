#!/usr/bin/env node
/**
 * github-mcp-server
 *
 * An MCP server providing comprehensive read/write access to the GitHub REST API.
 * Supports repositories, file contents, branches, commits, issues, and pull requests.
 *
 * Transport: stdio (default) or streamable HTTP (TRANSPORT=http)
 * Auth: set GITHUB_TOKEN environment variable to a GitHub personal access token
 *       with the 'repo' scope (and optionally 'read:org').
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import express from "express";

import { registerRepoTools } from "./tools/repos.js";
import { registerIssueTools } from "./tools/issues.js";
import { registerPullRequestTools } from "./tools/pulls.js";

// ─── Server setup ─────────────────────────────────────────────────────────────

const server = new McpServer({
  name: "github-mcp-server",
  version: "1.0.0",
});

// Register all tool groups
registerRepoTools(server);
registerIssueTools(server);
registerPullRequestTools(server);

// ─── Transport ────────────────────────────────────────────────────────────────

async function runStdio(): Promise<void> {
  if (!process.env.GITHUB_TOKEN) {
    console.error(
      "ERROR: GITHUB_TOKEN environment variable is required.\n" +
        "Create a personal access token at https://github.com/settings/tokens\n" +
        "with the 'repo' scope, then set it as GITHUB_TOKEN."
    );
    process.exit(1);
  }

  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("github-mcp-server running via stdio");
}

async function runHTTP(): Promise<void> {
  if (!process.env.GITHUB_TOKEN) {
    console.error("ERROR: GITHUB_TOKEN environment variable is required.");
    process.exit(1);
  }

  const app = express();
  app.use(express.json());

  app.post("/mcp", async (req, res) => {
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    res.on("close", () => transport.close());
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  });

  const port = parseInt(process.env.PORT ?? "3000", 10);
  app.listen(port, () => {
    console.error(`github-mcp-server running on http://localhost:${port}/mcp`);
  });
}

// ─── Entry point ──────────────────────────────────────────────────────────────

const transport = process.env.TRANSPORT ?? "stdio";
if (transport === "http") {
  runHTTP().catch((err: unknown) => {
    console.error("Server error:", err);
    process.exit(1);
  });
} else {
  runStdio().catch((err: unknown) => {
    console.error("Server error:", err);
    process.exit(1);
  });
}
