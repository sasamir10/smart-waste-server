import mongoose from "mongoose";
import { z } from "zod";
import { BusinessError } from "../errors/business-error.js";
import { toScaledInteger } from "../models/decimal.js";
import type {
  CollectionRequest,
  RecyclingCenter,
  RecyclingRecord,
  RequestStatusEntry,
} from "../models/index.js";
import { objectIdInput, parseInput } from "../validators/master-data.js";

const weight = z
  .string()
  .regex(/^\d+(?:\.\d{1,3})?$/)
  .refine((value) => {
    try {
      return (
        toScaledInteger(mongoose.Types.Decimal128.fromString(value), 3) !== null
      );
    } catch {
      return false;
    }
  }, "Weight must fit Decimal128 at three decimal places");

const splitInput = z.object({
  categoryId: objectIdInput,
  recyclableKg: weight,
  nonRecyclableKg: weight,
  centerId: objectIdInput.nullable().optional(),
  notes: z.string().trim().optional(),
});

function conflict(message: string): never {
  throw new BusinessError(409, "RECYCLING_STATE_CONFLICT", message);
}

function invalid(message: string): never {
  throw new BusinessError(422, "RECYCLING_VALIDATION", message);
}

function grams(value: mongoose.Types.Decimal128 | null | undefined): bigint {
  const result = toScaledInteger(value, 3);
  if (result === null || result < 0n) invalid("Invalid stored weight.");
  return result;
}

export function requirePaid(request: CollectionRequest) {
  if (request.requestStatus !== "PAID" || request.paymentStatus !== "PAID") {
    conflict("Recycling requires a paid collection request.");
  }
}

// Plans a category record from the saved collection snapshot, never from a
// caller-supplied actual weight. The caller supplies the persisted center, if any.
export function planRecyclingRecord(
  requestId: mongoose.Types.ObjectId,
  request: CollectionRequest,
  raw: unknown,
  center: (RecyclingCenter & { _id: mongoose.Types.ObjectId }) | null,
): RecyclingRecord {
  requirePaid(request);
  if (!request.operatorId) conflict("The collection has no assigned Operator.");
  const input = parseInput(splitInput, raw);
  const category = request.categories.find(
    (item) => String(item.categoryId) === input.categoryId.toLowerCase(),
  );
  if (!category?.actualKg)
    invalid("The category has no recorded collection weight.");
  if (
    input.centerId &&
    (!center ||
      String(center._id) !== input.centerId.toLowerCase() ||
      !center.isActive)
  ) {
    invalid("Choose an active recycling center.");
  }
  const recyclableKg = mongoose.Types.Decimal128.fromString(input.recyclableKg);
  const nonRecyclableKg = mongoose.Types.Decimal128.fromString(
    input.nonRecyclableKg,
  );
  if (
    grams(recyclableKg) + grams(nonRecyclableKg) !==
    grams(category.actualKg)
  ) {
    invalid(
      "Recyclable and non-recyclable weights must equal collected weight.",
    );
  }
  return {
    requestId,
    categoryId: category.categoryId,
    operatorId: request.operatorId,
    actualKg: category.actualKg,
    recyclableKg,
    nonRecyclableKg,
    centerId: input.centerId ? center!._id : null,
    ...(input.notes ? { notes: input.notes } : {}),
    status: "PENDING",
    processedAt: null,
  };
}

export function planRecyclingProcessing(
  record: RecyclingRecord,
  now: Date,
): RecyclingRecord {
  if (record.status !== "PENDING")
    conflict("Only pending records can be processed.");
  if (
    grams(record.recyclableKg) + grams(record.nonRecyclableKg) !==
    grams(record.actualKg)
  ) {
    invalid("Recycling weights do not reconcile.");
  }
  return { ...record, status: "PROCESSED", processedAt: now };
}

// Returns the status change only after every saved category is accounted for.
export function planRecyclingCompletion(
  requestId: mongoose.Types.ObjectId,
  request: CollectionRequest,
  records: readonly RecyclingRecord[],
  now: Date,
): RequestStatusEntry {
  requirePaid(request);
  const byCategory = new Map(
    records.map((record) => [String(record.categoryId), record]),
  );
  if (
    records.length !== request.categories.length ||
    byCategory.size !== records.length
  ) {
    conflict("Every selected category must be processed exactly once.");
  }
  for (const category of request.categories) {
    const record = byCategory.get(String(category.categoryId));
    if (
      !record ||
      String(record.requestId) !== String(requestId) ||
      record.status !== "PROCESSED" ||
      !record.processedAt ||
      !category.actualKg
    ) {
      conflict("Every selected category must be processed.");
    }
    if (
      grams(record.actualKg) !== grams(category.actualKg) ||
      grams(record.recyclableKg) + grams(record.nonRecyclableKg) !==
        grams(category.actualKg)
    ) {
      invalid("Recycling weights must match the saved collection.");
    }
  }
  return { status: "COMPLETED", at: now };
}
