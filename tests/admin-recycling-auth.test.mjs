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
publicJwk.kid = "test-key-1";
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
  CollectionRequestModel,
  NotificationModel,
  RecyclingRecordModel,
  UserProfileModel,
} = await import("../dist/models/index.js");

const id = () => new mongoose.Types.ObjectId();
const decimal = (value) => mongoose.Types.Decimal128.fromString(value);

async function signTestJwt(subject) {
  return new SignJWT({})
    .setProtectedHeader({ alg: "EdDSA", kid: "test-key-1" })
    .setIssuer(authOrigin)
    .setAudience(authOrigin)
    .setSubject(subject)
    .setExpirationTime("5m")
    .sign(privateKey);
}

function postJson(url, token) {
  const parsed = new URL(url);
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      {
        hostname: parsed.hostname,
        port: parsed.port,
        path: parsed.pathname + parsed.search,
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
      },
      (res) => {
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => {
          body += chunk;
        });
        res.on("end", () => {
          resolve({ status: res.statusCode, body: JSON.parse(body) });
        });
      },
    );
    req.on("error", reject);
    req.write("{}");
    req.end();
  });
}

test("POST /api/v1/admin/requests/:id/recycling/complete enforces auth, ADMIN role, and recycling validation", async (t) => {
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

  const requestId = id();
  const categoryId = id();
  const customerId = id();
  const operatorId = id();
  const endpoint = `http://127.0.0.1:${address.port}/api/v1/admin/requests/${requestId}/recycling/complete`;

  const profiles = new Map([
    ["customer-sub", { _id: customerId, role: "CUSTOMER", isActive: true }],
    ["operator-sub", { _id: operatorId, role: "OPERATOR", isActive: true }],
    ["admin-sub", { _id: id(), role: "ADMIN", isActive: true }],
  ]);

  t.mock.method(UserProfileModel, "findOne", (filter) => ({
    select() {
      return this;
    },
    lean: async () => profiles.get(filter.identityId) ?? null,
  }));

  // 1. Unauthenticated request -> 401
  const unauth = await postJson(endpoint);
  assert.equal(unauth.status, 401);
  assert.equal(unauth.body.error.code, "AUTHENTICATION_REQUIRED");

  // 2. CUSTOMER request -> 403 FORBIDDEN
  const customerRes = await postJson(endpoint, await signTestJwt("customer-sub"));
  assert.equal(customerRes.status, 403);
  assert.equal(customerRes.body.error.code, "FORBIDDEN");

  // 3. OPERATOR request -> 403 FORBIDDEN
  const operatorRes = await postJson(endpoint, await signTestJwt("operator-sub"));
  assert.equal(operatorRes.status, 403);
  assert.equal(operatorRes.body.error.code, "FORBIDDEN");

  const adminToken = await signTestJwt("admin-sub");

  let currentRequest = {
    _id: requestId,
    __v: 1,
    customerId,
    operatorId,
    requestStatus: "AWAITING_PAYMENT",
    paymentStatus: "UNPAID",
    categories: [{ categoryId, actualKg: decimal("1.000") }],
    statusHistory: [],
  };
  let currentRecords = [];

  t.mock.method(mongoose, "startSession", async () => ({
    withTransaction: async (operation) => operation(),
    endSession: async () => {},
  }));
  t.mock.method(CollectionRequestModel, "findById", () => ({
    session() {
      return this;
    },
    lean: async () => currentRequest,
  }));
  t.mock.method(RecyclingRecordModel, "find", () => ({
    session() {
      return this;
    },
    lean: async () => currentRecords,
  }));
  t.mock.method(CollectionRequestModel, "findOneAndUpdate", (_f, update) => ({
    lean: async () => ({
      ...currentRequest,
      _id: String(requestId),
      customerId: String(customerId),
      ...update.$set,
    }),
  }));
  t.mock.method(NotificationModel, "updateOne", async () => ({
    acknowledged: true,
  }));
  t.mock.method(NotificationModel, "findOne", () => ({
    lean: async () => null,
  }));

  // 4. ADMIN with invalid request state (not PAID) -> 409 RECYCLING_STATE_CONFLICT
  const unpaidRes = await postJson(endpoint, adminToken);
  assert.equal(unpaidRes.status, 409, JSON.stringify(unpaidRes.body));
  assert.equal(unpaidRes.body.error.code, "RECYCLING_STATE_CONFLICT");

  // 5. ADMIN with PAID request but incomplete (PENDING) recycling record -> 409 RECYCLING_STATE_CONFLICT
  currentRequest = {
    ...currentRequest,
    requestStatus: "PAID",
    paymentStatus: "PAID",
  };
  currentRecords = [
    {
      _id: id(),
      requestId,
      categoryId,
      actualKg: decimal("1.000"),
      recyclableKg: decimal("0.800"),
      nonRecyclableKg: decimal("0.200"),
      status: "PENDING",
    },
  ];
  const incompleteRes = await postJson(endpoint, adminToken);
  assert.equal(incompleteRes.status, 409, JSON.stringify(incompleteRes.body));
  assert.equal(incompleteRes.body.error.code, "RECYCLING_STATE_CONFLICT");

  // 6. ADMIN with eligible PAID request and PROCESSED recycling record -> 200 COMPLETED
  currentRecords = [
    { ...currentRecords[0], status: "PROCESSED", processedAt: new Date() },
  ];
  const okRes = await postJson(endpoint, adminToken);
  assert.equal(okRes.status, 200, JSON.stringify(okRes.body));
  assert.equal(okRes.body.data.requestStatus, "COMPLETED");
});
