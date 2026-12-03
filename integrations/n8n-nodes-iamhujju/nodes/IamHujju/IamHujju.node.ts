import type {
  IExecuteFunctions,
  INodeType,
  INodeTypeDescription,
  INodeExecutionData,
  IHttpRequestOptions,
  IDataObject,
} from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';

type ChatMessage = { role: 'system' | 'user' | 'assistant'; content: string };

type ChatCompletionResponse = {
  model?: string;
  choices?: { message?: { content?: string } }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
};

type MediaJob = {
  id?: string;
  status?: string;
  result_url?: string | null;
  error?: string | null;
  model?: string;
  kind?: string;
};

export class IamHujju implements INodeType {
  description: INodeTypeDescription = {
    displayName: 'IamHujju',
    name: 'iamHujju',
    icon: 'file:iamhujju.svg',
    group: ['output'],
    version: 1,
    subtitle: '={{$parameter["resource"] + ": " + $parameter["operation"]}}',
    description: 'Chat and async image/video generation via the IamHujju AI gateway',
    defaults: { name: 'IamHujju' },
    inputs: ['main'],
    outputs: ['main'],
    credentials: [
      {
        name: 'iamHujjuApi',
        required: true,
      },
    ],
    properties: [
      {
        displayName: 'Resource',
        name: 'resource',
        type: 'options',
        options: [
          { name: 'Chat', value: 'chat' },
          { name: 'Media (Image / Video)', value: 'media' },
        ],
        default: 'chat',
        description: 'Talk to a chat model, or submit and track async image/video render jobs.',
      },

      // ── Chat ──────────────────────────────────────────────────────────
      {
        displayName: 'Operation',
        name: 'operation',
        type: 'options',
        displayOptions: { show: { resource: ['chat'] } },
        options: [{ name: 'Create Completion', value: 'createCompletion' }],
        default: 'createCompletion',
      },
      {
        displayName: 'Model',
        name: 'model',
        type: 'string',
        displayOptions: { show: { resource: ['chat'], operation: ['createCompletion'] } },
        default: 'gemini-3.5-flash-lite',
        description: 'Chat model slug from the IamHujju Models page.',
      },
      {
        displayName: 'System Message',
        name: 'systemMessage',
        type: 'string',
        typeOptions: { rows: 3 },
        displayOptions: { show: { resource: ['chat'], operation: ['createCompletion'] } },
        default: '',
        description: 'Optional system prompt sent before the user message.',
      },
      {
        displayName: 'Prompt',
        name: 'prompt',
        type: 'string',
        typeOptions: { rows: 4 },
        displayOptions: { show: { resource: ['chat'], operation: ['createCompletion'] } },
        default: '',
        required: true,
      },
      {
        displayName: 'Simplify Output',
        name: 'simplify',
        type: 'boolean',
        displayOptions: { show: { resource: ['chat'], operation: ['createCompletion'] } },
        default: true,
        description: 'Whether to return only the assistant message content instead of the full API response.',
      },

      // ── Media ─────────────────────────────────────────────────────────
      {
        displayName: 'Operation',
        name: 'operation',
        type: 'options',
        displayOptions: { show: { resource: ['media'] } },
        options: [
          { name: 'Generate', value: 'generate' },
          { name: 'Get Job', value: 'getJob' },
        ],
        default: 'generate',
      },
      {
        displayName: 'Model',
        name: 'mediaModel',
        type: 'string',
        displayOptions: { show: { resource: ['media'], operation: ['generate'] } },
        default: 'flux-schnell',
        description: 'Image or video model slug (e.g. flux-schnell, wan-2.2-t2v).',
      },
      {
        displayName: 'Prompt',
        name: 'mediaPrompt',
        type: 'string',
        typeOptions: { rows: 4 },
        displayOptions: { show: { resource: ['media'], operation: ['generate'] } },
        default: '',
        required: true,
      },
      {
        displayName: 'Client Request ID',
        name: 'clientRequestId',
        type: 'string',
        displayOptions: { show: { resource: ['media'], operation: ['generate'] } },
        default: '',
        description: 'Optional idempotency key: repeating the same key and payload returns the existing job instead of creating a duplicate.',
      },
      {
        displayName: 'Wait for Completion',
        name: 'waitForCompletion',
        type: 'boolean',
        displayOptions: { show: { resource: ['media'], operation: ['generate'] } },
        default: true,
        description: 'Poll the job until it completes or fails. When off, the node returns immediately with the job id and poll URL.',
      },
      {
        displayName: 'Poll Interval (seconds)',
        name: 'pollIntervalSeconds',
        type: 'number',
        typeOptions: { minValue: 1, maxValue: 60 },
        displayOptions: { show: { resource: ['media'], operation: ['generate'], waitForCompletion: [true] } },
        default: 3,
      },
      {
        displayName: 'Timeout (seconds)',
        name: 'timeoutSeconds',
        type: 'number',
        typeOptions: { minValue: 10, maxValue: 3600 },
        displayOptions: { show: { resource: ['media'], operation: ['generate'], waitForCompletion: [true] } },
        default: 600,
      },
      {
        displayName: 'Job ID',
        name: 'jobId',
        type: 'string',
        displayOptions: { show: { resource: ['media'], operation: ['getJob'] } },
        default: '',
        required: true,
        description: 'Render job id returned by the Generate operation.',
      },
    ],
  };

  async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
    const items = this.getInputData();
    const credentials = await this.getCredentials('iamHujjuApi');
    const baseUrl = String(credentials.baseUrl || 'https://iamhujju.com').replace(/\/+$/, '');

    // Typed locally instead of via this.helpers to stay compatible across
    // n8n-workflow SDK versions whose `this` annotations differ.
    const helpers = this.helpers as unknown as {
      httpRequestWithAuthentication: (
        credentialsType: string,
        credentials: Record<string, string>,
        options: IHttpRequestOptions,
      ) => Promise<unknown>;
    };

    const request = async <T>(options: IHttpRequestOptions): Promise<T> =>
      (await helpers.httpRequestWithAuthentication('iamHujjuApi', credentials as unknown as Record<string, string>, {
        ...options,
        url: `${baseUrl}${options.url}`,
        json: true,
      })) as T;

    const returnData: INodeExecutionData[] = [];

    for (let i = 0; i < items.length; i++) {
      const resource = this.getNodeParameter('resource', i) as string;
      const operation = this.getNodeParameter('operation', i) as string;

      if (resource === 'chat' && operation === 'createCompletion') {
        const model = this.getNodeParameter('model', i) as string;
        const prompt = this.getNodeParameter('prompt', i) as string;
        const systemMessage = this.getNodeParameter('systemMessage', i) as string;
        const simplify = this.getNodeParameter('simplify', i) as boolean;

        const messages: ChatMessage[] = [];
        if (systemMessage.trim()) messages.push({ role: 'system', content: systemMessage });
        messages.push({ role: 'user', content: prompt });

        const response = await request<ChatCompletionResponse>({
          method: 'POST',
          url: '/api/v1/chat/completions',
          body: { model, messages, stream: false },
        });

        const content = response.choices?.[0]?.message?.content ?? '';
        returnData.push({
          json: simplify
            ? { model: response.model ?? model, content }
            : response as unknown as IDataObject,
        });
        continue;
      }

      if (resource === 'media' && operation === 'generate') {
        const model = this.getNodeParameter('mediaModel', i) as string;
        const prompt = this.getNodeParameter('mediaPrompt', i) as string;
        const clientRequestId = (this.getNodeParameter('clientRequestId', i) as string).trim();
        const waitForCompletion = this.getNodeParameter('waitForCompletion', i) as boolean;
        const pollIntervalSeconds = this.getNodeParameter('pollIntervalSeconds', i) as number;
        const timeoutSeconds = this.getNodeParameter('timeoutSeconds', i) as number;

        const body: Record<string, unknown> = { model, prompt };
        if (clientRequestId) body.clientRequestId = clientRequestId;

        let job = await request<MediaJob>({
          method: 'POST',
          url: '/api/v1/media/jobs',
          body,
        });

        if (!waitForCompletion) {
          returnData.push({ json: job as unknown as IDataObject });
          continue;
        }

        const deadline = Date.now() + timeoutSeconds * 1_000;
        while (job.status !== 'completed' && job.status !== 'failed') {
          if (Date.now() > deadline) {
            throw new NodeOperationError(
              this.getNode(),
              `Media job ${job.id ?? '(unknown id)'} did not finish within ${timeoutSeconds}s. Poll it later with the "Get Job" operation — you are only charged for successful renders.`,
            );
          }
          await new Promise((resolve) => setTimeout(resolve, pollIntervalSeconds * 1_000));
          job = await request<MediaJob>({
            method: 'GET',
            url: `/api/v1/media/jobs/${encodeURIComponent(String(job.id))}`,
          });
        }

        if (job.status === 'failed') {
          throw new NodeOperationError(this.getNode(), `Media job failed: ${job.error ?? 'unknown error'}`);
        }

        returnData.push({ json: job as unknown as IDataObject });
        continue;
      }

      if (resource === 'media' && operation === 'getJob') {
        const jobId = this.getNodeParameter('jobId', i) as string;
        const job = await request<MediaJob>({
          method: 'GET',
          url: `/api/v1/media/jobs/${encodeURIComponent(jobId)}`,
        });
        returnData.push({ json: job as unknown as IDataObject });
        continue;
      }

      throw new NodeOperationError(this.getNode(), `Unknown combination: resource "${resource}" / operation "${operation}".`);
    }

    return [returnData];
  }
}
