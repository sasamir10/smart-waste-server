import mongoose, { type Types } from "mongoose";
import { BusinessError } from "../errors/business-error.js";
import {
  PLATFORM_CURRENCY,
  type CollectionRequest,
  type RequestStatus,
  type RequestStatusEntry,
  type UserProfile,
} from "../models/index.js";
import { validatePickupSchedule } from "../utils/pickup-schedule.js";
import { parseInput } from "../validators/master-data.js";
import {
  assignmentInput,
  collectionInput,
  rejectionInput,
  scheduleInput,
} from "../validators/request-workflow.js";
import {
  calculateCollectedFee,
  isCustomerCancellationState,
} from "./collection-request.service.js";

export type WorkflowSnapshot = CollectionRequest & {
  _id: Types.ObjectId;
  __v: number;
};
export type OperatorCandidate = Pick<UserProfile, "role" | "isActive"> & {
  _id: Types.ObjectId;
};
export interface WorkflowChange {
  set: Partial<
    Pick<
      CollectionRequest,
      | "operatorId"
      | "requestStatus"
      | "rejectionReason"
      | "schedule"
      | "categories"
      | "collectionDate"
      | "collectionNotes"
      | "proofImage"
      | "finalFee"
      | "currency"
    >
  >;
  history: RequestStatusEntry[];
}

function requireStatus(
  request: WorkflowSnapshot,
  allowed: readonly RequestStatus[],
) {
  if (!allowed.includes(request.requestStatus)) {
    throw new BusinessError(
      409,
      "INVALID_TRANSITION",
      "The request is no longer in an eligible state.",
    );
  }
}

function requireOperator(operator: OperatorCandidate, id: string) {
  if (
    String(operator._id) !== id.toLowerCase() ||
    operator.role !== "OPERATOR" ||
    !operator.isActive
  ) {
    throw new BusinessError(
      422,
      "OPERATOR_UNAVAILABLE",
      "Choose an active Operator.",
    );
  }
}

function transition(status: RequestStatus, now: Date): RequestStatusEntry {
  return { status, at: now };
}

export function planApproval(
  request: WorkflowSnapshot,
  raw: unknown,
  operator: OperatorCandidate,
  now: Date,
): WorkflowChange {
  const { operatorId } = parseInput(assignmentInput, raw);
  requireStatus(request, ["REQUESTED"]);
  requireOperator(operator, operatorId);
  return {
    set: { operatorId: operator._id, requestStatus: "APPROVED" },
    history: [transition("APPROVED", now)],
  };
}

export function planRejection(
  request: WorkflowSnapshot,
  raw: unknown,
  now: Date,
): WorkflowChange {
  const { reason } = parseInput(rejectionInput, raw);
  // Rejection after approval remains an open decision.
  requireStatus(request, ["REQUESTED"]);
  return {
    set: { rejectionReason: reason, requestStatus: "REJECTED" },
    history: [transition("REJECTED", now)],
  };
}

export function planReassignment(
  request: WorkflowSnapshot,
  raw: unknown,
  operator: OperatorCandidate,
): WorkflowChange {
  const { operatorId } = parseInput(assignmentInput, raw);
  requireStatus(request, ["APPROVED", "SCHEDULED"]);
  requireOperator(operator, operatorId);
  // Retain the existing schedule pending an owner decision on reassignment.
  return { set: { operatorId: operator._id }, history: [] };
}

export function planCancellation(
  request: WorkflowSnapshot,
  now: Date,
): WorkflowChange {
  if (!isCustomerCancellationState(request.requestStatus)) {
    throw new BusinessError(
      409,
      "INVALID_TRANSITION",
      "The request can no longer be cancelled.",
    );
  }
  return {
    set: { requestStatus: "CANCELLED" },
    history: [transition("CANCELLED", now)],
  };
}

// Planning functions operate on business data. They do not resolve the acting user.
export function planSchedule(
  request: WorkflowSnapshot,
  raw: unknown,
  now: Date,
): WorkflowChange {
  const input = parseInput(scheduleInput, raw);
  requireStatus(request, ["APPROVED"]);
  const date = validatePickupSchedule(input.date, input.slot, now);
  return {
    set: { schedule: { date, slot: input.slot }, requestStatus: "SCHEDULED" },
    history: [transition("SCHEDULED", now)],
  };
}

export function planCollection(
  request: WorkflowSnapshot,
  raw: unknown,
  now: Date,
): WorkflowChange {
  const input = parseInput(collectionInput, raw);
  requireStatus(request, ["SCHEDULED"]);
  const weights = new Map(
    input.categories.map((item) => [
      item.categoryId.toLowerCase(),
      item.actualKg,
    ]),
  );
  if (
    weights.size !== input.categories.length ||
    weights.size !== request.categories.length ||
    request.categories.some(
      (category) => !weights.has(String(category.categoryId)),
    )
  ) {
    throw new BusinessError(
      422,
      "CATEGORY_MISMATCH",
      "Provide one actual weight for each selected category.",
    );
  }
  const categories = request.categories.map((category) => ({
    ...category,
    actualKg: mongoose.Types.Decimal128.fromString(
      weights.get(String(category.categoryId))!,
    ),
  }));
  const finalFee = calculateCollectedFee(
    categories.map((category) => ({
      actualKg: category.actualKg,
      unitPricePerKg: category.unitPricePerKg,
    })),
  );
  return {
    set: {
      categories,
      finalFee,
      currency: PLATFORM_CURRENCY,
      collectionDate: new Date(input.collectionDate),
      requestStatus: "AWAITING_PAYMENT",
      ...(input.collectionNotes
        ? { collectionNotes: input.collectionNotes }
        : {}),
      ...(input.proofImage ? { proofImage: input.proofImage } : {}),
    },
    history: [
      transition("COLLECTED", now),
      transition("AWAITING_PAYMENT", now),
    ],
  };
}
