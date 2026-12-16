-- AlterTable
ALTER TABLE "tenants" ADD COLUMN "suspended_reason" TEXT,
ADD COLUMN "auto_suspend" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN "auto_suspend_paused_until" DATE;

-- Schools already suspended were suspended by hand.
UPDATE "tenants" SET "suspended_reason" = 'manual' WHERE "status" = 'suspended';
