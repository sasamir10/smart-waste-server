import { APIError } from "better-auth";
import { getAuth } from "../auth/auth.js";
import { BusinessError } from "../errors/business-error.js";
import { parseInput } from "../validators/master-data.js";
import {
  changePasswordInput,
  setPasswordInput,
} from "../validators/profile.js";

export type AuthSecurityApi = {
  getSession: (input: { headers: Headers }) => Promise<{
    user?: { id?: string; emailVerified?: boolean } | null;
  } | null>;
  listUserAccounts: (input: {
    headers: Headers;
  }) => Promise<Array<{ providerId?: string }>>;
  setPassword: (input: {
    body: { newPassword: string };
    headers: Headers;
  }) => Promise<{ status: boolean }>;
  changePassword: (input: {
    body: {
      currentPassword: string;
      newPassword: string;
      revokeOtherSessions?: boolean;
    };
    headers: Headers;
  }) => Promise<unknown>;
};

async function requireVerifiedSession(
  identityId: string,
  headers: Headers,
  authApi: AuthSecurityApi,
) {
  const session = await authApi.getSession({ headers });
  if (!session?.user?.id) {
    throw new BusinessError(
      401,
      "AUTHENTICATION_REQUIRED",
      "An active authenticated session is required.",
    );
  }
  if (String(session.user.id) !== identityId) {
    throw new BusinessError(
      403,
      "FORBIDDEN",
      "Authenticated session does not match this account.",
    );
  }
  if (session.user.emailVerified !== true) {
    throw new BusinessError(
      403,
      "EMAIL_VERIFICATION_REQUIRED",
      "Verify your email address before setting a password.",
    );
  }
  return session;
}

function mapBetterAuthPasswordError(error: unknown): never {
  if (error instanceof APIError) {
    const code =
      (error.body as { code?: string } | undefined)?.code ?? "";
    if (code === "PASSWORD_ALREADY_SET") {
      throw new BusinessError(
        409,
        "PASSWORD_ALREADY_SET",
        "A password is already configured for this account. Use Change Password instead.",
      );
    }
    if (code === "CREDENTIAL_ACCOUNT_NOT_FOUND") {
      throw new BusinessError(
        409,
        "PASSWORD_NOT_SET",
        "No password is configured for this account yet. Use Set Password first.",
      );
    }
    if (code === "INVALID_PASSWORD") {
      throw new BusinessError(
        400,
        "INVALID_CURRENT_PASSWORD",
        "Current password is incorrect.",
      );
    }
    if (code === "PASSWORD_TOO_SHORT" || code === "PASSWORD_TOO_LONG") {
      throw new BusinessError(
        422,
        "VALIDATION_ERROR",
        "Password does not meet length requirements.",
      );
    }
    if (error.status === 401 || error.status === "UNAUTHORIZED") {
      throw new BusinessError(
        401,
        "AUTHENTICATION_REQUIRED",
        "An active authenticated session is required.",
      );
    }
  }
  throw error;
}

export async function getAccountSecurity(
  identityId: string,
  headers: Headers,
  authApi: AuthSecurityApi = getAuth().api as unknown as AuthSecurityApi,
) {
  await requireVerifiedSession(identityId, headers, authApi);
  const accounts = await authApi.listUserAccounts({ headers });
  const hasPassword = accounts.some(
    (account) => account.providerId === "credential",
  );
  const hasGoogle = accounts.some((account) => account.providerId === "google");
  return { hasPassword, hasGoogle };
}

export async function setAccountPassword(
  identityId: string,
  headers: Headers,
  rawBody: unknown,
  authApi: AuthSecurityApi = getAuth().api as unknown as AuthSecurityApi,
) {
  const input = parseInput(setPasswordInput, rawBody);
  await requireVerifiedSession(identityId, headers, authApi);
  try {
    await authApi.setPassword({
      body: { newPassword: input.newPassword },
      headers,
    });
    const accounts = await authApi.listUserAccounts({ headers });
    const hasPassword = accounts.some(
      (account) => account.providerId === "credential",
    );
    if (!hasPassword) {
      throw new BusinessError(
        500,
        "PASSWORD_SETUP_FAILED",
        "Password credential could not be verified after setup.",
      );
    }
    return { hasPassword: true };
  } catch (error) {
    mapBetterAuthPasswordError(error);
  }
}

export async function changeAccountPassword(
  identityId: string,
  headers: Headers,
  rawBody: unknown,
  authApi: AuthSecurityApi = getAuth().api as unknown as AuthSecurityApi,
) {
  const input = parseInput(changePasswordInput, rawBody);
  await requireVerifiedSession(identityId, headers, authApi);
  try {
    await authApi.changePassword({
      body: {
        currentPassword: input.currentPassword,
        newPassword: input.newPassword,
        revokeOtherSessions: false,
      },
      headers,
    });
    return { hasPassword: true };
  } catch (error) {
    mapBetterAuthPasswordError(error);
  }
}
