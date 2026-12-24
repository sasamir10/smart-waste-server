import type { ClientSession } from "mongoose";
import { BusinessError } from "../errors/business-error.js";
import { CollectionRequestModel } from "../models/index.js";
import { objectIdInput, parseInput } from "../validators/master-data.js";
import type { WorkflowChange, WorkflowSnapshot } from "./request-workflow.js";

export function requestConflict(): never {
  throw new BusinessError(
    409,
    "REQUEST_CHANGED",
    "The request changed. Reload it and try again.",
  );
}

export async function readRequest(
  rawId: unknown,
  session?: ClientSession,
): Promise<WorkflowSnapshot> {
  const id = parseInput(objectIdInput, rawId);
  const request = await CollectionRequestModel.findById(id)
    .session(session ?? null)
    .lean();
  if (!request)
    throw new BusinessError(404, "NOT_FOUND", "Request was not found.");
  return request as unknown as WorkflowSnapshot;
}

// Internal persistence for business changes. HTTP callers are not mounted.
export async function saveRequestChange(
  snapshot: WorkflowSnapshot,
  change: WorkflowChange,
  session?: ClientSession,
) {
  if (!Number.isInteger(snapshot.__v)) return requestConflict();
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
  if (!updated) return requestConflict();
  return updated;
}
