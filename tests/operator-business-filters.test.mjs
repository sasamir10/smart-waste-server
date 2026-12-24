import assert from "node:assert/strict";
import test from "node:test";
import mongoose from "mongoose";
import { CollectionRequestModel } from "../dist/models/index.js";
import { listOperatorRequests } from "../dist/services/request-operations.service.js";
import {
  collectionInput,
  operatorListQuery,
} from "../dist/validators/request-workflow.js";

test("scheduled date, slot and area filters are validated", () => {
  assert.equal(
    operatorListQuery.safeParse({ scheduledDate: "2026-02-30" }).success,
    false,
  );
  assert.equal(
    operatorListQuery.safeParse({ slot: "MIDNIGHT" }).success,
    false,
  );
  assert.equal(
    operatorListQuery.safeParse({ areaId: "invalid" }).success,
    false,
  );
});

test("scheduled filters are applied in the paginated database query", async (t) => {
  let filter;
  t.mock.method(CollectionRequestModel, "find", (value) => {
    filter = value;
    return {
      sort() {
        return this;
      },
      skip() {
        return this;
      },
      limit() {
        return this;
      },
      lean: async () => [],
    };
  });
  t.mock.method(CollectionRequestModel, "countDocuments", async () => 0);
  const areaId = String(new mongoose.Types.ObjectId());
  await listOperatorRequests(String(new mongoose.Types.ObjectId()), {
    areaId,
    scheduledDate: "2026-12-24",
    slot: "MORNING",
    page: "2",
    limit: "10",
  });
  assert.equal(filter.areaId, areaId);
  assert.equal(
    filter["schedule.date"].toISOString(),
    "2026-12-24T00:00:00.000Z",
  );
  assert.equal(filter["schedule.slot"], "MORNING");
});

test("collection notes have a bounded length", () => {
  const input = {
    categories: [
      { categoryId: String(new mongoose.Types.ObjectId()), actualKg: "1.000" },
    ],
    collectionDate: "2026-12-24T10:00:00+06:00",
  };
  assert.equal(
    collectionInput.safeParse({ ...input, collectionNotes: "x".repeat(1000) })
      .success,
    true,
  );
  assert.equal(
    collectionInput.safeParse({ ...input, collectionNotes: "x".repeat(1001) })
      .success,
    false,
  );
});

test("operator collection input cannot set fees, prices, or payment status", () => {
  const input = {
    categories: [
      { categoryId: String(new mongoose.Types.ObjectId()), actualKg: "1.000" },
    ],
    collectionDate: "2026-12-24T10:00:00+06:00",
  };
  for (const unauthorizedFields of [
    { finalFee: "0.01" },
    { paymentStatus: "PAID" },
    { categories: [{ ...input.categories[0], unitPricePerKg: "0.01" }] },
  ]) {
    assert.equal(
      collectionInput.safeParse({ ...input, ...unauthorizedFields }).success,
      false,
    );
  }
});
