-- AlterTable
ALTER TABLE "tenants" ADD COLUMN "billing_cycle" TEXT NOT NULL DEFAULT 'monthly',
ADD COLUMN "billing_price" INTEGER,
ADD COLUMN "billed_until" DATE;

-- CreateTable
CREATE TABLE "platform_invoices" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "plan" TEXT NOT NULL,
    "plan_name" TEXT NOT NULL,
    "cycle" TEXT NOT NULL,
    "period_start" DATE NOT NULL,
    "period_end" DATE NOT NULL,
    "amount" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'open',
    "due_on" DATE NOT NULL,
    "paid_on" DATE,
    "payment_reference" TEXT,
    "void_reason" TEXT,
    "issued_by_name" TEXT NOT NULL,
    "settled_by_name" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "platform_invoices_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "platform_invoices_number_key" ON "platform_invoices"("number");

-- CreateIndex
CREATE INDEX "platform_invoices_status_due_on_idx" ON "platform_invoices"("status", "due_on");

-- CreateIndex
CREATE UNIQUE INDEX "platform_invoices_tenant_id_period_start_key" ON "platform_invoices"("tenant_id", "period_start");

-- AddForeignKey
ALTER TABLE "platform_invoices" ADD CONSTRAINT "platform_invoices_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
