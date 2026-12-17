-- Discipline tracking (FR-AC-08): commendations, infractions, sanctions,
-- suspensions and expulsions on the student's record. Never deleted: voided.
CREATE TABLE "discipline_records" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "student_id" UUID NOT NULL,
    "academic_year_id" UUID,
    "kind" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "severity" TEXT,
    "points" INTEGER NOT NULL DEFAULT 0,
    "description" TEXT NOT NULL,
    "occurred_on" DATE NOT NULL,
    "starts_on" DATE,
    "ends_on" DATE,
    "infraction_id" UUID,
    "staff_only" BOOLEAN NOT NULL DEFAULT false,
    "recorded_by_user_id" UUID NOT NULL,
    "recorded_by_name" TEXT NOT NULL,
    "voided_at" TIMESTAMPTZ(3),
    "voided_by_name" TEXT,
    "void_reason" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "discipline_records_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "discipline_records_tenant_id_idx" ON "discipline_records"("tenant_id");
CREATE INDEX "discipline_records_student_id_idx" ON "discipline_records"("student_id");
CREATE INDEX "discipline_records_tenant_id_occurred_on_idx" ON "discipline_records"("tenant_id", "occurred_on");

ALTER TABLE "discipline_records" ADD CONSTRAINT "discipline_records_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "discipline_records" ADD CONSTRAINT "discipline_records_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "students"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
