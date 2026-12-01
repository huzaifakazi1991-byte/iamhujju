-- Storage & egress cost accounting: capture the size of each render's
-- output media (image/video bytes uploaded to Supabase Storage) so the
-- admin cost dashboard can track storage growth and network egress.
ALTER TABLE "UsageRecord" ADD COLUMN "outputBytes" INTEGER;
