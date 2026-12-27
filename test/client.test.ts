/**
 * Tests for the client, not for n8n.
 *
 * The transport is injected, so every case here is deterministic and offline:
 * the point is the contract between this package and the API, including the
 * failures that are easy to get wrong (empty query, out-of-range limit,
 * snake_case payloads, a 422 that carries the valid categories).
 */

import { describe, expect, it, vi } from 'vitest';

import {
  CatalogApiError,
  CatalogClient,
  clampLimit,
  normalizeBaseUrl,
  parseProductIds,
  toApiError,
} from '../nodes/CatalogCopilot/client';
import type { RequestOptions } from '../nodes/CatalogCopilot/client';

function fakeHttp(responder: (options: RequestOptions) => unknown) {
  return vi.fn(async (options: RequestOptions) => responder(options));
}

function client(http: ReturnType<typeof fakeHttp>, token?: string) {
  return new CatalogClient({ baseUrl: 'https://api.test/', token, http });
}

describe('clampLimit', () => {
  it('keeps the API contract of 1 to 10', () => {
    expect(clampLimit(undefined)).toBe(5);
    expect(clampLimit(0)).toBe(1);
    expect(clampLimit(11)).toBe(10);
    expect(clampLimit(3.9)).toBe(3);
  });
});

describe('normalizeBaseUrl', () => {
  it('drops trailing slashes so paths are not doubled', () => {
    expect(normalizeBaseUrl('https://api.test///')).toBe('https://api.test');
  });

  it('refuses to build a client without an address', () => {
    expect(() => normalizeBaseUrl('   ')).toThrow(CatalogApiError);
  });
});

describe('parseProductIds', () => {
  it('accepts commas, newlines, spaces and duplicates', () => {
    expect(parseProductIds('sony-wh-1000xm5, bose-quietcomfort-ultra\nsony-wh-1000xm5')).toEqual([
      'sony-wh-1000xm5',
      'bose-quietcomfort-ultra',
    ]);
  });
});

describe('search', () => {
  it('sends the query, the clamped limit, and omits empty filters', async () => {
    const http = fakeHttp(() => ({ query: 'headphones', results: [] }));
    const response = await client(http).search({ query: '  headphones  ', limit: 99, category: '  ', maxPrice: 0 });

    expect(response).toEqual({ query: 'headphones', results: [] });
    expect(http).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'https://api.test/api/search',
        method: 'GET',
        qs: { query: 'headphones', k: 10, category: undefined, max_price: undefined },
        json: true,
      }),
    );
  });

  it('passes a real price ceiling through', async () => {
    const http = fakeHttp(() => ({ query: 'laptops', results: [] }));
    await client(http).search({ query: 'laptops', limit: 3, category: 'laptop', maxPrice: 1200 });
    expect(http.mock.calls[0][0].qs).toEqual({ query: 'laptops', k: 3, category: 'laptop', max_price: 1200 });
  });

  it('rejects a blank query before spending a request', async () => {
    const http = fakeHttp(() => ({}));
    await expect(client(http).search({ query: '   ' })).rejects.toThrow('Query must not be empty');
    expect(http).not.toHaveBeenCalled();
  });

  it.each([
    { status: 'ok' },
    { query: 'headphones', results: null },
    { query: 'headphones', results: { id: 'a' } },
    { results: [] },
  ])('reports an invalid search response for %j', async (body) => {
    const http = fakeHttp(() => body);
    await expect(client(http).search({ query: 'headphones' }))
      .rejects.toThrow('Expected a query and a results array.');
  });
});

describe('getProduct', () => {
  it('escapes the id and keeps snake_case fields intact', async () => {
    const product = { id: 'sony-wh-1000xm5', price_usd: 349.99, features: [] };
    const http = fakeHttp(() => product);
    await expect(client(http).getProduct('sony-wh-1000xm5')).resolves.toEqual(product);
    expect(http.mock.calls[0][0].url).toBe('https://api.test/api/products/sony-wh-1000xm5');
  });

  it('encodes ids that contain slashes or spaces', async () => {
    const http = fakeHttp(() => ({}));
    await client(http).getProduct('a/b c');
    expect(http.mock.calls[0][0].url).toBe('https://api.test/api/products/a%2Fb%20c');
  });
});

describe('compare', () => {
  it('posts the ids as product_ids', async () => {
    const http = fakeHttp(() => ({ products: [], missing: [] }));
    await client(http).compare(['a', 'b']);
    expect(http.mock.calls[0][0]).toEqual(
      expect.objectContaining({
        method: 'POST',
        url: 'https://api.test/api/compare',
        body: { product_ids: ['a', 'b'] },
      }),
    );
  });

  it('guards the four-product ceiling locally', async () => {
    const http = fakeHttp(() => ({}));
    await expect(client(http).compare(['a', 'b', 'c', 'd', 'e'])).rejects.toThrow('At most four');
    expect(http).not.toHaveBeenCalled();
  });
});

describe('auth', () => {
  it('adds a bearer header only when a token is configured', async () => {
    const withToken = fakeHttp(() => ({}));
    await client(withToken, 's3cret').health();
    expect(withToken.mock.calls[0][0].headers).toMatchObject({ Authorization: 'Bearer s3cret' });

    const withoutToken = fakeHttp(() => ({}));
    await client(withoutToken).health();
    expect(withoutToken.mock.calls[0][0].headers).not.toHaveProperty('Authorization');
  });
});

describe('errors', () => {
  it('only exposes valid Retry-After delays for rate-limit errors', () => {
    expect(toApiError({ response: { status: 429, headers: { 'retry-after': '0' } } }).retryAfterSeconds).toBe(0);
    expect(toApiError({ status: 429, headers: { 'retry-after': '1.5' } }).retryAfterSeconds).toBeUndefined();
    expect(toApiError({ status: 429, headers: { 'retry-after': '-30' } }).retryAfterSeconds).toBeUndefined();
    expect(toApiError({ status: 503, headers: { 'retry-after': '60' } }).retryAfterSeconds).toBeUndefined();
  });

  it.each([
    { kind: 'an HTML page', body: '<!doctype html><title>Catalog Copilot</title>' },
    { kind: 'an empty body', body: undefined },
    { kind: 'JSON null', body: null },
    { kind: 'a JSON array', body: [] },
  ])('reports an invalid API response when the server returns $kind', async ({ body }) => {
    const http = fakeHttp(() => body);
    await expect(client(http).search({ query: 'headphones' })).rejects.toMatchObject({
      name: 'CatalogApiError',
      message: expect.stringContaining('Check that the credential Base URL points to the API'),
    });
  });

  it('reads the message and hint out of an n8n-shaped failure', async () => {
    const http = fakeHttp(() => {
      const error = new Error('Request failed with status code 422') as Error & {
        statusCode: number;
        body: unknown;
      };
      error.statusCode = 422;
      error.body = {
        error: "unknown category 'headfones'",
        valid_categories: ['headphones', 'laptop'],
      };
      throw error;
    });

    const failure = await client(http)
      .search({ query: 'x', category: 'headfones' })
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(CatalogApiError);
    const apiError = failure as CatalogApiError;
    expect(apiError.message).toContain('unknown category');
    expect(apiError.status).toBe(422);
    expect(apiError.hint).toBe('valid categories: headphones, laptop');
  });

  it('normalises a fetch-shaped failure too', () => {
    const error = toApiError({ status: 404, response: { status: 404, data: { error: 'no product with id nope' } } });
    expect(error.status).toBe(404);
    expect(error.message).toBe('no product with id nope');
  });

  it('falls back to a sentence when the failure has no body', () => {
    const error = toApiError(new Error('socket hang up'));
    expect(error.message).toBe('socket hang up');
    expect(error.status).toBeUndefined();
  });
});
