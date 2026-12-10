/**
 * The wire contract of the Catalog Copilot API.
 *
 * Field names stay snake_case on purpose: these are the exact shapes the HTTP
 * API returns, the MCP server returns, and the agent sees as tool results. A
 * workflow expression that reads `price_usd` keeps working after a migration
 * from one transport to another, which is not true of a renamed field.
 */

export interface SearchHit {
  id: string;
  source_id: string;
  name: string;
  category: string;
  price_usd: number;
  summary: string;
  score: number;
}

export interface SearchResponse {
  query: string;
  results: SearchHit[];
  note?: string;
}

export interface ProductDetail {
  id: string;
  name: string;
  brand: string;
  category: string;
  price_usd: number;
  summary: string;
  features: string[];
  attributes: Record<string, string>;
  use_cases: string[];
}

export interface ComparedProduct {
  id: string;
  name: string;
  price_usd: number;
  attributes: Record<string, string>;
  features: string[];
}

export interface CompareResponse {
  products: ComparedProduct[];
  missing: string[];
}

export interface CategoryInfo {
  category: string;
  products: number;
  price_range_usd: [number, number];
}

export interface CategoriesResponse {
  categories: CategoryInfo[];
}

export interface Health {
  status: 'ok' | 'degraded';
  products: number;
  backend: string;
  offline: boolean;
  ui: boolean;
  version: string;
  built_at: string;
}

/** Every failure the API returns, in one shape. */
export interface ApiErrorPayload {
  error: string;
  hint?: string;
  valid_categories?: string[];
  problems?: Array<{ field: string; message: string }>;
  [key: string]: unknown;
}
