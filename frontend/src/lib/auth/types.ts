// Shapes returned by the backend /api/auth endpoints (see backend auth.controller.ts).

export type RoleArchetype = "admin" | "staff" | "parent" | "student";

export interface AuthUser {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  isSuperAdmin: boolean;
  mustChangePassword: boolean;
  /** null for the platform Super Admin */
  school: { id: string; slug: string; name: string } | null;
  roles: { id: string; name: string; archetype: RoleArchetype | null }[];
  /** permission codes, e.g. "student.record.view" */
  permissions: string[];
  /** second factor: required where the school asks it of finance users; withheld = permissions given back once it is on */
  mfa?: { enabled: boolean; required: boolean; withheld: string[] };
  /** set when the platform Super Admin is using this session to support the school */
  support?: { superAdminName: string; reason: string; readOnly: boolean; endsAt: string } | null;
}

/** A correct password for someone with a second factor: the code is asked next. */
export interface MfaChallenge {
  mfaRequired: true;
  mfaToken: string;
}

export interface AuthSession {
  accessToken: string;
  /** access token lifetime, in seconds */
  expiresIn: number;
  user: AuthUser;
}

export interface LoginRequest {
  email: string;
  password: string;
}

export interface ChangePasswordRequest {
  currentPassword: string;
  newPassword: string;
}
