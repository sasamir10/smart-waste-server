import assert from "node:assert/strict";
import { once } from "node:events";
import { get } from "node:http";
import test from "node:test";
import mongoose from "mongoose";
import { app } from "../dist/app.js";
import { PICKUP_SLOTS } from "../dist/config/pickup-slots.js";
import {
  dhakaBusinessDate,
  validatePickupSchedule,
} from "../dist/utils/pickup-schedule.js";
import {
  CollectionAreaModel,
  CollectionRequestModel,
  RecyclingCenterModel,
  RecyclingRecordModel,
  WasteCategoryModel,
} from "../dist/models/index.js";
import {
  buildRequestDraft,
  calculateEstimatedFee,
  createCollectionRequest,
  isCustomerCancellationState,
} from "../dist/services/collection-request.service.js";
import {
  createArea,
  createCenter,
  deleteUnusedArea,
  deleteUnusedCategory,
  deleteUnusedCenter,
  updateArea,
  updateCategory,
  updateCenter,
} from "../dist/services/master-data.service.js";
import { createRequestInput } from "../dist/validators/collection-request.js";

const { Decimal128, ObjectId } = mongoose.Types;
const decimal = (value) => Decimal128.fromString(value);
const id = () => new ObjectId();
const now = new Date("2026-12-22T20:00:00Z");
const policy = {
  minDaysAhead: 1,
  maxDaysAhead: 30,
};

function fixture() {
  const first = {
    _id: id(),
    name: "Paper",
    pricePerKg: decimal("12.30"),
    isActive: true,
  };
  const second = {
    _id: id(),
    name: "Glass",
    pricePerKg: decimal("8.00"),
    isActive: true,
  };
  const area = { _id: id(), isActive: true };
  const customer = { id: id(), name: "Customer", phone: "0123456789" };
  const input = {
    categories: [
      { categoryId: String(first._id), estimatedKg: "1.250" },
      { categoryId: String(second._id), estimatedKg: "0.125" },
    ],
    areaId: String(area._id),
    pickup: {
      address: "Road 1",
      cityOrArea: "Dhaka",
      preferredDate: "2026-12-24",
      preferredSlot: "MORNING",
    },
  };
  return { first, second, area, customer, input };
}

function draft(f, input = f.input) {
  return buildRequestDraft(
    createRequestInput.parse(input),
    f.customer,
    [f.first, f.second],
    f.area,
    policy,
    "SW-TEST",
    now,
  );
}

test("BDT estimates round half up once after summing", () => {
  const fee = (...pairs) =>
    calculateEstimatedFee(
      pairs.map(([kg, price]) => ({
        estimatedKg: decimal(kg),
        unitPricePerKg: decimal(price),
      })),
    ).toString();
  for (const [kg, expected] of [
    ["0.001", "0.00"],
    ["0.499", "0.00"],
    ["0.500", "0.01"],
    ["0.501", "0.01"],
    ["1.500", "0.02"],
  ])
    assert.equal(fee([kg, "0.01"]), expected);
  assert.equal(fee(["1.250", "12.30"], ["0.125", "8.00"]), "16.38");
  assert.equal(fee(["0.500", "0.01"], ["0.500", "0.01"]), "0.01");
  assert.equal(fee(["1.000", "0.00"]), "0.00");
  assert.throws(() => fee(["0.000", "1.00"]));
  assert.throws(() => fee(["1.000", "-1.00"]));
  assert.throws(() => fee(["1.0001", "1.00"]));
  assert.throws(() => fee(["1.000", "1.001"]));
  assert.equal(draft(fixture()).currency, "BDT");
});

test("approved pickup slots and Dhaka calendar dates", () => {
  assert.deepEqual(PICKUP_SLOTS, {
    MORNING: { start: "09:00", end: "12:00" },
    AFTERNOON: { start: "12:00", end: "15:00" },
    EVENING: { start: "15:00", end: "18:00" },
  });
  const beforeMidnight = new Date("2026-12-22T17:59:59Z");
  const afterMidnight = new Date("2026-12-22T18:00:00Z");
  assert.equal(dhakaBusinessDate(beforeMidnight), "2026-12-22");
  assert.equal(dhakaBusinessDate(afterMidnight), "2026-12-23");
  for (const slot of Object.keys(PICKUP_SLOTS)) {
    assert.equal(
      validatePickupSchedule("2026-12-23", slot, afterMidnight).toISOString(),
      "2026-12-23T00:00:00.000Z",
    );
    assert.equal(
      createRequestInput.safeParse({
        ...fixture().input,
        pickup: { ...fixture().input.pickup, preferredSlot: slot },
      }).success,
      true,
    );
  }
  for (const slot of ["morning", "NIGHT", ""]) {
    assert.throws(() =>
      validatePickupSchedule("2026-12-23", slot, afterMidnight),
    );
  }
  for (const date of ["2026-12-22", "2026-02-30", "2026-2-03", "invalid"]) {
    assert.throws(() => validatePickupSchedule(date, "MORNING", afterMidnight));
  }
  assert.equal(
    validatePickupSchedule(
      "2026-12-22",
      "MORNING",
      beforeMidnight,
    ).toISOString(),
    "2026-12-22T00:00:00.000Z",
  );
  assert.throws(() =>
    validatePickupSchedule("2026-12-23", "MORNING", afterMidnight, {
      minDaysAhead: 1,
    }),
  );
  assert.equal(
    validatePickupSchedule(
      "2100-01-01",
      "EVENING",
      afterMidnight,
    ).toISOString(),
    "2100-01-01T00:00:00.000Z",
  );
});

test("request snapshots and totals use exact decimal values", () => {
  const f = fixture();
  const result = draft(f);
  assert.equal(result.estimatedFee.toString(), "16.38");
  assert.equal(result.currency, "BDT");
  assert.equal(result.requestStatus, "REQUESTED");
  assert.equal(result.paymentStatus, "UNPAID");
  assert.equal(result.statusHistory[0].status, "REQUESTED");
  assert.equal(
    result.pickup.preferredDate.toISOString(),
    "2026-12-24T00:00:00.000Z",
  );
  f.first.name = "Changed";
  f.first.pricePerKg = decimal("99.00");
  assert.equal(result.categories[0].categoryName, "Paper");
  assert.equal(result.categories[0].unitPricePerKg.toString(), "12.30");
  assert.equal(
    calculateEstimatedFee([
      { estimatedKg: decimal("0.050"), unitPricePerKg: decimal("0.10") },
      { estimatedKg: decimal("0.050"), unitPricePerKg: decimal("0.10") },
    ]).toString(),
    "0.01",
  );
});

test("request inputs and pickup rules are validated", () => {
  const f = fixture();
  const entry = f.input.categories[0];
  for (const categories of [
    [entry, entry],
    [{ ...entry, estimatedKg: "0.000" }],
    [{ ...entry, estimatedKg: "1.25" }],
    [{ ...entry, estimatedKg: "1.2501" }],
  ])
    assert.equal(
      createRequestInput.safeParse({ ...f.input, categories }).success,
      false,
    );
  assert.equal(
    createRequestInput.safeParse({
      ...f.input,
      customerId: String(f.customer.id),
    }).success,
    false,
  );
  assert.equal(
    createRequestInput.safeParse({ ...f.input, requestStatus: "PAID" }).success,
    false,
  );
  assert.throws(() =>
    draft(f, {
      ...f.input,
      pickup: { ...f.input.pickup, preferredSlot: "other" },
    }),
  );
  // At 20:00 UTC, the next calendar day has already begun in Dhaka.
  assert.throws(() =>
    draft(f, {
      ...f.input,
      pickup: { ...f.input.pickup, preferredDate: "2026-12-23" },
    }),
  );
  f.first.isActive = false;
  assert.throws(() => draft(f));
  f.first.isActive = true;
  f.area.isActive = false;
  assert.throws(() => draft(f));
  assert.deepEqual(
    [
      "REQUESTED",
      "APPROVED",
      "SCHEDULED",
      "REJECTED",
      "COLLECTED",
      "AWAITING_PAYMENT",
      "PAID",
      "COMPLETED",
      "CANCELLED",
    ].map(isCustomerCancellationState),
    [true, true, true, false, false, false, false, false, false],
  );
});

test("request creation retries a number collision and saves the snapshot", async (t) => {
  const f = fixture();
  f.input.pickup.preferredDate = new Date(Date.now() + 3 * 86400000)
    .toISOString()
    .slice(0, 10);
  const session = {
    withTransaction: async (operation) => operation(),
    endSession: async () => {},
  };
  t.mock.method(mongoose, "startSession", async () => session);
  t.mock.method(WasteCategoryModel, "findOneAndUpdate", async ({ _id }) =>
    [f.first, f.second].find((category) => String(category._id) === _id),
  );
  t.mock.method(CollectionAreaModel, "findOneAndUpdate", async () => f.area);
  const numbers = [];
  t.mock.method(CollectionRequestModel.prototype, "save", async function () {
    await this.validate();
    numbers.push(this.requestNumber);
    if (numbers.length === 1) {
      throw new mongoose.mongo.MongoServerError({
        code: 11000,
        keyPattern: { requestNumber: 1 },
      });
    }
    return this;
  });
  const result = await createCollectionRequest(f.input, f.customer, policy);
  assert.equal(numbers.length, 2);
  assert.match(result.requestNumber, /^SW-\d{8}-[0-9A-F]{12}$/);
  assert.notEqual(numbers[0], numbers[1]);
  assert.equal(result.estimatedFee.toString(), "16.38");
  assert.equal(String(result.customerId), String(f.customer.id));
});

test("category changes validate price and preserve the document shape", async (t) => {
  const category = new WasteCategoryModel({
    name: "Paper",
    description: "Paper waste",
    acceptedExamples: ["Paper"],
    image: { publicId: "paper", url: "https://example.com/paper.jpg" },
    pricePerKg: "12.30",
    isActive: true,
  });
  t.mock.method(WasteCategoryModel, "findById", async () => category);
  t.mock.method(category, "save", async () => category);
  await assert.rejects(
    updateCategory(String(category._id), { pricePerKg: "-1.00" }),
  );
  await assert.rejects(
    updateCategory(String(category._id), { pricePerKg: "1.001" }),
  );
  await updateCategory(String(category._id), {
    pricePerKg: "15",
    isActive: false,
  });
  assert.equal(category.pricePerKg.toString(), "15.00");
  assert.equal(category.isActive, false);
});

test("area and center changes retain validated business fields", async (t) => {
  t.mock.method(CollectionAreaModel.prototype, "save", async function () {
    return this;
  });
  t.mock.method(RecyclingCenterModel.prototype, "save", async function () {
    return this;
  });
  const area = await createArea({
    name: " North ",
    cityOrDistrict: "Dhaka",
    description: "North area",
    isActive: true,
  });
  const center = await createCenter({ name: " Center ", isActive: true });
  t.mock.method(CollectionAreaModel, "findById", async () => area);
  t.mock.method(RecyclingCenterModel, "findById", async () => center);
  await updateArea(String(area._id), { isActive: false });
  await updateCenter(String(center._id), {
    location: "Dhaka",
    isActive: false,
  });
  assert.equal(area.name, "North");
  assert.equal(area.isActive, false);
  assert.equal(center.name, "Center");
  assert.equal(center.location, "Dhaka");
  assert.equal(center.isActive, false);
  await assert.rejects(
    createArea({
      name: " ",
      cityOrDistrict: "Dhaka",
      description: "Area",
      isActive: true,
    }),
  );
  await assert.rejects(createCenter({ name: "Center", isActive: "false" }));
});

test("referenced categories are retained", async (t) => {
  const session = {
    withTransaction: async (operation) => operation(),
    endSession: async () => {},
  };
  t.mock.method(mongoose, "startSession", async () => session);
  t.mock.method(WasteCategoryModel, "findOneAndUpdate", async () => ({
    _id: id(),
  }));
  t.mock.method(CollectionRequestModel, "exists", () => ({
    session: async () => ({ _id: id() }),
  }));
  const deletion = t.mock.method(
    WasteCategoryModel,
    "deleteOne",
    async () => ({}),
  );
  await assert.rejects(
    deleteUnusedCategory(String(id())),
    (error) => error.code === "RESOURCE_IN_USE",
  );
  assert.equal(deletion.mock.callCount(), 0);
});

test("referenced areas and centers are retained", async (t) => {
  const session = {
    withTransaction: async (operation) => operation(),
    endSession: async () => {},
  };
  t.mock.method(mongoose, "startSession", async () => session);
  t.mock.method(CollectionAreaModel, "findOneAndUpdate", async () => ({
    _id: id(),
  }));
  t.mock.method(RecyclingCenterModel, "findOneAndUpdate", async () => ({
    _id: id(),
  }));
  t.mock.method(CollectionRequestModel, "exists", () => ({
    session: async () => ({ _id: id() }),
  }));
  t.mock.method(RecyclingRecordModel, "exists", () => ({
    session: async () => ({ _id: id() }),
  }));
  const areaDeletion = t.mock.method(
    CollectionAreaModel,
    "deleteOne",
    async () => ({}),
  );
  const centerDeletion = t.mock.method(
    RecyclingCenterModel,
    "deleteOne",
    async () => ({}),
  );
  await assert.rejects(
    deleteUnusedArea(String(id())),
    (error) => error.code === "RESOURCE_IN_USE",
  );
  await assert.rejects(
    deleteUnusedCenter(String(id())),
    (error) => error.code === "RESOURCE_IN_USE",
  );
  assert.equal(areaDeletion.mock.callCount(), 0);
  assert.equal(centerDeletion.mock.callCount(), 0);
});

function getJson(url) {
  return new Promise((resolve, reject) => {
    get(url, (response) => {
      let body = "";
      response.setEncoding("utf8");
      response.on("data", (chunk) => {
        body += chunk;
      });
      response.on("end", () => {
        try {
          resolve([response.statusCode, JSON.parse(body)]);
        } catch (error) {
          reject(error);
        }
      });
    }).on("error", reject);
  });
}

test("public catalog returns active category views and validates details", async (t) => {
  const category = {
    _id: id(),
    name: "Paper",
    description: "Paper waste",
    acceptedExamples: ["Paper"],
    image: { publicId: "paper", url: "https://example.com/paper.jpg" },
    pricePerKg: decimal("12.30"),
    isActive: true,
  };
  t.mock.method(WasteCategoryModel, "find", () => ({
    sort() {
      return this;
    },
    skip() {
      return this;
    },
    limit() {
      return this;
    },
    lean: async () => [category],
  }));
  t.mock.method(WasteCategoryModel, "countDocuments", async () => 1);
  t.mock.method(WasteCategoryModel, "findOne", () => ({
    lean: async () => null,
  }));
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const base =
      "http://127.0.0.1:" + server.address().port + "/api/v1/categories";
    const [status, body] = await getJson(base);
    assert.equal(status, 200);
    assert.equal(body.data[0].pricePerKg, "12.30");
    assert.equal(body.meta.total, 1);
    assert.equal((await getJson(base + "/invalid"))[0], 422);
    assert.equal((await getJson(base + "/" + id()))[0], 404);
  } finally {
    await new Promise((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});
