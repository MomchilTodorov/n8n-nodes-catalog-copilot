/**
 * Live contract check against a running API.
 *
 * The unit tests prove the client builds the right request. This proves the
 * server answers it -- the same idea as `catalog verify` in the Python repo:
 * unit tests can all pass while the seam between two processes is broken.
 *
 *   npm run check                          # local server on :8123
 *   npm run check -- https://catalog-copilot.onrender.com
 *
 * Exits non-zero when anything fails, so it can gate a deploy.
 */

import { CatalogApiError, CatalogClient } from '../nodes/CatalogCopilot/client';
import type { HttpAdapter } from '../nodes/CatalogCopilot/client';

const baseUrl = (process.argv[2] ?? process.env.CATALOG_BASE_URL ?? 'http://127.0.0.1:8123').trim();
const token = process.env.CATALOG_API_TOKEN?.trim() || undefined;

const http: HttpAdapter = async (options) => {
  const url = new URL(options.url);
  for (const [key, value] of Object.entries(options.qs ?? {})) {
    if (value !== undefined) url.searchParams.set(key, String(value));
  }
  const response = await fetch(url, {
    method: options.method,
    headers: {
      ...options.headers,
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
    signal: AbortSignal.timeout(options.timeout ?? 20_000),
  });
  const text = await response.text();
  const body = text ? (JSON.parse(text) as unknown) : null;
  if (!response.ok) {
    const error = new Error(`HTTP ${response.status}`) as Error & {
      statusCode: number;
      body: unknown;
    };
    error.statusCode = response.status;
    error.body = body;
    throw error;
  }
  return body;
};

const client = new CatalogClient({ baseUrl, token, http, timeout: 20_000 });

let failures = 0;

async function check(name: string, run: () => Promise<string>): Promise<void> {
  const started = Date.now();
  try {
    const detail = await run();
    console.log(`  ok    ${name} (${Date.now() - started} ms) - ${detail}`);
  } catch (error) {
    failures += 1;
    const message = error instanceof Error ? error.message : String(error);
    console.log(`  FAIL  ${name} - ${message}`);
  }
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function main(): Promise<void> {
  console.log(`Catalog Copilot contract check -> ${baseUrl}\n`);

  await check('healthz reports a ready catalogue', async () => {
    const health = await client.health();
    assert(health.status === 'ok', `status is ${health.status}`);
    assert(health.products > 0, 'catalogue is empty');
    return `${health.products} products, ${health.backend} backend, v${health.version}`;
  });

  await check('categories are non-empty and priced', async () => {
    const { categories } = await client.categories();
    assert(categories.length > 0, 'no categories returned');
    const [low, high] = categories[0].price_range_usd;
    assert(low <= high, `price range is inverted for ${categories[0].category}`);
    return `${categories.length} categories`;
  });

  let topId = '';

  await check('search returns ranked hits with the query echoed', async () => {
    const response = await client.search({ query: 'noise cancelling headphones', limit: 3 });
    assert(response.query === 'noise cancelling headphones', 'query was not echoed');
    assert(response.results.length > 0, 'no results');
    const scores = response.results.map((hit) => hit.score);
    assert(
      scores.every((score, index) => index === 0 || score <= scores[index - 1]),
      'results are not ordered by score',
    );
    topId = response.results[0].id;
    return `${response.results.length} hits, top "${response.results[0].name}" (${scores[0].toFixed(3)})`;
  });

  await check('category filter is honoured', async () => {
    const response = await client.search({ query: 'wireless', category: 'headphones', limit: 5 });
    assert(
      response.results.every((hit) => hit.category === 'headphones'),
      'filter leaked another category',
    );
    return `${response.results.length} headphones`;
  });

  await check('getProduct round-trips a hit from search', async () => {
    assert(topId, 'no id from the previous step');
    const product = await client.getProduct(topId);
    assert(product.id === topId, `asked for ${topId}, got ${product.id}`);
    assert(product.price_usd > 0, 'price is missing');
    return `${product.brand} ${product.name}`;
  });

  await check('compare joins two products with aligned attribute keys', async () => {
    const { results } = await client.search({ query: 'headphones', limit: 2 });
    assert(results.length === 2, 'need two hits to compare');
    const compared = await client.compare(results.map((hit) => hit.id));
    assert(compared.products.length === 2, 'compare dropped a product');
    const [first, second] = compared.products.map((product) => Object.keys(product.attributes));
    assert(
      first.length === second.length && first.every((key) => second.includes(key)),
      'attribute keys differ between products',
    );
    return compared.products.map((product) => product.id).join(' vs ');
  });

  await check('a bad category fails with the valid ones attached', async () => {
    try {
      await client.search({ query: 'anything', category: 'headfones' });
    } catch (error) {
      assert(error instanceof CatalogApiError, 'wrong error type');
      assert(error.status === 422, `expected 422, got ${error.status}`);
      assert((error.hint ?? '').includes('headphones'), 'valid categories were not included');
      return error.hint ?? 'hint missing';
    }
    throw new Error('the API accepted an unknown category');
  });

  await check('a missing product is a 404, not a crash', async () => {
    try {
      await client.getProduct('definitely-not-a-product');
    } catch (error) {
      assert(error instanceof CatalogApiError, 'wrong error type');
      assert(error.status === 404, `expected 404, got ${error.status}`);
      return error.message;
    }
    throw new Error('the API returned a product that does not exist');
  });

  console.log(failures === 0 ? '\nAll checks passed.' : `\n${failures} check(s) failed.`);
  process.exit(failures === 0 ? 0 : 1);
}

void main();
