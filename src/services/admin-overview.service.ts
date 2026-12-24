import {
  CollectionAreaModel,
  CollectionRequestModel,
  RecyclingCenterModel,
  UserProfileModel,
  WasteCategoryModel,
} from "../models/index.js";
import { REQUEST_STATUSES } from "../models/shared.js";
import {
  masterListQuery,
  objectIdInput,
  parseInput,
} from "../validators/master-data.js";
import { BusinessError } from "../errors/business-error.js";
import { z } from "zod";

export async function getAdminOverview() {
  const [statuses, activeOperators, categories, areas, centers, recent] =
    await Promise.all([
      CollectionRequestModel.aggregate<{ _id: string; count: number }>([
        { $group: { _id: "$requestStatus", count: { $sum: 1 } } },
      ]),
      UserProfileModel.countDocuments({ role: "OPERATOR", isActive: true }),
      WasteCategoryModel.countDocuments(),
      CollectionAreaModel.countDocuments(),
      RecyclingCenterModel.countDocuments(),
      CollectionRequestModel.find()
        .select(
          "requestNumber requestStatus paymentStatus createdAt customerSnapshot.name",
        )
        .sort({ createdAt: -1, _id: -1 })
        .limit(5)
        .lean(),
    ]);
  const counts = Object.fromEntries(
    REQUEST_STATUSES.map((status) => [status, 0]),
  ) as Record<(typeof REQUEST_STATUSES)[number], number>;
  for (const row of statuses) {
    if (row._id in counts) counts[row._id as keyof typeof counts] = row.count;
  }
  return {
    totalRequests: Object.values(counts).reduce((sum, count) => sum + count, 0),
    activeOperators,
    categories,
    areas,
    centers,
    requestStatuses: counts,
    recent,
  };
}

// Application profile information used to select an Operator for a request.
export async function listOperatorDirectory(raw: unknown) {
  const query = parseInput(
    masterListQuery.extend({
      sort: z.literal("createdAt").default("createdAt"),
    }),
    raw,
  );
  const filter = {
    role: "OPERATOR" as const,
    ...(query.isActive === undefined ? {} : { isActive: query.isActive }),
    ...(query.q
      ? {
          phone: {
            $regex: query.q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
            $options: "i",
          },
        }
      : {}),
  };
  const [data, total] = await Promise.all([
    UserProfileModel.find(filter)
      .select("phone isActive")
      .sort({ createdAt: query.order === "asc" ? 1 : -1, _id: 1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit)
      .lean(),
    UserProfileModel.countDocuments(filter),
  ]);
  return {
    data: data.map((profile) => ({
      id: String(profile._id),
      phone: profile.phone ?? null,
      isActive: profile.isActive,
    })),
    meta: {
      page: query.page,
      limit: query.limit,
      total,
      totalPages: Math.ceil(total / query.limit),
    },
  };
}

export async function getOperatorDirectoryEntry(rawId: unknown) {
  const id = parseInput(objectIdInput, rawId);
  const profile = await UserProfileModel.findOne({ _id: id, role: "OPERATOR" })
    .select("phone isActive")
    .lean();
  if (!profile)
    throw new BusinessError(404, "NOT_FOUND", "Operator was not found.");
  return {
    id: String(profile._id),
    phone: profile.phone ?? null,
    isActive: profile.isActive,
  };
}
