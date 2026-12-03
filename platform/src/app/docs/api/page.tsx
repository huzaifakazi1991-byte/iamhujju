import Link from 'next/link';
import { Nav } from '@/components/nav';
import { SiteFooter } from '@/components/site-footer';
import { GlassCard } from '@/components/ui/glass';
import { CodeTabs, type CodeTab } from '@/components/code-tabs';
import { ScalarEmbed } from '@/components/scalar-embed';

export const metadata = {
  title: 'API Reference — IamHujju AI Gateway',
  description: 'Interactive OpenAPI reference for the IamHujju gateway: chat completions, async media jobs, and health — with cURL, Python and Node.js examples.',
};

const MEDIA_FLOW_TABS: CodeTab[] = [
  {
    label: 'Submit (cURL)',
    code: `curl -X POST https://iamhujju.com/api/v1/media/jobs \\
  -H "Authorization: Bearer $IAMHUJJU_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"model":"flux-schnell","prompt":"A serene mountain lake at dawn","clientRequestId":"my-job-001"}'

# 202 Accepted
# {"id":"ur_...","status":"submitted","poll_url":"/api/v1/media/jobs/ur_..."}`,
  },
  {
    label: 'Poll (cURL)',
    code: `curl https://iamhujju.com/api/v1/media/jobs/ur_YOUR_JOB_ID \\
  -H "Authorization: Bearer $IAMHUJJU_API_KEY"

# 200 OK
# {"id":"ur_...","status":"completed","result_url":"https://...","error":null,...}`,
  },
  {
    label: 'Python',
    code: `import os, time, requests

BASE = "https://iamhujju.com"
HEADERS = {"Authorization": f"Bearer {os.environ['IAMHUJJU_API_KEY']}"}

job = requests.post(f"{BASE}/api/v1/media/jobs", headers=HEADERS,
                    json={"model": "flux-schnell",
                          "prompt": "A serene mountain lake at dawn"}).json()

while True:
    job = requests.get(f"{BASE}{job['poll_url']}", headers=HEADERS).json()
    if job["status"] in ("completed", "failed"):
        break
    time.sleep(3)

print(job["result_url"] or job["error"])`,
  },
  {
    label: 'Node.js',
    code: `const BASE = "https://iamhujju.com";
const auth = { Authorization: \`Bearer \${process.env.IAMHUJJU_API_KEY}\` };

let job = await fetch(\`\${BASE}/api/v1/media/jobs\`, {
  method: "POST",
  headers: { ...auth, "Content-Type": "application/json" },
  body: JSON.stringify({ model: "flux-schnell", prompt: "A serene mountain lake at dawn" }),
}).then((r) => r.json());

while (!["completed", "failed"].includes(job.status)) {
  await new Promise((r) => setTimeout(r, 3000));
  job = await fetch(\`\${BASE}/api/v1/media/jobs/\${job.id}\`, { headers: auth })
    .then((r) => r.json());
}

console.log(job.result_url ?? job.error);`,
  },
];

export default function ApiReferencePage() {
  return (
    <div className="min-h-screen">
      <Nav />
      <main className="mx-auto w-full max-w-6xl px-4 pt-28 pb-16">
        <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-caption mb-2">Developers</p>
            <h1 className="text-h1 mb-2">Interactive API reference</h1>
            <p className="text-body-soft max-w-2xl">
              The full OpenAPI 3.1 spec for the gateway — chat completions, async media jobs, and health — served from{' '}
              <a className="underline decoration-sage/60 underline-offset-4" href="/api/openapi.json">/api/openapi.json</a>.
              Every operation includes cURL, Python, and Node.js samples.
            </p>
          </div>
          <Link href="/docs" className="btn-ghost">← Guides &amp; docs</Link>
        </div>

        <GlassCard className="mb-10 p-6">
          <h2 className="text-h2 mb-4">End-to-end media job flow</h2>
          <p className="text-body-soft mb-4">
            Media generation is asynchronous: submit a job, poll until it completes, and download the durable
            result URL. You are only charged for successful renders — failed renders release the reservation
            automatically.
          </p>
          <CodeTabs tabs={MEDIA_FLOW_TABS} />
        </GlassCard>

        <ScalarEmbed />
      </main>
      <SiteFooter />
    </div>
  );
}
