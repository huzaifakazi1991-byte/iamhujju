-- Incident 2026-12-02: 20261202040000_phase04_render_jobs failed in production
-- with P3009 after its TokenLedger unique index build hit historical duplicate
-- (userId, reason, referenceId) groups — the exact double-write risk the index
-- exists to prevent going forward (e.g. a pre-Defect-G webhook replay crediting
-- one payment twice).
--
-- Non-destructive resolution, ordered BEFORE the phase04 migration so
-- `prisma migrate deploy` self-heals: keep the EARLIEST row of every duplicate
-- group (the first credit/settlement — the row both idempotency lookups in
-- billing.ts and run.ts expect) and rename later duplicates' referenceId by
-- appending ':dup:N'. No rows are deleted; TokenBalance amounts are untouched.
UPDATE "TokenLedger" AS t
SET "referenceId" = t."referenceId" || ':dup:' || s.rn
FROM (
    SELECT id, row_number() OVER (
        PARTITION BY "userId", reason, "referenceId"
        ORDER BY "createdAt" ASC, id ASC
    ) AS rn
    FROM "TokenLedger"
    WHERE "referenceId" IS NOT NULL
) AS s
WHERE t.id = s.id
  AND s.rn > 1;
