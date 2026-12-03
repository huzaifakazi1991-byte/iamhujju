import Link from 'next/link';

const COLUMNS: { title: string; links: { href: string; label: string; external?: boolean }[] }[] = [
  {
    title: 'Product',
    links: [
      { href: '/product', label: 'Product overview' },
      { href: '/models', label: 'Models' },
      { href: '/pricing', label: 'Pricing' },
      { href: '/status', label: 'Status' },
    ],
  },
  {
    title: 'Developers',
    links: [
      { href: '/docs', label: 'Documentation' },
      { href: '/docs/api', label: 'API reference' },
      { href: '/docs#quickstart', label: 'Quickstart' },
      { href: '/docs#chat-api', label: 'Chat API' },
      { href: '/keys', label: 'API keys' },
      { href: '/playground', label: 'Playground' },
    ],
  },
  {
    title: 'Company & legal',
    links: [
      { href: '/security', label: 'Security' },
      { href: '/aup', label: 'Acceptable use' },
      { href: '/terms', label: 'Terms of service' },
      { href: '/privacy', label: 'Privacy policy' },
      { href: '/#about', label: 'About us' },
    ],
  },
];

export function SiteFooter() {
  return (
    <footer className="border-t border-forest/8 pb-24 pt-10 md:py-10 dark:border-white/10">
      <div className="mx-auto grid max-w-6xl gap-8 px-4 sm:grid-cols-4 sm:px-6">
        <div>
          <p className="font-display text-sm font-bold">IamHujju</p>
          <p className="text-body-soft mt-2 text-sm leading-relaxed">
            One platform for chat, image, and video models — across multiple providers. Prepaid in &#8377; via Razorpay, or in USD via Stripe. Operated from India.
          </p>
          <a href="mailto:huzaifakazi1991@gmail.com" className="mt-3 inline-block text-sm font-semibold text-leaf-deep hover:underline dark:text-leaf">
            huzaifakazi1991@gmail.com
          </a>
        </div>
        {COLUMNS.map((col) => (
          <div key={col.title} className="text-sm">
            <p className="font-display text-sm font-bold">{col.title}</p>
            <div className="mt-2 flex flex-col gap-2">
              {col.links.map((l) => (
                <Link key={l.href + l.label} href={l.href} className="text-body-soft transition-colors hover:text-leaf">
                  {l.label}
                </Link>
              ))}
            </div>
          </div>
        ))}
      </div>
      <div className="text-body-soft mx-auto mt-8 max-w-6xl px-4 text-xs sm:px-6">
        &copy; {new Date().getFullYear()} IamHujju (iamhujju.com) &middot; Payments in &#8377; via Razorpay and in USD via Stripe &middot; Prepaid tokens &amp; plans &middot; Failed renders are refunded automatically
      </div>
    </footer>
  );
}
