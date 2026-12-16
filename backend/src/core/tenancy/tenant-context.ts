import { AsyncLocalStorage } from 'node:async_hooks';

/** The school (tenant) a request belongs to. */
export interface TenantInfo {
  id: string;
  slug: string;
  name: string;
  type: 'primary' | 'secondary' | 'university';
  status: 'active' | 'suspended';
  /** why a suspended school is suspended: manual | overdue (unpaid invoice) */
  suspendedReason?: string | null;
}

export interface TenantContext {
  tenant: TenantInfo;
  /** set by AuthGuard when the request comes through a Super Admin support session (FR-PL-03) */
  support?: { supportSessionId: string; superAdminId: string };
}

/**
 * Holds the current school for the whole lifetime of a request, including
 * every async call it makes, without passing tenantId around by hand.
 * Set by TenantMiddleware; read by TenantPrismaService and controllers.
 */
const storage = new AsyncLocalStorage<TenantContext>();

/** Run `fn` with `tenant` as the current school. */
export function runWithTenant<T>(tenant: TenantInfo, fn: () => T): T {
  return storage.run({ tenant }, fn);
}

/** Current school, or undefined outside a school-scoped request. */
export function currentTenant(): TenantInfo | undefined {
  return storage.getStore()?.tenant;
}

/** Current school id, or undefined. */
export function currentTenantId(): string | undefined {
  return storage.getStore()?.tenant.id;
}

/** AuthGuard: this request is made by the platform Super Admin through a support session. */
export function markSupport(info: { supportSessionId: string; superAdminId: string }): void {
  const store = storage.getStore();
  if (store) store.support = info;
}

/** The support session behind the current request, if any (read by AuditService). */
export function currentSupport(): { supportSessionId: string; superAdminId: string } | undefined {
  return storage.getStore()?.support;
}
