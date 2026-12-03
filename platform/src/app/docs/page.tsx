import Link from 'next/link';
import { Nav } from '@/components/nav';
import { SiteFooter } from '@/components/site-footer';
import { GlassCard } from '@/components/ui/glass';
import { CodeTabs, type CodeTab } from '@/components/code-tabs';
import { PLAN_FACTS, formatTokens } from '@/lib/plans';

export const metadata = {
  title: 'Docs — IamHujju AI Gateway',
  description: 'Quickstart and API reference for the IamHujju gateway: authentication, the OpenAI-compatible Chat API, media generation, errors, rate limits, retries, and examples.',
};

const TOC = [
  { href: '#quickstart', label: 'Quickstart' },
  { href: '#authentication', label: 'Authentication' },
  { href: '#chat-api', label: 'Chat API' },
  { href: '#media', label: 'Image & Video' },
  { href: '#errors', label: 'Errors' },
  { href: '#rate-limits', label: 'Rate limits & quotas' },
  { href: '#reliability', label: 'Retries & idempotency' },
  { href: '#examples', label: 'Examples' },
];

const AUTH_TABS: CodeTab[] = [
  {
    label: 'Header',
    code: `Authorization: Bearer YOUR_API_KEY`,
  },
  {
    label: 'curl',
    code: `curl https://iamhujju.com/api/v1/chat/completions \\
  -H "Authorization: Bearer $IAMHUJJU_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"model":"gemini-3.5-flash-lite","messages":[{"role":"user","content":"Hi"}]}'`,
  },
];

const CHAT_TABS: CodeTab[] = [
  {
    label: 'Request',
    code: `POST /api/v1/chat/completions
Content-Type: application/json

{
  "model": "gemini-3.5-flash-lite",        // required: model slug
  "messages": [                            // required: non-empty array
    { "role": "system", "content": "You are helpful." },
    { "role": "user", "content": "Explain SSE in one line." }
  ],
  "stream": true                           // optional: default true (SSE)
}`,
  },
  {
    label: 'Non-streaming response',
    code: `// Send "stream": false to get a single JSON object:
{
  "id": "chatcmpl-3f1c9a92-....",
  "object": "chat.completion",
  "model": "gemini-3.5-flash-lite",
  "choices": [{
    "index": 0,
    "message": { "role": "assistant", "content": "Server-sent events..." },
    "finish_reason": "stop"
  }],
  "usage": {
    "prompt_tokens": 21,
    "completion_tokens": 18,
    "total_tokens": 39
  }
}`,
  },
  {
    label: 'Streaming (SSE)',
    code: `// Default ("stream": true) — OpenAI-style chunks:
data: {"id":"chatcmpl-...","object":"chat.completion.chunk","model":"...","choices":[{"index":0,"delta":{"content":"Hel"},"finish_reason":null}]}

data: {"id":"chatcmpl-...","object":"chat.completion.chunk","model":"...","choices":[{"index":0,"delta":{},"finish_reason":"stop"}],"usage":{...}}

data: [DONE]`,
  },
];

const MEDIA_REST_TABS: CodeTab[] = [
  {
    label: 'Submit',
    code: `curl -X POST https://iamhujju.com/api/v1/media/jobs \\
  -H "Authorization: Bearer $IAMHUJJU_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"model":"flux-schnell","prompt":"A serene mountain lake at dawn"}'`,
  },
  {
    label: 'Poll',
    code: `curl https://iamhujju.com/api/v1/media/jobs/ur_YOUR_JOB_ID \\
  -H "Authorization: Bearer $IAMHUJJU_API_KEY"`,
  },
  {
    label: 'Response',
    code: `{
  "id": "ur_1764xxxxxxxx_xxxxxx",
  "object": "media_job",
  "status": "completed",
  "model": "flux-schnell",
  "kind": "image",
  "result_url": "https://...supabase.co/.../render.png",
  "error": null,
  "provider_job_id": "...",
  "created_at": "2026-12-02T12:00:00.000Z",
  "updated_at": "2026-12-02T12:00:14.000Z"
}`,
  },
];

const EXAMPLES_TABS: CodeTab[] = [
  {
    label: 'Python (OpenAI SDK)',
    code: `from openai import OpenAI

client = OpenAI(
    base_url="https://iamhujju.com/api/v1",
    api_key="YOUR_IAMHUJJU_KEY",
)

# Non-streaming
resp = client.chat.completions.create(
    model="gemini-3.5-flash-lite",
    messages=[{"role": "user", "content": "Hello!"}],
)
print(resp.choices[0].message.content)

# Streaming
stream = client.chat.completions.create(
    model="gemini-3.5-flash-lite",
    messages=[{"role": "user", "content": "Write a haiku"}],
    stream=True,
)
for chunk in stream:
    delta = chunk.choices[0].delta.content
    if delta:
        print(delta, end="", flush=True)`,
  },
  {
    label: 'Next.js (fetch + SSE)',
    code: `const res = await fetch("https://iamhujju.com/api/v1/chat/completions", {
  method: "POST",
  headers: {
    "Authorization": \`Bearer \${process.env.IAMHUJJU_API_KEY}\`,
    "Content-Type": "application/json",
  },
  body: JSON.stringify({
    model: "gemini-3.5-flash-lite",
    stream: true,
    messages: [{ role: "user", content: "Hello!" }],
  }),
});

const reader = res.body!.getReader();
const decoder = new TextDecoder();
let buffer = "";
for (;;) {
  const { done, value } = await reader.read();
  if (done) break;
  buffer += decoder.decode(value, { stream: true });
  const parts = buffer.split("\\n\\n");
  buffer = parts.pop() ?? "";
  for (const part of parts) {
    const line = part.split("\\n").find((l) => l.startsWith("data: "));
    if (!line) continue;
    const payload = line.slice(6);
    if (payload === "[DONE]") break;
    const chunk = JSON.parse(payload);
    process.stdout.write(chunk.choices[0].delta.content ?? "");
  }
}`,
  },
];

const ERRORS: { code: string; meaning: string }[] = [
  { code: '401', meaning: 'Missing Authorization header, or the API key is invalid or revoked.' },
  { code: '402', meaning: 'Insufficient token balance for this request. Top up from Billing.' },
  { code: '403', meaning: 'Account suspended, or the model requires a higher plan tier.' },
  { code: '404', meaning: 'Model not found or not enabled by the administrator.' },
  { code: '422', meaning: 'Invalid body — "model" and a non-empty "messages" array are required.' },
  { code: '429', meaning: 'Rate limit exceeded (per key or per plan). Retry after the hinted interval.' },
  { code: '503', meaning: 'The provider behind the selected model is currently inactive.' },
];

export default function DocsPage() {
  return (
    <div className="min-h-screen">
      <Nav />
      <main className="hero-glow px-4 pb-24 pt-16 sm:px-6">
        <div className="mx-auto max-w-6xl">
          <h1 className="text-h1 text-center">Documentation</h1>
          <p className="text-body-soft mx-auto mt-4 max-w-2xl text-center text-lg">
            Everything you need to integrate the IamHujju gateway. The Chat API is OpenAI-compatible — if you&rsquo;ve used the OpenAI SDK, you already know it.
          </p>

          <div className="mt-12 grid gap-10 lg:grid-cols-[210px_1fr]">
            <aside className="hidden lg:block">
              <nav className="sticky top-24 flex flex-col gap-1 text-sm">
                {TOC.map((t) => (
                  <a key={t.href} href={t.href} className="text-body-soft rounded-lg px-3 py-1.5 transition-colors hover:bg-leaf/8 hover:text-leaf-deep dark:hover:bg-leaf/10 dark:hover:text-leaf">
                    {t.label}
                  </a>
                ))}
              </nav>
            </aside>

            <div className="min-w-0 flex flex-col gap-16">
              <section id="quickstart" className="scroll-mt-24">
                <h2 className="text-h2">Quickstart</h2>
                <ol className="text-body-soft mt-4 flex flex-col gap-2 pl-5 leading-relaxed" style={{ listStyle: 'decimal' }}>
                  <li><span className="font-semibold text-inherit">Sign up</span> — free tier included, no card required.</li>
                  <li><span className="font-semibold text-inherit">Create an API key</span> in <Link href="/keys" className="font-semibold text-leaf-deep hover:underline dark:text-leaf">API Keys</Link>. The key is shown once — store it in your secrets manager.</li>
                  <li><span className="font-semibold text-inherit">Make one chat request</span> with your key (see below).</li>
                  <li><span className="font-semibold text-inherit">Generate images &amp; video</span> from the <Link href="/playground" className="font-semibold text-leaf-deep hover:underline dark:text-leaf">Playground</Link> — async jobs, flat token pricing.</li>
                </ol>
                <div className="mt-6">
                  <CodeTabs tabs={AUTH_TABS} />
                </div>
              </section>

              <section id="authentication" className="scroll-mt-24">
                <h2 className="text-h2">Authentication</h2>
                <div className="text-body-soft mt-4 flex flex-col gap-3 leading-relaxed">
                  <p>All API requests authenticate with a Bearer key in the <code className="rounded bg-black/6 px-1.5 py-0.5 font-mono text-xs dark:bg-white/10">Authorization</code> header. Keys belong to your account and inherit your plan&rsquo;s model access and quotas.</p>
                  <p>Keys are stored only as SHA-256 hashes — we can never show you a key again, only revoke it. Treat keys like passwords: keep them server-side, never in browser code or git.</p>
                  <p>Revoke a compromised key instantly from <Link href="/keys" className="font-semibold text-leaf-deep hover:underline dark:text-leaf">API Keys</Link>; revocation takes effect on the next request.</p>
                </div>
              </section>

              <section id="chat-api" className="scroll-mt-24">
                <h2 className="text-h2">Chat API</h2>
                <p className="text-body-soft mt-4 leading-relaxed">
                  <code className="rounded bg-black/6 px-1.5 py-0.5 font-mono text-xs dark:bg-white/10">POST /api/v1/chat/completions</code> follows
                  the OpenAI Chat Completions shape, so most OpenAI SDKs work by changing the base URL to{' '}
                  <code className="rounded bg-black/6 px-1.5 py-0.5 font-mono text-xs dark:bg-white/10">https://iamhujju.com/api/v1</code>.
                </p>
                <div className="mt-6">
                  <CodeTabs tabs={CHAT_TABS} />
                </div>
                <div className="text-body-soft mt-5 flex flex-col gap-2 text-sm leading-relaxed">
                  <p><span className="font-semibold">Model choice:</span> use exact slugs from the <Link href="/models" className="font-semibold text-leaf-deep hover:underline dark:text-leaf">Models page</Link>. Your plan tier decides which models you can call (403 otherwise).</p>
                  <p><span className="font-semibold">Billing:</span> input + output tokens are metered per request and settled against your prepaid balance. Failed provider calls with zero output are not charged.</p>
                  <p><span className="font-semibold">Fallback:</span> if the provider fails before producing any output, the gateway transparently retries with another enabled model.</p>
                </div>
              </section>

              <section id="media" className="scroll-mt-24">
                <h2 className="text-h2">Image &amp; Video</h2>
                <div className="text-body-soft mt-4 flex flex-col gap-3 leading-relaxed">
                  <p>
                    Image and video generation runs as <span className="font-semibold">async jobs</span> on our GPUs (RunPod-hosted
                    workers with FLUX.1 Schnell for images and Wan 2.2 for video), with upstream providers such as fal.ai
                    joining the catalog. Submit jobs from the{' '}
                    <Link href="/playground" className="font-semibold text-leaf-deep hover:underline dark:text-leaf">Playground</Link>{' '}
                    or over the Bearer-key REST API:
                  </p>
                  <CodeTabs tabs={MEDIA_REST_TABS} />
                  <p>
                    Poll <code className="rounded bg-black/6 px-1.5 py-0.5 font-mono text-xs dark:bg-white/10">GET /api/v1/media/jobs/{'{id}'}</code> until
                    <code className="mx-1 rounded bg-black/6 px-1.5 py-0.5 font-mono text-xs dark:bg-white/10">status</code> is
                    <span className="font-semibold"> completed</span> and read <code className="rounded bg-black/6 px-1.5 py-0.5 font-mono text-xs dark:bg-white/10">result_url</code>.
                    Statuses: <span className="font-mono text-xs">queued → running → completed | failed</span> (plus <span className="font-mono text-xs">reconciling</span> while the platform resolves an ambiguous provider outcome). Full details in the{' '}
                    <Link href="/docs/api" className="font-semibold text-leaf-deep hover:underline dark:text-leaf">interactive API reference</Link>.
                  </p>
                  <p><span className="font-semibold">Pricing is flat:</span> 1,000 tokens per successful image, 8,000 tokens per successful video — regardless of prompt length.</p>
                  <p><span className="font-semibold">Failed renders never cost you anything:</span> tokens are reserved when the job starts and released automatically if the render fails.</p>
                  <p><span className="font-semibold">Outputs are durable:</span> completed media is stored in object storage with download links — not ephemeral provider URLs.</p>
                </div>
              </section>

              <section id="errors" className="scroll-mt-24">
                <h2 className="text-h2">Errors</h2>
                <p className="text-body-soft mt-4 leading-relaxed">
                  Errors return JSON: <code className="rounded bg-black/6 px-1.5 py-0.5 font-mono text-xs dark:bg-white/10">{`{ "error": "message" }`}</code> with a meaningful HTTP status.
                </p>
                <div className="glass mt-5 overflow-x-auto rounded-2xl">
                  <table className="w-full min-w-[560px] text-sm">
                    <thead>
                      <tr className="border-b border-black/8 text-left text-caption dark:border-white/10">
                        <th className="px-4 py-3">Status</th>
                        <th className="px-4 py-3">Meaning</th>
                      </tr>
                    </thead>
                    <tbody>
                      {ERRORS.map((e) => (
                        <tr key={e.code} className="border-b border-black/5 last:border-0 dark:border-white/5">
                          <td className="px-4 py-3 font-mono font-semibold">{e.code}</td>
                          <td className="text-body-soft px-4 py-3">{e.meaning}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              <section id="rate-limits" className="scroll-mt-24">
                <h2 className="text-h2">Rate limits &amp; quotas</h2>
                <div className="text-body-soft mt-4 flex flex-col gap-2 text-sm leading-relaxed">
                  <p>API-key requests are limited to <span className="font-semibold">120 requests/minute per key</span>. Plan quotas are enforced on top of that:</p>
                </div>
                <div className="glass mt-5 overflow-x-auto rounded-2xl">
                  <table className="w-full min-w-[560px] text-sm">
                    <thead>
                      <tr className="border-b border-black/8 text-left text-caption dark:border-white/10">
                        <th className="px-4 py-3">Plan</th>
                        <th className="px-4 py-3">Requests / min</th>
                        <th className="px-4 py-3">Tokens / min</th>
                        <th className="px-4 py-3">Tokens / day</th>
                        <th className="px-4 py-3">Tokens / month</th>
                      </tr>
                    </thead>
                    <tbody>
                      {PLAN_FACTS.map((p) => (
                        <tr key={p.slug} className="border-b border-black/5 last:border-0 dark:border-white/5">
                          <td className="px-4 py-3 font-medium">{p.name}</td>
                          <td className="text-body-soft px-4 py-3">{p.requestsPerMin}</td>
                          <td className="text-body-soft px-4 py-3">{formatTokens(p.tokensPerMinute)}</td>
                          <td className="text-body-soft px-4 py-3">{formatTokens(p.dailyTokens)}</td>
                          <td className="text-body-soft px-4 py-3">{formatTokens(p.monthlyTokens)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="text-body-soft mt-4 text-sm leading-relaxed">
                  A 429 response means you hit a limit — wait for the retry interval and send again. Quotas reset automatically; contact us if your workload needs more headroom.
                </p>
              </section>

              <section id="reliability" className="scroll-mt-24">
                <h2 className="text-h2">Retries &amp; idempotency</h2>
                <div className="text-body-soft mt-4 flex flex-col gap-3 leading-relaxed">
                  <p><span className="font-semibold">Safe to retry:</span> if a request times out or errors before any content is produced, retry it — billing is settled exactly once per completed request via a durable, database-enforced ledger (no double charges from network retries).</p>
                  <p><span className="font-semibold">Provider failures:</span> chat requests automatically fall back to the next best enabled model when the first provider fails with zero output. Media jobs retry inside the pipeline; you are only ever charged for successful renders.</p>
                  <p><span className="font-semibold">Request IDs:</span> every API completion carries an <code className="rounded bg-black/6 px-1.5 py-0.5 font-mono text-xs dark:bg-white/10">id</code> (e.g. <code className="rounded bg-black/6 px-1.5 py-0.5 font-mono text-xs dark:bg-white/10">chatcmpl-&lt;uuid&gt;</code>) — quote it when contacting support. Per-request usage records are visible in your <Link href="/dashboard" className="font-semibold text-leaf-deep hover:underline dark:text-leaf">dashboard</Link>.</p>
                </div>
              </section>

              <section id="examples" className="scroll-mt-24">
                <h2 className="text-h2">Examples</h2>
                <div className="mt-6">
                  <CodeTabs tabs={EXAMPLES_TABS} />
                </div>
              </section>

              <GlassCard className="p-7">
                <h2 className="text-h2">Need something not documented?</h2>
                <p className="text-body-soft mt-3 leading-relaxed">
                  Signed webhooks, model aliases, and routing modes are on the <Link href="/product" className="font-semibold text-leaf-deep hover:underline dark:text-leaf">roadmap</Link>.
                  For anything else — enterprise quotas, invoice billing, custom models — email{' '}
                  <a href="mailto:huzaifakazi1991@gmail.com" className="font-semibold text-leaf-deep hover:underline dark:text-leaf">huzaifakazi1991@gmail.com</a>.
                </p>
              </GlassCard>
            </div>
          </div>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
