import assert from "node:assert/strict";
import test from "node:test";
import mongoose from "mongoose";
import { CollectionRequestModel } from "../dist/models/index.js";
import {
  cancelOwnedCustomerRequest,
  cancelCustomerRequest,
  listCustomerRequests,
  listOperatorRequests,
  recordAssignedCollection,
  scheduleAssignedRequest,
  recordCollection,
  scheduleRequest,
} from "../dist/services/request-operations.service.js";

const id = () => new mongoose.Types.ObjectId();
const decimal = (value) => mongoose.Types.Decimal128.fromString(value);

function snapshot(status, operatorId = id()) {
  return {
    _id: id(),
    __v: 3,
    customerId: id(),
    operatorId,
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
    ],
    statusHistory: [],
  };
}

test("internal workflow writes changes with the expected version", async (t) => {
  let current = snapshot("APPROVED");
  t.mock.method(CollectionRequestModel, "findById", () => ({
    session() {
      return this;
    },
    lean: async () => current,
  }));
  const updates = [];
  t.mock.method(
    CollectionRequestModel,
    "findOneAndUpdate",
    (filter, update) => {
      updates.push({ filter, update });
      return { lean: async () => ({ ...current, ...update.$set }) };
    },
  );
  const tomorrow = new Date(Date.now() + 2 * 86400000)
    .toISOString()
    .slice(0, 10);
  await scheduleRequest(String(current._id), 3, {
    date: tomorrow,
    slot: "MORNING",
  });
  assert.equal(updates[0].filter.__v, 3);
  assert.equal(updates[0].update.$set.requestStatus, "SCHEDULED");
  assert.equal(updates[0].update.$inc.__v, 1);

  current = snapshot("SCHEDULED");
  await recordCollection(String(current._id), 3, {
    categories: [
      {
        categoryId: String(current.categories[0].categoryId),
        actualKg: "1.250",
      },
    ],
    collectionDate: new Date().toISOString(),
  });
  assert.equal(updates[1].update.$set.finalFee.toString(), "15.38");
  assert.deepEqual(
    updates[1].update.$push.statusHistory.$each.map((x) => x.status),
    ["COLLECTED", "AWAITING_PAYMENT"],
  );

  await cancelCustomerRequest(String(current._id), 3);
  assert.equal(updates[2].update.$set.requestStatus, "CANCELLED");
  await assert.rejects(
    cancelCustomerRequest(String(current._id), 2),
    (error) => error.code === "REQUEST_CHANGED",
  );
});

test("list queries select the requested business records", async (t) => {
  const filters = [];
  t.mock.method(CollectionRequestModel, "find", (filter) => {
    filters.push(filter);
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
  const customerId = String(id());
  const operatorId = String(id());
  assert.equal((await listCustomerRequests(customerId, {})).meta.total, 0);
  await listOperatorRequests(operatorId, { requestStatus: "SCHEDULED" });
  assert.equal(filters[0].customerId, customerId);
  assert.equal(filters[1].operatorId, operatorId);
  assert.equal(filters[1].requestStatus, "SCHEDULED");
  assert.throws(
    () => listOperatorRequests(operatorId, { operatorId: String(id()) }),
  );
});

test("customer and operator mutations enforce resource ownership", async (t) => {
  const operatorA = id();
  const operatorB = id();
  const current = snapshot("APPROVED", operatorA);
  t.mock.method(CollectionRequestModel, "findById", () => ({
    session() {
      return this;
    },
    lean: async () => current,
  }));
  const update = t.mock.method(
    CollectionRequestModel,
    "findOneAndUpdate",
    () => ({ lean: async () => current }),
  );

  const futureDate = new Date(Date.now() + 2 * 86400000)
    .toISOString()
    .slice(0, 10);

  await assert.rejects(
    cancelOwnedCustomerRequest(String(current._id), current.__v, String(id())),
    (error) => error.code === "NOT_FOUND",
  );
  await assert.rejects(
    scheduleAssignedRequest(String(current._id), current.__v, String(id()), {
      date: futureDate,
      slot: "MORNING",
    }),
    (error) => error.code === "NOT_FOUND",
  );
  await assert.rejects(
    recordAssignedCollection(String(current._id), current.__v, String(operatorB), {
      categories: [
        {
          categoryId: String(current.categories[0].categoryId),
          actualKg: "1.250",
        },
      ],
      collectionDate: new Date().toISOString(),
    }),
    (error) => error.code === "NOT_FOUND",
  );
  assert.equal(update.mock.callCount(), 0);

  await scheduleAssignedRequest(
    String(current._id),
    current.__v,
    String(operatorA),
    { date: futureDate, slot: "MORNING" },
  );
  assert.equal(update.mock.calls[0].arguments[0].operatorId, operatorA);

  current.operatorId = null;
  await assert.rejects(
    scheduleAssignedRequest(
      String(current._id),
      current.__v,
      String(operatorA),
      { date: futureDate, slot: "MORNING" },
    ),
    (error) => error.code === "NOT_FOUND",
  );
});

test("a reassignment between read and write prevents the former operator mutation", async (t) => {
  const operatorA = id();
  const current = snapshot("SCHEDULED", operatorA);
  t.mock.method(CollectionRequestModel, "findById", () => ({
    session() {
      return this;
    },
    lean: async () => current,
  }));
  const update = t.mock.method(
    CollectionRequestModel,
    "findOneAndUpdate",
    (filter) => {
      assert.equal(filter._id, current._id);
      assert.equal(filter.operatorId, operatorA);
      assert.equal(filter.__v, current.__v);
      return { lean: async () => null };
    },
  );

  await assert.rejects(
    recordAssignedCollection(
      String(current._id),
      current.__v,
      String(operatorA),
      {
        categories: [
          {
            categoryId: String(current.categories[0].categoryId),
            actualKg: "1.250",
          },
        ],
        collectionDate: new Date().toISOString(),
      },
    ),
    (error) => error.code === "REQUEST_CHANGED",
  );
  assert.equal(update.mock.callCount(), 1);
});
