import assert from "node:assert/strict";
import test from "node:test";
import mongoose from "mongoose";
import { CollectionRequestModel } from "../dist/models/index.js";
import {
  approveRequest,
  rejectRequest,
} from "../dist/services/admin-requests.service.js";
import {
  planApproval,
  planCancellation,
  planCollection,
  planReassignment,
  planRejection,
  planSchedule,
} from "../dist/services/request-workflow.js";

const id = () => new mongoose.Types.ObjectId();
const decimal = (value) => mongoose.Types.Decimal128.fromString(value);
const now = new Date("2026-12-22T18:00:00Z");

function request(status = "REQUESTED") {
  return {
    _id: id(),
    __v: 0,
    requestStatus: status,
    paymentStatus: "UNPAID",
    currency: "BDT",
    categories: [
      {
        categoryId: id(),
        categoryName: "Paper",
        estimatedKg: decimal("2.000"),
        unitPricePerKg: decimal("12.30"),
      },
      {
        categoryId: id(),
        categoryName: "Glass",
        estimatedKg: decimal("1.000"),
        unitPricePerKg: decimal("8.00"),
      },
    ],
    statusHistory: [{ status: "REQUESTED", at: now }],
  };
}

test("approval, rejection, reassignment and cancellation respect states", () => {
  const initial = request();
  const operator = { _id: id(), role: "OPERATOR", isActive: true };
  const input = { operatorId: String(operator._id) };
  assert.equal(
    planApproval(initial, input, operator, now).set.requestStatus,
    "APPROVED",
  );
  assert.throws(() =>
    planApproval(initial, input, { ...operator, isActive: false }, now),
  );
  assert.throws(() =>
    planApproval(initial, input, { ...operator, role: "CUSTOMER" }, now),
  );
  assert.throws(() => planApproval(request("SCHEDULED"), input, operator, now));
  assert.equal(
    planRejection(initial, { reason: " Outside service " }, now).set
      .rejectionReason,
    "Outside service",
  );
  assert.throws(() => planRejection(initial, { reason: " " }, now));
  assert.throws(() =>
    planRejection(request("APPROVED"), { reason: "Reason" }, now),
  );
  assert.equal(
    planReassignment(request("SCHEDULED"), input, operator).set.operatorId,
    operator._id,
  );
  assert.throws(() => planReassignment(request("COLLECTED"), input, operator));
  assert.equal(
    planCancellation(request("APPROVED"), now).set.requestStatus,
    "CANCELLED",
  );
  assert.throws(() => planCancellation(request("COLLECTED"), now));
});

test("schedule uses approved slots and the Dhaka business date", () => {
  const approved = request("APPROVED");
  const change = planSchedule(
    approved,
    { date: "2026-12-23", slot: "AFTERNOON" },
    now,
  );
  assert.equal(change.set.requestStatus, "SCHEDULED");
  assert.equal(
    change.set.schedule.date.toISOString(),
    "2026-12-23T00:00:00.000Z",
  );
  assert.throws(() =>
    planSchedule(approved, { date: "2026-12-22", slot: "MORNING" }, now),
  );
  assert.throws(() =>
    planSchedule(approved, { date: "2026-12-24", slot: "NIGHT" }, now),
  );
  assert.throws(() =>
    planSchedule(request(), { date: "2026-12-24", slot: "MORNING" }, now),
  );
});

test("collection requires every original category and uses saved prices", () => {
  const scheduled = request("SCHEDULED");
  const categories = scheduled.categories.map((category, index) => ({
    categoryId: String(category.categoryId),
    actualKg: index ? "0.125" : "1.250",
  }));
  const input = {
    categories,
    collectionDate: now.toISOString(),
    collectionNotes: "Collected",
  };
  const change = planCollection(scheduled, input, now);
  assert.equal(change.set.finalFee.toString(), "16.38");
  assert.equal(change.set.currency, "BDT");
  assert.equal(change.set.requestStatus, "AWAITING_PAYMENT");
  assert.deepEqual(
    change.history.map((entry) => entry.status),
    ["COLLECTED", "AWAITING_PAYMENT"],
  );
  assert.equal(change.set.categories[0].estimatedKg.toString(), "2.000");
  assert.equal(scheduled.categories[0].actualKg, undefined);
  assert.throws(() =>
    planCollection(
      scheduled,
      { ...input, categories: categories.slice(0, 1) },
      now,
    ),
  );
  assert.throws(() =>
    planCollection(
      scheduled,
      { ...input, categories: [categories[0], categories[0]] },
      now,
    ),
  );
  assert.throws(() =>
    planCollection(
      scheduled,
      {
        ...input,
        categories: [{ ...categories[0], actualKg: "1.25" }, categories[1]],
      },
      now,
    ),
  );
  assert.throws(() =>
    planCollection(
      scheduled,
      {
        ...input,
        categories: categories.map((c) => ({ ...c, actualKg: "0.000" })),
      },
      now,
    ),
  );
  assert.throws(() => planCollection(request("COLLECTED"), input, now));
  const zeroLine = planCollection(
    scheduled,
    {
      ...input,
      categories: [{ ...categories[0], actualKg: "0.000" }, categories[1]],
    },
    now,
  );
  assert.equal(zeroLine.set.finalFee.toString(), "1.00");
});

test("stale admin changes return a conflict", async (t) => {
  const snapshot = request();
  t.mock.method(mongoose, "startSession", async () => ({
    withTransaction: async (operation) => operation(),
    endSession: async () => {},
  }));
  t.mock.method(CollectionRequestModel, "findById", () => ({
    session() {
      return this;
    },
    lean: async () => snapshot,
  }));
  const update = t.mock.method(
    CollectionRequestModel,
    "findOneAndUpdate",
    (filter) => {
      assert.equal(filter.__v, 0);
      assert.equal(filter.requestStatus, "REQUESTED");
      return { lean: async () => null };
    },
  );
  await assert.rejects(
    rejectRequest(snapshot._id.toString(), 0, { reason: "Unavailable" }),
    (error) => error.code === "REQUEST_CHANGED",
  );
  assert.equal(update.mock.callCount(), 1);
  await assert.rejects(
    approveRequest(snapshot._id.toString(), 1, { operatorId: id().toString() }),
    (error) => error.code === "REQUEST_CHANGED",
  );
});
