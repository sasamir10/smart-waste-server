import mongoose from "mongoose";
import { BusinessError } from "../errors/business-error.js";
import { CollectionRequestModel, UserProfileModel } from "../models/index.js";
import { parseInput } from "../validators/master-data.js";
import {
  assignmentInput,
  adminRequestListQuery,
} from "../validators/request-workflow.js";
import { withBusinessTransaction } from "./business-transaction.js";
import {
  planApproval,
  planCancellation,
  planReassignment,
  planRejection,
} from "./request-workflow.js";
import {
  readRequest,
  requestConflict,
  saveRequestChange,
} from "./request-persistence.js";

// Internal business operations. No HTTP routes are mounted for these functions.
export const getAdminRequest = readRequest;

export async function listAdminRequests(raw: unknown) {
  const query = parseInput(adminRequestListQuery, raw);
  const search = query.q
    ? new RegExp(query.q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i")
    : undefined;
  const filter = {
    ...(query.areaId ? { areaId: query.areaId } : {}),
    ...(query.operatorId ? { operatorId: query.operatorId } : {}),
    ...(query.createdFrom || query.createdTo
      ? {
          createdAt: {
            ...(query.createdFrom ? { $gte: new Date(query.createdFrom) } : {}),
            ...(query.createdTo ? { $lte: new Date(query.createdTo) } : {}),
          },
        }
      : {}),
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

async function assign(
  rawId: unknown,
  version: number,
  raw: unknown,
  reassign: boolean,
) {
  const { operatorId } = parseInput(assignmentInput, raw);
  return withBusinessTransaction(async (session) => {
    const request = await getAdminRequest(rawId, session);
    if (request.__v !== version) return requestConflict();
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
    return saveRequestChange(request, change, session);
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
  if (request.__v !== version) return requestConflict();
  return saveRequestChange(request, planRejection(request, input, new Date()));
}

export async function cancelRequest(id: unknown, version: number) {
  const request = await getAdminRequest(id);
  if (request.__v !== version) return requestConflict();
  return saveRequestChange(request, planCancellation(request, new Date()));
}
