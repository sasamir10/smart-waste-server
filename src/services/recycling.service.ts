import mongoose, { type ClientSession } from "mongoose";
import { BusinessError } from "../errors/business-error.js";
import {
  CollectionRequestModel,
  RECYCLING_STATUSES,
  RecyclingCenterModel,
  RecyclingRecordModel,
} from "../models/index.js";
import { objectIdInput, parseInput } from "../validators/master-data.js";
import { withBusinessTransaction } from "./business-transaction.js";
import { readRequest, saveRequestChange } from "./request-persistence.js";
import {
  planRecyclingCompletion,
  planRecyclingProcessing,
  planRecyclingRecord,
  requirePaid,
} from "./recycling-workflow.js";
import { z } from "zod";

// Internal business persistence. No HTTP routes are mounted by this module.
const centerSelection = z.object({
  centerId: objectIdInput.nullable().optional(),
});

async function readActiveCenter(
  centerId: string | null | undefined,
  session: ClientSession,
) {
  if (!centerId) return null;
  // Coordinate selection with concurrent center changes in the transaction.
  return RecyclingCenterModel.findOneAndUpdate(
    { _id: centerId, isActive: true },
    { $inc: { __v: 1 } },
    { session, timestamps: false, new: true },
  ).lean();
}

const recyclingListQuery = z.object({
  page: z.coerce
    .number()
    .int()
    .min(1)
    .max(Math.floor(Number.MAX_SAFE_INTEGER / 100))
    .default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  status: z.enum(RECYCLING_STATUSES).optional(),
  centerId: objectIdInput.optional(),
  requestId: objectIdInput.optional(),
  categoryId: objectIdInput.optional(),
  q: z.string().trim().min(1).max(100).optional(),
  sort: z.enum(["createdAt", "processedAt", "status"]).default("createdAt"),
  order: z.enum(["asc", "desc"]).default("desc"),
}).strict();

export async function listRecyclingRecords(raw: unknown) {
  const query = parseInput(recyclingListQuery, raw);
  const filter = {
    ...(query.status ? { status: query.status } : {}),
    ...(query.centerId ? { centerId: query.centerId } : {}),
    ...(query.requestId ? { requestId: query.requestId } : {}),
    ...(query.categoryId ? { categoryId: query.categoryId } : {}),
    ...(query.q
      ? { notes: new RegExp(query.q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i") }
      : {}),
  };
  const [data, total] = await Promise.all([
    RecyclingRecordModel.find(filter)
      .sort({ [query.sort]: query.order === "asc" ? 1 : -1, _id: 1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit)
      .populate("requestId", "requestNumber")
      .populate("centerId", "name isActive")
      .lean(),
    RecyclingRecordModel.countDocuments(filter),
  ]);
  return {
    data,
    meta: {
      page: query.page,
      limit: query.limit,
      total,
      totalPages: Math.ceil(total / query.limit),
    },
  };
}

export async function createRecyclingRecord(
  requestId: unknown,
  input: unknown,
) {
  const id = parseInput(objectIdInput, requestId);
  const { centerId } = parseInput(centerSelection, input);
  return withBusinessTransaction(async (session) => {
    const request = await readRequest(id, session);
    const center = await readActiveCenter(centerId, session);
    const record = planRecyclingRecord(
      new mongoose.Types.ObjectId(id),
      request,
      input,
      center,
    );
    try {
      const [saved] = await RecyclingRecordModel.create([record], { session });
      return saved.toObject();
    } catch (error) {
      if (
        error instanceof mongoose.mongo.MongoServerError &&
        error.code === 11000
      ) {
        throw new BusinessError(
          409,
          "RECYCLING_EXISTS",
          "This category already has a recycling record.",
        );
      }
      throw error;
    }
  });
}

export async function processRecyclingRecord(
  requestId: unknown,
  recordId: unknown,
) {
  const request = parseInput(objectIdInput, requestId);
  const id = parseInput(objectIdInput, recordId);
  return withBusinessTransaction(async (session) => {
    const parentRequest = await readRequest(request, session);
    requirePaid(parentRequest);
    const record = await RecyclingRecordModel.findOne({
      _id: id,
      requestId: request,
    })
      .session(session)
      .lean();
    if (!record)
      throw new BusinessError(
        404,
        "NOT_FOUND",
        "Recycling record was not found.",
      );
    const change = planRecyclingProcessing(record, new Date());
    const saved = await RecyclingRecordModel.findOneAndUpdate(
      { _id: id, requestId: request, status: "PENDING" },
      { $set: { status: change.status, processedAt: change.processedAt } },
      { new: true, session, runValidators: true },
    ).lean();
    if (!saved)
      throw new BusinessError(
        409,
        "RECYCLING_STATE_CONFLICT",
        "The recycling record changed.",
      );
    return saved;
  });
}

export async function updatePendingRecyclingRecord(
  requestId: unknown,
  recordId: unknown,
  input: unknown,
) {
  const requestKey = parseInput(objectIdInput, requestId);
  const id = parseInput(objectIdInput, recordId);
  const { centerId } = parseInput(centerSelection, input);
  return withBusinessTransaction(async (session) => {
    const request = await readRequest(requestKey, session);
    const existing = await RecyclingRecordModel.findOne({
      _id: id,
      requestId: requestKey,
    })
      .session(session)
      .lean();
    if (!existing)
      throw new BusinessError(
        404,
        "NOT_FOUND",
        "Recycling record was not found.",
      );
    if (existing.status !== "PENDING")
      throw new BusinessError(
        409,
        "RECYCLING_STATE_CONFLICT",
        "Only pending records can be updated.",
      );
    const center = await readActiveCenter(centerId, session);
    const plan = planRecyclingRecord(
      new mongoose.Types.ObjectId(requestKey),
      request,
      input,
      center,
    );
    if (String(plan.categoryId) !== String(existing.categoryId)) {
      throw new BusinessError(
        422,
        "RECYCLING_VALIDATION",
        "The category cannot be changed.",
      );
    }
    const saved = await RecyclingRecordModel.findOneAndUpdate(
      { _id: id, requestId: requestKey, status: "PENDING" },
      {
        $set: {
          recyclableKg: plan.recyclableKg,
          nonRecyclableKg: plan.nonRecyclableKg,
          centerId: plan.centerId,
          notes: plan.notes ?? "",
        },
      },
      { new: true, session, runValidators: true },
    ).lean();
    if (!saved)
      throw new BusinessError(
        409,
        "RECYCLING_STATE_CONFLICT",
        "The recycling record changed.",
      );
    return saved;
  });
}

export async function assertAssignedOperatorRequest(
  requestId: unknown,
  operatorProfileId: string,
) {
  const id = parseInput(objectIdInput, requestId);
  const operatorId = parseInput(objectIdInput, operatorProfileId);
  const resource = await CollectionRequestModel.findById(id)
    .select("_id operatorId")
    .lean();
  if (!resource) {
    throw new BusinessError(404, "NOT_FOUND", "Request was not found.");
  }
  if (!resource.operatorId || String(resource.operatorId) !== operatorId) {
    throw new BusinessError(
      403,
      "FORBIDDEN",
      "You are not allowed to perform this operation.",
    );
  }
}

export async function listRequestRecyclingRecords(requestId: unknown) {
  const id = parseInput(
    objectIdInput,
    requestId instanceof mongoose.Types.ObjectId ? String(requestId) : requestId,
  );
  return RecyclingRecordModel.find({ requestId: id })
    .sort({ createdAt: 1, _id: 1 })
    .populate("centerId", "name isActive")
    .lean();
}

const operatorRecyclingQuery = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(50).default(20),
    requestStatus: z.enum(["PAID", "COMPLETED"]).optional(),
    q: z.string().trim().min(1).max(100).optional(),
  })
  .strict();

export async function listOperatorRecyclingRequests(
  operatorProfileId: string,
  raw: unknown,
) {
  const operatorId = parseInput(objectIdInput, operatorProfileId);
  const query = parseInput(operatorRecyclingQuery, raw);
  const filter: Record<string, unknown> = {
    operatorId,
    paymentStatus: "PAID",
    requestStatus: query.requestStatus ?? { $in: ["PAID", "COMPLETED"] },
  };
  if (query.q) {
    filter.requestNumber = new RegExp(
      query.q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
      "i",
    );
  }
  const [requests, total] = await Promise.all([
    CollectionRequestModel.find(filter)
      .sort({ updatedAt: -1, _id: -1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit)
      .lean(),
    CollectionRequestModel.countDocuments(filter),
  ]);
  const requestIds = requests.map((item) => item._id);
  const records = requestIds.length
    ? await RecyclingRecordModel.find({ requestId: { $in: requestIds } })
        .sort({ createdAt: 1, _id: 1 })
        .populate("centerId", "name isActive")
        .lean()
    : [];
  const byRequest = new Map<string, typeof records>();
  for (const record of records) {
    const key = String(record.requestId);
    const list = byRequest.get(key) ?? [];
    list.push(record);
    byRequest.set(key, list);
  }
  return {
    data: requests.map((item) => ({
      ...item,
      recyclingRecords: byRequest.get(String(item._id)) ?? [],
    })),
    meta: {
      page: query.page,
      limit: query.limit,
      total,
      totalPages: Math.ceil(total / query.limit),
    },
  };
}

export async function completeRecyclingRequest(requestId: unknown) {
  const id = parseInput(objectIdInput, requestId);
  return withBusinessTransaction(async (session) => {
    const request = await readRequest(id, session);
    const records = await RecyclingRecordModel.find({ requestId: id })
      .session(session)
      .lean();
    const entry = planRecyclingCompletion(
      new mongoose.Types.ObjectId(id),
      request,
      records,
      new Date(),
    );
    return saveRequestChange(
      request,
      { set: { requestStatus: "COMPLETED" }, history: [entry] },
      session,
    );
  });
}
