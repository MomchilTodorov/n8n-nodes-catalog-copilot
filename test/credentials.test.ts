import { Expression } from 'n8n-workflow';
import { expect, it } from 'vitest';

import { CatalogCopilotApi } from '../credentials/CatalogCopilotApi.credentials';

it('tests credentials against a token-protected catalogue route', () => {
  const credentials = new CatalogCopilotApi();
  expect(credentials.test.request).toMatchObject({ method: 'GET', url: '/api/categories' });

  const authorization = credentials.authenticate.properties.headers?.Authorization;
  expect(authorization).toEqual(expect.stringMatching(/^=/));
  const expression = String(authorization).slice(1);
  expect(Expression.resolveWithoutWorkflow(expression, { $credentials: { apiToken: ' test-token ' } }))
    .toBe('Bearer test-token');
  expect(Expression.resolveWithoutWorkflow(expression, { $credentials: { apiToken: '' } })).toBe('');
  expect(Expression.resolveWithoutWorkflow(expression, { $credentials: {} })).toBe('');
});
