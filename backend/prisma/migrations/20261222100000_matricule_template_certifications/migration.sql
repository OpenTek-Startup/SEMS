-- AlterTable
ALTER TABLE "tenants" ADD COLUMN "matricule_template" TEXT;

-- CreateTable
CREATE TABLE "staff_certifications" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "staff_member_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "issuer" TEXT NOT NULL,
    "reference" TEXT,
    "issued_on" DATE NOT NULL,
    "expires_on" DATE,
    "recorded_by_name" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "staff_certifications_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "staff_certifications_tenant_id_idx" ON "staff_certifications"("tenant_id");
CREATE INDEX "staff_certifications_staff_member_id_idx" ON "staff_certifications"("staff_member_id");

-- AddForeignKey
ALTER TABLE "staff_certifications" ADD CONSTRAINT "staff_certifications_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "staff_certifications" ADD CONSTRAINT "staff_certifications_staff_member_id_fkey" FOREIGN KEY ("staff_member_id") REFERENCES "staff_members"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
