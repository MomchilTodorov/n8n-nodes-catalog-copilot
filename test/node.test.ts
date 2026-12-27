import type { IExecuteFunctions } from 'n8n-workflow';
import { expect, it, vi } from 'vitest';

import { CatalogCopilot } from '../nodes/CatalogCopilot/CatalogCopilot.node';

function ok(body: unknown) {
  return { statusCode: 200, headers: {}, body };
}

async function executeBatch(
  parameters: Array<Record<string, unknown>>,
  httpRequest: ReturnType<typeof vi.fn>,
  continueOnFail = false,
) {
  const execution = {
    getInputData: () => parameters.map((json) => ({ json })),
    getCredentials: async () => ({ baseUrl: 'https://api.test' }),
    getNodeParameter: (name: string, index: number, fallback?: unknown) =>
      parameters[index][name] ?? fallback,
    helpers: { httpRequest },
    continueOnFail: () => continueOnFail,
  } as unknown as IExecuteFunctions;
  const [results] = await new CatalogCopilot().execute.call(execution);
  return results;
}

it('keeps API messages and hints on failed items while continuing the batch', async () => {
  const product = { id: 'sony-wh-1000xm5', name: 'Sony WH-1000XM5' };
  const httpRequest = vi.fn()
    .mockRejectedValueOnce({ statusCode: 404, body: { error: 'Product missing-id was not found' } })
    .mockRejectedValueOnce({
      statusCode: 422,
      body: { error: 'Unknown category', valid_categories: ['headphones'] },
    })
    .mockResolvedValueOnce(ok(product));
  const parameters = [
    { operation: 'getProduct', productId: 'missing-id' },
    { operation: 'search', query: 'headphones', category: 'typo' },
    { operation: 'getProduct', productId: product.id },
  ];
  const results = await executeBatch(parameters, httpRequest, true);

  expect(results).toEqual([
    { json: { error: 'Product missing-id was not found — HTTP 404', statusCode: 404 }, pairedItem: { item: 0 } },
    {
      json: { error: 'Unknown category — HTTP 422 — valid categories: headphones', statusCode: 422 },
      pairedItem: { item: 1 },
    },
    { json: product, pairedItem: { item: 2 } },
  ]);
  expect(httpRequest).toHaveBeenCalledTimes(3);
});

it('distinguishes rate limiting from a request that received no HTTP response', async () => {
  const httpRequest = vi.fn()
    .mockResolvedValueOnce({
      statusCode: 429,
      headers: { 'Retry-After': '60' },
      body: { error: 'Search limit exceeded' },
    })
    .mockRejectedValueOnce(new Error('Connection timed out'));
  const parameters = [
    { operation: 'search', query: 'headphones' },
    { operation: 'search', query: 'keyboards' },
  ];

  expect(await executeBatch(parameters, httpRequest, true)).toEqual([
    {
      json: {
        error: 'Search limit exceeded — HTTP 429 — retry after 60 seconds',
        statusCode: 429,
        retryAfterSeconds: 60,
      },
      pairedItem: { item: 0 },
    },
    { json: { error: 'Connection timed out' }, pairedItem: { item: 1 } },
  ]);
  expect(httpRequest).toHaveBeenNthCalledWith(1, expect.objectContaining({
    returnFullResponse: true,
    ignoreHttpStatusErrors: true,
  }));
});

it('preserves missing IDs in split comparisons without adding extra product items', async () => {
  const first = { id: 'a', name: 'Product A', price_usd: 10, attributes: {}, features: [] };
  const second = { id: 'b', name: 'Product B', price_usd: 20, attributes: {}, features: [] };
  const partial = { products: [first, second], missing: ['unknown'] };
  const httpRequest = vi.fn()
    .mockResolvedValueOnce(ok(partial))
    .mockResolvedValueOnce(ok({ products: [first, second], missing: [] }))
    .mockResolvedValueOnce(ok(partial));
  const parameters = [
    { operation: 'compare', productIds: 'a, b, unknown' },
    { operation: 'compare', productIds: 'a, b' },
    { operation: 'compare', productIds: 'a, b, unknown', splitResults: false },
  ];

  expect(await executeBatch(parameters, httpRequest)).toEqual([
    { json: { ...first, missing: ['unknown'] }, pairedItem: { item: 0 } },
    { json: { ...second, missing: ['unknown'] }, pairedItem: { item: 0 } },
    { json: first, pairedItem: { item: 1 } },
    { json: second, pairedItem: { item: 1 } },
    { json: partial, pairedItem: { item: 2 } },
  ]);
});

it('applies the configured timeout to every request in a batch', async () => {
  const httpRequest = vi.fn()
    .mockResolvedValueOnce(ok({ status: 'ok' }))
    .mockResolvedValueOnce(ok({ categories: [] }));
  await executeBatch([
    { operation: 'health', requestTimeoutSeconds: 30 },
    { operation: 'listCategories' },
  ], httpRequest);

  expect(httpRequest).toHaveBeenCalledTimes(2);
  expect(httpRequest).toHaveBeenNthCalledWith(1, expect.objectContaining({ timeout: 30_000 }));
  expect(httpRequest).toHaveBeenNthCalledWith(2, expect.objectContaining({ timeout: 30_000 }));
});

it('keeps the transport default for existing workflows', async () => {
  const httpRequest = vi.fn().mockResolvedValue(ok({ status: 'ok' }));
  await executeBatch([{ operation: 'health' }], httpRequest);

  expect(httpRequest.mock.calls[0][0]).not.toHaveProperty('timeout');
});

it('distinguishes malformed search data from a valid search with zero matches', async () => {
  const emptySearch = { query: 'keyboards', results: [] };
  const httpRequest = vi.fn()
    .mockResolvedValueOnce(ok({ query: 'headphones' }))
    .mockResolvedValueOnce(ok(emptySearch));
  const parameters = [
    { operation: 'search', query: 'headphones' },
    { operation: 'search', query: 'keyboards' },
  ];

  expect(await executeBatch(parameters, httpRequest, true)).toEqual([
    {
      json: { error: expect.stringContaining('Expected a query and a results array.') },
      pairedItem: { item: 0 },
    },
    { json: emptySearch, pairedItem: { item: 1 } },
  ]);
});
