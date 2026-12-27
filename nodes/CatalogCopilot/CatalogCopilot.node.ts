/**
 * Catalog Copilot node.
 *
 * Four operations, each mapping one-to-one onto a tool the agent already calls
 * and an endpoint the API already serves. The node adds the three things a
 * workflow needs that a raw HTTP Request node does not give you:
 *
 * - typed, documented parameters instead of a URL you have to remember;
 * - results split into items so the next node runs once per product;
 * - errors that say *why* -- "unknown category" with the valid list, rather
 *   than a 422 with a JSON blob in the wrong field.
 */

import type {
  IDataObject,
  IExecuteFunctions,
  IHttpRequestOptions,
  INodeExecutionData,
  INodeProperties,
  INodeType,
  INodeTypeDescription,
} from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';

import { CatalogApiError, CatalogClient, parseProductIds, toApiError } from './client';
import type { CatalogCopilotApiCredentials } from '../../credentials/CatalogCopilotApi.credentials';

const OPERATIONS: INodeProperties = {
  displayName: 'Operation',
  name: 'operation',
  type: 'options',
  noDataExpression: true,
  default: 'search',
  options: [
    {
      name: 'Search Products',
      value: 'search',
      description: 'Semantic search over the catalogue',
      action: 'Search products',
    },
    {
      name: 'Get Product',
      value: 'getProduct',
      description: 'Fetch the full record for one product by id',
      action: 'Get a product',
    },
    {
      name: 'Compare Products',
      value: 'compare',
      description: 'Compare two to four products side by side',
      action: 'Compare products',
    },
    {
      name: 'List Categories',
      value: 'listCategories',
      description: 'Categories with product counts and price ranges',
      action: 'List categories',
    },
    {
      name: 'Health Check',
      value: 'health',
      description: 'Catalogue size, backend and ready state',
      action: 'Check health',
    },
  ],
};

export class CatalogCopilot implements INodeType {
  description: INodeTypeDescription = {
    displayName: 'Catalog Copilot',
    name: 'catalogCopilot',
    icon: 'file:catalogCopilot.svg',
    group: ['transform'],
    version: 1,
    subtitle: '={{$parameter["operation"]}}',
    description: 'Semantic product search and catalogue lookups for e-commerce workflows',
    defaults: { name: 'Catalog Copilot' },
    inputs: ['main'],
    outputs: ['main'],
    credentials: [{ name: 'catalogCopilotApi', required: true }],
    usableAsTool: true,
    properties: [
      OPERATIONS,
      {
        displayName: 'Query',
        name: 'query',
        type: 'string',
        default: '',
        required: true,
        placeholder: 'noise cancelling headphones for flights under 400',
        description: 'What the shopper wants, in their own words',
        displayOptions: { show: { operation: ['search'] } },
      },
      {
        displayName: 'Limit',
        name: 'limit',
        type: 'number',
        default: 5,
        typeOptions: { minValue: 1, maxValue: 10 },
        description: 'How many results to return (1-10)',
        displayOptions: { show: { operation: ['search'] } },
      },
      {
        displayName: 'Category',
        name: 'category',
        type: 'string',
        default: '',
        placeholder: 'headphones',
        description: 'Optional category filter. Leave empty for all categories.',
        displayOptions: { show: { operation: ['search'] } },
      },
      {
        displayName: 'Max Price (USD)',
        name: 'maxPrice',
        type: 'number',
        default: 0,
        typeOptions: { minValue: 0 },
        description: 'Optional price ceiling. Zero means no ceiling.',
        displayOptions: { show: { operation: ['search'] } },
      },
      {
        displayName: 'Product ID',
        name: 'productId',
        type: 'string',
        default: '',
        required: true,
        placeholder: 'sony-wh-1000xm5',
        description: 'The id returned by Search Products. Also accepts an expression.',
        displayOptions: { show: { operation: ['getProduct'] } },
      },
      {
        displayName: 'Product IDs',
        name: 'productIds',
        type: 'string',
        default: '',
        required: true,
        placeholder: 'sony-wh-1000xm5, bose-quietcomfort-ultra-headphones',
        description: 'Two to four ids, separated by commas or new lines',
        displayOptions: { show: { operation: ['compare'] } },
      },
      {
        displayName: 'Split Results Into Items',
        name: 'splitResults',
        type: 'boolean',
        default: true,
        description:
          'Whether to output one item per product, so the following node runs once per result',
        displayOptions: { show: { operation: ['search', 'listCategories', 'compare'] } },
      },
      {
        displayName: 'Request Timeout (Seconds)',
        name: 'requestTimeoutSeconds',
        type: 'number',
        noDataExpression: true,
        default: 0,
        typeOptions: { minValue: 0 },
        description: 'Maximum time to wait for each API request. Zero uses the n8n default.',
      },
    ],
  };

  async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
    const items = this.getInputData();
    if (items.length === 0) return [[]];
    const returnData: INodeExecutionData[] = [];

    const credentials = (await this.getCredentials(
      'catalogCopilotApi',
    )) as unknown as CatalogCopilotApiCredentials;
    const timeoutSeconds = this.getNodeParameter('requestTimeoutSeconds', 0, 0) as number;

    const client = new CatalogClient({
      baseUrl: credentials.baseUrl,
      token: credentials.apiToken,
      timeout: timeoutSeconds > 0 ? timeoutSeconds * 1000 : undefined,
      http: async (options) => {
        const response = await this.helpers.httpRequest({
          ...(options as unknown as IHttpRequestOptions),
          returnFullResponse: true,
          ignoreHttpStatusErrors: true,
        }) as { statusCode: number; headers: Record<string, unknown>; body: unknown };
        if (response.statusCode < 200 || response.statusCode >= 300) throw toApiError(response);
        return response.body;
      },
    });

    for (let index = 0; index < items.length; index++) {
      const operation = this.getNodeParameter('operation', index) as string;
      try {
        switch (operation) {
          case 'search': {
            const response = await client.search({
              query: this.getNodeParameter('query', index, '') as string,
              limit: this.getNodeParameter('limit', index, 5) as number,
              category: this.getNodeParameter('category', index, '') as string,
              maxPrice: this.getNodeParameter('maxPrice', index, 0) as number,
            });
            const hits = response.results ?? [];
            if (this.getNodeParameter('splitResults', index, true) as boolean) {
              if (hits.length === 0) {
                returnData.push({
                  json: { ...(response as unknown as IDataObject), results: [] },
                  pairedItem: { item: index },
                });
              }
              for (const hit of hits) {
                returnData.push({
                  json: { ...(hit as unknown as IDataObject), query: response.query },
                  pairedItem: { item: index },
                });
              }
            } else {
              returnData.push({
                json: response as unknown as IDataObject,
                pairedItem: { item: index },
              });
            }
            break;
          }

          case 'getProduct': {
            const product = await client.getProduct(
              this.getNodeParameter('productId', index, '') as string,
            );
            returnData.push({
              json: product as unknown as IDataObject,
              pairedItem: { item: index },
            });
            break;
          }

          case 'compare': {
            const ids = parseProductIds(this.getNodeParameter('productIds', index, '') as string);
            const response = await client.compare(ids);
            if (this.getNodeParameter('splitResults', index, true) as boolean) {
              const missing = response.missing?.length ? { missing: response.missing } : {};
              for (const product of response.products) {
                returnData.push({
                  json: { ...product, ...missing },
                  pairedItem: { item: index },
                });
              }
              if (response.products.length === 0) {
                returnData.push({
                  json: { missing: response.missing },
                  pairedItem: { item: index },
                });
              }
            } else {
              returnData.push({
                json: response as unknown as IDataObject,
                pairedItem: { item: index },
              });
            }
            break;
          }

          case 'listCategories': {
            const response = await client.categories();
            if (this.getNodeParameter('splitResults', index, true) as boolean) {
              for (const category of response.categories) {
                returnData.push({
                  json: category as unknown as IDataObject,
                  pairedItem: { item: index },
                });
              }
            } else {
              returnData.push({
                json: response as unknown as IDataObject,
                pairedItem: { item: index },
              });
            }
            break;
          }

          case 'health': {
            returnData.push({
              json: (await client.health()) as unknown as IDataObject,
              pairedItem: { item: index },
            });
            break;
          }

          default:
            throw new NodeOperationError(
              this.getNode(),
              `Unknown operation "${operation}"`,
              { itemIndex: index },
            );
        }
      } catch (error) {
        if (this.continueOnFail()) {
          const json: IDataObject = { error: describe(error) };
          if (error instanceof CatalogApiError && error.status !== undefined) {
            json.statusCode = error.status;
            if (error.retryAfterSeconds !== undefined) json.retryAfterSeconds = error.retryAfterSeconds;
          }
          returnData.push({
            json,
            pairedItem: { item: index },
          });
          continue;
        }
        if (error instanceof CatalogApiError) {
          throw new NodeOperationError(this.getNode(), error.message, {
            itemIndex: index,
            description: explain(error) ?? undefined,
          });
        }
        throw error;
      }
    }

    return [returnData];
  }
}

function describe(error: unknown): string {
  if (error instanceof CatalogApiError) {
    const details = explain(error);
    return details ? `${error.message} — ${details}` : error.message;
  }
  return error instanceof Error ? error.message : String(error);
}

/**
 * Turn an API failure into a sentence a workflow builder can act on.
 * "422" is not actionable; "unknown category 'headfones' — valid categories:
 * headphones, laptop, ..." is.
 */
function explain(error: CatalogApiError): string | undefined {
  const parts: string[] = [];
  if (error.status) parts.push(`HTTP ${error.status}`);
  const hint = error.hint;
  if (hint) parts.push(hint);
  if (error.status === 429) {
    parts.push(error.retryAfterSeconds === undefined
      ? 'retry later'
      : `retry after ${error.retryAfterSeconds} seconds`);
  }
  return parts.length ? parts.join(' — ') : undefined;
}
