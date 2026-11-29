-- Providers have always been routed by name because `kind` was never persisted.
-- Persist it now, backfilled from names that historically doubled as the routing key.
ALTER TABLE "Provider" ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'custom';

UPDATE "Provider"
SET "kind" = "name"
WHERE "name" IN ('mock', 'gemini', 'google', 'mistral', 'openai', 'anthropic', 'groq', 'xai', 'deepseek', 'openrouter', 'together', 'fireworks', 'perplexity', 'cerebras', 'selfhost', 'self-hosted', 'gpu-worker', 'custom');
