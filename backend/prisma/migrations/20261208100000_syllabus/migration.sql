-- CreateTable
CREATE TABLE "syllabus_topics" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "academic_year_id" UUID NOT NULL,
    "class_id" UUID NOT NULL,
    "subject_id" UUID NOT NULL,
    "term_id" UUID,
    "position" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "planned_date" DATE,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "syllabus_topics_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "syllabus_coverages" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "topic_id" UUID NOT NULL,
    "section_id" UUID NOT NULL,
    "covered_on" DATE NOT NULL,
    "note" TEXT,
    "recorded_by_id" UUID,
    "recorded_by_name" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "syllabus_coverages_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "syllabus_topics_tenant_id_idx" ON "syllabus_topics"("tenant_id");

-- CreateIndex
CREATE INDEX "syllabus_topics_academic_year_id_class_id_subject_id_idx" ON "syllabus_topics"("academic_year_id", "class_id", "subject_id");

-- CreateIndex
CREATE INDEX "syllabus_coverages_tenant_id_idx" ON "syllabus_coverages"("tenant_id");

-- CreateIndex
CREATE INDEX "syllabus_coverages_section_id_idx" ON "syllabus_coverages"("section_id");

-- CreateIndex
CREATE UNIQUE INDEX "syllabus_coverages_topic_id_section_id_key" ON "syllabus_coverages"("topic_id", "section_id");

-- AddForeignKey
ALTER TABLE "syllabus_topics" ADD CONSTRAINT "syllabus_topics_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "syllabus_coverages" ADD CONSTRAINT "syllabus_coverages_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
