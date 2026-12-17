import { useAppSelector } from "@/store/hooks";
import type { AuthUser } from "./types";

/**
 * Permission codes the frontend uses. The backend is the authority
 * (@RequirePermission on each route); the UI only hides what would fail.
 */
export const PERMISSIONS = {
  userView: "core.user.view",
  userManage: "core.user.manage",
  roleManage: "core.role.manage",
  auditView: "core.audit.view",
  academicView: "academic.structure.view",
  academicManage: "academic.structure.manage",
  teacherAssign: "academic.teacher.assign",
  timetableManage: "timetable.schedule.manage",
  leaveReview: "leave.request.review",
  leaveApprove: "leave.request.approve",
  leaveCover: "leave.cover.manage",
  leavePolicy: "leave.policy.manage",
  calendarManage: "calendar.event.manage",
  staffAttendanceRecord: "staffattendance.record.manage",
  staffAttendanceReport: "staffattendance.report.view",
  staffAttendancePolicy: "staffattendance.policy.manage",
  syllabusPlan: "syllabus.plan.manage",
  syllabusCoverage: "syllabus.coverage.manage",
  budgetPlan: "budget.plan.manage",
  budgetRecord: "budget.expense.record",
  budgetOverdraft: "budget.overdraft.approve",
  budgetView: "budget.report.view",
  inventoryItems: "inventory.item.manage",
  inventorySell: "inventory.sale.record",
  inventoryVoid: "inventory.sale.void",
  inventoryView: "inventory.report.view",
  analyticsView: "analytics.finance.view",
  payrollSetup: "payroll.setup.manage",
  payrollRun: "payroll.run.manage",
  payrollApprove: "payroll.run.approve",
  payrollView: "payroll.report.view",
  settingsManage: "core.settings.manage",
  studentSelf: "student.self.view",
  homeworkManage: "homework.assignment.manage",
  homeworkOversee: "homework.oversee",
  notifyBroadcast: "notifications.broadcast.send",
  notifyAlerts: "notifications.alerts.send",
  notifyLog: "notifications.log.view",
  staffView: "staff.record.view",
  staffEdit: "staff.record.edit",
  studentView: "student.record.view",
  studentEdit: "student.record.edit",
  healthView: "student.health.view",
  healthEdit: "student.health.edit",
  clubsView: "clubs.view",
  clubsManage: "clubs.manage",
  disciplineView: "discipline.record.view",
  disciplineLog: "discipline.incident.log",
  disciplineManage: "discipline.sanction.manage",
  enroll: "enrollment.enroll",
  withdraw: "enrollment.withdraw",
  assessmentCreate: "assessment.create",
  marksEnter: "assessment.marks.enter",
  marksValidate: "assessment.marks.validate",
  marksLock: "assessment.marks.lock",
  marksOverride: "assessment.marks.override",
  resultsCompute: "results.compute",
  resultsPublish: "results.publish",
  transcriptIssue: "results.transcript.issue",
  reportCards: "results.reportcard.generate",
  attendanceTake: "attendance.register.take",
  attendanceEditLate: "attendance.register.edit_late",
  attendanceView: "attendance.report.view",
  financeView: "finance.report.view",
  feesManage: "finance.fees.manage",
  paymentRecord: "finance.payment.record",
  paymentVoid: "finance.payment.void",
  mobileMoneyManage: "finance.mobile_money.manage",
  reductionManage: "finance.reduction.manage",
  invoiceIssue: "finance.invoice.issue",
  guardianManage: "student.guardian.manage",
  portalView: "student.portal.view",
} as const;

/** True when the user holds every listed permission. */
export function can(user: AuthUser | null | undefined, ...codes: string[]): boolean {
  if (!user) return false;
  return codes.every((code) => user.permissions.includes(code));
}

/** Same as can(), for the signed-in user. */
export function useCan(...codes: string[]): boolean {
  const user = useAppSelector((state) => state.auth.user);
  return can(user, ...codes);
}
