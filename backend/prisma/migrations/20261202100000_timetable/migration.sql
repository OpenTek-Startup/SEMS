-- CreateTable
CREATE TABLE "timetable_periods" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "academic_year_id" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "start_time" TEXT NOT NULL,
    "end_time" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "label" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "timetable_periods_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "timetable_slots" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "academic_year_id" UUID NOT NULL,
    "section_id" UUID NOT NULL,
    "day" INTEGER NOT NULL,
    "period" INTEGER NOT NULL,
    "subject_id" UUID NOT NULL,
    "staff_member_id" UUID,
    "room" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "timetable_slots_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "timetable_periods_tenant_id_idx" ON "timetable_periods"("tenant_id");

-- CreateIndex
CREATE UNIQUE INDEX "timetable_periods_academic_year_id_number_key" ON "timetable_periods"("academic_year_id", "number");

-- CreateIndex
CREATE INDEX "timetable_slots_tenant_id_idx" ON "timetable_slots"("tenant_id");

-- CreateIndex
CREATE INDEX "timetable_slots_academic_year_id_day_period_idx" ON "timetable_slots"("academic_year_id", "day", "period");

-- CreateIndex
CREATE UNIQUE INDEX "timetable_slots_academic_year_id_section_id_day_period_key" ON "timetable_slots"("academic_year_id", "section_id", "day", "period");

-- AddForeignKey
ALTER TABLE "timetable_periods" ADD CONSTRAINT "timetable_periods_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "timetable_slots" ADD CONSTRAINT "timetable_slots_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
