import type { IAuthenticateGeneric, ICredentialTestRequest, ICredentialType, INodeProperties } from 'n8n-workflow';

/** What the node reads back from `getCredentials`. */
export interface CatalogCopilotApiCredentials {
  baseUrl: string;
  apiToken?: string;
}

export class CatalogCopilotApi implements ICredentialType {
  name = 'catalogCopilotApi';

  displayName = 'Catalog Copilot API';

  documentationUrl = 'https://github.com/MomchilTodorov/n8n-nodes-catalog-copilot#credentials';

  properties: INodeProperties[] = [
    {
      displayName: 'Base URL',
      name: 'baseUrl',
      type: 'string',
      default: 'https://catalog-copilot.onrender.com',
      required: true,
      placeholder: 'https://catalog-copilot.onrender.com',
      description:
        'Where the API lives. A self-hosted instance or a local server works the same way.',
    },
    {
      displayName: 'API Token',
      name: 'apiToken',
      type: 'string',
      typeOptions: { password: true },
      default: '',
      description:
        'Only needed when the server was started with CATALOG_API_TOKEN. Sent as a bearer token.',
    },
  ];

  authenticate: IAuthenticateGeneric = {
    type: 'generic',
    properties: {
      headers: {
        Authorization: '={{ $credentials.apiToken?.trim() ? "Bearer " + $credentials.apiToken.trim() : "" }}',
      },
    },
  };

  test: ICredentialTestRequest = {
    request: {
      baseURL: '={{$credentials.baseUrl}}',
      url: '/api/categories',
      method: 'GET',
    },
  };
}
