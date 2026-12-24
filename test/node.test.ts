import type { IExecuteFunctions } from 'n8n-workflow';
import { expect, it, vi } from 'vitest';

import { CatalogCopilot } from '../nodes/CatalogCopilot/CatalogCopilot.node';

it('keeps API messages and hints on failed items while continuing the batch', async () => {
  const product = { id: 'sony-wh-1000xm5', name: 'Sony WH-1000XM5' };
  const httpRequest = vi.fn()
    .mockRejectedValueOnce({ statusCode: 404, body: { error: 'Product missing-id was not found' } })
    .mockRejectedValueOnce({
      statusCode: 422,
      body: { error: 'Unknown category', valid_categories: ['headphones'] },
    })
    .mockResolvedValueOnce(product);
  const parameters = [
    { operation: 'getProduct', productId: 'missing-id' },
    { operation: 'search', query: 'headphones', category: 'typo' },
    { operation: 'getProduct', productId: product.id },
  ];
  const execution = {
    getInputData: () => parameters.map((json) => ({ json })),
    getCredentials: async () => ({ baseUrl: 'https://api.test' }),
    getNodeParameter: (name: string, index: number, fallback?: unknown) =>
      (parameters[index] as Record<string, unknown>)[name] ?? fallback,
    helpers: { httpRequest },
    continueOnFail: () => true,
  } as unknown as IExecuteFunctions;

  const [results] = await new CatalogCopilot().execute.call(execution);

  expect(results).toEqual([
    { json: { error: 'Product missing-id was not found — HTTP 404' }, pairedItem: { item: 0 } },
    {
      json: { error: 'Unknown category — HTTP 422 — valid categories: headphones' },
      pairedItem: { item: 1 },
    },
    { json: product, pairedItem: { item: 2 } },
  ]);
  expect(httpRequest).toHaveBeenCalledTimes(3);
});
