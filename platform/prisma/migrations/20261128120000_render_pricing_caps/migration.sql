-- Per-model flat render pricing + per-plan video render caps.
-- flatCostTokens: null keeps the kind default (image 1000, video 8000).
-- Video caps default to 0 = uncapped until seeded/admin sets values.

ALTER TABLE "Model" ADD COLUMN "flatCostTokens" INTEGER;

ALTER TABLE "Plan" ADD COLUMN "dailyVideoRenders" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Plan" ADD COLUMN "monthlyVideoRenders" INTEGER NOT NULL DEFAULT 0;
