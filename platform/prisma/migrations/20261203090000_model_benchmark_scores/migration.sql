-- Operator-entered benchmark scores (0-100). Nullable: absent = no verified data.
ALTER TABLE "Model" ADD COLUMN "reliabilityScore" INTEGER;
ALTER TABLE "Model" ADD COLUMN "speedScore" INTEGER;
ALTER TABLE "Model" ADD COLUMN "intelligenceScore" INTEGER;
