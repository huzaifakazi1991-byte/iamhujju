import { Nav } from '@/components/nav';
import { SiteFooter } from '@/components/site-footer';
import { StatusClient } from './status-client';

export const metadata = {
  title: 'Status — IamHujju AI Gateway',
  description: 'Live health of the IamHujju AI gateway: web/API, database, chat gateway, media pipeline, and payment providers. Incident history and uptime reporting.',
  alternates: { canonical: '/status' },
};

export default function StatusPage() {
  return (
    <div className="min-h-screen">
      <Nav />
      <main className="hero-glow px-4 pb-24 pt-16 sm:px-6">
        <div className="mx-auto max-w-3xl">
          <h1 className="text-h1 text-center">System status</h1>
          <p className="text-body-soft mt-4 text-center">
            Live health of the gateway — Web &amp; API, database, chat gateway, media pipeline, and payments are checked
            from your browser in real time below.
          </p>

          <StatusClient />

          <section className="glass mt-10 rounded-2xl p-7">
            <h2 className="text-h2">Incident history &amp; uptime</h2>
            <p className="text-body-soft mt-3 text-sm leading-relaxed">
              IamHujju is a young service: <span className="font-semibold">no incidents have been reported</span> since
              launch. We publish live component checks on this page rather than a generic &ldquo;all systems
              operational&rdquo; badge, and formal historical uptime reporting and SLAs are on the{' '}
              <a href="/product" className="font-semibold text-leaf-deep hover:underline dark:text-leaf">roadmap</a>. If
              something looks wrong, email{' '}
              <a href="mailto:huzaifakazi1991@gmail.com" className="font-semibold text-leaf-deep hover:underline dark:text-leaf">huzaifakazi1991@gmail.com</a> —
              a real person answers.
            </p>
          </section>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
