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
publicJwk.kid = "op-recycling-key";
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

const { env } = await import("../dist/config/env.js");
const { app } = await import("../dist/app.js");
const {
  CollectionRequestModel,
  NotificationModel,
  RecyclingCenterModel,
  RecyclingRecordModel,
  UserProfileModel,
} = await import("../dist/models/index.js");
const { planRecyclingCompletion } = await import(
  "../dist/services/recycling-workflow.js"
);

const id = () => new mongoose.Types.ObjectId();
const decimal = (value) => mongoose.Types.Decimal128.fromString(value);

async function signTestJwt(subject) {
  return new SignJWT({})
    .setProtectedHeader({ alg: "EdDSA", kid: "op-recycling-key" })
    .setIssuer(authOrigin)
    .setAudience(authOrigin)
    .setSubject(subject)
    .setExpirationTime("5m")
    .sign(privateKey);
}

function requestJson(url, method, token, body) {
  const parsed = new URL(url);
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      {
        hostname: parsed.hostname,
        port: parsed.port,
        path: parsed.pathname + parsed.search,
        method,
        headers: {
          ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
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

function queryWrapper(fn) {
  return {
    session() {
      return this;
    },
    sort() {
      return this;
    },
    skip() {
      return this;
    },
    limit() {
      return this;
    },
    populate() {
      return this;
    },
    select() {
      return this;
    },
    lean() {
      return fn();
    },
  };
}

test("Operator recycling workflow enforces ownership, payment state, reconciliation, center activity, partial guard, and completion concurrency", async (t) => {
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

  const opA = id();
  const opB = id();
  const customerId = id();
  const adminId = id();
  const cat1 = id();
  const cat2 = id();
  const activeCenterId = id();
  const inactiveCenterId = id();
  const paidReqId = id();
  const unpaidReqId = id();

  const profiles = new Map([
    ["op-a", { _id: opA, role: "OPERATOR", isActive: true }],
    ["op-b", { _id: opB, role: "OPERATOR", isActive: true }],
    ["cust-1", { _id: customerId, role: "CUSTOMER", isActive: true }],
    ["admin-1", { _id: adminId, role: "ADMIN", isActive: true }],
  ]);

  const requests = [
    {
      _id: paidReqId,
      __v: 2,
      requestNumber: "REQ-PAID-1",
      customerId,
      operatorId: opA,
      requestStatus: "PAID",
      paymentStatus: "PAID",
      categories: [
        { categoryId: cat1, categoryName: "Plastic", actualKg: decimal("5.000") },
        { categoryId: cat2, categoryName: "Paper", actualKg: decimal("3.000") },
      ],
      statusHistory: [],
    },
    {
      _id: unpaidReqId,
      __v: 1,
      requestNumber: "REQ-UNPAID-1",
      customerId,
      operatorId: opA,
      requestStatus: "AWAITING_PAYMENT",
      paymentStatus: "UNPAID",
      categories: [
        { categoryId: cat1, categoryName: "Plastic", actualKg: decimal("2.000") },
      ],
      statusHistory: [],
    },
  ];
  const centers = [
    { _id: activeCenterId, name: "Dhaka Green Center", isActive: true },
    { _id: inactiveCenterId, name: "Closed Center", isActive: false },
  ];
  const records = [];

  t.mock.method(UserProfileModel, "findOne", (filter) =>
    queryWrapper(async () => profiles.get(filter.identityId) ?? null),
  );
  t.mock.method(mongoose, "startSession", async () => ({
    withTransaction: async (fn) => fn(),
    endSession: async () => {},
  }));
  t.mock.method(CollectionRequestModel, "findOne", (filter) =>
    queryWrapper(async () => {
      const found = requests.find(
        (r) =>
          (!filter._id || String(r._id) === String(filter._id)) &&
          (!filter.customerId || String(r.customerId) === String(filter.customerId)) &&
          (!filter.operatorId || String(r.operatorId) === String(filter.operatorId)),
      );
      return found ? { ...found } : null;
    }),
  );
  t.mock.method(CollectionRequestModel, "findById", (rid) =>
    queryWrapper(
      async () => requests.find((r) => String(r._id) === String(rid)) ?? null,
    ),
  );
  t.mock.method(CollectionRequestModel, "find", (filter) =>
    queryWrapper(async () =>
      requests.filter(
        (r) =>
          (!filter.operatorId || String(r.operatorId) === String(filter.operatorId)) &&
          (!filter.paymentStatus || r.paymentStatus === filter.paymentStatus),
      ),
    ),
  );
  t.mock.method(CollectionRequestModel, "countDocuments", async (filter) =>
    requests.filter(
      (r) =>
        (!filter.operatorId || String(r.operatorId) === String(filter.operatorId)) &&
        (!filter.paymentStatus || r.paymentStatus === filter.paymentStatus),
    ).length,
  );
  t.mock.method(CollectionRequestModel, "findOneAndUpdate", (filter, update) =>
    queryWrapper(async () => {
      const found = requests.find(
        (r) =>
          String(r._id) === String(filter._id) &&
          (filter.__v === undefined || r.__v === filter.__v) &&
          (!filter.requestStatus || r.requestStatus === filter.requestStatus),
      );
      if (!found) return null;
      Object.assign(found, update.$set);
      if (update.$inc?.__v) found.__v += update.$inc.__v;
      if (update.$push?.statusHistory?.$each) {
        found.statusHistory.push(...update.$push.statusHistory.$each);
      }
      return { ...found, _id: String(found._id), customerId: String(found.customerId) };
    }),
  );
  t.mock.method(RecyclingCenterModel, "findOneAndUpdate", (filter) =>
    queryWrapper(
      async () =>
        centers.find(
          (c) =>
            String(c._id) === String(filter._id) &&
            c.isActive === filter.isActive,
        ) ?? null,
    ),
  );
  t.mock.method(RecyclingRecordModel, "find", (filter) =>
    queryWrapper(async () => {
      if (filter.requestId?.$in) {
        const ids = filter.requestId.$in.map(String);
        return records.filter((rec) => ids.includes(String(rec.requestId)));
      }
      return records.filter(
        (rec) => String(rec.requestId) === String(filter.requestId),
      );
    }),
  );
  t.mock.method(RecyclingRecordModel, "findById", (recId) =>
    queryWrapper(
      async () => records.find((rec) => String(rec._id) === String(recId)) ?? null,
    ),
  );
  t.mock.method(RecyclingRecordModel, "findOne", (filter) =>
    queryWrapper(
      async () =>
        records.find(
          (rec) =>
            String(rec._id) === String(filter._id) &&
            String(rec.requestId) === String(filter.requestId),
        ) ?? null,
    ),
  );
  t.mock.method(RecyclingRecordModel, "create", async (docs) => {
    const doc = docs[0];
    if (
      records.some(
        (r) =>
          String(r.requestId) === String(doc.requestId) &&
          String(r.categoryId) === String(doc.categoryId),
      )
    ) {
      throw new mongoose.mongo.MongoServerError({
        message: "E11000 duplicate key",
        code: 11000,
      });
    }
    const saved = { _id: id(), ...doc };
    records.push(saved);
    return [{ toObject: () => ({ ...saved }) }];
  });
  t.mock.method(RecyclingRecordModel, "findOneAndUpdate", (filter, update) =>
    queryWrapper(async () => {
      const found = records.find(
        (rec) =>
          String(rec._id) === String(filter._id) &&
          String(rec.requestId) === String(filter.requestId) &&
          (!filter.status || rec.status === filter.status),
      );
      if (!found) return null;
      Object.assign(found, update.$set);
      return { ...found };
    }),
  );
  t.mock.method(NotificationModel, "updateOne", async () => ({
    acknowledged: true,
  }));
  t.mock.method(NotificationModel, "findOne", () =>
    queryWrapper(async () => null),
  );

  const opAToken = await signTestJwt("op-a");
  const opBToken = await signTestJwt("op-b");
  const custToken = await signTestJwt("cust-1");
  const adminToken = await signTestJwt("admin-1");

  // 1. Assigned Operator can access eligible paid requests
  const listA = await requestJson(`${baseUrl}/operator/recycling`, "GET", opAToken);
  assert.equal(listA.status, 200);
  assert.equal(listA.body.data.length, 1);
  assert.equal(listA.body.data[0].requestNumber, "REQ-PAID-1");

  // 2. Unassigned Operator receives 403
  const forbiddenOpB = await requestJson(
    `${baseUrl}/operator/requests/${paidReqId}/recycling`,
    "POST",
    opBToken,
    { categoryId: String(cat1), recyclableKg: "3.000", nonRecyclableKg: "2.000" },
  );
  assert.equal(forbiddenOpB.status, 403);

  // 3. Customer cannot perform Operator recycling mutations
  const forbiddenCust = await requestJson(
    `${baseUrl}/operator/requests/${paidReqId}/recycling`,
    "POST",
    custToken,
    { categoryId: String(cat1), recyclableKg: "3.000", nonRecyclableKg: "2.000" },
  );
  assert.equal(forbiddenCust.status, 403);

  // 4. Unpaid requests cannot be processed
  const unpaidCreate = await requestJson(
    `${baseUrl}/operator/requests/${unpaidReqId}/recycling`,
    "POST",
    opAToken,
    { categoryId: String(cat1), recyclableKg: "1.000", nonRecyclableKg: "1.000" },
  );
  assert.equal(unpaidCreate.status, 409);

  // 5. Invalid weight reconciliation is rejected
  const badSplit = await requestJson(
    `${baseUrl}/operator/requests/${paidReqId}/recycling`,
    "POST",
    opAToken,
    { categoryId: String(cat1), recyclableKg: "3.000", nonRecyclableKg: "1.000" },
  );
  assert.equal(badSplit.status, 422);

  // 6. Inactive recycling center cannot be selected
  const badCenter = await requestJson(
    `${baseUrl}/operator/requests/${paidReqId}/recycling`,
    "POST",
    opAToken,
    {
      categoryId: String(cat1),
      recyclableKg: "3.000",
      nonRecyclableKg: "2.000",
      centerId: String(inactiveCenterId),
    },
  );
  assert.equal(badCenter.status, 422);

  // 7. Unrelated category record is rejected (422)
  const unrelatedCat = await requestJson(
    `${baseUrl}/operator/requests/${paidReqId}/recycling`,
    "POST",
    opAToken,
    { categoryId: String(id()), recyclableKg: "1.000", nonRecyclableKg: "0.000" },
  );
  assert.equal(unrelatedCat.status, 422);

  // 8. Valid recycling records can be saved & concurrent duplicate creation is rejected (409)
  const [c1, c2] = await Promise.all([
    requestJson(
      `${baseUrl}/operator/requests/${paidReqId}/recycling`,
      "POST",
      opAToken,
      {
        categoryId: String(cat1),
        recyclableKg: "3.500",
        nonRecyclableKg: "1.500",
        centerId: String(activeCenterId),
        notes: "Clean PET",
      },
    ),
    requestJson(
      `${baseUrl}/operator/requests/${paidReqId}/recycling`,
      "POST",
      opAToken,
      {
        categoryId: String(cat1),
        recyclableKg: "3.500",
        nonRecyclableKg: "1.500",
      },
    ),
  ]);
  const statuses = [c1.status, c2.status].sort((a, b) => a - b);
  assert.deepEqual(statuses, [201, 409]);
  const rec1 = c1.status === 201 ? c1.body.data : c2.body.data;
  assert.equal(rec1.status, "PENDING");

  const rec1Process = await requestJson(
    `${baseUrl}/operator/requests/${paidReqId}/recycling/${rec1.id}/process`,
    "POST",
    opAToken,
    {},
  );
  assert.equal(rec1Process.status, 200);
  assert.equal(rec1Process.body.data.status, "PROCESSED");

  // 9. Partial processing (missing second category record) does not complete the request
  const partialComplete = await requestJson(
    `${baseUrl}/operator/requests/${paidReqId}/recycling/complete`,
    "POST",
    opAToken,
    {},
  );
  assert.equal(partialComplete.status, 409);
  assert.equal(requests[0].requestStatus, "PAID");

  // Duplicate/unrelated category records during completion are rejected by planRecyclingCompletion
  assert.throws(
    () =>
      planRecyclingCompletion(
        paidReqId,
        requests[0],
        [
          { ...records[0], status: "PROCESSED", processedAt: new Date() },
          { ...records[0], status: "PROCESSED", processedAt: new Date() },
        ],
        new Date(),
      ),
    (err) => err.status === 409,
  );

  // 10. Second category saved -> unprocessed blocks completion -> processed allows completion
  const rec2Create = await requestJson(
    `${baseUrl}/operator/requests/${paidReqId}/recycling`,
    "POST",
    opAToken,
    { categoryId: String(cat2), recyclableKg: "2.500", nonRecyclableKg: "0.500" },
  );
  assert.equal(rec2Create.status, 201);
  const unprocessedBlocks = await requestJson(
    `${baseUrl}/operator/requests/${paidReqId}/recycling/complete`,
    "POST",
    opAToken,
    {},
  );
  assert.equal(unprocessedBlocks.status, 409);

  await requestJson(
    `${baseUrl}/operator/requests/${paidReqId}/recycling/${rec2Create.body.data.id}/process`,
    "POST",
    opAToken,
    {},
  );

  // 11. Unauthorized evidence upload checks (CUSTOMER -> 403, unassigned Operator -> 403)
  const prevCloudName = env.CLOUDINARY_CLOUD_NAME;
  const prevCloudKey = env.CLOUDINARY_API_KEY;
  const prevCloudSecret = env.CLOUDINARY_API_SECRET;
  env.CLOUDINARY_CLOUD_NAME = "demo";
  env.CLOUDINARY_API_KEY = "key";
  env.CLOUDINARY_API_SECRET = "secret";
  t.after(() => {
    env.CLOUDINARY_CLOUD_NAME = prevCloudName;
    env.CLOUDINARY_API_KEY = prevCloudKey;
    env.CLOUDINARY_API_SECRET = prevCloudSecret;
  });

  const pngBase64 =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
  const uploadPayload = {
    purpose: "RECYCLING_EVIDENCE",
    recordId: rec1.id,
    fileName: "proof.png",
    mimeType: "image/png",
    base64: pngBase64,
  };
  const custUpload = await requestJson(
    `${baseUrl}/uploads`,
    "POST",
    custToken,
    uploadPayload,
  );
  assert.equal(custUpload.status, 403);

  const opBUpload = await requestJson(
    `${baseUrl}/uploads`,
    "POST",
    opBToken,
    uploadPayload,
  );
  assert.equal(opBUpload.status, 403);

  // Admin completion endpoint remains protected (Operator receives 403)
  const opCallingAdmin = await requestJson(
    `${baseUrl}/admin/requests/${paidReqId}/recycling/complete`,
    "POST",
    opAToken,
    {},
  );
  assert.equal(opCallingAdmin.status, 403);
  const adminTokenCheck = await signTestJwt("admin-1");
  assert.ok(adminTokenCheck && adminToken);

  // Operator completes collection -> COMPLETED
  const completed = await requestJson(
    `${baseUrl}/operator/requests/${paidReqId}/recycling/complete`,
    "POST",
    opAToken,
    {},
  );
  assert.equal(completed.status, 200);
  assert.equal(completed.body.data.requestStatus, "COMPLETED");

  // 12. Completed request immutability: no create, edit, reprocess, evidence upload, or repeat completion
  const postCompleteCreate = await requestJson(
    `${baseUrl}/operator/requests/${paidReqId}/recycling`,
    "POST",
    opAToken,
    { categoryId: String(cat1), recyclableKg: "3.000", nonRecyclableKg: "2.000" },
  );
  assert.equal(postCompleteCreate.status, 409);

  const postCompleteEdit = await requestJson(
    `${baseUrl}/operator/requests/${paidReqId}/recycling/${rec1.id}`,
    "PATCH",
    opAToken,
    { categoryId: String(cat1), recyclableKg: "3.000", nonRecyclableKg: "2.000" },
  );
  assert.equal(postCompleteEdit.status, 409);

  const postCompleteProcess = await requestJson(
    `${baseUrl}/operator/requests/${paidReqId}/recycling/${rec1.id}/process`,
    "POST",
    opAToken,
    {},
  );
  assert.equal(postCompleteProcess.status, 409);

  const postCompleteUpload = await requestJson(
    `${baseUrl}/uploads`,
    "POST",
    opAToken,
    uploadPayload,
  );
  assert.equal(postCompleteUpload.status, 409);

  const dupComplete = await requestJson(
    `${baseUrl}/operator/requests/${paidReqId}/recycling/complete`,
    "POST",
    opAToken,
    {},
  );
  assert.equal(dupComplete.status, 409);

  // 13. Customer and Admin request detail endpoints expose recycling summary records
  const custDetail = await requestJson(
    `${baseUrl}/requests/${paidReqId}`,
    "GET",
    custToken,
  );
  assert.equal(custDetail.status, 200);
  assert.equal(custDetail.body.data.recyclingRecords.length, 2);

  const adminDetail = await requestJson(
    `${baseUrl}/admin/requests/${paidReqId}`,
    "GET",
    adminToken,
  );
  assert.equal(adminDetail.status, 200);
  assert.equal(adminDetail.body.data.recyclingRecords.length, 2);
});
