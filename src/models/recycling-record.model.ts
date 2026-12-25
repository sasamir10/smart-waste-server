import mongoose, { type Model, type Types } from "mongoose";
import { decimalField, toScaledInteger } from "./decimal.js";
import {
  modelOptions,
  RECYCLING_STATUSES,
  imageReferenceSchema,
  reference,
  type ImageReference,
  type ApplicationId,
  type RecyclingStatus,
  type Timestamps,
} from "./shared.js";

const { model, models, Schema } = mongoose;

export interface RecyclingRecord extends Timestamps {
  requestId: ApplicationId;
  categoryId: ApplicationId;
  operatorId: ApplicationId;
  actualKg: Types.Decimal128;
  recyclableKg: Types.Decimal128;
  nonRecyclableKg: Types.Decimal128;
  centerId?: ApplicationId | null;
  notes?: string | null;
  status: RecyclingStatus;
  processedAt?: Date | null;
  evidenceImages?: ImageReference[];
}

// Validate the split when any of the three weight fields changes.
function reconciledWeightField() {
  const field = decimalField(3, "nonnegative");
  return {
    ...field,
    validate: {
      validator(this: unknown, value: unknown) {
        if (!field.validate.validator(value)) return false;
        const record = this as Partial<RecyclingRecord>;
        const actual = toScaledInteger(record.actualKg, 3);
        const recyclable = toScaledInteger(record.recyclableKg, 3);
        const nonRecyclable = toScaledInteger(record.nonRecyclableKg, 3);
        // Individual field validators report missing or invalid values.
        return (
          actual === null ||
          recyclable === null ||
          nonRecyclable === null ||
          recyclable + nonRecyclable === actual
        );
      },
      message:
        "Recycling weights must be non-negative to three decimals and sum to actual weight",
    },
  };
}

const schema = new Schema<RecyclingRecord>(
  {
    requestId: reference("CollectionRequest"),
    categoryId: reference("WasteCategory"),
    operatorId: reference("UserProfile"),
    actualKg: reconciledWeightField(),
    recyclableKg: reconciledWeightField(),
    nonRecyclableKg: reconciledWeightField(),
    centerId: reference("RecyclingCenter", false),
    notes: { type: String, trim: true },
    status: { type: String, enum: [...RECYCLING_STATUSES], required: true },
    processedAt: { type: Date, default: null },
    evidenceImages: {
      type: [imageReferenceSchema],
      default: [],
    },
  },
  modelOptions("recyclingRecords"),
);

schema.index({ requestId: 1, categoryId: 1 }, { unique: true });
schema.index({ centerId: 1, processedAt: 1 });
schema.index({ status: 1, processedAt: 1 });
schema.index({ createdAt: 1 });

export const RecyclingRecordModel =
  (models.RecyclingRecord as Model<RecyclingRecord> | undefined) ??
  model<RecyclingRecord>("RecyclingRecord", schema);
