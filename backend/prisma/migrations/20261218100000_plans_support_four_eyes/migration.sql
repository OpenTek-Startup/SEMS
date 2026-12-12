-- AlterTable
ALTER TABLE "tenants" ADD COLUMN     "plan" TEXT NOT NULL DEFAULT 'standard',
ADD COLUMN     "student_quota" INTEGER DEFAULT 1000;

-- AlterTable
ALTER TABLE "sessions" ADD COLUMN     "support_session_id" UUID;

-- AlterTable
ALTER TABLE "audit_logs" ADD COLUMN     "impersonator_id" UUID;

-- AlterTable
ALTER TABLE "payroll_settings" ADD COLUMN     "four_eyes" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "payroll_runs" ADD COLUMN     "computed_by_id" UUID,
ADD COLUMN     "computed_by_name" TEXT;

-- CreateTable
CREATE TABLE "support_sessions" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "super_admin_id" UUID NOT NULL,
    "super_admin_name" TEXT NOT NULL,
    "target_user_id" UUID NOT NULL,
    "target_name" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "read_only" BOOLEAN NOT NULL DEFAULT true,
    "ticket_hash" TEXT NOT NULL,
    "ticket_expires_at" TIMESTAMPTZ(3) NOT NULL,
    "started_at" TIMESTAMPTZ(3),
    "ends_at" TIMESTAMPTZ(3) NOT NULL,
    "ended_at" TIMESTAMPTZ(3),
    "ended_reason" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "support_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "support_sessions_ticket_hash_key" ON "support_sessions"("ticket_hash");

-- CreateIndex
CREATE INDEX "support_sessions_tenant_id_created_at_idx" ON "support_sessions"("tenant_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "sessions_support_session_id_key" ON "sessions"("support_session_id");

-- AddForeignKey
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_support_session_id_fkey" FOREIGN KEY ("support_session_id") REFERENCES "support_sessions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_sessions" ADD CONSTRAINT "support_sessions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
