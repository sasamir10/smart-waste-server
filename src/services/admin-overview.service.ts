import mongoose from "mongoose";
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
import { getAuthDatabase } from "../auth/database.js";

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
      sort: z.enum(["createdAt", "phone", "isActive"]).default("createdAt"),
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
      .select("identityId phone isActive")
      .sort({ createdAt: query.order === "asc" ? 1 : -1, _id: 1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit)
      .lean(),
    UserProfileModel.countDocuments(filter),
  ]);
  let identities = new Map<
    string,
    { name: string | null; email: string | null }
  >();
  try {
    const { database } = getAuthDatabase();
    const identityIds = data
      .map((profile) => profile.identityId)
      .filter((identityId): identityId is string => Boolean(identityId));
    if (identityIds.length) {
      const lookupIds = identityIds.flatMap((identityId) =>
        mongoose.Types.ObjectId.isValid(identityId)
          ? [new mongoose.Types.ObjectId(identityId), identityId]
          : [identityId],
      );
      const users = await database
        .collection<{ _id: string | mongoose.Types.ObjectId; name?: string; email?: string }>("user")
        .find({ _id: { $in: lookupIds } })
        .project({ _id: 1, name: 1, email: 1 })
        .toArray();
      identities = new Map(
        users.map((user) => [
          String(user._id),
          {
            name: typeof user.name === "string" ? user.name : null,
            email: typeof user.email === "string" ? user.email : null,
          },
        ]),
      );
    }
  } catch {
    identities = new Map();
  }
  return {
    data: data.map((profile) => {
      const identity = identities.get(profile.identityId);
      return {
        id: String(profile._id),
        identityId: profile.identityId,
        name: identity?.name ?? null,
        email: identity?.email ?? null,
        phone: profile.phone ?? null,
        isActive: profile.isActive,
      };
    }),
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
    .select("identityId phone isActive")
    .lean();
  if (!profile)
    throw new BusinessError(404, "NOT_FOUND", "Operator was not found.");
  let identity: { name: string | null; email: string | null } | null = null;
  try {
    const { database } = getAuthDatabase();
    const lookupIds = mongoose.Types.ObjectId.isValid(profile.identityId)
      ? [new mongoose.Types.ObjectId(profile.identityId), profile.identityId]
      : [profile.identityId];
    const user = await database
      .collection<{ _id: string | mongoose.Types.ObjectId; name?: string; email?: string }>("user")
      .findOne(
        { _id: { $in: lookupIds } },
        { projection: { _id: 1, name: 1, email: 1 } },
      );
    if (user) {
      identity = {
        name: typeof user.name === "string" ? user.name : null,
        email: typeof user.email === "string" ? user.email : null,
      };
    }
  } catch {
    identity = null;
  }
  return {
    id: String(profile._id),
    identityId: profile.identityId,
    name: identity?.name ?? null,
    email: identity?.email ?? null,
    phone: profile.phone ?? null,
    isActive: profile.isActive,
  };
}
