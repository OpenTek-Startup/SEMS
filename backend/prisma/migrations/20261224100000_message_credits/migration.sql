-- AlterTable
ALTER TABLE "tenants" ADD COLUMN "message_credits" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "credit_movements" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "balance_after" INTEGER NOT NULL,
    "reference" TEXT,
    "note" TEXT,
    "broadcast_id" UUID,
    "by_name" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "credit_movements_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "credit_movements_tenant_id_created_at_idx" ON "credit_movements"("tenant_id", "created_at");

-- AddForeignKey
ALTER TABLE "credit_movements" ADD CONSTRAINT "credit_movements_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Schools that exist when credits start keep sending: an opening balance of 500, on the record.
UPDATE "tenants" SET "message_credits" = 500;
INSERT INTO "credit_movements" ("id", "tenant_id", "kind", "amount", "balance_after", "note", "by_name")
SELECT gen_random_uuid(), "id", 'opening', 500, 500, 'Opening balance when message credits started', 'YESE' FROM "tenants";
