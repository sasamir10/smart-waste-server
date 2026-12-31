import { AsyncLocalStorage } from "node:async_hooks";
import { mongodbAdapter } from "@better-auth/mongo-adapter";
import { betterAuth } from "better-auth";
import { jwt } from "better-auth/plugins";
import { env } from "../config/env.js";
import { getAuthDatabase } from "./database.js";
import { UserProfileModel } from "../models/index.js";

const skipAutoCustomerProfileStorage = new AsyncLocalStorage<boolean>();

export function runWithoutAutoCustomerProfile<T>(
  fn: () => Promise<T>,
): Promise<T> {
  return skipAutoCustomerProfileStorage.run(true, fn);
}

function createAuth() {
  if (!env.BETTER_AUTH_SECRET || !env.BETTER_AUTH_URL) {
    throw new Error(
      "BETTER_AUTH_SECRET and BETTER_AUTH_URL must be configured before authentication can start.",
    );
  }

  const authUrl = new URL(env.BETTER_AUTH_URL);
  if (authUrl.pathname !== "/" || authUrl.search || authUrl.hash) {
    throw new Error("BETTER_AUTH_URL must contain only the server origin.");
  }

  const { client, database } = getAuthDatabase();

  return betterAuth({
    baseURL: authUrl.origin,
    secret: env.BETTER_AUTH_SECRET,
    database: mongodbAdapter(database, { client }),
    trustedOrigins: [new URL(env.CLIENT_ORIGIN).origin],
    emailAndPassword: { enabled: true },
    account: {
      updateAccountOnSignIn: true,
      accountLinking: {
        enabled: true,
        disableImplicitLinking: false,
        requireLocalEmailVerified: true,
        allowDifferentEmails: false,
        trustedProviders: env.GOOGLE_CLIENT_ID ? ["google"] : [],
      },
    },
    ...(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET
      ? {
          socialProviders: {
            google: {
              clientId: env.GOOGLE_CLIENT_ID,
              clientSecret: env.GOOGLE_CLIENT_SECRET,
            },
          },
        }
      : {}),
    databaseHooks: {
      user: {
        create: {
          after: async (user) => {
            if (skipAutoCustomerProfileStorage.getStore() === true) {
              return;
            }
            await UserProfileModel.findOneAndUpdate(
              { identityId: String(user.id) },
              {
                $setOnInsert: {
                  identityId: String(user.id),
                  role: "CUSTOMER",
                  isActive: true,
                },
              },
              { upsert: true, runValidators: true },
            );
          },
        },
      },
    },
    plugins: [
      jwt({
        jwks: {
          keyPairConfig: { alg: "EdDSA", crv: "Ed25519" },
        },
        jwt: {
          issuer: authUrl.origin,
          audience: authUrl.origin,
          // The API JWT is separate from the revocable session cookie.
          expirationTime: "5 minutes",
        },
      }),
    ],
    rateLimit: {
      enabled: env.NODE_ENV !== "test",
      window: 60,
      max: 120,
      customRules: {
        "/sign-in/email": { window: 60, max: 5 },
        "/sign-up/email": { window: 3600, max: 10 },
      },
    },
    advanced: {
      useSecureCookies: env.NODE_ENV === "production",
      ...(env.NODE_ENV === "production"
        ? {
            cookies: {
              state: {
                attributes: {
                  sameSite: "none",
                  secure: true,
                },
              },
              session_token: {
                attributes: {
                  sameSite: "none",
                  secure: true,
                },
              },
            },
          }
        : {}),
    },
  });
}

type AuthInstance = ReturnType<typeof createAuth>;
let authInstance: AuthInstance | undefined;

export function getAuth(): AuthInstance {
  authInstance ??= createAuth();
  return authInstance;
}

export function initializeAuth() {
  getAuth();
}
