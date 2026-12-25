import mongoose from "mongoose";
import { z } from "zod";
import { PICKUP_TIME_ZONE } from "../config/pickup-slots.js";
import { BusinessError } from "../errors/business-error.js";
import { toScaledInteger } from "../models/decimal.js";
import {
  CollectionAreaModel,
  CollectionRequestModel,
  PaymentModel,
  RecyclingCenterModel,
  RecyclingRecordModel,
  UserProfileModel,
  WasteCategoryModel,
} from "../models/index.js";
import { dhakaBusinessDate, isCalendarDate } from "../utils/pickup-schedule.js";
import { parseInput } from "../validators/master-data.js";

const dateInput = z
  .string()
  .refine(isCalendarDate, "Use a valid YYYY-MM-DD date");
const rangeInput = z.object({
  from: dateInput.optional(),
  to: dateInput.optional(),
});
const zero = mongoose.Types.Decimal128.fromString("0");
const dayMs = 86400000;

function decimalText(value: unknown, scale: 2 | 3) {
  if (value == null) return "0." + "0".repeat(scale);
  const scaled = toScaledInteger(value, scale);
  if (scaled === null || scaled < 0n)
    throw new Error("Invalid reporting decimal");
  const divisor = 10n ** BigInt(scale);
  return `${scaled / divisor}.${String(scaled % divisor).padStart(scale, "0")}`;
}

function shiftDay(date: string, days: number) {
  return new Date(new Date(date + "T00:00:00Z").getTime() + days * dayMs)
    .toISOString()
    .split("T")[0];
}

// Resolve a calendar midnight using the timezone database, including historical offsets.
function localMidnight(date: string) {
  const utc = new Date(date + "T00:00:00Z").getTime();
  const format = new Intl.DateTimeFormat("en-US", {
    timeZone: PICKUP_TIME_ZONE,
    timeZoneName: "shortOffset",
  });
  let instant = utc;
  for (let i = 0; i < 3; i++) {
    const offset =
      format
        .formatToParts(new Date(instant))
        .find((part) => part.type === "timeZoneName")?.value ?? "GMT";
    const match = /^GMT(?:([+-])(\d{1,2})(?::(\d{2}))?(?::(\d{2}))?)?$/.exec(offset);
    if (!match) throw new Error("Unable to resolve reporting timezone");
    const minutes =
      (Number(match[2] ?? 0) * 60 + Number(match[3] ?? 0)) *
      (match[1] === "-" ? -1 : 1);
    instant = utc - minutes * 60000 - Number(match[4] ?? 0) * (match[1] === "-" ? -1000 : 1000);
  }
  return new Date(instant);
}

export function resolveAnalyticsRange(raw: unknown, now = new Date()) {
  const input = parseInput(rangeInput, raw);
  const to = input.to ?? dhakaBusinessDate(now);
  const from = input.from ?? shiftDay(to, -364);
  const days =
    (new Date(to + "T00:00:00Z").getTime() -
      new Date(from + "T00:00:00Z").getTime()) /
    dayMs;
  if (days < 0 || days > 365)
    throw new BusinessError(
      422,
      "INVALID_DATE_RANGE",
      "Choose an inclusive range of up to 366 days.",
    );
  return {
    from,
    to,
    start: localMidnight(from),
    end: localMidnight(shiftDay(to, 1)),
  };
}

type Range = ReturnType<typeof resolveAnalyticsRange>;
const month = (field: string) => ({
  $dateToString: { format: "%Y-%m", date: field, timezone: PICKUP_TIME_ZONE },
});
const inRange = (range: Range) => ({ $gte: range.start, $lt: range.end });
const actualTotal = {
  $reduce: {
    input: "$categories",
    initialValue: zero,
    in: { $add: ["$$value", { $ifNull: ["$$this.actualKg", zero] }] },
  },
};

// Separate date bases keep requests, collection events, payments and recycling distinct.
export function analyticsPipelines(
  range: Range,
): Record<
  | "requests"
  | "collections"
  | "completions"
  | "revenue"
  | "attempts"
  | "recycling",
  mongoose.PipelineStage[]
> {
  return {
    requests: [
      { $match: { createdAt: inRange(range) } },
      {
        $facet: {
          statuses: [{ $group: { _id: "$requestStatus", count: { $sum: 1 } } }],
          areas: [{ $group: { _id: "$areaId", count: { $sum: 1 } } }],
          payments: [{ $group: { _id: "$paymentStatus", count: { $sum: 1 } } }],
        },
      },
    ],
    collections: [
      { $match: { collectionDate: inRange(range) } },
      { $sort: { collectionDate: -1, _id: 1 } },
      {
        $facet: {
          totals: [
            {
              $group: {
                _id: null,
                count: { $sum: 1 },
                kg: { $sum: actualTotal },
              },
            },
          ],
          monthly: [
            {
              $group: {
                _id: month("$collectionDate"),
                count: { $sum: 1 },
                kg: { $sum: actualTotal },
              },
            },
            { $sort: { _id: 1 } },
          ],
          areas: [
            {
              $group: {
                _id: "$areaId",
                count: { $sum: 1 },
                completed: {
                  $sum: {
                    $cond: [{ $eq: ["$requestStatus", "COMPLETED"] }, 1, 0],
                  },
                },
                kg: { $sum: actualTotal },
              },
            },
          ],
          categories: [
            { $unwind: "$categories" },
            { $match: { "categories.actualKg": { $type: "decimal" } } },
            {
              $group: {
                _id: {
                  id: "$categories.categoryId",
                  name: "$categories.categoryName",
                },
                count: { $sum: 1 },
                kg: { $sum: "$categories.actualKg" },
              },
            },
            { $sort: { kg: -1, "_id.name": 1 } },
          ],
          trends: [
            { $unwind: "$categories" },
            { $match: { "categories.actualKg": { $type: "decimal" } } },
            {
              $group: {
                _id: {
                  month: month("$collectionDate"),
                  id: "$categories.categoryId",
                  name: "$categories.categoryName",
                },
                kg: { $sum: "$categories.actualKg" },
              },
            },
            { $sort: { "_id.month": 1 } },
          ],
        },
      },
    ],
    completions: [
      { $match: { "statusHistory.status": "COMPLETED" } },
      { $unwind: "$statusHistory" },
      {
        $match: {
          "statusHistory.status": "COMPLETED",
          "statusHistory.at": inRange(range),
        },
      },
      {
        $group: { _id: { request: "$_id", month: month("$statusHistory.at") } },
      },
      { $group: { _id: "$_id.month", count: { $sum: 1 } } },
      { $sort: { _id: 1 } },
    ],
    revenue: [
      {
        $match: {
          status: "PAID",
          currency: "BDT",
          verifiedAt: { $type: "date" },
          amount: { $type: "decimal", $gte: zero },
        },
      },
      { $sort: { verifiedAt: 1, _id: 1 } },
      { $group: { _id: "$transactionId", payment: { $first: "$$ROOT" } } },
      { $replaceRoot: { newRoot: "$payment" } },
      { $sort: { verifiedAt: 1, _id: 1 } },
      { $group: { _id: "$requestId", payment: { $first: "$$ROOT" } } },
      { $replaceRoot: { newRoot: "$payment" } },
      { $match: { verifiedAt: inRange(range) } },
      {
        $facet: {
          totals: [
            {
              $group: {
                _id: null,
                amount: { $sum: "$amount" },
                count: { $sum: 1 },
              },
            },
          ],
          monthly: [
            {
              $group: {
                _id: month("$verifiedAt"),
                amount: { $sum: "$amount" },
                count: { $sum: 1 },
              },
            },
            { $sort: { _id: 1 } },
          ],
          providers: [
            {
              $group: {
                _id: { $ifNull: ["$method", "Unspecified"] },
                amount: { $sum: "$amount" },
                count: { $sum: 1 },
              },
            },
          ],
        },
      },
    ],
    attempts: [
      { $match: { createdAt: inRange(range) } },
      { $group: { _id: "$status", count: { $sum: 1 } } },
    ],
    recycling: [
      {
        $match: {
          $or: [
            { status: "PROCESSED", processedAt: inRange(range) },
            { status: "PENDING", createdAt: inRange(range) },
          ],
        },
      },
      {
        $facet: {
          totals: [
            { $match: { status: "PROCESSED" } },
            {
              $group: {
                _id: null,
                count: { $sum: 1 },
                kg: { $sum: "$actualKg" },
                recyclableKg: { $sum: "$recyclableKg" },
                nonRecyclableKg: { $sum: "$nonRecyclableKg" },
              },
            },
          ],
          pending: [{ $match: { status: "PENDING" } }, { $count: "count" }],
          centers: [
            { $match: { status: "PROCESSED" } },
            {
              $group: {
                _id: "$centerId",
                count: { $sum: 1 },
                kg: { $sum: "$actualKg" },
                recyclableKg: { $sum: "$recyclableKg" },
                nonRecyclableKg: { $sum: "$nonRecyclableKg" },
              },
            },
          ],
          categories: [
            { $match: { status: "PROCESSED" } },
            {
              $group: {
                _id: "$categoryId",
                count: { $sum: 1 },
                kg: { $sum: "$actualKg" },
                recyclableKg: { $sum: "$recyclableKg" },
                nonRecyclableKg: { $sum: "$nonRecyclableKg" },
              },
            },
          ],
        },
      },
    ],
  };
}

export async function getPlatformAnalytics(raw: unknown) {
  const range = resolveAnalyticsRange(raw);
  const pipelines = analyticsPipelines(range);
  const [
    requests,
    collections,
    completions,
    revenue,
    attempts,
    recycling,
    customers,
    operators,
    categories,
    areas,
    centers,
  ] = await Promise.all([
    CollectionRequestModel.aggregate(pipelines.requests),
    CollectionRequestModel.aggregate(pipelines.collections),
    CollectionRequestModel.aggregate(pipelines.completions),
    PaymentModel.aggregate(pipelines.revenue),
    PaymentModel.aggregate(pipelines.attempts),
    RecyclingRecordModel.aggregate(pipelines.recycling),
    UserProfileModel.countDocuments({ role: "CUSTOMER" }),
    UserProfileModel.countDocuments({ role: "OPERATOR", isActive: true }),
    WasteCategoryModel.countDocuments(),
    CollectionAreaModel.countDocuments(),
    RecyclingCenterModel.countDocuments(),
  ]);
  const requestRows = requests[0] ?? {};
  const collectionRows = collections[0] ?? {};
  const revenueRows = revenue[0] ?? {};
  const recyclingRows = recycling[0] ?? {};
  const areaIds = new Set<string>([
    ...(requestRows.areas ?? []).map((r: { _id: unknown }) => String(r._id)),
    ...(collectionRows.areas ?? []).map((r: { _id: unknown }) => String(r._id)),
  ]);
  const centerIds = (recyclingRows.centers ?? [])
    .map((r: { _id: unknown }) => r._id)
    .filter((id: unknown) => id != null);
  const [areaNames, centerNames] = await Promise.all([
    areaIds.size
      ? CollectionAreaModel.find({ _id: { $in: [...areaIds] } })
          .select("name")
          .lean()
      : [],
    centerIds.length
      ? RecyclingCenterModel.find({ _id: { $in: centerIds } })
          .select("name")
          .lean()
      : [],
  ]);
  const areaLabels = new Map(areaNames.map((r) => [String(r._id), r.name]));
  const centerLabels = new Map(centerNames.map((r) => [String(r._id), r.name]));
  const weights = (row: {
    _id?: unknown;
    count?: number;
    kg?: unknown;
    recyclableKg?: unknown;
    nonRecyclableKg?: unknown;
  }) => ({
    kg: decimalText(row.kg, 3),
    recyclableKg: decimalText(row.recyclableKg, 3),
    nonRecyclableKg: decimalText(row.nonRecyclableKg, 3),
  });
  return {
    range: { from: range.from, to: range.to, timezone: PICKUP_TIME_ZONE },
    platform: {
      customers,
      activeOperators: operators,
      categories,
      areas,
      centers,
    },
    requests: {
      total: (requestRows.statuses ?? []).reduce(
        (sum: number, r: { count: number }) => sum + r.count,
        0,
      ),
      pendingPayments:
        (requestRows.payments ?? []).find(
          (r: { _id: string }) => r._id === "PENDING",
        )?.count ?? 0,
      statuses: (requestRows.statuses ?? []).map(
        (r: { _id: string; count: number }) => ({
          status: r._id,
          count: r.count,
        }),
      ),
      areas: (requestRows.areas ?? []).map(
        (r: { _id: unknown; count: number }) => ({
          id: String(r._id),
          count: r.count,
        }),
      ),
      paymentStatuses: (requestRows.payments ?? []).map(
        (r: { _id: string; count: number }) => ({
          status: r._id,
          count: r.count,
        }),
      ),
    },
    collections: {
      total: collectionRows.totals?.[0]?.count ?? 0,
      kg: decimalText(collectionRows.totals?.[0]?.kg, 3),
      monthly: (collectionRows.monthly ?? []).map(
        (r: { _id: string; count: number; kg: unknown }) => ({
          month: r._id,
          count: r.count,
          kg: decimalText(r.kg, 3),
        }),
      ),
      completedMonthly: completions.map(
        (r: { _id: string; count: number }) => ({
          month: r._id,
          count: r.count,
        }),
      ),
      areas: (collectionRows.areas ?? []).map(
        (r: {
          _id: unknown;
          count: number;
          completed: number;
          kg: unknown;
        }) => ({
          id: String(r._id),
          name: areaLabels.get(String(r._id)) ?? null,
          count: r.count,
          completed: r.completed,
          kg: decimalText(r.kg, 3),
        }),
      ),
      categories: (collectionRows.categories ?? []).map(
        (r: {
          _id: { id: unknown; name: string };
          count: number;
          kg: unknown;
        }) => ({
          id: String(r._id.id),
          name: r._id.name,
          count: r.count,
          kg: decimalText(r.kg, 3),
        }),
      ),
      trends: (collectionRows.trends ?? []).map(
        (r: {
          _id: { month: string; id: unknown; name: string };
          kg: unknown;
        }) => ({
          month: r._id.month,
          id: String(r._id.id),
          name: r._id.name,
          kg: decimalText(r.kg, 3),
        }),
      ),
    },
    revenue: {
      amount: decimalText(revenueRows.totals?.[0]?.amount, 2),
      count: revenueRows.totals?.[0]?.count ?? 0,
      monthly: (revenueRows.monthly ?? []).map(
        (r: { _id: string; amount: unknown; count: number }) => ({
          month: r._id,
          amount: decimalText(r.amount, 2),
          count: r.count,
        }),
      ),
      providers: (revenueRows.providers ?? []).map(
        (r: { _id: string; amount: unknown; count: number }) => ({
          method: r._id,
          amount: decimalText(r.amount, 2),
          count: r.count,
        }),
      ),
      attempts: attempts.map((r: { _id: string; count: number }) => ({
        status: r._id,
        count: r.count,
      })),
    },
    recycling: {
      ...weights(recyclingRows.totals?.[0] ?? {}),
      count: recyclingRows.totals?.[0]?.count ?? 0,
      pending: recyclingRows.pending?.[0]?.count ?? 0,
      centers: (recyclingRows.centers ?? []).map(
        (r: { _id: unknown; count: number }) => ({
          id: r._id == null ? null : String(r._id),
          name:
            r._id == null ? null : (centerLabels.get(String(r._id)) ?? null),
          count: r.count,
          ...weights(r),
        }),
      ),
      categories: (recyclingRows.categories ?? []).map(
        (r: { _id: unknown; count: number }) => ({
          id: String(r._id),
          count: r.count,
          ...weights(r),
        }),
      ),
    },
  };
}
