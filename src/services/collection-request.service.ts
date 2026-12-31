import { randomBytes } from "node:crypto";
import mongoose, { type Types } from "mongoose";
import { BusinessError } from "../errors/business-error.js";
import {
  CollectionAreaModel,
  CollectionRequestModel,
  PLATFORM_CURRENCY,
  WasteCategoryModel,
  type CollectionArea,
  type CollectionRequest,
  type WasteCategory,
} from "../models/index.js";
import { toScaledInteger } from "../models/decimal.js";
import {
  createRequestInput,
  type CreateRequestInput,
} from "../validators/collection-request.js";
import { parseInput } from "../validators/master-data.js";
import {
  validatePickupSchedule,
  type PickupDateBounds,
} from "../utils/pickup-schedule.js";
import { withBusinessTransaction } from "./business-transaction.js";

export type PickupPolicy = PickupDateBounds;

// Supplied by the future application identity integration.
export interface CustomerSnapshotInput {
  id: Types.ObjectId;
  name: string;
  phone: string;
}

type CategorySnapshotSource = Pick<
  WasteCategory,
  "name" | "pricePerKg" | "isActive"
> & {
  _id: Types.ObjectId;
};
type AreaSource = Pick<CollectionArea, "isActive"> & { _id: Types.ObjectId };

export function calculateEstimatedFee(
  items: { estimatedKg: Types.Decimal128; unitPricePerKg: Types.Decimal128 }[],
): Types.Decimal128 {
  return calculateTotalFee(
    items.map(({ estimatedKg, unitPricePerKg }) => ({
      kg: estimatedKg,
      unitPricePerKg,
    })),
    false,
  );
}

export function calculateCollectedFee(
  items: { actualKg: Types.Decimal128; unitPricePerKg: Types.Decimal128 }[],
): Types.Decimal128 {
  return calculateTotalFee(
    items.map(({ actualKg, unitPricePerKg }) => ({
      kg: actualKg,
      unitPricePerKg,
    })),
    true,
  );
}

function calculateTotalFee(
  items: { kg: Types.Decimal128; unitPricePerKg: Types.Decimal128 }[],
  allowZero: boolean,
): Types.Decimal128 {
  let total = 0n;
  let totalGrams = 0n;
  for (const item of items) {
    const grams = toScaledInteger(item.kg, 3);
    const paisa = toScaledInteger(item.unitPricePerKg, 2);
    if (
      grams === null ||
      grams < 0n ||
      (!allowZero && grams === 0n) ||
      paisa === null ||
      paisa < 0n
    ) {
      throw new BusinessError(
        422,
        "INVALID_QUANTITY",
        "Invalid weight or unit price.",
      );
    }
    totalGrams += grams;
    total += grams * paisa;
  }
  if (allowZero && totalGrams === 0n) {
    throw new BusinessError(
      422,
      "INVALID_QUANTITY",
      "Total collected weight must be positive.",
    );
  }
  // ROUND_HALF_UP applies once to the total, in paisa.
  const rounded = (total + 500n) / 1000n;
  const amount =
    (rounded / 100n).toString() +
    "." +
    (rounded % 100n).toString().padStart(2, "0");
  try {
    return mongoose.Types.Decimal128.fromString(amount);
  } catch {
    throw new BusinessError(
      422,
      "AMOUNT_OUT_OF_RANGE",
      "The fee exceeds the supported amount.",
    );
  }
}

export function buildRequestDraft(
  input: CreateRequestInput,
  customer: CustomerSnapshotInput,
  categories: CategorySnapshotSource[],
  area: AreaSource,
  policy: PickupPolicy,
  requestNumber: string,
  now: Date,
): CollectionRequest {
  const preferredDate = validatePickupSchedule(
    input.pickup.preferredDate,
    input.pickup.preferredSlot,
    now,
    policy,
  );
  if (!area.isActive || String(area._id) !== input.areaId.toLowerCase()) {
    throw new BusinessError(
      422,
      "AREA_UNAVAILABLE",
      "The collection area is unavailable.",
    );
  }
  const byId = new Map(
    categories.map((category) => [String(category._id), category]),
  );
  const snapshots = input.categories.map((entry) => {
    const category = byId.get(entry.categoryId.toLowerCase());
    if (!category?.isActive) {
      throw new BusinessError(
        422,
        "CATEGORY_UNAVAILABLE",
        "A selected category is unavailable.",
      );
    }
    if (
      entry.image &&
      !entry.image.publicId.startsWith(`smart-waste/request_image/${customer.id}/`)
    ) {
      throw new BusinessError(
        403,
        "FORBIDDEN",
        "You can only attach waste images uploaded for your own draft.",
      );
    }
    return {
      categoryId: category._id,
      categoryName: category.name,
      unitPricePerKg: mongoose.Types.Decimal128.fromString(
        category.pricePerKg.toString(),
      ),
      estimatedKg: mongoose.Types.Decimal128.fromString(entry.estimatedKg),
      ...(entry.description ? { description: entry.description } : {}),
      ...(entry.image ? { image: entry.image } : {}),
    };
  });
  return {
    requestNumber,
    customerId: customer.id,
    customerSnapshot: { name: customer.name, phone: customer.phone },
    areaId: area._id,
    pickup: { ...input.pickup, preferredDate },
    categories: snapshots,
    estimatedFee: calculateEstimatedFee(snapshots),
    currency: PLATFORM_CURRENCY,
    requestStatus: "REQUESTED",
    paymentStatus: "UNPAID",
    statusHistory: [{ status: "REQUESTED", at: now, actorId: customer.id }],
  };
}

export function isCustomerCancellationState(
  status: CollectionRequest["requestStatus"],
) {
  return (
    status === "REQUESTED" || status === "APPROVED" || status === "SCHEDULED"
  );
}

function generateRequestNumber(now: Date) {
  return (
    "SW-" +
    now.toISOString().slice(0, 10).replaceAll("-", "") +
    "-" +
    randomBytes(6).toString("hex").toUpperCase()
  );
}

// Callers must supply the customer snapshot from the future identity integration.
// This function is not exposed through an HTTP route.
export async function createCollectionRequest(
  rawInput: unknown,
  customer: CustomerSnapshotInput,
  policy: PickupPolicy = {},
) {
  const input = parseInput(createRequestInput, rawInput);
  const now = new Date();
  for (let attempt = 0; attempt < 3; attempt++) {
    const requestNumber = generateRequestNumber(now);
    try {
      return await withBusinessTransaction(async (session) => {
        const categories: CategorySnapshotSource[] = [];
        // Master records are written in the transaction so deletion and
        // snapshot creation cannot race when both use these operations.
        for (const id of input.categories
          .map((entry) => entry.categoryId)
          .sort()) {
          const category = await WasteCategoryModel.findOneAndUpdate(
            { _id: id, isActive: true },
            { $inc: { __v: 1 } },
            { session, timestamps: false, new: true },
          );
          if (!category)
            throw new BusinessError(
              422,
              "CATEGORY_UNAVAILABLE",
              "A selected category is unavailable.",
            );
          categories.push(category);
        }
        const area = await CollectionAreaModel.findOneAndUpdate(
          { _id: input.areaId, isActive: true },
          { $inc: { __v: 1 } },
          { session, timestamps: false, new: true },
        );
        if (!area)
          throw new BusinessError(
            422,
            "AREA_UNAVAILABLE",
            "The collection area is unavailable.",
          );
        const draft = buildRequestDraft(
          input,
          customer,
          categories,
          area,
          policy,
          requestNumber,
          now,
        );
        const document = new CollectionRequestModel(draft);
        return document.save({ session });
      });
    } catch (error) {
      if (
        error instanceof mongoose.mongo.MongoServerError &&
        error.code === 11000 &&
        error.keyPattern?.requestNumber
      )
        continue;
      throw error;
    }
  }
  throw new BusinessError(
    409,
    "REQUEST_NUMBER_CONFLICT",
    "Could not allocate a request number. Please retry.",
  );
}
