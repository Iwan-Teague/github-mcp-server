import axios, { AxiosError, type AxiosInstance } from "axios";
import { GITHUB_API_BASE } from "../constants.js";

let _client: AxiosInstance | null = null;

/**
 * Returns a lazily-created Axios client authenticated with GITHUB_TOKEN.
 * Throws a clear error if the env var is missing.
 */
export function getClient(): AxiosInstance {
  if (_client) return _client;

  const token = process.env.GITHUB_TOKEN;
  if (!token) {
    throw new Error(
      "GITHUB_TOKEN environment variable is required. " +
        "Create a personal access token at https://github.com/settings/tokens and set it as GITHUB_TOKEN."
    );
  }

  _client = axios.create({
    baseURL: GITHUB_API_BASE,
    timeout: 30_000,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "Content-Type": "application/json",
    },
  });

  return _client;
}

/**
 * Generic GET helper. Throws on error — callers should wrap in handleApiError.
 */
export async function ghGet<T>(
  path: string,
  params?: Record<string, unknown>
): Promise<T> {
  const res = await getClient().get<T>(path, { params });
  return res.data;
}

/**
 * Generic POST helper.
 */
export async function ghPost<T>(path: string, body?: unknown): Promise<T> {
  const res = await getClient().post<T>(path, body);
  return res.data;
}

/**
 * Generic PATCH helper.
 */
export async function ghPatch<T>(path: string, body?: unknown): Promise<T> {
  const res = await getClient().patch<T>(path, body);
  return res.data;
}

/**
 * Generic PUT helper.
 */
export async function ghPut<T>(path: string, body?: unknown): Promise<T> {
  const res = await getClient().put<T>(path, body);
  return res.data;
}

/**
 * Converts an error into an actionable string message for MCP tool responses.
 */
export function handleApiError(error: unknown): string {
  if (axios.isAxiosError(error)) {
    const axErr = error as AxiosError<{ message?: string }>;
    const status = axErr.response?.status;
    const msg = axErr.response?.data?.message;

    switch (status) {
      case 401:
        return "Error: Authentication failed. Check your GITHUB_TOKEN is valid and not expired.";
      case 403:
        return `Error: Permission denied. ${msg ?? "Your token may lack the required scopes (repo, read:org)."}`;
      case 404:
        return `Error: Not found. ${msg ?? "Check the owner, repo, and path are correct."}`;
      case 409:
        return `Error: Conflict. ${msg ?? "The operation conflicts with the current state (e.g., branch already exists)."}`;
      case 422:
        return `Error: Validation failed. ${msg ?? "Check your request parameters."}`;
      case 429:
        return "Error: Rate limit exceeded. Wait before retrying, or use authenticated requests to increase limits.";
      default:
        return `Error: GitHub API returned ${status ?? "unknown status"}. ${msg ?? error.message}`;
    }
  }
  return `Error: ${error instanceof Error ? error.message : String(error)}`;
}

/**
 * Decodes base64 file content returned by the GitHub contents API.
 */
export function decodeBase64(encoded: string): string {
  return Buffer.from(encoded, "base64").toString("utf8");
}
