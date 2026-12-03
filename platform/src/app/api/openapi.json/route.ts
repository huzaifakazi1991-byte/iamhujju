export const dynamic = 'force-static';

const bearerAuth = { bearerAuth: [] };

const chatRequest = {
  type: 'object',
  required: ['model', 'messages'],
  properties: {
    model: { type: 'string', description: 'Model slug, e.g. gemini-3.5-flash-lite.', examples: ['gemini-3.5-flash-lite'] },
    messages: {
      type: 'array',
      minItems: 1,
      items: {
        type: 'object',
        required: ['role', 'content'],
        properties: {
          role: { type: 'string', enum: ['system', 'user', 'assistant'] },
          content: { type: 'string' },
        },
      },
    },
    stream: { type: 'boolean', default: true, description: 'SSE streaming (OpenAI-compatible chunks + [DONE]). Set false for a single JSON response.' },
  },
};

const mediaJobRequest = {
  type: 'object',
  required: ['model', 'prompt'],
  properties: {
    model: { type: 'string', description: 'Image or video model slug, e.g. flux-schnell or wan-2.2-t2v.', examples: ['flux-schnell'] },
    prompt: { type: 'string', maxLength: 2000 },
    clientRequestId: {
      type: 'string',
      minLength: 8,
      maxLength: 64,
      pattern: '^[A-Za-z0-9_-]+$',
      description: 'Optional idempotency key. Repeating the same key + payload returns the existing job; the same key with a different payload is rejected with 409.',
    },
  },
};

const mediaJobObject = {
  type: 'object',
  properties: {
    id: { type: 'string', description: 'Durable render job id. Use it to poll.' },
    object: { type: 'string', enum: ['media_job'] },
    status: { type: 'string', enum: ['queued', 'reconciling', 'running', 'completed', 'failed'] },
    model: { type: 'string' },
    kind: { type: 'string', enum: ['image', 'video'] },
    result_url: { type: 'string', nullable: true, description: 'Durable media URL once status is completed.' },
    error: { type: 'string', nullable: true },
    provider_job_id: { type: 'string', nullable: true },
    created_at: { type: 'string', format: 'date-time' },
    updated_at: { type: 'string', format: 'date-time' },
  },
};

function codeSamples(path: string, body: Record<string, unknown>) {
  const json = JSON.stringify(body, null, 2).split('\n').map((l, i) => (i === 0 ? l : `  ${l}`)).join('\n');
  return [
    { lang: 'curl', label: 'cURL', source: `curl -X POST https://iamhujju.com${path} \\\n  -H "Authorization: Bearer $IAMHUJJU_API_KEY" \\\n  -H "Content-Type: application/json" \\\n  -d '${json}'` },
    { lang: 'python', label: 'Python', source: `import requests\n\nres = requests.post(\n    "https://iamhujju.com${path}",\n    headers={"Authorization": f"Bearer {api_key}"},\n    json=${json.replace(/\n/g, '\n    ')},\n)\nprint(res.json())` },
    { lang: 'node', label: 'Node.js', source: `const res = await fetch("https://iamhujju.com${path}", {\n  method: "POST",\n  headers: {\n    Authorization: \`Bearer \${process.env.IAMHUJJU_API_KEY}\`,\n    "Content-Type": "application/json",\n  },\n  body: JSON.stringify(${json.replace(/"/g, '"')}),\n});\nconsole.log(await res.json());` },
  ];
}

const spec = {
  openapi: '3.1.0',
  info: {
    title: 'IamHujju AI Gateway API',
    version: '1.0.0',
    description: 'Unified API for chat (OpenAI-compatible) and async image/video generation. Authenticate every request with a Bearer API key created in the IamHujju dashboard.',
  },
  servers: [{ url: 'https://iamhujju.com' }],
  components: {
    securitySchemes: {
      bearerAuth: { type: 'http', scheme: 'bearer', description: 'API key from Dashboard → API Keys.' },
    },
    schemas: { ChatRequest: chatRequest, MediaJobRequest: mediaJobRequest, MediaJob: mediaJobObject },
  },
  paths: {
    '/api/v1/chat/completions': {
      post: {
        operationId: 'createChatCompletion',
        summary: 'Create a chat completion (OpenAI-compatible)',
        description: 'Streams SSE chunks with `stream: true` (default) or returns a single JSON completion with `stream: false`. Falls back to the next best enabled model when the first provider fails.',
        security: [bearerAuth],
        requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/ChatRequest' } } } },
        responses: {
          '200': {
            description: 'SSE stream of chat.completion.chunk objects ending with [DONE], or a single chat.completion JSON when stream is false.',
            content: {
              'text/event-stream': {},
              'application/json': {},
            },
          },
          '401': { description: 'Invalid or revoked API key.' },
          '402': { description: 'Insufficient token balance.' },
          '429': { description: 'Rate limit exceeded (120 requests/minute per key).' },
          '502': { description: 'All providers failed.' },
        },
        'x-codeSamples': codeSamples('/api/v1/chat/completions', { model: 'gemini-3.5-flash-lite', messages: [{ role: 'user', content: 'Hello!' }], stream: false }),
      },
    },
    '/api/v1/media/jobs': {
      post: {
        operationId: 'createMediaJob',
        summary: 'Submit an async image or video job',
        description: 'Reserves tokens for the full maximum charge, submits the render durably, and returns 202 immediately. Poll GET /api/v1/media/jobs/{id} until the job completes. You are only charged for successful renders — failed renders release the reservation automatically.',
        security: [bearerAuth],
        requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/MediaJobRequest' } } } },
        responses: {
          '202': {
            description: 'Job accepted and durable. Poll the returned poll_url.',
            content: { 'application/json': { schema: { type: 'object', properties: { id: { type: 'string' }, status: { type: 'string', enum: ['submitted'] }, poll_url: { type: 'string' } } } } },
          },
          '401': { description: 'Invalid or revoked API key.' },
          '402': { description: 'Insufficient token balance for the render.' },
          '404': { description: 'Model not found.' },
          '409': { description: 'clientRequestId reuse with a different payload.' },
          '429': { description: 'Rate limit exceeded.' },
        },
        'x-codeSamples': codeSamples('/api/v1/media/jobs', { model: 'flux-schnell', prompt: 'A serene mountain lake at dawn', clientRequestId: 'my-job-001' }),
      },
    },
    '/api/v1/media/jobs/{id}': {
      get: {
        operationId: 'getMediaJob',
        summary: 'Poll a media job',
        security: [bearerAuth],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' }, description: 'Render job id returned by createMediaJob.' }],
        responses: {
          '200': { description: 'Current job state.', content: { 'application/json': { schema: { $ref: '#/components/schemas/MediaJob' } } } },
          '401': { description: 'Invalid or revoked API key.' },
          '404': { description: 'No such job for this API key.' },
        },
        'x-codeSamples': [
          { lang: 'curl', label: 'cURL', source: 'curl https://iamhujju.com/api/v1/media/jobs/{id} \\\n  -H "Authorization: Bearer $IAMHUJJU_API_KEY"' },
          { lang: 'python', label: 'Python', source: 'import requests\n\nres = requests.get(\n    "https://iamhujju.com/api/v1/media/jobs/{id}",\n    headers={"Authorization": f"Bearer {api_key}"},\n)\nprint(res.json())' },
          { lang: 'node', label: 'Node.js', source: 'const res = await fetch(`https://iamhujju.com/api/v1/media/jobs/${id}`, {\n  headers: { Authorization: `Bearer ${process.env.IAMHUJJU_API_KEY}` },\n});\nconsole.log(await res.json());' },
        ],
      },
    },
    '/api/health': {
      get: {
        operationId: 'getHealth',
        summary: 'Service health',
        security: [],
        responses: { '200': { description: 'Web/API and database status.' } },
      },
    },
  },
};

export async function GET() {
  return new Response(JSON.stringify(spec, null, 2), {
    headers: {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
    },
  });
}
