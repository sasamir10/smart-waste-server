import assert from "node:assert/strict";
import test from "node:test";
import mongoose from "mongoose";
import { CollectionRequestModel } from "../dist/models/index.js";
import { listAdminRequests } from "../dist/services/admin-requests.service.js";
import { adminRequestListQuery } from "../dist/validators/request-workflow.js";

test("Admin request filters validate dates and identifiers", () => {
  assert.equal(
    adminRequestListQuery.safeParse({ areaId: "invalid" }).success,
    false,
  );
  assert.equal(
    adminRequestListQuery.safeParse({
      createdFrom: "2026-12-24T00:00:00Z",
      createdTo: "2026-12-23T00:00:00Z",
    }).success,
    false,
  );
  assert.equal(
    adminRequestListQuery.safeParse({ sort: "unapproved" }).success,
    false,
  );
  assert.equal(adminRequestListQuery.safeParse({ limit: 101 }).success, false);
});

test("Admin request listing applies filters and pagination to the database query", async (t) => {
  const areaId = String(new mongoose.Types.ObjectId());
  const operatorId = String(new mongoose.Types.ObjectId());
  let filter, sort, skip, limit;
  t.mock.method(CollectionRequestModel, "find", (value) => {
    filter = value;
    return {
      sort(value) {
        sort = value;
        return this;
      },
      skip(value) {
        skip = value;
        return this;
      },
      limit(value) {
        limit = value;
        return this;
      },
      lean: async () => [],
    };
  });
  t.mock.method(CollectionRequestModel, "countDocuments", async () => 0);
  await listAdminRequests({
    areaId,
    operatorId,
    page: "2",
    limit: "10",
    q: "Paper",
    requestStatus: "APPROVED",
    paymentStatus: "UNPAID",
    createdFrom: "2026-12-23T00:00:00Z",
    order: "asc",
  });
  assert.equal(filter.areaId, areaId);
  assert.equal(filter.operatorId, operatorId);
  assert.equal(filter.requestStatus, "APPROVED");
  assert.equal(filter.paymentStatus, "UNPAID");
  assert.equal(filter.createdAt.$gte.toISOString(), "2026-12-23T00:00:00.000Z");
  assert.equal(filter.$or[1]["customerSnapshot.name"].test("Paper"), true);
  assert.equal(sort.createdAt, 1);
  assert.equal(skip, 10);
  assert.equal(limit, 10);
});
