import mongoose, { type ClientSession } from "mongoose";
import { BusinessError } from "../errors/business-error.js";
import { CollectionRequestModel, UserProfileModel } from "../models/index.js";
import { objectIdInput, parseInput } from "../validators/master-data.js";
import {
  assignmentInput,
  requestListQuery,
} from "../validators/request-workflow.js";
import { withBusinessTransaction } from "./business-transaction.js";
import {
  planApproval,
  planCancellation,
  planReassignment,
  planRejection,
  type WorkflowChange,
  type WorkflowSnapshot,
} from "./request-workflow.js";

// Internal business operations. No HTTP routes are mounted for these functions.
function missing(): never {
  throw new BusinessError(404, "NOT_FOUND", "Request was not found.");
}

function conflict(): never {
  throw new BusinessError(
    409,
    "REQUEST_CHANGED",
    "The request changed. Reload it and try again.",
  );
}

export async function getAdminRequest(
  rawId: unknown,
  session?: ClientSession,
): Promise<WorkflowSnapshot> {
  const id = parseInput(objectIdInput, rawId);
  const request = await CollectionRequestModel.findById(id)
    .session(session ?? null)
    .lean();
  if (!request) return missing();
  return request as unknown as WorkflowSnapshot;
}

export async function listAdminRequests(raw: unknown) {
  const query = parseInput(requestListQuery, raw);
  const search = query.q
    ? new RegExp(query.q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i")
    : undefined;
  const filter = {
    ...(query.requestStatus ? { requestStatus: query.requestStatus } : {}),
    ...(query.paymentStatus ? { paymentStatus: query.paymentStatus } : {}),
    ...(search
      ? {
          $or: [{ requestNumber: search }, { "customerSnapshot.name": search }],
        }
      : {}),
  };
  const [data, total] = await Promise.all([
    CollectionRequestModel.find(filter)
      .sort({ createdAt: query.order === "asc" ? 1 : -1, _id: 1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit)
      .lean(),
    CollectionRequestModel.countDocuments(filter),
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

async function saveChange(
  snapshot: WorkflowSnapshot,
  change: WorkflowChange,
  session?: ClientSession,
) {
  if (!Number.isInteger(snapshot.__v)) return conflict();
  const updated = await CollectionRequestModel.findOneAndUpdate(
    {
      _id: snapshot._id,
      __v: snapshot.__v,
      requestStatus: snapshot.requestStatus,
      operatorId: snapshot.operatorId ?? null,
    },
    {
      $set: change.set,
      $inc: { __v: 1 },
      ...(change.history.length
        ? { $push: { statusHistory: { $each: change.history } } }
        : {}),
    },
    { new: true, runValidators: true, ...(session ? { session } : {}) },
  ).lean();
  if (!updated) return conflict();
  return updated;
}

async function assign(
  rawId: unknown,
  version: number,
  raw: unknown,
  reassign: boolean,
) {
  const { operatorId } = parseInput(assignmentInput, raw);
  return withBusinessTransaction(async (session) => {
    const request = await getAdminRequest(rawId, session);
    if (request.__v !== version) return conflict();
    // Coordinate with changes to the candidate profile during assignment.
    const operator = await UserProfileModel.findOneAndUpdate(
      { _id: operatorId, role: "OPERATOR", isActive: true },
      { $inc: { __v: 1 } },
      { session, timestamps: false, new: true },
    ).lean();
    if (!operator)
      throw new BusinessError(
        422,
        "OPERATOR_UNAVAILABLE",
        "Choose an active Operator.",
      );
    const candidate = {
      ...operator,
      _id: new mongoose.Types.ObjectId(operatorId),
    };
    const change = reassign
      ? planReassignment(request, raw, candidate)
      : planApproval(request, raw, candidate, new Date());
    return saveChange(request, change, session);
  });
}

export function approveRequest(id: unknown, version: number, input: unknown) {
  return assign(id, version, input, false);
}

export function reassignRequest(id: unknown, version: number, input: unknown) {
  return assign(id, version, input, true);
}

export async function rejectRequest(
  id: unknown,
  version: number,
  input: unknown,
) {
  const request = await getAdminRequest(id);
  if (request.__v !== version) return conflict();
  return saveChange(request, planRejection(request, input, new Date()));
}

export async function cancelRequest(id: unknown, version: number) {
  const request = await getAdminRequest(id);
  if (request.__v !== version) return conflict();
  return saveChange(request, planCancellation(request, new Date()));
}
