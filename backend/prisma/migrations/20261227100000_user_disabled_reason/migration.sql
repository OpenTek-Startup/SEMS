-- AlterTable
ALTER TABLE "users" ADD COLUMN "disabled_reason" TEXT;

-- Disabled accounts of students with no active enrolment were switched off when they left;
-- every other disabled account was switched off by an administrator.
UPDATE "users" u SET "disabled_reason" = 'left_school'
WHERE u."status" = 'disabled'
  AND EXISTS (SELECT 1 FROM "students" s WHERE s."user_id" = u."id")
  AND NOT EXISTS (
    SELECT 1 FROM "students" s JOIN "enrollments" e ON e."student_id" = s."id"
    WHERE s."user_id" = u."id" AND e."status" = 'active'
  );
UPDATE "users" SET "disabled_reason" = 'manual' WHERE "status" = 'disabled' AND "disabled_reason" IS NULL;
