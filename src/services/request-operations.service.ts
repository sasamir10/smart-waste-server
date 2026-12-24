import { CollectionRequestModel } from "../models/index.js";
import { objectIdInput, parseInput } from "../validators/master-data.js";
import { requestListQuery } from "../validators/request-workflow.js";
import {
  readRequest,
  requestConflict,
  saveRequestChange,
} from "./request-persistence.js";
import {
  planCancellation,
  planCollection,
  planSchedule,
  type WorkflowChange,
  type WorkflowSnapshot,
} from "./request-workflow.js";

// Internal business operations only. The identifiers select business records.
// These functions are not HTTP handlers and do not establish an acting identity.
async function listRequests(
  selection: { customerId: string } | { operatorId: string },
  raw: unknown,
) {
  const query = parseInput(requestListQuery, raw);
  const search = query.q
    ? new RegExp(query.q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i")
    : undefined;
  const filter = {
    ...selection,
    ...(query.requestStatus ? { requestStatus: query.requestStatus } : {}),
    ...(query.paymentStatus ? { paymentStatus: query.paymentStatus } : {}),
    ...(search ? { requestNumber: search } : {}),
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

export function listCustomerRequests(customerId: unknown, query: unknown) {
  return listRequests(
    { customerId: parseInput(objectIdInput, customerId) },
    query,
  );
}

export function listOperatorRequests(operatorId: unknown, query: unknown) {
  return listRequests(
    { operatorId: parseInput(objectIdInput, operatorId) },
    query,
  );
}

async function applyChange(
  id: unknown,
  version: number,
  plan: (request: WorkflowSnapshot, now: Date) => WorkflowChange,
) {
  const request = await readRequest(id);
  if (request.__v !== version) return requestConflict();
  return saveRequestChange(request, plan(request, new Date()));
}

export function cancelCustomerRequest(id: unknown, version: number) {
  return applyChange(id, version, planCancellation);
}

export function scheduleRequest(id: unknown, version: number, input: unknown) {
  return applyChange(id, version, (request, now) =>
    planSchedule(request, input, now),
  );
}

export function recordCollection(id: unknown, version: number, input: unknown) {
  return applyChange(id, version, (request, now) =>
    planCollection(request, input, now),
  );
}
