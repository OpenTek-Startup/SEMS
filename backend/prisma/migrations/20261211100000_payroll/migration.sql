-- CreateTable
CREATE TABLE "payroll_settings" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "deductions" JSONB NOT NULL,
    "absences_unpaid" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "payroll_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "salary_scales" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "basic_salary" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "salary_scales_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "staff_pays" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "staff_member_id" UUID NOT NULL,
    "salary_scale_id" UUID NOT NULL,
    "allowances" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "staff_pays_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payroll_runs" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "month" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "working_days" INTEGER NOT NULL,
    "deductions" JSONB NOT NULL,
    "gross" INTEGER NOT NULL,
    "total_deductions" INTEGER NOT NULL,
    "net" INTEGER NOT NULL,
    "created_by_name" TEXT NOT NULL,
    "computed_at" TIMESTAMPTZ(3) NOT NULL,
    "approved_by_name" TEXT,
    "approved_at" TIMESTAMPTZ(3),
    "cancelled_by_name" TEXT,
    "cancelled_at" TIMESTAMPTZ(3),
    "cancel_reason" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "payroll_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payslips" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "payroll_run_id" UUID NOT NULL,
    "staff_member_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "staff_number" TEXT NOT NULL,
    "staff_name" TEXT NOT NULL,
    "position" TEXT NOT NULL,
    "scale_code" TEXT NOT NULL,
    "scale_name" TEXT NOT NULL,
    "basic" INTEGER NOT NULL,
    "allowances" JSONB NOT NULL,
    "allowances_total" INTEGER NOT NULL,
    "unpaid_days" INTEGER NOT NULL,
    "absence_deduction" INTEGER NOT NULL,
    "gross" INTEGER NOT NULL,
    "deductions" JSONB NOT NULL,
    "total_deductions" INTEGER NOT NULL,
    "net" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payslips_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "payroll_settings_tenant_id_key" ON "payroll_settings"("tenant_id");

-- CreateIndex
CREATE INDEX "salary_scales_tenant_id_idx" ON "salary_scales"("tenant_id");

-- CreateIndex
CREATE UNIQUE INDEX "salary_scales_tenant_id_code_key" ON "salary_scales"("tenant_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "staff_pays_staff_member_id_key" ON "staff_pays"("staff_member_id");

-- CreateIndex
CREATE INDEX "staff_pays_tenant_id_idx" ON "staff_pays"("tenant_id");

-- CreateIndex
CREATE INDEX "payroll_runs_tenant_id_month_idx" ON "payroll_runs"("tenant_id", "month");

-- CreateIndex
CREATE INDEX "payslips_tenant_id_idx" ON "payslips"("tenant_id");

-- CreateIndex
CREATE INDEX "payslips_staff_member_id_idx" ON "payslips"("staff_member_id");

-- CreateIndex
CREATE UNIQUE INDEX "payslips_payroll_run_id_staff_member_id_key" ON "payslips"("payroll_run_id", "staff_member_id");

-- AddForeignKey
ALTER TABLE "payroll_settings" ADD CONSTRAINT "payroll_settings_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "salary_scales" ADD CONSTRAINT "salary_scales_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_pays" ADD CONSTRAINT "staff_pays_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payslips" ADD CONSTRAINT "payslips_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
