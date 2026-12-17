import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import configuration from './config/configuration';
import { validateEnv } from './config/env.validation';
import { PrismaModule } from './prisma/prisma.module';
import { TenancyModule } from './core/tenancy/tenancy.module';
import { AuditModule } from './core/audit/audit.module';
import { AuthModule } from './core/auth/auth.module';
import { ModulesModule } from './core/modules/modules.module';
import { HealthModule } from './modules/health/health.module';
import { UsersModule } from './modules/users/users.module';
import { AuditViewerModule } from './modules/audit/audit-viewer.module';
import { PlatformModule } from './modules/platform/platform.module';
import { AcademicModule } from './modules/academic/academic.module';
import { StaffModule } from './modules/staff/staff.module';
import { TeachingModule } from './modules/teaching/teaching.module';
import { AssessmentModule } from './modules/assessment/assessment.module';
import { StudentModule } from './modules/students/student.module';
import { EnrollmentModule } from './modules/enrollment/enrollment.module';
import { ResultsModule } from './modules/results/results.module';
import { DashboardModule } from './modules/dashboard/dashboard.module';
import { AttendanceModule } from './modules/attendance/attendance.module';
import { FinanceModule } from './modules/finance/finance.module';
import { TimetableModule } from './modules/timetable/timetable.module';
import { LeaveModule } from './modules/leave/leave.module';
import { CalendarModule } from './modules/calendar/calendar.module';
import { StaffAttendanceModule } from './modules/staffattendance/staff-attendance.module';
import { SyllabusModule } from './modules/syllabus/syllabus.module';
import { BudgetModule } from './modules/budget/budget.module';
import { PayrollModule } from './modules/payroll/payroll.module';
import { MessagingModule } from './modules/messaging/messaging.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { HomeworkModule } from './modules/homework/homework.module';
import { ClubsModule } from './modules/clubs/clubs.module';
import { DisciplineModule } from './modules/discipline/discipline.module';
import { MobileMoneyModule } from './modules/mobilemoney/mobile-money.module';
import { SecurityModule } from './core/security/data-keys.service';
import { InventoryModule } from './modules/inventory/inventory.module';
import { AnalyticsModule } from './modules/analytics/analytics.module';
import { PortalModule } from './modules/portal/portal.module';

@Module({
  imports: [
    // Global config from .env, validated at startup
    ConfigModule.forRoot({
      isGlobal: true,
      load: [configuration],
      validate: validateEnv,
    }),
    SecurityModule,

    // Core infrastructure
    PrismaModule,
    TenancyModule,
    AuditModule,
    ModulesModule, // Module Registry: which modules each school has switched on
    AuthModule, // global AuthGuard: routes need a signed-in user unless @Public()

    // Feature modules
    HealthModule,
    UsersModule,
    AuditViewerModule,
    PlatformModule,

    // School core (Phase 2)
    AcademicModule,
    StaffModule,
    StudentModule,
    EnrollmentModule,
    TeachingModule,
    AssessmentModule,
    ResultsModule,
    AttendanceModule,
    FinanceModule,
    TimetableModule,
    LeaveModule,
    CalendarModule,
    StaffAttendanceModule,
    SyllabusModule,
    BudgetModule,
    PayrollModule,
    MessagingModule,
    NotificationsModule,
    HomeworkModule,
    ClubsModule,
    DisciplineModule,
    MobileMoneyModule,
    InventoryModule,
    AnalyticsModule,
    PortalModule,
    DashboardModule,
  ],
})
export class AppModule {}
