import type { ICredentialType, IAuthenticateGeneric, INodeProperties } from 'n8n-workflow';

export class IamHujjuApi implements ICredentialType {
  name = 'iamHujjuApi';
  displayName = 'IamHujju API';
  documentationUrl = 'https://iamhujju.com/docs/api';
  properties: INodeProperties[] = [
    {
      displayName: 'Base URL',
      name: 'baseUrl',
      type: 'string',
      default: 'https://iamhujju.com',
      description: 'Root URL of your IamHujju gateway.',
    },
    {
      displayName: 'API Key',
      name: 'apiKey',
      type: 'string',
      typeOptions: { password: true },
      default: '',
      description: 'Create a key in the IamHujju dashboard (Dashboard → API Keys). Sent as Authorization: Bearer.',
    },
  ];

  authenticate: IAuthenticateGeneric = {
    type: 'generic',
    properties: {
      headers: {
        Authorization: '=Bearer {{ $credentials.apiKey }}',
      },
    },
  };
}
