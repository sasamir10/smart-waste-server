import assert from "node:assert/strict";
import test from "node:test";
import mongoose from "mongoose";
import { RecyclingRecordModel } from "../dist/models/index.js";
import { getRecyclingSummary } from "../dist/services/recycling-summary.service.js";
import {
  planRecyclingRecord,
  planRecyclingProcessing,
  planRecyclingCompletion,
} from "../dist/services/recycling-workflow.js";

const id = () => new mongoose.Types.ObjectId();
const decimal = (value) => mongoose.Types.Decimal128.fromString(value);
const now = new Date("2026-12-22T10:00:00Z");

function fixture() {
  const requestId = id();
  const categoryId = id();
  const request = {
    requestStatus: "PAID",
    paymentStatus: "PAID",
    operatorId: id(),
    categories: [{ categoryId, actualKg: decimal("1.001") }],
  };
  const input = {
    categoryId: String(categoryId),
    recyclableKg: "0.999",
    nonRecyclableKg: "0.002",
  };
  return { requestId, request, input };
}

test("recycling uses saved actual weight and exact gram reconciliation", () => {
  const { requestId, request, input } = fixture();
  const record = planRecyclingRecord(requestId, request, input, null);
  assert.equal(record.actualKg.toString(), "1.001");
  assert.equal(record.status, "PENDING");
  for (const value of ["-1", "NaN", "0.0001", "0.003"]) {
    assert.throws(() =>
      planRecyclingRecord(
        requestId,
        request,
        { ...input, nonRecyclableKg: value },
        null,
      ),
    );
  }
  assert.throws(() =>
    planRecyclingRecord(
      requestId,
      { ...request, paymentStatus: "UNPAID" },
      input,
      null,
    ),
  );
  assert.throws(() =>
    planRecyclingRecord(
      requestId,
      request,
      { ...input, categoryId: String(id()) },
      null,
    ),
  );
});

test("a selected center must exist and be active", () => {
  const { requestId, request, input } = fixture();
  const center = { _id: id(), name: "Center", isActive: true };
  const selection = { ...input, centerId: String(center._id) };
  assert.equal(
    String(planRecyclingRecord(requestId, request, selection, center).centerId),
    String(center._id),
  );
  assert.throws(() => planRecyclingRecord(requestId, request, selection, null));
  assert.throws(() =>
    planRecyclingRecord(requestId, request, selection, {
      ...center,
      isActive: false,
    }),
  );
});

test("completion requires exactly one processed record per saved category", () => {
  const { requestId, request, input } = fixture();
  const pending = planRecyclingRecord(requestId, request, input, null);
  assert.throws(() =>
    planRecyclingCompletion(requestId, request, [pending], now),
  );
  const processed = planRecyclingProcessing(pending, now);
  assert.equal(processed.processedAt, now);
  assert.throws(() => planRecyclingProcessing(processed, now));
  assert.throws(() => planRecyclingCompletion(requestId, request, [], now));
  assert.throws(() =>
    planRecyclingCompletion(
      requestId,
      request,
      [{ ...processed, actualKg: decimal("2") }],
      now,
    ),
  );
  assert.equal(
    planRecyclingCompletion(requestId, request, [processed], now).status,
    "COMPLETED",
  );
});

test("summary aggregates processed weights separately from pending counts", async () => {
  const original = RecyclingRecordModel.aggregate;
  let pipeline;
  RecyclingRecordModel.aggregate = async (value) => {
    pipeline = value;
    return [
      {
        totals: [{ processedKg: decimal("2.000") }],
        pending: [{ count: 3 }],
        centers: [],
        categories: [],
      },
    ];
  };
  try {
    const result = await getRecyclingSummary();
    assert.equal(result.pendingCount, 3);
    assert.equal(result.totals.processedKg.toString(), "2.000");
    assert.equal(pipeline[0].$facet.totals[0].$match.status, "PROCESSED");
    assert.equal(pipeline[0].$facet.pending[0].$match.status, "PENDING");
  } finally {
    RecyclingRecordModel.aggregate = original;
  }
});
