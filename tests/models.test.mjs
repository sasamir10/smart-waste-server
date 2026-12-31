import assert from "node:assert/strict";
import { once } from "node:events";
import { get } from "node:http";
import test from "node:test";
import mongoose from "mongoose";
import {
  UserProfileModel,
  WasteCategoryModel,
  CollectionAreaModel,
  CollectionRequestModel,
  PaymentModel,
  RecyclingCenterModel,
  RecyclingRecordModel,
  NotificationModel,
} from "../dist/models/index.js";
import { app } from "../dist/app.js";

const { Types } = mongoose;

const id = () => new Types.ObjectId();
const image = () => ({
  publicId: "waste/paper",
  url: "https://example.com/paper.jpg",
  width: 100,
});
const category = (categoryId = id()) => ({
  categoryId,
  categoryName: "Paper",
  unitPricePerKg: "12.30",
  estimatedKg: "1.250",
});
const request = () => ({
  requestNumber: "REQ-1",
  customerId: id(),
  areaId: id(),
  customerSnapshot: { name: "Customer", phone: "0123456789" },
  pickup: {
    address: "Road 1",
    cityOrArea: "Dhaka",
    preferredDate: new Date("2026-12-25T00:00:00Z"),
    preferredSlot: "MORNING",
  },
  categories: [category()],
  estimatedFee: "15.38",
  currency: "BDT",
});
const recycling = () => ({
  requestId: id(),
  categoryId: id(),
  operatorId: id(),
  actualKg: "1.250",
  recyclableKg: "1.125",
  nonRecyclableKg: "0.125",
  status: "PROCESSED",
});
const payment = () => ({
  requestId: id(),
  customerId: id(),
  transactionId: "TX-1",
  amount: "15.38",
  currency: "BDT",
  status: "PENDING",
});

async function invalid(Model, data, path) {
  await assert.rejects(new Model(data).validate(), (error) => {
    assert.ok(error.errors[path], `Expected a validation error for ${path}`);
    return true;
  });
}

test("all eight models import and accept valid documents without a database", async () => {
  const samples = [
    [
      UserProfileModel,
      {
        identityId: "identity-1",
        role: "CUSTOMER",
        phone: "0123",
        isActive: true,
      },
    ],
    [
      WasteCategoryModel,
      {
        name: "Paper",
        description: "Paper waste",
        acceptedExamples: ["Newspaper"],
        image: image(),
        pricePerKg: "12.30",
        isActive: true,
      },
    ],
    [
      CollectionAreaModel,
      {
        name: "Area",
        cityOrDistrict: "Dhaka",
        description: "Pickup area",
        isActive: true,
      },
    ],
    [CollectionRequestModel, request()],
    [PaymentModel, payment()],
    [RecyclingCenterModel, { name: "Center", isActive: true }],
    [RecyclingRecordModel, recycling()],
    [
      NotificationModel,
      { recipientId: id(), type: "REQUEST_APPROVED", message: "Approved" },
    ],
  ];
  for (const [Model, data] of samples) await new Model(data).validate();
  const doc = new CollectionRequestModel(request());
  assert.equal(doc.requestStatus, "REQUESTED");
  assert.equal(doc.paymentStatus, "UNPAID");
  assert.equal(doc.operatorId, null);
  assert.equal(doc.schedule, null);
});

test("required fields, conditional fields and enums are validated", async () => {
  await invalid(PaymentModel, { ...payment(), currency: "USD" }, "currency");
  await invalid(
    CollectionRequestModel,
    { ...request(), currency: "USD" },
    "currency",
  );
  await invalid(
    CollectionRequestModel,
    {
      ...request(),
      pickup: { ...request().pickup, preferredSlot: "NIGHT" },
    },
    "pickup.preferredSlot",
  );
  await invalid(
    UserProfileModel,
    { identityId: "x", role: "OPERATOR", isActive: true },
    "phone",
  );
  await new UserProfileModel({
    identityId: "x",
    role: "ADMIN",
    isActive: true,
  }).validate();
  await invalid(
    UserProfileModel,
    { identityId: "x", role: "OTHER", isActive: true },
    "role",
  );
  await invalid(
    CollectionAreaModel,
    {
      name: "  ",
      cityOrDistrict: "Dhaka",
      description: "Area",
      isActive: true,
    },
    "name",
  );
  await invalid(
    WasteCategoryModel,
    {
      name: "Paper",
      description: "Paper",
      acceptedExamples: [],
      image: image(),
      pricePerKg: "1",
      isActive: true,
    },
    "acceptedExamples",
  );
  await invalid(
    WasteCategoryModel,
    {
      name: "Paper",
      description: "Paper",
      acceptedExamples: ["  "],
      image: image(),
      pricePerKg: "1",
      isActive: true,
    },
    "acceptedExamples.0",
  );
  await invalid(
    WasteCategoryModel,
    {
      name: "Paper",
      description: "Paper",
      acceptedExamples: ["Paper"],
      image: { publicId: "x" },
      pricePerKg: "1",
      isActive: true,
    },
    "image.url",
  );
  await invalid(
    CollectionRequestModel,
    { ...request(), requestStatus: "REJECTED" },
    "rejectionReason",
  );
  await new CollectionRequestModel({
    ...request(),
    requestStatus: "REJECTED",
    rejectionReason: "Outside area",
  }).validate();
  await invalid(
    CollectionRequestModel,
    { ...request(), paymentStatus: "CANCELLED" },
    "paymentStatus",
  );
  await invalid(PaymentModel, { ...payment(), status: "SUCCEEDED" }, "status");
  await invalid(
    NotificationModel,
    { recipientId: id(), type: "UNKNOWN", message: "Hello" },
    "type",
  );
});

test("decimal scales and signs are enforced without accepting JS numbers", async () => {
  for (const amount of ["12.301", "-0.01", "NaN", "Infinity", 12.3]) {
    await invalid(PaymentModel, { ...payment(), amount }, "amount");
  }
  await new PaymentModel({
    ...payment(),
    amount: "123456789012345678901234567890.12",
  }).validate();
  for (const estimatedKg of ["0", "-1", "1.2501", 1.25]) {
    await invalid(
      CollectionRequestModel,
      { ...request(), categories: [{ ...category(), estimatedKg }] },
      "categories.0.estimatedKg",
    );
  }
  await new CollectionRequestModel({
    ...request(),
    categories: [{ ...category(), actualKg: "0.000" }],
  }).validate();
  await new CollectionRequestModel({
    ...request(),
    categories: [{ ...category(), actualKg: null }],
  }).validate();
});

test("request categories must be present and distinct", async () => {
  const categoryId = id();
  await invalid(
    CollectionRequestModel,
    { ...request(), categories: [] },
    "categories",
  );
  await invalid(
    CollectionRequestModel,
    { ...request(), categories: [category(categoryId), category(categoryId)] },
    "categories",
  );
});

test("recycling reconciles exact whole grams, including decimal carry", async () => {
  await new RecyclingRecordModel(recycling()).validate();
  await new RecyclingRecordModel({
    ...recycling(),
    actualKg: "0.300",
    recyclableKg: "0.100",
    nonRecyclableKg: "0.200",
  }).validate();
  await invalid(
    RecyclingRecordModel,
    { ...recycling(), nonRecyclableKg: "0.124" },
    "nonRecyclableKg",
  );
  await invalid(
    RecyclingRecordModel,
    { ...recycling(), recyclableKg: "-1" },
    "recyclableKg",
  );
  await invalid(
    RecyclingRecordModel,
    { ...recycling(), nonRecyclableKg: "0.1251" },
    "nonRecyclableKg",
  );
  for (const path of ["actualKg", "recyclableKg", "nonRecyclableKg"]) {
    const doc = RecyclingRecordModel.hydrate(recycling());
    doc[path] = Types.Decimal128.fromString("2.000");
    await assert.rejects(doc.validate(), (error) =>
      Boolean(error.errors[path]),
    );
  }
});

test("collections and indexes match the model contract", () => {
  const specs = [
    [
      UserProfileModel,
      "userProfiles",
      [[{ identityId: 1 }, true], [{ role: 1, isActive: 1 }]],
    ],
    [WasteCategoryModel, "wasteCategories", [[{ isActive: 1, name: 1 }], [{ name: 1 }, true]]],
    [
      CollectionAreaModel,
      "collectionAreas",
      [[{ isActive: 1, cityOrDistrict: 1, name: 1 }], [{ cityOrDistrict: 1, name: 1 }, true]],
    ],
    [
      CollectionRequestModel,
      "collectionRequests",
      [
        [{ requestNumber: 1 }, true],
        [{ customerId: 1, createdAt: 1 }],
        [{ operatorId: 1, requestStatus: 1, createdAt: 1 }],
        [{ requestStatus: 1, paymentStatus: 1, createdAt: 1 }],
        [{ areaId: 1, createdAt: 1 }],
        [{ createdAt: 1 }],
        [{ collectionDate: 1 }],
        [{ "statusHistory.status": 1, "statusHistory.at": 1 }],
      ],
    ],
    [
      PaymentModel,
      "payments",
      [
        [{ transactionId: 1 }, true],
        [{ requestId: 1, createdAt: 1 }],
        [{ customerId: 1, createdAt: 1 }],
        [{ createdAt: 1 }],
        [{ status: 1, verifiedAt: 1 }],
        [{ requestId: 1 }, true, { status: "PAID" }],
      ],
    ],
    [RecyclingCenterModel, "recyclingCenters", [[{ isActive: 1, name: 1 }]]],
    [
      RecyclingRecordModel,
      "recyclingRecords",
      [
        [{ requestId: 1, categoryId: 1 }, true],
        [{ centerId: 1, processedAt: 1 }],
        [{ status: 1, processedAt: 1 }],
        [{ createdAt: 1 }],
      ],
    ],
    [
      NotificationModel,
      "notifications",
      [
        [{ recipientId: 1, createdAt: 1 }],
        [{ recipientId: 1, readAt: 1, createdAt: 1 }],
        [{ recipientId: 1, type: 1, createdAt: 1 }],
        [{ recipientId: 1, dedupeKey: 1 }, true, { dedupeKey: { $type: "string" } }],
      ],
    ],
  ];
  for (const [Model, collection, expected] of specs) {
    assert.equal(Model.collection.name, collection);
    assert.equal(Model.schema.options.autoIndex, false);
    assert.equal(Model.schema.options.autoCreate, false);
    const indexes = Model.schema.indexes();
    assert.equal(indexes.length, expected.length);
    for (const [keys, unique, partial] of expected) {
      const entry = indexes.find(
        ([actual, options]) =>
          JSON.stringify(actual) === JSON.stringify(keys) &&
          Boolean(options.unique) === Boolean(unique) &&
          JSON.stringify(options.partialFilterExpression) ===
            JSON.stringify(partial),
      );
      assert.ok(entry, `Missing index ${collection} ${JSON.stringify(keys)}`);
    }
  }
  for (const Model of [WasteCategoryModel, CollectionAreaModel]) {
    const unique = Model.schema.indexes().find(([, options]) => options.unique);
    assert.equal(unique[1].collation.strength, 2);
  }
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

test("existing health routes work without connecting to a database", async () => {
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    const [liveStatus, live] = await getJson(`${base}/api/health`);
    const [readyStatus, ready] = await getJson(`${base}/api/health/ready`);
    assert.equal(liveStatus, 200);
    assert.equal(live.data.status, "ok");
    assert.equal(readyStatus, 503);
    assert.equal(ready.data.database, "disconnected");
  } finally {
    await new Promise((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});
