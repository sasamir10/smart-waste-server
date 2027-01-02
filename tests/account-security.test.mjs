import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import { APIError, betterAuth } from "better-auth";
import { mongodbAdapter } from "@better-auth/mongo-adapter";
import { ObjectId } from "mongodb";
import { app } from "../dist/app.js";
import {
  changeAccountPassword,
  getAccountSecurity,
  setAccountPassword,
} from "../dist/services/account-security.service.js";

test("account security HTTP routes reject unauthenticated callers", async (t) => {
  const server = app.listen(0);
  await once(server, "listening");
  t.after(() => server.close());
  const baseUrl = `http://127.0.0.1:${server.address().port}/api`;

  for (const [method, path, body] of [
    ["GET", "/v1/me/profile/security", undefined],
    ["POST", "/v1/me/profile/set-password", { newPassword: "Password123" }],
    [
      "POST",
      "/v1/me/profile/change-password",
      { currentPassword: "OldPassword1", newPassword: "NewPassword2" },
    ],
  ]) {
    const res = await globalThis.fetch(`${baseUrl}${path}`, {
      method,
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    assert.equal(res.status, 401);
  }
});

test("Google-only verified user can inspect security, set password once, and change password safely", async () => {
  const userId = "6b360a3cfb47b9548dd18410";
  const headers = new globalThis.Headers({ cookie: "better-auth.session_token=mock" });
  const accounts = [{ providerId: "google" }];
  let setCalls = 0;
  let changeCalls = 0;

  const mockAuthApi = {
    async getSession() {
      return { user: { id: userId, emailVerified: true } };
    },
    async listUserAccounts() {
      return [...accounts];
    },
    async setPassword({ body }) {
      setCalls += 1;
      if (accounts.some((a) => a.providerId === "credential")) {
        throw new APIError("BAD_REQUEST", { code: "PASSWORD_ALREADY_SET" });
      }
      assert.equal(body.newPassword, "EcoLoopAdmin1");
      accounts.push({ providerId: "credential" });
      return { status: true };
    },
    async changePassword({ body }) {
      changeCalls += 1;
      assert.equal(body.revokeOtherSessions, false);
      if (body.currentPassword !== "EcoLoopAdmin1") {
        throw new APIError("BAD_REQUEST", { code: "INVALID_PASSWORD" });
      }
      return { token: null, user: { id: userId } };
    },
  };

  // 1. OAuth-only state
  const before = await getAccountSecurity(userId, headers, mockAuthApi);
  assert.deepEqual(before, { hasPassword: false, hasGoogle: true });

  // 2. Rejects arbitrary userId / email / role fields and weak passwords
  await assert.rejects(
    setAccountPassword(
      userId,
      headers,
      { newPassword: "EcoLoopAdmin1", userId: "other-user", role: "ADMIN" },
      mockAuthApi,
    ),
    (err) => err.status === 422 && err.code === "VALIDATION_ERROR",
  );
  await assert.rejects(
    setAccountPassword(userId, headers, { newPassword: "short" }, mockAuthApi),
    (err) => err.status === 422 && err.code === "VALIDATION_ERROR",
  );
  assert.equal(setCalls, 0);

  // 3. Sets password for existing Google account without unlinking Google
  const setResult = await setAccountPassword(
    userId,
    headers,
    { newPassword: "EcoLoopAdmin1" },
    mockAuthApi,
  );
  assert.deepEqual(setResult, { hasPassword: true });
  assert.equal(setCalls, 1);

  const after = await getAccountSecurity(userId, headers, mockAuthApi);
  assert.deepEqual(after, { hasPassword: true, hasGoogle: true });

  // 4. Rejects second setPassword attempt when credential already exists
  await assert.rejects(
    setAccountPassword(
      userId,
      headers,
      { newPassword: "AnotherPassword1" },
      mockAuthApi,
    ),
    (err) => err.status === 409 && err.code === "PASSWORD_ALREADY_SET",
  );

  // 5. Rejects incorrect current password and accepts valid changePassword
  await assert.rejects(
    changeAccountPassword(
      userId,
      headers,
      { currentPassword: "WrongPassword1", newPassword: "EcoLoopAdmin2" },
      mockAuthApi,
    ),
    (err) => err.status === 400 && err.code === "INVALID_CURRENT_PASSWORD",
  );

  const changed = await changeAccountPassword(
    userId,
    headers,
    { currentPassword: "EcoLoopAdmin1", newPassword: "EcoLoopAdmin2" },
    mockAuthApi,
  );
  assert.deepEqual(changed, { hasPassword: true });
  assert.equal(changeCalls, 2);
});

test("account security enforces session ownership and email verification", async () => {
  const headers = new globalThis.Headers();

  // Unverified email rejected
  await assert.rejects(
    setAccountPassword(
      "user-1",
      headers,
      { newPassword: "Password123" },
      {
        getSession: async () => ({
          user: { id: "user-1", emailVerified: false },
        }),
        listUserAccounts: async () => [],
        setPassword: async () => ({ status: true }),
        changePassword: async () => ({}),
      },
    ),
    (err) => err.status === 403 && err.code === "EMAIL_VERIFICATION_REQUIRED",
  );

  // Session user mismatch rejected
  await assert.rejects(
    setAccountPassword(
      "user-1",
      headers,
      { newPassword: "Password123" },
      {
        getSession: async () => ({
          user: { id: "user-2", emailVerified: true },
        }),
        listUserAccounts: async () => [],
        setPassword: async () => ({ status: true }),
        changePassword: async () => ({}),
      },
    ),
    (err) => err.status === 403 && err.code === "FORBIDDEN",
  );

  // Missing session rejected
  await assert.rejects(
    getAccountSecurity("user-1", headers, {
      getSession: async () => null,
      listUserAccounts: async () => [],
      setPassword: async () => ({ status: true }),
      changePassword: async () => ({}),
    }),
    (err) => err.status === 401 && err.code === "AUTHENTICATION_REQUIRED",
  );
});

test("real Better Auth instance links credential account and authenticates existing Google user via email/password", async () => {
  const uid = new ObjectId();
  const userDoc = {
    _id: uid,
    email: "admin@gmail.com",
    emailVerified: true,
    name: "EcoLoop Admin",
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  const accDocs = [
    {
      _id: new ObjectId(),
      userId: uid,
      providerId: "google",
      accountId: "google-sub-123",
    },
  ];
  const sessionDocs = [];

  const fakeCol = (name) => ({
    findOne: async (q) => {
      if (name === "user") return userDoc;
      if (name === "account") {
        return (
          accDocs.find((a) => !q?.providerId || a.providerId === q.providerId) ??
          null
        );
      }
      return null;
    },
    find: () => {
      const cursor = {
        skip: () => cursor,
        limit: () => cursor,
        sort: () => cursor,
        project: () => cursor,
        toArray: async () =>
          name === "user"
            ? [userDoc]
            : name === "account"
              ? accDocs
              : sessionDocs,
      };
      return cursor;
    },
    insertOne: async (doc) => {
      const d = { _id: new ObjectId(), ...doc };
      if (name === "account") accDocs.push(d);
      if (name === "session") sessionDocs.push(d);
      return { insertedId: d._id };
    },
    aggregate: () => ({
      toArray: async () =>
        name === "user"
          ? [{ ...userDoc, account: accDocs }]
          : name === "account"
            ? accDocs
            : sessionDocs,
    }),
  });

  const auth = betterAuth({
    secret: "test-secret-with-at-least-thirty-two-characters",
    baseURL: "http://localhost:5000",
    database: mongodbAdapter({ collection: fakeCol }),
    emailAndPassword: { enabled: true },
  });

  const ctx = await auth.$context;
  const passwordHash = await ctx.password.hash("EcoLoopAdmin1");
  await ctx.internalAdapter.linkAccount({
    userId: uid.toHexString(),
    providerId: "credential",
    accountId: uid.toHexString(),
    password: passwordHash,
  });

  const signInRes = await auth.api.signInEmail({
    body: { email: "admin@gmail.com", password: "EcoLoopAdmin1" },
  });
  assert.equal(signInRes.user.id, uid.toHexString());
  assert.equal(signInRes.user.email, "admin@gmail.com");
  assert.equal(
    accDocs.some((a) => a.providerId === "google"),
    true,
  );
  assert.equal(
    accDocs.some(
      (a) =>
        a.providerId === "credential" && a.accountId === uid.toHexString(),
    ),
    true,
  );
});
