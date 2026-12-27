# n8n-nodes-catalog-copilot

A community node that puts a product catalogue inside n8n: semantic search, one
product by id, side-by-side comparison, and category listing — each result
split into items, so the rest of the workflow runs once per product.

It talks to [Catalog Copilot](https://github.com/MomchilTodorov/catalog-copilot),
a Python service that already exposes the same four operations as agent tools
and as an MCP server. This node is the third client of that surface, and the
first one aimed at people who build with workflows rather than with code.

```
n8n workflow  ──HTTP──▶  FastAPI (/api/*)  ──▶  retriever + catalogue tools
                              │
                              └── mounts the Gradio demo at /
```

## What it looks like

![The workflow: trigger, search, then one detail call per hit](https://raw.githubusercontent.com/MomchilTodorov/n8n-nodes-catalog-copilot/main/docs/n8n-workflow.jpeg)

Search returns five products and `Get full record` runs once per hit, so the
catalogue detail call is not a loop you have to build.

![Search output: five ranked products with price and score](https://raw.githubusercontent.com/MomchilTodorov/n8n-nodes-catalog-copilot/main/docs/n8n-search-output.jpeg)

## Why this exists

An agency that runs forty WooCommerce stores does not want a chat window. It
wants: *every morning, find products whose description no longer matches the
supplier feed, and open a task*. That is a workflow, not a conversation.

The catalogue had a UI and an MCP server but no plain JSON surface, so the Python
side grew one (`catalog_copilot/server.py`) and this package grew on top of it.
Both halves are small on purpose — the interesting decisions are below.

## Operations

| Operation | What it returns | Typical next node |
|---|---|---|
| **Search Products** | One item per hit: `id`, `name`, `category`, `price_usd`, `summary`, `score`, `query` | Get full record, or a Slack/email digest |
| **Get Product** | `brand`, `features`, `attributes`, `use_cases`, `summary` | Enrich a product record, generate copy |
| **Compare Products** | Two to four products with aligned attribute keys, plus `missing` | Decide a "similar products" block |
| **List Categories** | `category`, `products`, `price_range_usd` | Routing, reporting |
| **Health Check** | `status`, `products`, `backend`, `offline`, `version` | A pre-flight guard before a batch run |

With **Split Results Into Items** enabled, a partial comparison includes the
`missing` IDs on each returned product item. With splitting disabled, look for
`missing` alongside the `products` array.

**Request Timeout (Seconds)** applies to each API request. Leave it at `0` to
use n8n's default. Allow extra startup time for a public demo that has been idle.

Search responds like this (real output, trimmed):

```json
{
  "id": "sony-wh-1000xm5",
  "source_id": "src-001",
  "name": "Sony WH-1000XM5",
  "category": "headphones",
  "price_usd": 349.99,
  "summary": "Wireless over-ear noise cancelling headphones by Sony ...",
  "score": 0.402,
  "query": "noise cancelling headphones"
}
```

## Install

In n8n: **Settings → Community Nodes → Install** and enter
`n8n-nodes-catalog-copilot`.

Self-hosted, from source:

```bash
git clone https://github.com/MomchilTodorov/n8n-nodes-catalog-copilot
cd n8n-nodes-catalog-copilot
npm install
npm run build
# then mount ./dist as a community node package, or npm link it into ~/.n8n/custom
```

Requires Node 20+ and n8n 1.x.

## Credentials

**Catalog Copilot API** takes two fields:

- **Base URL** — `https://catalog-copilot.onrender.com`, a self-hosted instance,
  or `http://127.0.0.1:8000` locally.
- **API Token** — only when the server runs with `CATALOG_API_TOKEN` set. Sent as
  `Authorization: Bearer …`.

The credential test calls `/api/categories`. On a token-protected instance,
a missing or invalid token fails the test. The public demo works with a blank token.

## Import the example

`examples/search-workflow.json` is ready to import (**Workflows → Import from
file**). It searches for headphones under $400, splits the hits into items, then
fetches the full record for each one:

**Manual trigger → Search catalogue → Get full record**

## Design notes

Four decisions worth the words.

**1. The client is separate from the node.**
`nodes/CatalogCopilot/client.ts` holds every request, and the HTTP transport is
injected. The tests drive it with a fake transport and no network; the node hands
it n8n's own `httpRequest`, so proxy, timeout and TLS settings behave like the
rest of n8n. The node itself is a parameter reader — the part that is easy to
break is the part that is covered by tests.

**2. Field names stay `snake_case`.**
They are the same names the HTTP API, the MCP server and the agent's tool results
use. A workflow expression that reads `{{ $json.price_usd }}` keeps working if the
underlying transport changes. Renaming fields for TypeScript comfort would break
that promise for no gain.

**3. Errors are actionable, not numeric.**
A 422 becomes *"unknown category 'headfones' — HTTP 422 — valid categories:
headphones, laptop, …"*. `NodeOperationError` carries the details as the description, so it shows
up in the editor next to the node that produced it. With **Continue On Fail** the
item becomes `{ "error": "…" }` and the rest of the batch keeps running.
HTTP failures also include a numeric `statusCode`. For example, an IF node can
check `{{ $json.statusCode }}` for `429` and send that item to a Wait node.
If the API sends `Retry-After` in seconds, set the Wait node's delay to
`{{ $json.retryAfterSeconds }}`.
If the server returns a web page or an empty body, the node asks you to check
the Base URL in the credential. Search responses must contain the query and a
`results` array. The array can be empty when there are no matches.

**4. The client enforces the server's contract early.**
Limit is clamped to 1–10, compare refuses more than four ids, a blank query never
leaves the process. Cheap validation means a misconfigured workflow fails in the
editor rather than halfway through a batch of forty stores.

## Testing

```bash
npm test        # unit tests: request building, error mapping, no network
npm run check   # live contract check against a running API
```

`npm run check` is the interesting one. Unit tests can all pass while the seam
between two processes is broken, so it exercises the real server end to end:

```
Catalog Copilot contract check -> http://127.0.0.1:8123

  ok    healthz reports a ready catalogue (23 ms) - 103 products, dense backend, v0.2.0
  ok    categories are non-empty and priced (17 ms) - 10 categories
  ok    search returns ranked hits with the query echoed (6 ms) - 3 hits, top "Sony WH-1000XM5" (0.402)
  ok    category filter is honoured (2 ms) - 5 headphones
  ok    getProduct round-trips a hit from search (2 ms) - Sony Sony WH-1000XM5
  ok    compare joins two products with aligned attribute keys (9 ms) - bose-... vs sony-...
  ok    a bad category fails with the valid ones attached (2 ms) - valid categories: backpack, ...
  ok    a missing product is a 404, not a crash (1 ms) - no product with id 'definitely-not-a-product'

All checks passed.
```

Point it at any deployment:

```bash
npm run check -- https://catalog-copilot.onrender.com
```

## Limitations

- **The public demo sleeps.** On a free plan the first request can take a minute
  while the container wakes; n8n will show a timeout, not a broken node.
- **The demo is rate limited.** 60 searches per hour per visitor. Self-host for
  anything real.
- **No pagination.** The catalogue is 103 products and search returns at most ten;
  a `k` ceiling is the whole contract, so a node that pages would be lying.
- **No response caching.** Deliberate for v0.1: a cached price in a workflow that
  decides what to publish is worse than an extra request.

## Layout

```
credentials/CatalogCopilotApi.credentials.ts   base URL + optional bearer token
nodes/CatalogCopilot/CatalogCopilot.node.ts    parameters, operations, error mapping
nodes/CatalogCopilot/client.ts                 the testable HTTP client
nodes/CatalogCopilot/types.ts                  the wire contract
test/                                          HTTP client and node tests, no network
scripts/check.ts                               live contract check
examples/search-workflow.json                  importable workflow
```

## License

MIT.
