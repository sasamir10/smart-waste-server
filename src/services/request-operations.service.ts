import { CollectionRequestModel } from "../models/index.js";
import { objectIdInput, parseInput } from "../validators/master-data.js";
import {
  requestListQuery,
  operatorListQuery,
} from "../validators/request-workflow.js";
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
import { BusinessError } from "../errors/business-error.js";
import type { PickupSlot } from "../config/pickup-slots.js";

// Internal business operations only. The identifiers select business records.
// These functions are not HTTP handlers and do not establish an acting identity.
async function listRequests(
  selection: { customerId: string } | { operatorId: string },
  raw: unknown,
  operatorFilters?: { areaId?: string; scheduledDate?: string; slot?: PickupSlot },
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
    ...(operatorFilters?.areaId ? { areaId: operatorFilters.areaId } : {}),
    ...(operatorFilters?.scheduledDate
      ? {
          "schedule.date": new Date(
            operatorFilters.scheduledDate + "T00:00:00.000Z",
          ),
        }
      : {}),
    ...(operatorFilters?.slot ? { "schedule.slot": operatorFilters.slot } : {}),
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
  const { areaId, scheduledDate, slot, ...base } = parseInput(
    operatorListQuery,
    query,
  );
  return listRequests(
    { operatorId: parseInput(objectIdInput, operatorId) },
    base,
    { areaId, scheduledDate, slot },
  );
}

async function applyChange(
  id: unknown,
  version: number,
  plan: (request: WorkflowSnapshot, now: Date) => WorkflowChange,
  actor:
    { customerId: string } | { operatorId: string } | undefined = undefined,
) {
  const request = await readRequest(id);
  if (request.__v !== version) return requestConflict();
  if (
    (actor &&
      "customerId" in actor &&
      String(request.customerId) !== actor.customerId) ||
    (actor &&
      "operatorId" in actor &&
      String(request.operatorId) !== actor.operatorId)
  ) {
    throw new BusinessError(404, "NOT_FOUND", "Request was not found.");
  }
  return saveRequestChange(request, plan(request, new Date()));
}

export function cancelCustomerRequest(id: unknown, version: number) {
  return applyChange(id, version, planCancellation);
}

export function cancelOwnedCustomerRequest(
  id: unknown,
  version: number,
  customerId: string,
) {
  return applyChange(id, version, planCancellation, { customerId });
}

export function scheduleRequest(id: unknown, version: number, input: unknown) {
  return applyChange(id, version, (request, now) =>
    planSchedule(request, input, now),
  );
}

export function scheduleAssignedRequest(
  id: unknown,
  version: number,
  operatorId: string,
  input: unknown,
) {
  return applyChange(
    id,
    version,
    (request, now) => planSchedule(request, input, now),
    { operatorId },
  );
}

export function recordCollection(id: unknown, version: number, input: unknown) {
  return applyChange(id, version, (request, now) =>
    planCollection(request, input, now),
  );
}

export function recordAssignedCollection(
  id: unknown,
  version: number,
  operatorId: string,
  input: unknown,
) {
  return applyChange(
    id,
    version,
    (request, now) => planCollection(request, input, now),
    { operatorId },
  );
}
