"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { PERMISSIONS, useCan } from "@/lib/auth/permissions";
import { useActiveModules } from "@/lib/modules/useModules";
import { StudentCard } from "@/components/students/StudentDirectory";

/** /students/[id] — one student's page (mockup 19), opened from the search box or a link. */
export default function StudentPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const canView = useCan(PERMISSIONS.studentView);
  const modules = useActiveModules();
  const active = modules.codes.has("student");

  let blocked: string | null = null;
  if (!canView) blocked = "You do not have permission to see student records.";
  else if (!modules.isLoading && !active) blocked = "The Students module is not active for your school.";

  return (
    <div className="flex flex-1 flex-col">
      <main className="mx-auto w-full max-w-6xl flex-1 px-6 py-8">
        <Link href="/students" className="text-sm font-medium text-brand hover:underline">
          ← Students &amp; guardians
        </Link>
        {blocked ? (
          <p role="alert" className="mt-4 rounded-lg bg-warn-bg p-4 text-sm text-warn">
            {blocked}
          </p>
        ) : modules.isLoading ? (
          <p className="mt-4 text-sm text-muted">Loading…</p>
        ) : (
          <StudentCard key={params.id} id={params.id} onClose={() => router.push("/students")} />
        )}
      </main>
    </div>
  );
}
