import type { Metadata, Viewport } from 'next';
import './globals.css';
import { ToastProvider } from '@/components/toast';
import { GlobalBackground } from '@/components/ui/global-background';
import { HuzaifaAssistant } from '@/components/huzaifa-ai';

export const metadata: Metadata = {
  metadataBase: new URL('https://iamhujju.com'),
  title: 'IamHujju — Unified AI Gateway for Chat, Image & Video',
  description:
    'One API for chat, image, and video models — across multiple providers. OpenAI-compatible chat API with streaming and multi-provider fallback, plus image and video generation on dedicated GPUs. Prepaid in ₹ via Razorpay or USD via Stripe. Operated from India by Huzaifa Kazi.',
  openGraph: {
    title: 'IamHujju — Unified AI Gateway for Chat, Image & Video',
    description:
      'One platform for chat, image, and video models across multiple providers. Prepaid tokens in ₹ (Razorpay) or USD (Stripe). Free daily tier — failed renders auto-refunded.',
    url: 'https://iamhujju.com',
    siteName: 'IamHujju',
    type: 'website',
    locale: 'en_IN',
  },
};

const ORGANIZATION_JSONLD = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'Organization',
      '@id': 'https://iamhujju.com/#organization',
      name: 'IamHujju',
      url: 'https://iamhujju.com',
      email: 'huzaifakazi1991@gmail.com',
      description:
        'Unified AI gateway for chat, image, and video models across multiple providers. OpenAI-compatible chat API, own-GPU media rendering, prepaid INR (Razorpay) and USD (Stripe) billing. Operated from India.',
      founder: { '@type': 'Person', name: 'Huzaifa Kazi' },
      address: { '@type': 'PostalAddress', addressCountry: 'IN' },
    },
    {
      '@type': 'WebSite',
      '@id': 'https://iamhujju.com/#website',
      url: 'https://iamhujju.com',
      name: 'IamHujju',
      publisher: { '@id': 'https://iamhujju.com/#organization' },
    },
    {
      '@type': 'FAQPage',
      '@id': 'https://iamhujju.com/#faq',
      mainEntity: [
        {
          '@type': 'Question',
          name: 'What is iamhujju.com?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'IamHujju is a unified AI gateway: chat with frontier models through an OpenAI-compatible API, and generate images (FLUX.1 Schnell) and videos (Wan 2.2) on the company’s own GPUs — one account, one balance, multiple providers.',
          },
        },
        {
          '@type': 'Question',
          name: 'How does payment work on IamHujju?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'Users buy prepaid token packs in Indian rupees (₹) through Razorpay. Each AI image costs a flat 1,000 tokens and each video a flat 8,000 tokens. Packs are one-time top-ups — there is no subscription and no automatic recurring charge.',
          },
        },
        {
          '@type': 'Question',
          name: 'What happens if a render fails on IamHujju?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'Failed renders are refunded automatically and in full to the user’s token balance. This refund is enforced in the billing system itself.',
          },
        },
        {
          '@type': 'Question',
          name: 'Who operates IamHujju?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'IamHujju (iamhujju.com) is built and operated from India by Huzaifa Kazi. Contact: huzaifakazi1991@gmail.com.',
          },
        },
      ],
    },
  ],
};

export const viewport: Viewport = { themeColor: '#04140e' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(ORGANIZATION_JSONLD) }}
        />
        <link rel="preload" href="/fonts/outfit-var.woff2" as="font" type="font/woff2" crossOrigin="anonymous" />
        <link rel="preload" href="/fonts/inter-var.woff2" as="font" type="font/woff2" crossOrigin="anonymous" />
        <script
          dangerouslySetInnerHTML={{ __html: `try{const t=localStorage.getItem('theme');if(t==='dark'||(!t&&matchMedia('(prefers-color-scheme: dark)').matches))document.documentElement.classList.add('dark')}catch(e){}` }}
        />
      </head>
      <body>
        <GlobalBackground variant="page" />
        <ToastProvider>{children}</ToastProvider>
        <HuzaifaAssistant />
      </body>
    </html>
  );
}
