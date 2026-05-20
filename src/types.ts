export enum ResponseFormat {
  MARKDOWN = "markdown",
  JSON = "json",
}

// Pagination metadata included in list responses
export interface PaginationMeta {
  total_count?: number;
  count: number;
  page: number;
  per_page: number;
  has_more: boolean;
  next_page?: number;
}

// GitHub API error shape
export interface GitHubErrorResponse {
  message: string;
  documentation_url?: string;
  errors?: Array<{ resource: string; field: string; code: string }>;
}
