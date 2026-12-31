import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { once } from "node:events";
import { request as httpRequest } from "node:http";
import { URL, URLSearchParams } from "node:url";
import test from "node:test";
import mongoose from "mongoose";
import { env } from "../dist/config/env.js";
import { app } from "../dist/app.js";
import {
  CollectionRequestModel,
  NotificationModel,
  PaymentModel,
} from "../dist/models/index.js";
import {
  initiatePayment,
  processPaymentNotification,
} from "../dist/services/payment.service.js";

const id = () => new mongoose.Types.ObjectId();
const decimal = (value) => mongoose.Types.Decimal128.fromString(value);

function postForm(url, fields) {
  const parsed = new URL(url);
  const body = new URLSearchParams(fields).toString();
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      {
        hostname: parsed.hostname,
        port: parsed.port,
        path: parsed.pathname + parsed.search,
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          "Content-Length": Buffer.byteLength(body),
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
    req.write(body);
    req.end();
  });
}

function queryWrapper(docPromise) {
  return {
    session() {
      return this;
    },
    lean() {
      return docPromise();
    },
    then(onFulfilled, onRejected) {
      return docPromise().then(onFulfilled, onRejected);
    },
  };
}

test("Mocked unit suite: SSLCommerz callback verification, transactional rollback, concurrency lock, expiry retry, and idempotency", async (t) => {
  const prevStoreId = env.SSLCOMMERZ_STORE_ID;
  const prevStorePass = env.SSLCOMMERZ_STORE_PASSWORD;
  env.SSLCOMMERZ_STORE_ID = "test_store";
  env.SSLCOMMERZ_STORE_PASSWORD = "test_password";
  t.after(() => {
    env.SSLCOMMERZ_STORE_ID = prevStoreId;
    env.SSLCOMMERZ_STORE_PASSWORD = prevStorePass;
  });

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

  const customerId = id();
  const requestId = id();
  let reqDoc = {
    _id: requestId,
    customerId,
    customerSnapshot: { name: "Test", phone: "+8801711111111" },
    requestStatus: "AWAITING_PAYMENT",
    paymentStatus: "UNPAID",
    finalFee: decimal("150.00"),
    statusHistory: [],
  };
  let payments = [];
  let txQueue = Promise.resolve();

  // Simulated MongoDB session with snapshot rollback & serialized transaction execution
  t.mock.method(mongoose, "startSession", async () => ({
    withTransaction: async (fn) => {
      const run = txQueue.then(async () => {
        const reqSnapshot = {
          ...reqDoc,
          statusHistory: [...reqDoc.statusHistory],
        };
        const paymentsSnapshot = payments.map((p) => ({ ...p }));
        try {
          return await fn();
        } catch (error) {
          reqDoc = reqSnapshot;
          payments = paymentsSnapshot;
          throw error;
        }
      });
      txQueue = run.catch(() => {});
      return run;
    },
    endSession: async () => {},
  }));

  t.mock.method(CollectionRequestModel, "findOne", (filter) =>
    queryWrapper(async () =>
      String(filter._id) === String(requestId) &&
      String(filter.customerId) === String(customerId)
        ? { ...reqDoc }
        : null,
    ),
  );

  t.mock.method(CollectionRequestModel, "findOneAndUpdate", (filter, update) =>
    queryWrapper(async () => {
      if (String(filter._id) !== String(requestId)) return null;
      if (filter.requestStatus && filter.requestStatus !== reqDoc.requestStatus) {
        return null;
      }
      if (filter.paymentStatus?.$in) {
        if (!filter.paymentStatus.$in.includes(reqDoc.paymentStatus)) return null;
      } else if (
        filter.paymentStatus &&
        filter.paymentStatus !== reqDoc.paymentStatus
      ) {
        return null;
      }
      Object.assign(reqDoc, update.$set);
      if (update.$push?.statusHistory) {
        reqDoc.statusHistory.push(update.$push.statusHistory);
      }
      return { ...reqDoc };
    }),
  );

  t.mock.method(CollectionRequestModel, "updateOne", async (filter, update) => {
    if (
      String(filter._id) === String(requestId) &&
      (!filter.requestStatus || filter.requestStatus === reqDoc.requestStatus) &&
      (!filter.paymentStatus || filter.paymentStatus === reqDoc.paymentStatus)
    ) {
      Object.assign(reqDoc, update.$set);
      return { modifiedCount: 1 };
    }
    return { modifiedCount: 0 };
  });

  t.mock.method(PaymentModel, "find", (filter) =>
    queryWrapper(async () =>
      payments.filter(
        (p) =>
          String(p.requestId) === String(filter.requestId) &&
          p.status === filter.status,
      ),
    ),
  );

  t.mock.method(PaymentModel, "findOne", (filter) =>
    queryWrapper(async () => {
      if (filter.transactionId) {
        return (
          payments.find((p) => p.transactionId === filter.transactionId) ?? null
        );
      }
      return null;
    }),
  );

  t.mock.method(PaymentModel, "findById", (pid) =>
    queryWrapper(
      async () => payments.find((p) => String(p._id) === String(pid)) ?? null,
    ),
  );

  t.mock.method(PaymentModel, "exists", (filter) =>
    queryWrapper(async () => {
      const match = payments.find(
        (p) =>
          String(p.requestId) === String(filter.requestId) &&
          p.status === filter.status,
      );
      return match ? { _id: match._id } : null;
    }),
  );

  t.mock.method(PaymentModel, "updateMany", async (filter, update) => {
    for (const p of payments) {
      if (
        String(p.requestId) === String(filter.requestId) &&
        p.status === filter.status
      ) {
        Object.assign(p, update.$set);
      }
    }
    return { acknowledged: true };
  });

  t.mock.method(PaymentModel, "create", async (docs) => {
    const list = Array.isArray(docs) ? docs : [docs];
    const created = list.map((doc) => ({ _id: id(), ...doc }));
    payments.push(...created);
    return Array.isArray(docs) ? created : created[0];
  });

  t.mock.method(PaymentModel, "updateOne", async (filter, update) => {
    const found = payments.find(
      (p) =>
        String(p._id) === String(filter._id) &&
        (!filter.status || p.status === filter.status),
    );
    if (found) Object.assign(found, update.$set);
    return { modifiedCount: found ? 1 : 0 };
  });

  t.mock.method(PaymentModel, "findOneAndUpdate", (filter, update) =>
    queryWrapper(async () => {
      const found = payments.find(
        (p) =>
          String(p._id) === String(filter._id) &&
          (!filter.status || p.status === filter.status),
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

  let tranQueryStatus = "PENDING";
  let tranQueryOverride = null;
  let validationMode = "VALID";
  t.mock.method(globalThis, "fetch", async (url) => {
    const target = String(url);
    if (target.includes("/gwprocess/v4/api.php")) {
      return {
        ok: true,
        json: async () => ({
          status: "SUCCESS",
          GatewayPageURL: "https://sandbox.sslcommerz.com/gw/mock",
        }),
      };
    }
    if (target.includes("/validator/api/merchantTransIDvalidationAPI.php")) {
      const parsed = new URL(target);
      const tranId = parsed.searchParams.get("tran_id");
      if (tranQueryOverride) {
        return {
          ok: true,
          json: async () => tranQueryOverride(tranId),
        };
      }
      return {
        ok: true,
        json: async () => ({
          APIConnect: "DONE",
          no_of_trans_found: 1,
          element: [{ tran_id: tranId, status: tranQueryStatus }],
        }),
      };
    }
    if (target.includes("/validator/api/validationserverAPI.php")) {
      const parsed = new URL(target);
      const valId = parsed.searchParams.get("val_id");
      const lastPending = [...payments].reverse()[0];
      if (validationMode === "AMOUNT_MISMATCH") {
        return {
          ok: true,
          json: async () => ({
            status: "VALID",
            tran_id: lastPending.transactionId,
            amount: "99.00",
            currency: "BDT",
            risk_level: "0",
          }),
        };
      }
      return {
        ok: true,
        json: async () => ({
          status: "VALID",
          tran_id: lastPending.transactionId,
          bank_tran_id: `BANK-${valId}`,
          card_type: "VISA-Dutch Bangla",
          amount: "150.00",
          currency: "BDT",
          risk_level: "0",
        }),
      };
    }
    throw new Error(`Unexpected fetch: ${target}`);
  });

  // 1 & 2. Forged FAILED and CANCELLED callbacks cannot alter a PENDING payment or release lock
  const attempt1 = await initiatePayment(String(customerId), String(requestId));
  tranQueryStatus = "PENDING";
  const forgedFail = await postForm(`${baseUrl}/payments/callback/fail`, {
    tran_id: attempt1.transactionId,
  });
  assert.equal(forgedFail.status, 422);
  assert.equal(forgedFail.body.error.code, "PAYMENT_VALIDATION_FAILED");
  assert.equal(payments[0].status, "PENDING");
  assert.equal(reqDoc.paymentStatus, "PENDING");

  const forgedCancel = await postForm(`${baseUrl}/payments/callback/cancel`, {
    tran_id: attempt1.transactionId,
  });
  assert.equal(forgedCancel.status, 422);
  assert.equal(forgedCancel.body.error.code, "PAYMENT_VALIDATION_FAILED");
  assert.equal(payments[0].status, "PENDING");
  assert.equal(reqDoc.paymentStatus, "PENDING");

  // 6. Two concurrent initiation requests cannot create two active payment attempts
  const [c1, c2] = await Promise.allSettled([
    initiatePayment(String(customerId), String(requestId)),
    initiatePayment(String(customerId), String(requestId)),
  ]);
  assert.equal(c1.status, "rejected");
  assert.equal(c2.status, "rejected");
  assert.equal(payments.filter((p) => p.status === "PENDING").length, 1);

  // 3. Valid provider-verified FAILED callback releases retry lock
  tranQueryStatus = "FAILED";
  const verifiedFail = await postForm(`${baseUrl}/payments/callback/fail`, {
    tran_id: attempt1.transactionId,
  });
  assert.equal(verifiedFail.status, 200);
  assert.equal(verifiedFail.body.data.status, "FAILED");
  assert.equal(payments[0].status, "FAILED");
  assert.equal(reqDoc.paymentStatus, "FAILED");

  // 3b. Genuine customer cancellation where Transaction Query API reports documented FAILED status
  const attempt2 = await initiatePayment(String(customerId), String(requestId));
  assert.notEqual(attempt2.transactionId, attempt1.transactionId);
  tranQueryStatus = "FAILED";
  const verifiedCancelViaFailed = await postForm(`${baseUrl}/payments/callback/cancel`, {
    tran_id: attempt2.transactionId,
  });
  assert.equal(verifiedCancelViaFailed.status, 200);
  assert.equal(verifiedCancelViaFailed.body.data.status, "FAILED");
  assert.equal(payments[1].status, "FAILED");
  assert.equal(
    payments[1].outcomeDetail,
    "Provider confirmed unsuccessful attempt after cancel callback",
  );
  assert.equal(reqDoc.paymentStatus, "FAILED");

  // 7. Expired PENDING payment can be retried safely (concurrent initiations -> 1 succeeds, 1 rejects)
  const attempt3 = await initiatePayment(String(customerId), String(requestId));
  payments[2].expiresAt = new Date(Date.now() - 1000);
  const [retryA, retryB] = await Promise.allSettled([
    initiatePayment(String(customerId), String(requestId)),
    initiatePayment(String(customerId), String(requestId)),
  ]);
  const fulfilled = [retryA, retryB].filter((r) => r.status === "fulfilled");
  const rejected = [retryA, retryB].filter((r) => r.status === "rejected");
  assert.equal(fulfilled.length, 1);
  assert.equal(rejected.length, 1);
  assert.equal(rejected[0].reason.code, "PAYMENT_SESSION_ACTIVE");
  assert.equal(payments[2].status, "FAILED");
  assert.equal(payments.filter((p) => p.status === "PENDING").length, 1);
  assert.notEqual(fulfilled[0].value.transactionId, attempt3.transactionId);
  const activeTranId = fulfilled[0].value.transactionId;

  // 9. Amount mismatch validation is rejected and releases retry lock
  validationMode = "AMOUNT_MISMATCH";
  const mismatchRes = await postForm(`${baseUrl}/payments/callback/success`, {
    tran_id: activeTranId,
    val_id: "VAL-BAD",
  });
  assert.equal(mismatchRes.status, 422);
  assert.equal(payments[3].status, "FAILED");
  assert.equal(reqDoc.paymentStatus, "FAILED");

  // 4. Transaction rollback: if CollectionRequest update fails inside tx, Payment does NOT stay PAID
  const attempt5 = await initiatePayment(String(customerId), String(requestId));
  validationMode = "VALID";
  const savedRequestStatus = reqDoc.requestStatus;
  reqDoc.requestStatus = "COMPLETED"; // causes CollectionRequest update guard to fail inside tx
  await assert.rejects(
    processPaymentNotification({
      tran_id: attempt5.transactionId,
      val_id: "VAL-ROLLBACK",
    }),
    (err) => err.status === 409 && err.code === "PAYMENT_STATE_CONFLICT",
  );
  assert.equal(payments[4].status, "PENDING");
  assert.equal(reqDoc.paymentStatus, "PENDING");
  reqDoc.requestStatus = savedRequestStatus;

  // 5 & 8. Verified success updates both Payment & CollectionRequest atomically; duplicate/delayed callbacks stay idempotent
  const successRes = await postForm(`${baseUrl}/payments/callback/success`, {
    tran_id: attempt5.transactionId,
    val_id: "VAL-OK",
  });
  assert.equal(successRes.status, 200);
  assert.equal(successRes.body.data.status, "PAID");
  assert.equal(payments[4].status, "PAID");
  assert.equal(reqDoc.paymentStatus, "PAID");
  assert.equal(reqDoc.requestStatus, "PAID");

  const dupSuccess = await postForm(`${baseUrl}/payments/callback/success`, {
    tran_id: attempt5.transactionId,
    val_id: "VAL-OK",
  });
  assert.equal(dupSuccess.status, 200);
  assert.equal(dupSuccess.body.data.status, "PAID");

  const delayedFail = await postForm(`${baseUrl}/payments/callback/fail`, {
    tran_id: attempt5.transactionId,
  });
  assert.equal(delayedFail.status, 200);
  assert.equal(delayedFail.body.data.status, "PAID");
  assert.equal(reqDoc.paymentStatus, "PAID");
  assert.equal(reqDoc.requestStatus, "PAID");
});

test("Mocked unit suite: mixed element[] statuses, older-attempt isolation, APIConnect errors, and E11000 conflict", async (t) => {
  const prevStoreId = env.SSLCOMMERZ_STORE_ID;
  const prevStorePass = env.SSLCOMMERZ_STORE_PASSWORD;
  env.SSLCOMMERZ_STORE_ID = "test_store";
  env.SSLCOMMERZ_STORE_PASSWORD = "test_password";
  t.after(() => {
    env.SSLCOMMERZ_STORE_ID = prevStoreId;
    env.SSLCOMMERZ_STORE_PASSWORD = prevStorePass;
  });

  const customerId = id();
  const requestId = id();
  const olderId = id();
  const newerId = id();
  const reqDoc = {
    _id: requestId,
    customerId,
    requestStatus: "AWAITING_PAYMENT",
    paymentStatus: "PENDING",
    finalFee: decimal("200.00"),
  };
  const payments = [
    {
      _id: olderId,
      requestId,
      customerId,
      transactionId: "SW-OLD-1",
      amount: decimal("200.00"),
      currency: "BDT",
      status: "PENDING",
      expiresAt: new Date(Date.now() - 5000),
    },
    {
      _id: newerId,
      requestId,
      customerId,
      transactionId: "SW-NEW-2",
      amount: decimal("200.00"),
      currency: "BDT",
      status: "PENDING",
      expiresAt: new Date(Date.now() + 60000),
    },
  ];

  t.mock.method(mongoose, "startSession", async () => ({
    withTransaction: async (fn) => fn(),
    endSession: async () => {},
  }));
  t.mock.method(PaymentModel, "findOne", (filter) =>
    queryWrapper(
      async () =>
        payments.find((p) => p.transactionId === filter.transactionId) ?? null,
    ),
  );
  t.mock.method(PaymentModel, "findById", (pid) =>
    queryWrapper(
      async () => payments.find((p) => String(p._id) === String(pid)) ?? null,
    ),
  );
  t.mock.method(PaymentModel, "exists", (filter) =>
    queryWrapper(async () => {
      const m = payments.find(
        (p) =>
          String(p.requestId) === String(filter.requestId) &&
          p.status === filter.status,
      );
      return m ? { _id: m._id } : null;
    }),
  );
  t.mock.method(PaymentModel, "findOneAndUpdate", (filter, update) =>
    queryWrapper(async () => {
      const m = payments.find(
        (p) =>
          String(p._id) === String(filter._id) &&
          (!filter.status || p.status === filter.status),
      );
      if (!m) return null;
      Object.assign(m, update.$set);
      return { ...m };
    }),
  );
  t.mock.method(CollectionRequestModel, "updateOne", async (_f, update) => {
    Object.assign(reqDoc, update.$set);
    return { modifiedCount: 1 };
  });
  t.mock.method(NotificationModel, "updateOne", async () => ({
    acknowledged: true,
  }));
  t.mock.method(NotificationModel, "findOne", () =>
    queryWrapper(async () => null),
  );

  let mode = "MIXED_VALID";
  t.mock.method(globalThis, "fetch", async (url) => {
    const target = String(url);
    if (target.includes("merchantTransIDvalidationAPI.php")) {
      const tranId = new URL(target).searchParams.get("tran_id");
      if (mode === "MIXED_VALID") {
        return {
          ok: true,
          json: async () => ({
            APIConnect: "DONE",
            no_of_trans_found: 2,
            element: [
              { tran_id: tranId, status: "FAILED" },
              { tran_id: tranId, status: "VALIDATED" },
            ],
          }),
        };
      }
      if (mode === "UNATTEMPTED") {
        return {
          ok: true,
          json: async () => ({
            APIConnect: "DONE",
            no_of_trans_found: 1,
            element: [{ tran_id: tranId, status: "UNATTEMPTED" }],
          }),
        };
      }
      if (mode === "API_CONNECT_FAIL") {
        return {
          ok: true,
          json: async () => ({ APIConnect: "FAILED" }),
        };
      }
      if (mode === "FAILED") {
        return {
          ok: true,
          json: async () => ({
            APIConnect: "DONE",
            no_of_trans_found: 1,
            element: [{ tran_id: tranId, status: "FAILED" }],
          }),
        };
      }
    }
    throw new Error(`Unexpected fetch: ${target}`);
  });

  // 1. Mixed element[] with FAILED + VALIDATED must reject fail callback
  await assert.rejects(
    processPaymentNotification({ tran_id: "SW-NEW-2", status: "FAILED" }),
    (err) => err.status === 422 && err.code === "PAYMENT_VALIDATION_FAILED",
  );
  assert.equal(payments[1].status, "PENDING");
  assert.equal(reqDoc.paymentStatus, "PENDING");

  // 2. Ambiguous / non-terminal UNATTEMPTED status must reject fail callback
  mode = "UNATTEMPTED";
  await assert.rejects(
    processPaymentNotification({ tran_id: "SW-NEW-2", status: "FAILED" }),
    (err) => err.status === 422 && err.code === "PAYMENT_VALIDATION_FAILED",
  );
  assert.equal(payments[1].status, "PENDING");

  // 3. APIConnect !== DONE returns 502 without mutating state
  mode = "API_CONNECT_FAIL";
  await assert.rejects(
    processPaymentNotification({ tran_id: "SW-NEW-2", status: "FAILED" }),
    (err) => err.status === 502 && err.code === "PAYMENT_PROVIDER_ERROR",
  );
  assert.equal(payments[1].status, "PENDING");

  // 4. Older attempt verified FAILED cannot release newer active attempt's lock on CollectionRequest
  mode = "FAILED";
  const oldRes = await processPaymentNotification({
    tran_id: "SW-OLD-1",
    status: "FAILED",
  });
  assert.equal(oldRes.status, "FAILED");
  assert.equal(payments[0].status, "FAILED");
  assert.equal(payments[1].status, "PENDING");
  assert.equal(reqDoc.paymentStatus, "PENDING");

  // 5. Partial unique PAID index E11000 conflict rejects duplicate PAID cleanly
  t.mock.method(PaymentModel, "findOneAndUpdate", () =>
    queryWrapper(async () => {
      throw new mongoose.mongo.MongoServerError({
        message: "E11000 duplicate key error",
        code: 11000,
      });
    }),
  );
  t.mock.method(globalThis, "fetch", async () => ({
    ok: true,
    json: async () => ({
      status: "VALIDATED",
      tran_id: "SW-NEW-2",
      amount: "200.00",
      currency: "BDT",
      risk_level: "0",
    }),
  }));
  await assert.rejects(
    processPaymentNotification({ tran_id: "SW-NEW-2", val_id: "VAL-DUP" }),
    (err) => err.status === 409 && err.code === "PAYMENT_ALREADY_COMPLETED",
  );
});

test("Mocked unit suite: cancel callback with PENDING, empty, or unavailable provider preserves PENDING state", async (t) => {
  const prevStoreId = env.SSLCOMMERZ_STORE_ID;
  const prevStorePass = env.SSLCOMMERZ_STORE_PASSWORD;
  env.SSLCOMMERZ_STORE_ID = "test_store";
  env.SSLCOMMERZ_STORE_PASSWORD = "test_password";
  t.after(() => {
    env.SSLCOMMERZ_STORE_ID = prevStoreId;
    env.SSLCOMMERZ_STORE_PASSWORD = prevStorePass;
  });

  const payment = {
    _id: id(),
    requestId: id(),
    customerId: id(),
    transactionId: "SW-CANCEL-PENDING",
    amount: decimal("100.00"),
    currency: "BDT",
    status: "PENDING",
    expiresAt: new Date(Date.now() + 60000),
  };

  t.mock.method(PaymentModel, "findOne", () =>
    queryWrapper(async () => ({ ...payment })),
  );

  let providerBehavior = "PENDING";
  t.mock.method(globalThis, "fetch", async () => {
    if (providerBehavior === "UNAVAILABLE") {
      throw new Error("Network timeout");
    }
    if (providerBehavior === "EMPTY") {
      return {
        ok: true,
        json: async () => ({ APIConnect: "DONE", no_of_trans_found: 0, element: [] }),
      };
    }
    return {
      ok: true,
      json: async () => ({
        APIConnect: "DONE",
        no_of_trans_found: 1,
        element: [{ tran_id: payment.transactionId, status: "PENDING" }],
      }),
    };
  });

  // 1. Provider PENDING -> 422, state stays PENDING
  await assert.rejects(
    processPaymentNotification({ tran_id: payment.transactionId, status: "CANCELLED" }),
    (err) => err.status === 422 && err.code === "PAYMENT_VALIDATION_FAILED",
  );
  assert.equal(payment.status, "PENDING");

  // 2. Provider no_of_trans_found: 0 -> 422, state stays PENDING
  providerBehavior = "EMPTY";
  await assert.rejects(
    processPaymentNotification({ tran_id: payment.transactionId, status: "CANCELLED" }),
    (err) => err.status === 422 && err.code === "PAYMENT_VALIDATION_FAILED",
  );
  assert.equal(payment.status, "PENDING");

  // 3. Provider unavailable -> 502, state stays PENDING
  providerBehavior = "UNAVAILABLE";
  await assert.rejects(
    processPaymentNotification({ tran_id: payment.transactionId, status: "CANCELLED" }),
    (err) => err.status === 502 && err.code === "PAYMENT_PROVIDER_ERROR",
  );
  assert.equal(payment.status, "PENDING");
});

test("initiatePayment sends required SSLCommerz v4 fields and logs sanitized diagnostics on rejection", async (t) => {
  const prevId = env.SSLCOMMERZ_STORE_ID;
  const prevPass = env.SSLCOMMERZ_STORE_PASSWORD;
  const prevIpn = env.SSLCOMMERZ_IPN_URL;
  const prevAuthUrl = env.BETTER_AUTH_URL;
  env.SSLCOMMERZ_STORE_ID = " demo_store ";
  env.SSLCOMMERZ_STORE_PASSWORD = " demo_secret ";
  env.SSLCOMMERZ_IPN_URL = undefined;
  env.BETTER_AUTH_URL = undefined;
  t.after(() => {
    env.SSLCOMMERZ_STORE_ID = prevId;
    env.SSLCOMMERZ_STORE_PASSWORD = prevPass;
    env.SSLCOMMERZ_IPN_URL = prevIpn;
    env.BETTER_AUTH_URL = prevAuthUrl;
  });

  const customerId = new mongoose.Types.ObjectId();
  const requestId = new mongoose.Types.ObjectId();
  const requestDoc = {
    _id: requestId,
    customerId,
    requestStatus: "AWAITING_PAYMENT",
    paymentStatus: "UNPAID",
    finalFee: mongoose.Types.Decimal128.fromString("250.00"),
    customerSnapshot: { name: "Test Customer", phone: "+8801711111111" },
  };
  let paymentDoc = null;

  t.mock.method(mongoose, "startSession", async () => ({
    withTransaction: async (fn) => fn({}),
    endSession: async () => undefined,
  }));
  t.mock.method(CollectionRequestModel, "findOne", () => ({
    session() {
      return this;
    },
    lean: async () => ({ ...requestDoc }),
  }));
  t.mock.method(CollectionRequestModel, "findOneAndUpdate", () => ({
    lean: async () => {
      requestDoc.paymentStatus = "PENDING";
      return { ...requestDoc };
    },
  }));
  t.mock.method(CollectionRequestModel, "updateOne", async (_filter, update) => {
    if (update?.$set?.paymentStatus) {
      requestDoc.paymentStatus = update.$set.paymentStatus;
    }
    return { acknowledged: true, modifiedCount: 1 };
  });
  t.mock.method(PaymentModel, "find", () => ({
    session() {
      return this;
    },
    lean: async () => [],
  }));
  t.mock.method(PaymentModel, "create", async (docs) => {
    paymentDoc = { _id: new mongoose.Types.ObjectId(), ...docs[0] };
    return [paymentDoc];
  });
  t.mock.method(PaymentModel, "updateOne", async (_filter, update) => {
    if (paymentDoc && update?.$set) Object.assign(paymentDoc, update.$set);
    return { acknowledged: true, modifiedCount: 1 };
  });

  const logged = [];
  t.mock.method(globalThis.console, "error", (_label, details) => {
    logged.push(details);
  });

  let capturedBody = null;
  let shouldFail = false;
  t.mock.method(globalThis, "fetch", async (_url, init) => {
    capturedBody = new URLSearchParams(init.body.toString());
    if (shouldFail) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          status: "FAILED",
          failedreason: "Invalid store_passwd demo_secret for demo_store https://sandbox.sslcommerz.com",
        }),
      };
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({
        status: "SUCCESS",
        GatewayPageURL: "https://sandbox.sslcommerz.com/gw/ok",
      }),
    };
  });

  const ok = await initiatePayment(String(customerId), String(requestId));
  assert.equal(ok.redirectUrl, "https://sandbox.sslcommerz.com/gw/ok");
  assert.equal(capturedBody.get("store_id"), "demo_store");
  assert.equal(capturedBody.get("store_passwd"), "demo_secret");
  assert.equal(capturedBody.get("shipping_method"), "NO");
  assert.equal(capturedBody.get("product_name"), "EcoLoop Waste Collection Service");
  assert.equal(capturedBody.get("product_category"), "Service");
  assert.equal(capturedBody.get("product_profile"), "non-physical-goods");
  assert.equal(capturedBody.get("cus_email"), "customer@ecoloop.app");
  assert.equal(capturedBody.get("cus_name"), "Test Customer");
  assert.equal(capturedBody.has("ipn_url"), false);

  shouldFail = true;
  requestDoc.paymentStatus = "UNPAID";
  await assert.rejects(
    initiatePayment(String(customerId), String(requestId)),
    (err) => err.status === 502 && err.code === "PAYMENT_PROVIDER_ERROR" && err.message === "The payment session could not be created.",
  );
  assert.equal(requestDoc.paymentStatus, "UNPAID");
  assert.equal(paymentDoc.status, "FAILED");
  assert.equal(logged.length, 1);
  assert.equal(logged[0].httpStatus, 200);
  assert.equal(logged[0].providerStatus, "FAILED");
  assert.ok(!logged[0].failedReason.includes("demo_secret"));
  assert.ok(!logged[0].failedReason.includes("demo_store"));
  assert.ok(!logged[0].failedReason.includes("https://"));
});

test("initiatePayment defaults callback URLs to backend endpoints and browser success callback validates and redirects", async (t) => {
  const prevId = env.SSLCOMMERZ_STORE_ID;
  const prevPass = env.SSLCOMMERZ_STORE_PASSWORD;
  const prevAuthUrl = env.BETTER_AUTH_URL;
  const prevClientOrigin = env.CLIENT_ORIGIN;
  const prevSuccess = env.SSLCOMMERZ_SUCCESS_URL;
  const prevFail = env.SSLCOMMERZ_FAIL_URL;
  const prevCancel = env.SSLCOMMERZ_CANCEL_URL;
  const prevIpn = env.SSLCOMMERZ_IPN_URL;
  env.SSLCOMMERZ_STORE_ID = "test_store";
  env.SSLCOMMERZ_STORE_PASSWORD = "test_password";
  env.BETTER_AUTH_URL = "https://api.ecoloop.example";
  env.CLIENT_ORIGIN = "https://app.ecoloop.example";
  env.SSLCOMMERZ_SUCCESS_URL = undefined;
  env.SSLCOMMERZ_FAIL_URL = undefined;
  env.SSLCOMMERZ_CANCEL_URL = undefined;
  env.SSLCOMMERZ_IPN_URL = undefined;
  t.after(() => {
    env.SSLCOMMERZ_STORE_ID = prevId;
    env.SSLCOMMERZ_STORE_PASSWORD = prevPass;
    env.BETTER_AUTH_URL = prevAuthUrl;
    env.CLIENT_ORIGIN = prevClientOrigin;
    env.SSLCOMMERZ_SUCCESS_URL = prevSuccess;
    env.SSLCOMMERZ_FAIL_URL = prevFail;
    env.SSLCOMMERZ_CANCEL_URL = prevCancel;
    env.SSLCOMMERZ_IPN_URL = prevIpn;
  });

  const customerId = new mongoose.Types.ObjectId();
  const requestId = new mongoose.Types.ObjectId();
  const reqDoc = {
    _id: requestId,
    customerId,
    requestStatus: "AWAITING_PAYMENT",
    paymentStatus: "UNPAID",
    finalFee: mongoose.Types.Decimal128.fromString("150.00"),
    customerSnapshot: { name: "Test Customer", phone: "+8801711111111" },
  };
  const payments = [];

  t.mock.method(mongoose, "startSession", async () => ({
    withTransaction: async (fn) => fn({}),
    endSession: async () => undefined,
  }));
  t.mock.method(CollectionRequestModel, "findOne", () =>
    queryWrapper(async () => ({ ...reqDoc })),
  );
  t.mock.method(CollectionRequestModel, "findOneAndUpdate", (_filter, update) =>
    queryWrapper(async () => {
      if (update?.$set) Object.assign(reqDoc, update.$set);
      return { ...reqDoc };
    }),
  );
  t.mock.method(PaymentModel, "find", () =>
    queryWrapper(async () => []),
  );
  t.mock.method(PaymentModel, "findOne", (filter) =>
    queryWrapper(async () => payments.find((p) => p.transactionId === filter.transactionId) ?? null),
  );
  t.mock.method(PaymentModel, "findById", (id) =>
    queryWrapper(async () => payments.find((p) => String(p._id) === String(id)) ?? null),
  );
  t.mock.method(PaymentModel, "create", async (docs) => {
    const doc = { _id: new mongoose.Types.ObjectId(), ...docs[0] };
    payments.push(doc);
    return [doc];
  });
  t.mock.method(PaymentModel, "findOneAndUpdate", (filter, update) =>
    queryWrapper(async () => {
      const target = payments.find((p) => String(p._id) === String(filter._id) && p.status === filter.status);
      if (!target) return null;
      Object.assign(target, update.$set);
      return target;
    }),
  );
  t.mock.method(PaymentModel, "updateOne", async (filter, update) => {
    const target = payments.find((p) => String(p._id) === String(filter._id));
    if (target && update?.$set) Object.assign(target, update.$set);
    return { acknowledged: true, modifiedCount: 1 };
  });
  t.mock.method(NotificationModel, "findOne", () => queryWrapper(async () => null));
  t.mock.method(NotificationModel, "create", async () => ({}));
  t.mock.method(NotificationModel, "updateOne", async () => ({ acknowledged: true }));

  const realFetch = globalThis.fetch;
  let capturedInitBody = null;
  let validationValid = true;
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const target = String(url);
    if (target.startsWith("http://127.0.0.1:")) {
      return realFetch(url, init);
    }
    if (target.includes("/gwprocess/v4/api.php")) {
      capturedInitBody = new URLSearchParams(init.body.toString());
      return {
        ok: true,
        status: 200,
        json: async () => ({
          status: "SUCCESS",
          GatewayPageURL: "https://sandbox.sslcommerz.com/gw/ok",
        }),
      };
    }
    if (target.includes("/validator/api/validationserverAPI.php")) {
      const tranId = payments[0].transactionId;
      return {
        ok: true,
        status: 200,
        json: async () =>
          validationValid
            ? {
                status: "VALID",
                tran_id: tranId,
                amount: "150.00",
                currency: "BDT",
                risk_level: "0",
                bank_tran_id: "BANK-1",
                card_type: "BKASH-MobileBanking",
              }
            : { status: "FAILED", tran_id: tranId, amount: "150.00", currency: "BDT" },
      };
    }
    throw new Error(`Unexpected fetch ${target}`);
  });

  const started = await initiatePayment(String(customerId), String(requestId));
  assert.equal(capturedInitBody.get("success_url"), "https://api.ecoloop.example/api/v1/payments/callback/success");
  assert.equal(capturedInitBody.get("fail_url"), "https://api.ecoloop.example/api/v1/payments/callback/fail");
  assert.equal(capturedInitBody.get("cancel_url"), "https://api.ecoloop.example/api/v1/payments/callback/cancel");
  assert.equal(capturedInitBody.get("ipn_url"), "https://api.ecoloop.example/api/v1/payments/ipn");

  const { app } = await import("../dist/app.js");
  const server = app.listen(0);
  t.after(() => server.close());
  const port = server.address().port;

  // Browser form POST to /callback/success validates and 303-redirects to frontend Payment History
  const res = await new Promise((resolve, reject) => {
    const req = httpRequest(
      `http://127.0.0.1:${port}/api/v1/payments/callback/success`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "text/html,application/xhtml+xml",
        },
      },
      (response) => {
        response.resume();
        resolve({
          status: response.statusCode,
          location: response.headers.location,
        });
      },
    );
    req.on("error", reject);
    req.write(new URLSearchParams({ tran_id: started.transactionId, val_id: "VAL-BROWSER-1" }).toString());
    req.end();
  });
  assert.equal(res.status, 303);
  assert.equal(res.location, "https://app.ecoloop.example/dashboard/payments?status=success");
  assert.equal(payments[0].status, "PAID");
  assert.equal(reqDoc.paymentStatus, "PAID");
  assert.equal(reqDoc.requestStatus, "PAID");
});
