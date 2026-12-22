"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { useTier } from "@/lib/tiers";
import { useAppSelector } from "@/store/hooks";
import { useGetAuditQuery, type AuditItem } from "@/lib/api/auditApi";
import { useGetDashboardQuery, type DashboardView, type StatusCounts } from "@/lib/api/dashboardApi";
import { useGetMyTeachingQuery } from "@/lib/api/teachingApi";
import { can, PERMISSIONS } from "@/lib/auth/permissions";
import { useActiveModules } from "@/lib/modules/useModules";


/**
 * Home page after sign-in (mockup 04). For a school user: key figures,
 * assessment progress by class, the user's classes and recent activity,
 * each shown only when the module is active and the user may see it.
 * For the platform Super Admin: a short welcome and the way to the console.
 */
export default function Dashboard() {
  const user = useAppSelector((state) => state.auth.user);
  const school = user?.school ?? null;
  const modules = useActiveModules();
  const dashboard = useGetDashboardQuery(undefined, { skip: !school });
  const canAudit = can(user, PERMISSIONS.auditView);
  const activity = useGetAuditQuery({ pageSize: 6 }, { skip: !school || !canAudit });
  const teachingOn = modules.codes.has("academic") && modules.codes.has("staff");
  const mine = useGetMyTeachingQuery(undefined, { skip: !school || !teachingOn || !can(user, PERMISSIONS.academicView) });
  const uni = useTier().tier === "university";
  if (!user) return null;

  const now = new Date();
  const d = dashboard.data;

  return (
    <div className="flex flex-1 flex-col">
      <main className="mx-auto w-full max-w-6xl flex-1 px-6 py-8">
        <div className="flex flex-wrap items-end justify-between gap-3 border-b border-line pb-5">
          <div>
            <h1 className="text-[24px] leading-tight font-semibold">Dashboard</h1>
            <p className="mt-1 text-sm text-muted">
              {now.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long", year: "numeric" })}
              {d?.year && ` · ${d.year.name}`}
              {d?.term && ` · ${d.term.name}${d.term.current ? "" : " (ended)"}`}
            </p>
          </div>
          {school && <QuickActions />}
        </div>

        {!school && (
          <section className="mt-6 rounded-xl border border-line bg-white p-5">
            <p>You are signed in to the YESE platform as Super Admin.</p>
            <Link href="/platform" className="mt-2 inline-block text-sm text-brand hover:underline">
              Open the platform console (schools and modules)
            </Link>
          </section>
        )}

        {school && can(user, PERMISSIONS.portalView) && (
          <section className="mt-6 rounded-xl border border-line bg-white p-5">
            <h2 className="text-base font-semibold">Your children</h2>
            <p className="mt-1 text-sm text-muted">Results, report cards, attendance and fees.</p>
            <Link
              href="/my-children"
              className="mt-3 inline-flex h-9 items-center rounded-md bg-brand px-4 text-sm font-semibold text-white hover:bg-brand-dark"
            >
              Open My children
            </Link>
          </section>
        )}

        {school && dashboard.isLoading && <p className="mt-6 text-sm text-muted">Loading the figures…</p>}
        {school && d && (
          <>
            <Tiles d={d} />
            <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
              <div className="min-w-0 space-y-4">
                {d.assessments && d.term && <Progress d={d} />}
                {!d.year && can(user, PERMISSIONS.academicView) && (
                  <p className="rounded-xl border border-line bg-white p-5 text-sm text-muted">
                    No current academic year yet.{" "}
                    <Link href="/academic" className="text-brand hover:underline">
                      Set one up in Academic structure
                    </Link>
                    .
                  </p>
                )}
                {canAudit && (
                  <Panel title="Recent activity" link={{ href: "/audit", label: "Audit log" }} padded={false}>
                    {activity.data && activity.data.items.length === 0 ? (
                      <p className="px-5 py-3 text-sm text-muted">Nothing yet.</p>
                    ) : (
                      <table className="w-full text-left text-sm">
                        <thead>
                          <tr className="border-b border-line text-xs text-muted">
                            <th scope="col" className="w-40 px-5 py-2.5 font-semibold">
                              When
                            </th>
                            <th scope="col" className="px-3 py-2.5 font-semibold">
                              What
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {(activity.data?.items ?? []).map((item) => (
                            <tr key={item.id} className="border-b border-line last:border-0">
                              <td className="px-5 py-2.5 whitespace-nowrap text-muted">{when(item.createdAt)}</td>
                              <td className="px-3 py-2.5">{describe(item)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </Panel>
                )}
              </div>
              <div className="space-y-4">
                <Attention d={d} />
                {mine.data?.staff && (
                  <Panel title={uni ? "My courses" : "My classes"}>
                    {mine.data.classes.length === 0 ? (
                      <p className="py-2 text-sm text-muted">No {uni ? "course" : "class"} assigned this year.</p>
                    ) : (
                      <ul className="divide-y divide-line text-sm">
                        {mine.data.classes.map((c) => (
                          <li key={`${c.sectionId}-${c.subjectId}`} className="py-2">
                            <span className="font-medium">{c.name}</span>
                            <span className="block text-[13px] text-muted">{c.label}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </Panel>
                )}
              </div>
            </div>
          </>
        )}

        <p className="mt-8 text-xs text-muted">Signed in as {user.email}</p>
      </main>
    </div>
  );
}

/** A white panel with a header bar (title, optional link) above its body. */
function Panel(props: { title: string; link?: { href: string; label: string }; children: ReactNode; padded?: boolean }) {
  return (
    <section className="overflow-hidden rounded-xl border border-line bg-white">
      <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-3.5">
        <h2 className="text-[15px] font-semibold">{props.title}</h2>
        {props.link && (
          <Link href={props.link.href} className="text-sm text-brand hover:underline">
            {props.link.label}
          </Link>
        )}
      </div>
      <div className={props.padded === false ? "" : "px-5 py-3"}>{props.children}</div>
    </section>
  );
}

/**
 * What is waiting for someone, worked out from the dashboard figures:
 * marks to validate, open sheets, students without a class, results ready
 * to publish. Nothing is shown that the user may not see.
 */
function Attention({ d }: { d: DashboardView }) {
  const { tier, words } = useTier();
  const uni = tier === "university";
  const items: { title: string; note: string; href: string }[] = [];
  const a = d.assessments;
  if (a && a.scope === "school" && d.term) {
    if (a.overall.submitted > 0)
      items.push({
        title: `${a.overall.submitted} mark sheet${a.overall.submitted === 1 ? "" : "s"} to validate`,
        note: `${d.term.name} · submitted by ${uni ? "lecturers" : "teachers"}`,
        href: "/assessment",
      });
    if (a.overall.open > 0)
      items.push({
        title: `${a.overall.open} mark sheet${a.overall.open === 1 ? "" : "s"} still open`,
        note: `${d.term.name} · not submitted yet`,
        href: "/assessment",
      });
    const ready = a.byClass.filter((c) => c.total > 0 && c.locked === c.total).length;
    if (d.results && ready > 0 && d.results.published < d.results.sections)
      items.push({
        title: `${ready} ${(ready === 1 ? words.group : words.groups).toLowerCase()} ready to publish`,
        note: `${d.results.published} of ${d.results.sections} published`,
        href: "/results",
      });
  }
  if (a && a.scope === "mine" && a.overall.open > 0)
    items.push({ title: `${a.overall.open} of your mark sheets open`, note: "Fill them in and submit", href: "/assessment" });
  if (d.students && d.students.withoutClass > 0)
    items.push({
      title: `${d.students.withoutClass} ${words.learners.toLowerCase()} without a ${words.group.toLowerCase()}`,
      note: "Enrol them for this year",
      href: "/enrollment",
    });
  return (
    <Panel title="Needs your attention">
      {items.length === 0 ? (
        <p className="py-2 text-sm text-muted">Nothing is waiting.</p>
      ) : (
        <ul className="divide-y divide-line">
          {items.map((i) => (
            <li key={i.title}>
              <Link href={i.href} className="block py-2.5 hover:text-brand">
                <span className="block text-sm font-medium">{i.title}</span>
                <span className="block text-[13px] text-muted">{i.note}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

/** Buttons for the most common jobs, only those the user can do. */
function QuickActions() {
  const user = useAppSelector((state) => state.auth.user);
  const modules = useActiveModules();
  const links: { href: string; label: string; show: boolean }[] = [
    { href: "/enrollment", label: "Enroll students", show: modules.codes.has("enrollment") && can(user, PERMISSIONS.enroll) },
    { href: "/assessment", label: "Marks", show: modules.codes.has("assessment") && can(user, PERMISSIONS.marksEnter) },
    { href: "/results", label: "Results", show: modules.codes.has("results") && can(user, PERMISSIONS.resultsCompute) },
  ];
  return (
    <div className="flex flex-wrap gap-2">
      {links
        .filter((l) => l.show)
        .map((l) => (
          <Link
            key={l.href}
            href={l.href}
            className="inline-flex h-9 items-center rounded-md border border-line bg-white px-3.5 text-sm font-medium hover:border-ink/30 hover:bg-ground"
          >
            {l.label}
          </Link>
        ))}
    </div>
  );
}

function Tile(props: { label: string; value: string; note?: string; href?: string }) {
  const body = (
    <>
      <p className="text-[13px] text-muted">{props.label}</p>
      <p className="mt-1 text-[26px] leading-none font-semibold tabular-nums">{props.value}</p>
      {props.note && <p className="mt-1.5 text-xs text-muted">{props.note}</p>}
    </>
  );
  const box = "block bg-white px-5 py-4";
  return props.href ? (
    <Link href={props.href} className={`${box} hover:bg-ground`}>
      {body}
    </Link>
  ) : (
    <div className={box}>{body}</div>
  );
}

function Tiles({ d }: { d: DashboardView }) {
  const { tier, words } = useTier();
  const uni = tier === "university";
  const tiles = [];
  if (d.students) {
    tiles.push(
      <Tile
        key="students"
        label={`${words.learners} enrolled`}
        value={String(d.students.enrolled)}
        note={`${d.students.girls} girls, ${d.students.boys} boys${
          d.students.withoutClass ? ` · ${d.students.withoutClass} without a ${words.group.toLowerCase()}` : ""
        }`}
        href="/enrollment"
      />,
    );
  }
  if (d.staff) {
    tiles.push(<Tile key="staff" label="Staff" value={String(d.staff.active)} note={`${d.staff.teaching} teaching`} href="/staff" />);
  }
  if (d.teaching) {
    tiles.push(
      <Tile
        key="teaching"
        label={uni ? "Courses with a lecturer" : "Subjects with a teacher"}
        value={`${d.teaching.assigned} / ${d.teaching.places}`}
        note={uni ? "group × course places this year" : "section × subject places this year"}
        href="/academic"
      />,
    );
  }
  if (d.assessments && d.term) {
    const o = d.assessments.overall;
    tiles.push(
      <Tile
        key="assessments"
        label={d.assessments.scope === "mine" ? `My assessments, ${d.term.name}` : `Assessments locked, ${d.term.name}`}
        value={d.assessments.scope === "mine" ? String(o.total) : `${o.locked} / ${o.total}`}
        note={d.assessments.scope === "mine" ? `${o.open} open, ${o.submitted} submitted` : `${o.submitted} waiting for validation`}
        href="/assessment"
      />,
    );
  }
  if (d.results && d.term) {
    tiles.push(
      <Tile
        key="results"
        label={`Results published, ${d.term.name}`}
        value={`${d.results.published} / ${d.results.sections}`}
        note={uni ? "groups" : "classes"}
        href="/results"
      />,
    );
  }
  if (tiles.length === 0) return null;
  // One strip of figures, divided by thin lines, rather than a box per figure.
  return (
    <div className="mt-6 grid gap-px overflow-hidden rounded-xl border border-line bg-line sm:grid-cols-2 lg:grid-cols-[repeat(auto-fit,minmax(11rem,1fr))]">
      {tiles}
    </div>
  );
}

const SEGMENTS: { key: keyof Omit<StatusCounts, "total">; label: string; className: string }[] = [
  { key: "locked", label: "Locked", className: "bg-brand" },
  { key: "validated", label: "Validated", className: "bg-brand/60" },
  { key: "submitted", label: "Submitted", className: "bg-brand/30" },
  { key: "open", label: "Open", className: "bg-line" },
];

/** One bar per class: how far its assessments of the term have gone. */
function Progress({ d }: { d: DashboardView }) {
  const a = d.assessments!;
  const { words } = useTier();
  return (
    <Panel
      title={`${a.scope === "mine" ? "My marks" : "Marks"} of ${d.term!.name}, by ${words.group.toLowerCase()}`}
      link={{ href: "/assessment", label: "Assessments & marks" }}
      padded={false}
    >
      {a.byClass.length === 0 ? (
        <p className="px-5 py-3 text-sm text-muted">No assessment created for this {words.period.toLowerCase()} yet.</p>
      ) : (
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-line text-xs text-muted">
              <th scope="col" className="px-5 py-2.5 font-semibold">
                {words.group}
              </th>
              <th scope="col" className="px-3 py-2.5 font-semibold">
                Progress
              </th>
              <th scope="col" className="px-3 py-2.5 text-right font-semibold">
                Locked
              </th>
              <th scope="col" className="px-5 py-2.5 font-semibold">
                Status
              </th>
            </tr>
          </thead>
          <tbody>
            {a.byClass.map((c) => (
              <tr key={c.classId} className="border-b border-line last:border-0">
                <th scope="row" className="px-5 py-3 font-medium">
                  {c.name}
                </th>
                <td className="w-[34%] px-3 py-3">
                  <div
                    className="flex h-1.5 overflow-hidden rounded-full bg-ground"
                    role="img"
                    aria-label={`${c.locked} locked, ${c.validated} validated, ${c.submitted} submitted, ${c.open} open`}
                  >
                    {SEGMENTS.map((s) =>
                      c[s.key] ? <div key={s.key} className={s.className} style={{ width: `${(c[s.key] / c.total) * 100}%` }} /> : null,
                    )}
                  </div>
                </td>
                <td className="px-3 py-3 text-right font-mono whitespace-nowrap">
                  {c.locked} / {c.total}
                </td>
                <td className="px-5 py-3">
                  <span className={`rounded px-1.5 py-0.5 text-xs font-medium whitespace-nowrap ${stateOf(c).tone}`}>{stateOf(c).text}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <ul className="flex flex-wrap gap-4 border-t border-line px-5 py-2.5 text-xs text-muted">
        {SEGMENTS.map((s) => (
          <li key={s.key} className="flex items-center gap-1.5">
            <span className={`inline-block h-2 w-2 rounded-sm ${s.className}`} /> {s.label}
          </li>
        ))}
      </ul>
    </Panel>
  );
}

/** Where a class's marks stand, in a word. */
function stateOf(c: StatusCounts): { text: string; tone: string } {
  if (c.total > 0 && c.locked === c.total) return { text: "Ready to publish", tone: "bg-ok-bg text-ok" };
  if (c.submitted > 0) return { text: "To validate", tone: "bg-brand-tint text-brand" };
  if (c.open > 0) return { text: "Marks open", tone: "bg-warn-bg text-warn" };
  return { text: "In progress", tone: "bg-ground text-muted" };
}

/** "Today 16:40", "Yesterday 09:12", else the date. */
function when(iso: string): string {
  const t = new Date(iso);
  const now = new Date();
  const time = t.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  const days = Math.round((new Date(now.toDateString()).getTime() - new Date(t.toDateString()).getTime()) / 86_400_000);
  if (days === 0) return `Today ${time}`;
  if (days === 1) return `Yesterday ${time}`;
  return t.toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

/** A readable line for the most common audit entries; the action code otherwise. */
function describe(item: AuditItem): string {
  const who = item.actor?.name ?? "Someone";
  const d = (item.detail ?? {}) as Record<string, string | number | null | undefined>;
  const what = `${d.subject ?? ""} ${d.name ? `(${d.name})` : ""}`.trim();
  switch (item.action) {
    case "assessment.created":
      return `${who} created ${what} for ${d.section}.`;
    case "assessment.marks.saved":
      return `${who} entered ${d.changed} mark${d.changed === 1 ? "" : "s"}: ${what}, ${d.section}.`;
    case "assessment.submitted":
      return `${who} submitted ${what} marks for ${d.section}.`;
    case "assessment.validated":
      return `${who} validated ${what} marks for ${d.section}.`;
    case "assessment.locked":
      return `${who} locked ${what} marks for ${d.section}.`;
    case "assessment.reopened":
      return `${who} sent ${what} for ${d.section} back to the teacher.`;
    case "assessment.mark.overridden":
      return `${who} changed a locked mark of ${d.student ?? "a student"} (${d.subject}, ${d.section}).`;
    case "enrollment.created":
      return `${who} enrolled ${d.student} in ${d.section}.`;
    case "enrollment.transferred":
      return `${who} moved ${d.student} from ${d.from} to ${d.to}.`;
    case "enrollment.withdrawn":
      return `${who} withdrew ${d.student} from ${d.section}.`;
    case "student.created":
      return `${who} added the student ${d.name}.`;
    case "results.published":
    case "results.republished":
      return `${who} published the results of ${d.section} (${d.term}).`;
    case "results.unpublished":
      return `${who} withdrew the results of ${d.section} (${d.term}).`;
    default:
      return `${who}: ${item.action.replace(/[._]/g, " ")}`;
  }
}
