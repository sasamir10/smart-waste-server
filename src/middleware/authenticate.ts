import {
  createRemoteJWKSet,
  errors as joseErrors,
  jwtVerify,
  type JWTVerifyGetKey,
} from "jose";
import type { NextFunction, Request, Response } from "express";
import { env } from "../config/env.js";
import { BusinessError } from "../errors/business-error.js";
import { UserProfileModel, type Role } from "../models/index.js";

export type AuthenticatedProfile = {
  id: string;
  role: Role;
  phone?: string | null;
  isActive: boolean;
};

export type RequestIdentity = {
  identityId: string;
  name: string | null;
  email: string | null;
  profile: AuthenticatedProfile | null;
};

declare module "express-serve-static-core" {
  interface Request {
    identity?: RequestIdentity;
  }
}

let remoteJwks: JWTVerifyGetKey | undefined;

function getRemoteJwks() {
  if (remoteJwks) return remoteJwks;
  if (!env.BETTER_AUTH_URL) {
    throw new BusinessError(
      503,
      "AUTH_UNAVAILABLE",
      "Authentication is not configured.",
    );
  }
  remoteJwks = createRemoteJWKSet(
    new URL("/api/auth/jwks", new URL(env.BETTER_AUTH_URL)),
  );
  return remoteJwks;
}

function getAuthOrigin() {
  if (!env.BETTER_AUTH_URL) {
    throw new BusinessError(
      503,
      "AUTH_UNAVAILABLE",
      "Authentication is not configured.",
    );
  }
  return new URL(env.BETTER_AUTH_URL).origin;
}

function unauthorized(): BusinessError {
  return new BusinessError(
    401,
    "AUTHENTICATION_REQUIRED",
    "A valid Bearer token is required.",
  );
}

export async function resolveProfileForIdentity(
  identityId: string,
): Promise<AuthenticatedProfile | null> {
  const profile = await UserProfileModel.findOne({ identityId })
    .select("_id role phone isActive")
    .lean();

  if (profile && !profile.isActive) {
    throw new BusinessError(
      403,
      "ACCOUNT_INACTIVE",
      "This account is inactive.",
    );
  }

  return profile
    ? {
        id: String(profile._id),
        role: profile.role,
        phone: profile.phone,
        isActive: profile.isActive,
      }
    : null;
}

export async function authenticateIdentity(
  request: Request,
  _response: Response,
  next: NextFunction,
) {
  const authorization = request.get("authorization");
  const match = authorization?.match(/^Bearer ([^\s]+)$/i);
  if (!match) {
    next(unauthorized());
    return;
  }

  let identityId: string;
  let name: string | null;
  let email: string | null;
  try {
    const { payload } = await jwtVerify(match[1], getRemoteJwks(), {
      issuer: getAuthOrigin(),
      audience: getAuthOrigin(),
      algorithms: ["EdDSA"],
    });
    if (typeof payload.sub !== "string" || payload.sub.length === 0) {
      next(unauthorized());
      return;
    }
    identityId = payload.sub;
    name = typeof payload.name === "string" ? payload.name : null;
    email = typeof payload.email === "string" ? payload.email : null;
  } catch (error) {
    if (error instanceof joseErrors.JWKSTimeout) {
      next(
        new BusinessError(
          503,
          "AUTH_UNAVAILABLE",
          "Authentication verification timed out.",
        ),
      );
      return;
    }
    if (error instanceof joseErrors.JOSEError) {
      next(unauthorized());
      return;
    }
    next(
      new BusinessError(
        503,
        "AUTH_UNAVAILABLE",
        "Authentication could not be verified.",
      ),
    );
    return;
  }

  const profile = await resolveProfileForIdentity(identityId);

  request.identity = {
    identityId,
    name,
    email,
    profile,
  };
  next();
}

export function requireProfile(
  request: Request,
  _response: Response,
  next: NextFunction,
) {
  if (!request.identity?.profile) {
    next(
      new BusinessError(
        403,
        "PROFILE_SETUP_REQUIRED",
        "Complete your customer profile before using this service.",
      ),
    );
    return;
  }
  next();
}

export function requireRole(...roles: readonly Role[]) {
  return (request: Request, _response: Response, next: NextFunction) => {
    if (!request.identity?.profile) {
      next(
        new BusinessError(
          403,
          "PROFILE_SETUP_REQUIRED",
          "Complete your customer profile before using this service.",
        ),
      );
      return;
    }
    if (!roles.includes(request.identity.profile.role)) {
      next(
        new BusinessError(
          403,
          "FORBIDDEN",
          "You are not allowed to perform this operation.",
        ),
      );
      return;
    }
    next();
  };
}
