-- CreateTable
CREATE TABLE "lesson_registers" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "academic_year_id" UUID NOT NULL,
    "section_id" UUID NOT NULL,
    "subject_id" UUID NOT NULL,
    "day" DATE NOT NULL,
    "period" INTEGER NOT NULL,
    "taken_by_user_id" UUID NOT NULL,
    "taken_by_name" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "lesson_registers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lesson_attendances" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "register_id" UUID NOT NULL,
    "student_id" UUID NOT NULL,
    "status" "attendance_status" NOT NULL,
    "note" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "lesson_attendances_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "transcript_issues" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "student_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "issued_on" DATE NOT NULL,
    "snapshot" JSONB NOT NULL,
    "issued_by_id" UUID NOT NULL,
    "issued_by_name" TEXT NOT NULL,
    "voided_at" TIMESTAMPTZ(3),
    "voided_by_name" TEXT,
    "void_reason" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "transcript_issues_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "subject_prerequisites" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "subject_id" UUID NOT NULL,
    "requires_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "subject_prerequisites_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "lesson_registers_tenant_id_day_idx" ON "lesson_registers"("tenant_id", "day");

-- CreateIndex
CREATE UNIQUE INDEX "lesson_registers_section_id_day_period_key" ON "lesson_registers"("section_id", "day", "period");

-- CreateIndex
CREATE INDEX "lesson_attendances_tenant_id_idx" ON "lesson_attendances"("tenant_id");

-- CreateIndex
CREATE INDEX "lesson_attendances_student_id_idx" ON "lesson_attendances"("student_id");

-- CreateIndex
CREATE UNIQUE INDEX "lesson_attendances_register_id_student_id_key" ON "lesson_attendances"("register_id", "student_id");

-- CreateIndex
CREATE INDEX "transcript_issues_student_id_idx" ON "transcript_issues"("student_id");

-- CreateIndex
CREATE UNIQUE INDEX "transcript_issues_tenant_id_number_key" ON "transcript_issues"("tenant_id", "number");

-- CreateIndex
CREATE INDEX "subject_prerequisites_tenant_id_idx" ON "subject_prerequisites"("tenant_id");

-- CreateIndex
CREATE UNIQUE INDEX "subject_prerequisites_subject_id_requires_id_key" ON "subject_prerequisites"("subject_id", "requires_id");

-- AddForeignKey
ALTER TABLE "lesson_registers" ADD CONSTRAINT "lesson_registers_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lesson_attendances" ADD CONSTRAINT "lesson_attendances_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lesson_attendances" ADD CONSTRAINT "lesson_attendances_register_id_fkey" FOREIGN KEY ("register_id") REFERENCES "lesson_registers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lesson_attendances" ADD CONSTRAINT "lesson_attendances_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "students"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transcript_issues" ADD CONSTRAINT "transcript_issues_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transcript_issues" ADD CONSTRAINT "transcript_issues_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "students"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subject_prerequisites" ADD CONSTRAINT "subject_prerequisites_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subject_prerequisites" ADD CONSTRAINT "subject_prerequisites_subject_id_fkey" FOREIGN KEY ("subject_id") REFERENCES "subjects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subject_prerequisites" ADD CONSTRAINT "subject_prerequisites_requires_id_fkey" FOREIGN KEY ("requires_id") REFERENCES "subjects"("id") ON DELETE CASCADE ON UPDATE CASCADE;
