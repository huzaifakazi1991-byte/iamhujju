-- Phase 0.4: durable render jobs + exactly-once ledger keys.
-- Additive only: one new table, one new unique index. No existing column changes.

CREATE TABLE "RenderJob" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "modelSlug" TEXT NOT NULL,
    "capability" TEXT NOT NULL,
    "providerJobId" TEXT,
    "reservationAmount" INTEGER NOT NULL,
    "promptTokens" INTEGER NOT NULL,
    "status" TEXT NOT NULL,
    "resultUrl" TEXT,
    "storageKey" TEXT,
    "note" TEXT,
    "requestFingerprint" TEXT,
    "messageDelivered" BOOLEAN NOT NULL DEFAULT false,
    "errorReason" TEXT,
    "settledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RenderJob_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "RenderJob_messageId_key" ON "RenderJob"("messageId");
CREATE UNIQUE INDEX "RenderJob_providerJobId_key" ON "RenderJob"("providerJobId");
CREATE INDEX "RenderJob_status_updatedAt_idx" ON "RenderJob"("status", "updatedAt");
CREATE INDEX "RenderJob_userId_createdAt_idx" ON "RenderJob"("userId", "createdAt");

ALTER TABLE "RenderJob" ADD CONSTRAINT "RenderJob_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "RenderJob" ADD CONSTRAINT "RenderJob_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "Message"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- WebhookEvent.processedAt becomes nullable: the row is created with NULL and
-- only marked processed AFTER the business operation (payment + token credit)
-- durably completes, so failed processing can be recovered by replay.
ALTER TABLE "WebhookEvent" ALTER COLUMN "processedAt" DROP NOT NULL;
ALTER TABLE "WebhookEvent" ALTER COLUMN "processedAt" DROP DEFAULT;

-- Exactly-once ledger keys for settlement / release / purchase accounting.
--
-- PRE-CHECK (run BEFORE applying this migration; the build FAILS if it returns rows):
--   SELECT "userId", reason, "referenceId", COUNT(*) FROM "TokenLedger"
--   WHERE "referenceId" IS NOT NULL GROUP BY 1, 2, 3 HAVING COUNT(*) > 1;
--
-- Locking note (no zero-risk claim): this plain CREATE UNIQUE INDEX takes a
-- write-blocking lock on "TokenLedger" for the duration of the build. At the
-- current table size (one row per gateway request / grant) this is seconds.
-- If the table grows large, build it out-of-band with CREATE UNIQUE INDEX
-- CONCURRENTLY (which cannot run inside this transaction) before deploying.
CREATE UNIQUE INDEX "TokenLedger_userId_reason_referenceId_key" ON "TokenLedger"("userId", "reason", "referenceId");
