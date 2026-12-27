/**
 * A thin, testable client for the Catalog Copilot JSON API.
 *
 * The node is a UI; this file is the logic. `http` is injected rather than
 * imported so the tests can drive the client with a fake transport and no
 * network, and so the node can hand in n8n's own request helper -- which means
 * proxies, timeouts and TLS settings behave the way the rest of n8n does.
 *
 * Nothing here requires the n8n runtime, which is why it can be run from a
 * script against the live demo (`npm run check`).
 */

import type {
  ApiErrorPayload,
  CategoriesResponse,
  CompareResponse,
  Health,
  ProductDetail,
  SearchResponse,
} from './types';

export interface RequestOptions {
  url: string;
  method: 'GET' | 'POST';
  qs?: Record<string, string | number | boolean | undefined>;
  body?: unknown;
  headers?: Record<string, string>;
  json?: boolean;
  timeout?: number;
}

export type HttpAdapter = (options: RequestOptions) => Promise<unknown>;

export interface ClientOptions {
  baseUrl: string;
  token?: string;
  http: HttpAdapter;
  /**
   * Milliseconds before giving up. Kept here so the node surfaces a clear
   * timeout instead of an axios stack trace that means nothing to the user.
   */
  timeout?: number;
}

export class CatalogApiError extends Error {
  constructor(
    message: string,
    readonly status: number | undefined,
    readonly payload: ApiErrorPayload | undefined,
    readonly retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = 'CatalogApiError';
  }

  /** A hint from the API, when it bothered to include one. */
  get hint(): string | undefined {
    const payload = this.payload;
    if (!payload) return undefined;
    if (payload.hint) return payload.hint;
    if (payload.valid_categories?.length) {
      return `valid categories: ${payload.valid_categories.join(', ')}`;
    }
    if (payload.problems?.length) {
      return payload.problems.map((p) => `${p.field}: ${p.message}`).join('; ');
    }
    return undefined;
  }
}

export interface SearchParams {
  query: string;
  limit?: number;
  category?: string;
  maxPrice?: number;
}

const MIN_LIMIT = 1;
const MAX_LIMIT = 10;

export function clampLimit(value: number | undefined): number {
  if (value === undefined || Number.isNaN(value)) return 5;
  return Math.min(MAX_LIMIT, Math.max(MIN_LIMIT, Math.trunc(value)));
}

export function normalizeBaseUrl(value: string): string {
  const trimmed = (value ?? '').trim().replace(/\/+$/, '');
  if (!trimmed) {
    throw new CatalogApiError('Base URL is empty. Point the credential at the API, e.g. https://catalog-copilot.onrender.com', undefined, undefined);
  }
  return trimmed;
}

export function parseProductIds(value: string): string[] {
  return [
    ...new Set(
      (value ?? '')
        .split(/[,\n]/)
        .map((part) => part.trim())
        .filter(Boolean),
    ),
  ];
}

export class CatalogClient {
  private readonly baseUrl: string;
  private readonly token?: string;
  private readonly http: HttpAdapter;
  private readonly timeout?: number;

  constructor(options: ClientOptions) {
    this.baseUrl = normalizeBaseUrl(options.baseUrl);
    this.token = options.token?.trim() || undefined;
    this.http = options.http;
    this.timeout = options.timeout;
  }

  async search(params: SearchParams): Promise<SearchResponse> {
    const query = (params.query ?? '').trim();
    if (!query) {
      throw new CatalogApiError('Query must not be empty.', undefined, undefined);
    }
    const response = await this.call<SearchResponse>({
      method: 'GET',
      path: '/api/search',
      qs: {
        query,
        k: clampLimit(params.limit),
        category: params.category?.trim() || undefined,
        max_price: params.maxPrice && params.maxPrice > 0 ? params.maxPrice : undefined,
      },
    });
    if (typeof response.query !== 'string' || !Array.isArray(response.results)) {
      throw new CatalogApiError(
        'Invalid Catalog Copilot search response. Expected a query and a results array.',
        undefined,
        undefined,
      );
    }
    return response;
  }

  async getProduct(productId: string): Promise<ProductDetail> {
    const id = (productId ?? '').trim();
    if (!id) {
      throw new CatalogApiError('Product ID must not be empty.', undefined, undefined);
    }
    return this.call<ProductDetail>({
      method: 'GET',
      path: `/api/products/${encodeURIComponent(id)}`,
    });
  }

  async compare(productIds: string[]): Promise<CompareResponse> {
    if (productIds.length === 0) {
      throw new CatalogApiError('At least one product id is required.', undefined, undefined);
    }
    if (productIds.length > 4) {
      throw new CatalogApiError('At most four products can be compared at once.', undefined, undefined);
    }
    return this.call<CompareResponse>({
      method: 'POST',
      path: '/api/compare',
      body: { product_ids: productIds },
    });
  }

  async categories(): Promise<CategoriesResponse> {
    return this.call<CategoriesResponse>({ method: 'GET', path: '/api/categories' });
  }

  async health(): Promise<Health> {
    return this.call<Health>({ method: 'GET', path: '/healthz' });
  }

  private async call<T>(request: { method: 'GET' | 'POST'; path: string; qs?: RequestOptions['qs']; body?: unknown }): Promise<T> {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (this.token) headers.Authorization = `Bearer ${this.token}`;
    let response: unknown;
    try {
      response = await this.http({
        url: `${this.baseUrl}${request.path}`,
        method: request.method,
        qs: request.qs,
        body: request.body,
        headers,
        json: true,
        ...(this.timeout ? { timeout: this.timeout } : {}),
      });
    } catch (error) {
      throw toApiError(error);
    }

    if (typeof response !== 'object' || response === null || Array.isArray(response)) {
      throw new CatalogApiError(
        'Expected a JSON object from Catalog Copilot. Check that the credential Base URL points to the API.',
        undefined,
        undefined,
      );
    }
    return response as T;
  }
}

/**
 * n8n's helper throws an axios-shaped error; a plain fetch-based adapter throws
 * a Response-ish one. Normalise both so callers only ever see `CatalogApiError`.
 */
export function toApiError(error: unknown): CatalogApiError {
  if (error instanceof CatalogApiError) return error;

  const candidate = error as {
    message?: string;
    status?: number;
    statusCode?: number;
    body?: unknown;
    headers?: Record<string, unknown>;
    response?: { status?: number; data?: unknown; body?: unknown; headers?: Record<string, unknown> };
  };
  const status = candidate?.statusCode ?? candidate?.status ?? candidate?.response?.status;
  const payload = (candidate?.body ?? candidate?.response?.data ?? candidate?.response?.body) as
    | ApiErrorPayload
    | undefined;

  const message =
    (payload && typeof payload === 'object' && typeof payload.error === 'string' && payload.error) ||
    candidate?.message ||
    'The catalogue API did not respond as expected.';

  const retryAfterSeconds = status === 429
    ? readRetryAfterSeconds(candidate.headers ?? candidate.response?.headers)
    : undefined;
  return new CatalogApiError(message, status, payload && typeof payload === 'object' ? payload : undefined, retryAfterSeconds);
}

function readRetryAfterSeconds(headers?: Record<string, unknown>): number | undefined {
  const header = Object.entries(headers ?? {}).find(([name]) => name.toLowerCase() === 'retry-after');
  const value = header?.[1];
  if (typeof value !== 'string' && typeof value !== 'number') return undefined;
  const text = String(value).trim();
  if (!/^\d+$/.test(text)) return undefined;
  const seconds = Number(text);
  return Number.isSafeInteger(seconds) ? seconds : undefined;
}
