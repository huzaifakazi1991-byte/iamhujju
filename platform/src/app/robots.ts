import type { MetadataRoute } from 'next';
import { env } from '@/lib/env';

const DISALLOWED = ['/api/', '/admin', '/admin/', '/dashboard', '/settings', '/keys', '/billing', '/playground'];

// Explicitly welcome the crawlers that power AI search & answer engines
// (ChatGPT, Claude, Perplexity, Gemini, Apple Intelligence, ...). The wildcard
// rule already allows them, but naming them removes any ambiguity for
// audit tools that check per-bot rules.
const AI_CRAWLERS = [
  'GPTBot',
  'OAI-SearchBot',
  'ChatGPT-User',
  'ClaudeBot',
  'Claude-SearchBot',
  'anthropic-ai',
  'PerplexityBot',
  'Perplexity-User',
  'Google-Extended',
  'Applebot-Extended',
  'Amazonbot',
  'meta-externalagent',
  'CCBot',
  'cohere-ai',
  'YouBot',
];

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: '*',
        allow: '/',
        disallow: DISALLOWED,
      },
      ...AI_CRAWLERS.map((userAgent) => ({ userAgent, allow: '/', disallow: DISALLOWED })),
    ],
    sitemap: `${env.appUrl}/sitemap.xml`,
  };
}
