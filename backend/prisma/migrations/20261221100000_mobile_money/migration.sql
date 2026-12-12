-- CreateTable
CREATE TABLE "mobile_money_accounts" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "provider" TEXT NOT NULL,
    "environment" TEXT NOT NULL DEFAULT 'sandbox',
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "portal" BOOLEAN NOT NULL DEFAULT true,
    "sealed_keys" TEXT,
    "key_hint" TEXT,
    "updated_by_name" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "mobile_money_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mobile_money_requests" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "student_id" UUID NOT NULL,
    "academic_year_id" UUID NOT NULL,
    "amount" INTEGER NOT NULL,
    "operator" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "environment" TEXT NOT NULL,
    "payer_number" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "transaction_id" TEXT,
    "failure_reason" TEXT,
    "requested_by_user_id" UUID NOT NULL,
    "requested_by_name" TEXT NOT NULL,
    "requested_via" TEXT NOT NULL,
    "payment_id" UUID,
    "settling_at" TIMESTAMPTZ(3),
    "checked_at" TIMESTAMPTZ(3),
    "completed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "mobile_money_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "mobile_money_accounts_tenant_id_key" ON "mobile_money_accounts"("tenant_id");
CREATE UNIQUE INDEX "mobile_money_requests_payment_id_key" ON "mobile_money_requests"("payment_id");
CREATE INDEX "mobile_money_requests_tenant_id_status_idx" ON "mobile_money_requests"("tenant_id", "status");
CREATE INDEX "mobile_money_requests_tenant_id_created_at_idx" ON "mobile_money_requests"("tenant_id", "created_at");
CREATE INDEX "mobile_money_requests_student_id_idx" ON "mobile_money_requests"("student_id");

-- AddForeignKey
ALTER TABLE "mobile_money_accounts" ADD CONSTRAINT "mobile_money_accounts_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "mobile_money_requests" ADD CONSTRAINT "mobile_money_requests_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "mobile_money_requests" ADD CONSTRAINT "mobile_money_requests_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "students"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "mobile_money_requests" ADD CONSTRAINT "mobile_money_requests_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
