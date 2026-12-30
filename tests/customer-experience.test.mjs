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
publicJwk.kid = "cust-exp-key";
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
  PaymentModel,
  RecyclingRecordModel,
  UserProfileModel,
} = await import("../dist/models/index.js");

const id = () => new mongoose.Types.ObjectId();
const decimal = (value) => mongoose.Types.Decimal128.fromString(value);

async function signTestJwt(subject) {
  return new SignJWT({})
    .setProtectedHeader({ alg: "EdDSA", kid: "cust-exp-key" })
    .setIssuer(authOrigin)
    .setAudience(authOrigin)
    .setSubject(subject)
    .setExpirationTime("5m")
    .sign(privateKey);
}

function getJson(url, token) {
  const parsed = new URL(url);
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      {
        hostname: parsed.hostname,
        port: parsed.port,
        path: parsed.pathname + parsed.search,
        method: "GET",
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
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
    req.end();
  });
}

test("Customer request detail enforces ownership for recycling summary and payment history returns request metadata and method", async (t) => {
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

  const custA = id();
  const custB = id();
  const reqId = id();
  const catId = id();
  const centerId = id();

  const profiles = new Map([
    ["cust-a", { _id: custA, role: "CUSTOMER", phone: "+8801711111111", isActive: true }],
    ["cust-b", { _id: custB, role: "CUSTOMER", phone: "+8801722222222", isActive: true }],
  ]);

  t.mock.method(UserProfileModel, "findOne", (filter) => ({
    select() {
      return this;
    },
    lean: async () => profiles.get(filter.identityId) ?? null,
  }));

  t.mock.method(CollectionRequestModel, "findOne", (filter) => ({
    lean: async () =>
      String(filter._id) === String(reqId) &&
      String(filter.customerId) === String(custA)
        ? {
            _id: reqId,
            __v: 1,
            requestNumber: "REQ-2026-0099",
            customerId: custA,
            requestStatus: "COMPLETED",
            paymentStatus: "PAID",
            currency: "BDT",
            estimatedFee: decimal("100.00"),
            finalFee: decimal("120.00"),
            areaId: id(),
            categories: [
              {
                categoryId: catId,
                categoryName: "Plastic",
                unitPricePerKg: decimal("12.00"),
                estimatedKg: decimal("8.000"),
                actualKg: decimal("10.000"),
              },
            ],
            pickup: {
              address: "House 10",
              cityOrArea: "Dhanmondi",
              preferredDate: new Date("2026-12-30T00:00:00Z"),
              preferredSlot: "MORNING",
            },
            statusHistory: [],
            createdAt: new Date("2026-12-28T09:00:00Z"),
          }
        : null,
  }));

  t.mock.method(RecyclingRecordModel, "find", (filter) => ({
    sort() {
      return this;
    },
    populate() {
      return this;
    },
    lean: async () =>
      String(filter.requestId) === String(reqId)
        ? [
            {
              _id: id(),
              requestId: reqId,
              categoryId: catId,
              actualKg: decimal("10.000"),
              recyclableKg: decimal("8.000"),
              nonRecyclableKg: decimal("2.000"),
              status: "PROCESSED",
              centerId: { _id: centerId, name: "Eco Center", isActive: true },
            },
          ]
        : [],
  }));

  const populateCalls = [];
  t.mock.method(PaymentModel, "find", () => ({
    sort() {
      return this;
    },
    skip() {
      return this;
    },
    limit() {
      return this;
    },
    populate(path, select) {
      populateCalls.push({ path, select });
      return this;
    },
    lean: async () => [
      {
        _id: id(),
        transactionId: "SW-TX-100",
        amount: decimal("120.00"),
        currency: "BDT",
        status: "PAID",
        method: "VISA-DBBL",
        verifiedAt: new Date("2026-12-29T10:00:00Z"),
        createdAt: new Date("2026-12-29T09:55:00Z"),
        requestId: {
          _id: reqId,
          requestNumber: "REQ-2026-0099",
          createdAt: new Date("2026-12-28T09:00:00Z"),
        },
      },
    ],
  }));
  t.mock.method(PaymentModel, "countDocuments", async () => 1);

  const tokenA = await signTestJwt("cust-a");
  const tokenB = await signTestJwt("cust-b");

  // 1. Owning customer sees recycling summary on request detail
  const ownDetail = await getJson(`${baseUrl}/requests/${reqId}`, tokenA);
  assert.equal(ownDetail.status, 200);
  assert.equal(ownDetail.body.data.recyclingRecords.length, 1);
  assert.equal(
    ownDetail.body.data.recyclingRecords[0].centerId.name,
    "Eco Center",
  );

  // 2. Non-owning customer is rejected (404)
  const otherDetail = await getJson(`${baseUrl}/requests/${reqId}`, tokenB);
  assert.equal(otherDetail.status, 404);

  // 3. Payment history includes requestNumber, request createdAt, and payment method
  const paymentsRes = await getJson(`${baseUrl}/me/payments`, tokenA);
  assert.equal(paymentsRes.status, 200);
  assert.deepEqual(populateCalls, [
    { path: "requestId", select: "requestNumber createdAt" },
  ]);
  const entry = paymentsRes.body.data[0];
  assert.equal(entry.method, "VISA-DBBL");
  assert.equal(entry.requestId.id, String(reqId));
  assert.equal(entry.requestId.requestNumber, "REQ-2026-0099");
  assert.ok(entry.requestId.createdAt);
});
