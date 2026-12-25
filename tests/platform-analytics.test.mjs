import assert from "node:assert/strict";
import test from "node:test";
import {
  analyticsPipelines,
  getPlatformAnalytics,
  resolveAnalyticsRange,
} from "../dist/services/platform-analytics.service.js";
import mongoose from "mongoose";
import {
  CollectionAreaModel,
  CollectionRequestModel,
  PaymentModel,
  RecyclingCenterModel,
  RecyclingRecordModel,
  UserProfileModel,
  WasteCategoryModel,
} from "../dist/models/index.js";

test("report dates use inclusive Dhaka calendar days", () => {
  const range = resolveAnalyticsRange({ from: "2026-12-22", to: "2026-12-22" });
  assert.equal(range.start.toISOString(), "2026-12-21T18:00:00.000Z");
  assert.equal(range.end.toISOString(), "2026-12-22T18:00:00.000Z");
  const defaultRange = resolveAnalyticsRange(
    {},
    new Date("2026-12-22T18:30:00Z"),
  );
  assert.equal(defaultRange.to, "2026-12-23");
  assert.throws(() =>
    resolveAnalyticsRange({ from: "2026-02-30", to: "2026-03-01" }),
  );
  assert.throws(() =>
    resolveAnalyticsRange({ from: "2026-12-23", to: "2026-12-22" }),
  );
  assert.throws(() =>
    resolveAnalyticsRange({ from: "2024-01-01", to: "2026-01-01" }),
  );
});

test("report pipelines use actual weights, saved category names and verified payments", () => {
  const range = resolveAnalyticsRange({ from: "2026-01-01", to: "2026-12-31" });
  const pipelines = analyticsPipelines(range);
  const collections = JSON.stringify(pipelines.collections);
  assert.match(collections, /actualKg/);
  assert.match(collections, /categoryName/);
  assert.doesNotMatch(collections, /estimatedKg/);
  assert.equal(pipelines.revenue[0].$match.status, "PAID");
  assert.equal(pipelines.revenue[0].$match.verifiedAt.$type, "date");
  assert.ok(
    pipelines.revenue.some((stage) => stage.$group?._id === "$transactionId"),
  );
  assert.ok(
    pipelines.revenue.some((stage) => stage.$group?._id === "$requestId"),
  );
  assert.match(JSON.stringify(pipelines.recycling), /PROCESSED/);
});

test("report response preserves decimal values and handles empty groups", async () => {
  const originals = [];
  function replace(model, key, implementation) {
    originals.push([model, key, model[key]]);
    model[key] = implementation;
  }
  const decimal = (value) => mongoose.Types.Decimal128.fromString(value);
  let requestCall = 0;
  replace(CollectionRequestModel, "aggregate", async () => {
    requestCall++;
    if (requestCall === 1)
      return [
        { statuses: [{ _id: "PAID", count: 1 }], areas: [], payments: [] },
      ];
    if (requestCall === 2)
      return [
        {
          totals: [{ count: 1, kg: decimal("1.125") }],
          monthly: [],
          areas: [],
          categories: [],
          trends: [],
        },
      ];
    return [];
  });
  replace(PaymentModel, "aggregate", async (pipeline) =>
    pipeline[0].$match.status === "PAID"
      ? [
          {
            totals: [{ amount: decimal("12.30"), count: 1 }],
            monthly: [],
            providers: [],
          },
        ]
      : [],
  );
  replace(RecyclingRecordModel, "aggregate", async () => []);
  for (const model of [
    UserProfileModel,
    WasteCategoryModel,
    CollectionAreaModel,
    RecyclingCenterModel,
  ])
    replace(model, "countDocuments", async () => 0);
  try {
    const report = await getPlatformAnalytics({
      from: "2026-01-01",
      to: "2026-01-31",
    });
    assert.equal(report.collections.kg, "1.125");
    assert.equal(report.revenue.amount, "12.30");
    assert.equal(report.requests.total, 1);
    assert.equal(report.recycling.kg, "0.000");
  } finally {
    for (const [model, key, original] of originals) model[key] = original;
  }
});
