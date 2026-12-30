import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer, request as httpRequest } from "node:http";
import process from "node:process";
import { URL } from "node:url";
import test from "node:test";
import mongoose from "mongoose";
import { exportJWK, generateKeyPair, SignJWT } from "jose";

const { publicKey, privateKey } = await generateKeyPair("EdDSA", {
  crv: "Ed25519",
});
const publicJwk = await exportJWK(publicKey);
publicJwk.alg = "EdDSA";
publicJwk.kid = "profile-test-key";
publicJwk.use = "sig";

const jwksServer = createServer((req, res) => {
  if (req.url === "/api/auth/jwks") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ keys: [publicJwk] }));
    return;
  }
  res.writeHead(404).end();
});
jwksServer.listen(0, "127.0.0.1");
await once(jwksServer, "listening");
const jwksAddress = jwksServer.address();
assert.ok(jwksAddress && typeof jwksAddress !== "string");
const authOrigin = `http://127.0.0.1:${jwksAddress.port}`;
process.env.BETTER_AUTH_URL = authOrigin;

const { app } = await import("../dist/app.js");
const {
  CollectionAreaModel,
  CollectionRequestModel,
  NotificationModel,
  UserProfileModel,
  WasteCategoryModel,
} = await import("../dist/models/index.js");

const id = () => new mongoose.Types.ObjectId();
const decimal = (value) => mongoose.Types.Decimal128.fromString(value);

async function signTestJwt(subject, name = "OAuth Customer", email = "cust@example.com") {
  return new SignJWT({ name, email })
    .setProtectedHeader({ alg: "EdDSA", kid: "profile-test-key" })
    .setIssuer(authOrigin)
    .setAudience(authOrigin)
    .setSubject(subject)
    .setExpirationTime("5m")
    .sign(privateKey);
}

function sendJson(url, method, token, body) {
  const parsed = new URL(url);
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      {
        hostname: parsed.hostname,
        port: parsed.port,
        path: parsed.pathname + parsed.search,
        method,
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
      },
      (res) => {
        let raw = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => {
          raw += chunk;
        });
        res.on("end", () => {
          resolve({ status: res.statusCode, body: JSON.parse(raw) });
        });
      },
    );
    req.on("error", reject);
    if (body !== undefined) req.write(JSON.stringify(body));
    req.end();
  });
}

test("Google OAuth and email/password customer profile phone persistence and pickup creation", async (t) => {
  t.after(
    () =>
      new Promise((resolve, reject) =>
        jwksServer.close((err) => (err ? reject(err) : resolve())),
      ),
  );

  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(
    () =>
      new Promise((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve())),
      ),
  );
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const baseUrl = `http://127.0.0.1:${address.port}/api/v1`;

  const oauthProfileId = id();
  const otherProfileId = id();
  const categoryId = id();
  const areaId = id();

  const store = new Map([
    [
      "oauth-no-phone",
      {
        _id: oauthProfileId,
        identityId: "oauth-no-phone",
        role: "CUSTOMER",
        phone: null,
        isActive: true,
      },
    ],
    [
      "other-customer",
      {
        _id: otherProfileId,
        identityId: "other-customer",
        role: "CUSTOMER",
        phone: "+8801999999999",
        isActive: true,
      },
    ],
  ]);

  t.mock.method(UserProfileModel, "findOne", (filter) => ({
    select() {
      return this;
    },
    lean: async () => store.get(filter.identityId) ?? null,
  }));

  t.mock.method(UserProfileModel, "findOneAndUpdate", (filter, update, opts) => ({
    lean: async () => {
      const existing = store.get(filter.identityId);
      if (existing) {
        if (filter.$or && existing.phone) return null;
        if (filter.role && existing.role !== filter.role) return null;
        if (update.$set?.phone) {
          existing.phone = update.$set.phone;
        }
        return { ...existing };
      }
      if (opts?.upsert && update.$setOnInsert) {
        const created = {
          _id: id(),
          ...update.$setOnInsert,
        };
        store.set(filter.identityId, created);
        return { ...created };
      }
      return null;
    },
  }));

  const oauthToken = await signTestJwt("oauth-no-phone");

  // 1. Invalid phone inputs are rejected
  for (const invalidPhone of ["", "   ", "1".repeat(33)]) {
    const res = await sendJson(`${baseUrl}/me/profile`, "POST", oauthToken, {
      phone: invalidPhone,
    });
    assert.equal(res.status, 422);
    assert.equal(res.body.error.code, "VALIDATION_ERROR");
  }

  // 2. Customers cannot change role or identityId
  for (const payload of [
    { phone: "+8801711111111", role: "ADMIN" },
    { phone: "+8801711111111", identityId: "other-customer" },
  ]) {
    const res = await sendJson(
      `${baseUrl}/me/profile`,
      "POST",
      oauthToken,
      payload,
    );
    assert.equal(res.status, 422);
    assert.equal(res.body.error.code, "VALIDATION_ERROR");
  }

  // 3. New Google OAuth Customer with missing phone persists phone via POST /me/profile
  const completeRes = await sendJson(
    `${baseUrl}/me/profile`,
    "POST",
    oauthToken,
    { phone: " +8801711111111 " },
  );
  assert.equal(completeRes.status, 201);
  assert.equal(completeRes.body.data.role, "CUSTOMER");
  assert.equal(completeRes.body.data.phone, "+8801711111111");
  assert.equal(store.get("oauth-no-phone").role, "CUSTOMER");
  assert.equal(store.get("other-customer").phone, "+8801999999999");

  // 4. Existing Customer profile with valid phone is NOT overwritten by POST /me/profile
  const duplicatePost = await sendJson(
    `${baseUrl}/me/profile`,
    "POST",
    oauthToken,
    { phone: "+8801888888888" },
  );
  assert.equal(duplicatePost.status, 409);
  assert.equal(duplicatePost.body.error.code, "PROFILE_ALREADY_EXISTS");
  assert.equal(store.get("oauth-no-phone").phone, "+8801711111111");

  // 5. Explicit PATCH /me/profile updates existing Customer phone
  const patchRes = await sendJson(
    `${baseUrl}/me/profile`,
    "PATCH",
    oauthToken,
    { phone: "+8801722222222" },
  );
  assert.equal(patchRes.status, 200);
  assert.equal(patchRes.body.data.phone, "+8801722222222");

  // 6. Customer can now create a pickup request without 422 PROFILE_INCOMPLETE
  t.mock.method(mongoose, "startSession", async () => ({
    withTransaction: async (op) => op(),
    endSession: async () => {},
  }));
  t.mock.method(WasteCategoryModel, "findOneAndUpdate", async () => ({
    _id: categoryId,
    name: "Plastic",
    pricePerKg: decimal("15.00"),
    isActive: true,
  }));
  t.mock.method(CollectionAreaModel, "findOneAndUpdate", async () => ({
    _id: areaId,
    isActive: true,
  }));
  t.mock.method(CollectionRequestModel.prototype, "save", async function () {
    return this;
  });
  t.mock.method(NotificationModel, "updateOne", async () => ({
    acknowledged: true,
  }));
  t.mock.method(NotificationModel, "findOne", () => ({
    lean: async () => null,
  }));

  const tomorrow = new Date(Date.now() + 2 * 86400000)
    .toISOString()
    .slice(0, 10);
  const pickupRes = await sendJson(`${baseUrl}/requests`, "POST", oauthToken, {
    areaId: String(areaId),
    categories: [{ categoryId: String(categoryId), estimatedKg: "2.000" }],
    pickup: {
      address: "House 12, Road 4, Dhanmondi",
      cityOrArea: "Dhanmondi",
      preferredDate: tomorrow,
      preferredSlot: "MORNING",
    },
  });
  assert.equal(pickupRes.status, 201, JSON.stringify(pickupRes.body));
  assert.equal(pickupRes.body.data.customerSnapshot.phone, "+8801722222222");
  assert.equal(pickupRes.body.data.requestStatus, "REQUESTED");

  // 7. Email/password registration without pre-existing profile still inserts CUSTOMER profile
  const emailToken = await signTestJwt(
    "email-new-user",
    "Email Customer",
    "email@example.com",
  );
  const emailRegRes = await sendJson(
    `${baseUrl}/me/profile`,
    "POST",
    emailToken,
    { phone: "+8801733333333" },
  );
  assert.equal(emailRegRes.status, 201);
  assert.equal(emailRegRes.body.data.role, "CUSTOMER");
  assert.equal(emailRegRes.body.data.phone, "+8801733333333");
});
