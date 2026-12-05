-- CreateTable
CREATE TABLE "staff_attendance_policies" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "start_time" TEXT NOT NULL,
    "grace_minutes" INTEGER NOT NULL,
    "end_time" TEXT NOT NULL,
    "time_zone" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "staff_attendance_policies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "staff_attendance_records" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "staff_member_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "status" TEXT NOT NULL,
    "check_in" TEXT,
    "check_out" TEXT,
    "note" TEXT,
    "source" TEXT NOT NULL DEFAULT 'office',
    "recorded_by_id" UUID,
    "recorded_by_name" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "staff_attendance_records_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "staff_attendance_policies_tenant_id_key" ON "staff_attendance_policies"("tenant_id");

-- CreateIndex
CREATE INDEX "staff_attendance_records_tenant_id_date_idx" ON "staff_attendance_records"("tenant_id", "date");

-- CreateIndex
CREATE UNIQUE INDEX "staff_attendance_records_staff_member_id_date_key" ON "staff_attendance_records"("staff_member_id", "date");

-- AddForeignKey
ALTER TABLE "staff_attendance_policies" ADD CONSTRAINT "staff_attendance_policies_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_attendance_records" ADD CONSTRAINT "staff_attendance_records_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
