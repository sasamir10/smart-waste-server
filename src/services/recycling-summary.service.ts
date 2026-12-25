import { RecyclingRecordModel } from "../models/index.js";

// Summaries count only processed weights. Pending records are counted separately.
// Decimal128 values remain decimal values throughout the aggregation.
export async function getRecyclingSummary() {
  const [result] = await RecyclingRecordModel.aggregate([
    {
      $facet: {
        totals: [
          { $match: { status: "PROCESSED" } },
          {
            $group: {
              _id: null,
              processedKg: { $sum: "$actualKg" },
              recyclableKg: { $sum: "$recyclableKg" },
              nonRecyclableKg: { $sum: "$nonRecyclableKg" },
              count: { $sum: 1 },
            },
          },
        ],
        pending: [{ $match: { status: "PENDING" } }, { $count: "count" }],
        centers: [
          { $match: { status: "PROCESSED" } },
          {
            $group: {
              _id: "$centerId",
              processedKg: { $sum: "$actualKg" },
              recyclableKg: { $sum: "$recyclableKg" },
              nonRecyclableKg: { $sum: "$nonRecyclableKg" },
              count: { $sum: 1 },
            },
          },
          { $sort: { _id: 1 } },
        ],
        categories: [
          { $match: { status: "PROCESSED" } },
          {
            $group: {
              _id: "$categoryId",
              processedKg: { $sum: "$actualKg" },
              recyclableKg: { $sum: "$recyclableKg" },
              nonRecyclableKg: { $sum: "$nonRecyclableKg" },
              count: { $sum: 1 },
            },
          },
          { $sort: { _id: 1 } },
        ],
      },
    },
  ]);
  return {
    totals: result?.totals?.[0] ?? null,
    pendingCount: result?.pending?.[0]?.count ?? 0,
    centers: result?.centers ?? [],
    categories: result?.categories ?? [],
  };
}
