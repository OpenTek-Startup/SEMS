-- Grading profiles: a school may change its tier's default grading (scale, pass mark, weighting, ranks, bands).
ALTER TABLE "tenants" ADD COLUMN "grading" JSONB;
