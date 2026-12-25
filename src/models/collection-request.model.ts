import mongoose, { type Model, type Types } from "mongoose";
import { PICKUP_SLOT_IDS, type PickupSlot } from "../config/pickup-slots.js";
import { decimalField } from "./decimal.js";
import {
  imageReferenceSchema,
  modelOptions,
  PAYMENT_STATUSES,
  PLATFORM_CURRENCY,
  reference,
  REQUEST_STATUSES,
  type ApplicationId,
  type Currency,
  type ImageReference,
  type PaymentStatus,
  type RequestStatus,
  type Timestamps,
} from "./shared.js";

const { model, models, Schema } = mongoose;

export interface RequestCategory {
  categoryId: ApplicationId;
  categoryName: string;
  unitPricePerKg: Types.Decimal128;
  estimatedKg: Types.Decimal128;
  actualKg?: Types.Decimal128 | null;
  description?: string | null;
  image?: ImageReference | null;
}

export interface RequestStatusEntry {
  status: RequestStatus;
  at: Date;
  actorId?: ApplicationId | null;
}

export interface CollectionRequest extends Timestamps {
  requestNumber: string;
  customerId: ApplicationId;
  customerSnapshot: { name: string; phone: string };
  operatorId?: ApplicationId | null;
  areaId: ApplicationId;
  pickup: {
    address: string;
    cityOrArea: string;
    preferredDate: Date;
    preferredSlot: PickupSlot;
    instructions?: string | null;
  };
  schedule?: { date: Date; slot: PickupSlot } | null;
  categories: RequestCategory[];
  estimatedFee: Types.Decimal128;
  finalFee?: Types.Decimal128 | null;
  currency: Currency;
  requestStatus: RequestStatus;
  paymentStatus: PaymentStatus;
  collectionDate?: Date | null;
  collectionNotes?: string | null;
  proofImage?: ImageReference | null;
  requestImages?: ImageReference[];
  rejectionReason?: string | null;
  statusHistory: RequestStatusEntry[];
}

const customerSnapshotSchema = new Schema(
  {
    name: { type: String, trim: true, required: true },
    phone: { type: String, trim: true, required: true },
  },
  { _id: false },
);

const pickupSchema = new Schema(
  {
    address: { type: String, trim: true, required: true },
    cityOrArea: { type: String, trim: true, required: true },
    preferredDate: { type: Date, required: true },
    preferredSlot: { type: String, enum: [...PICKUP_SLOT_IDS], required: true },
    instructions: { type: String, trim: true },
  },
  { _id: false },
);

const scheduleSchema = new Schema(
  {
    date: { type: Date, required: true },
    slot: { type: String, enum: [...PICKUP_SLOT_IDS], required: true },
  },
  { _id: false },
);

const categorySchema = new Schema<RequestCategory>(
  {
    categoryId: reference("WasteCategory"),
    categoryName: { type: String, trim: true, required: true },
    unitPricePerKg: decimalField(2, "nonnegative"),
    estimatedKg: decimalField(3, "positive"),
    actualKg: decimalField(3, "nonnegative", false),
    description: { type: String, trim: true },
    image: { type: imageReferenceSchema },
  },
  { _id: false },
);

const statusEntrySchema = new Schema<RequestStatusEntry>(
  {
    status: { type: String, enum: [...REQUEST_STATUSES], required: true },
    at: { type: Date, required: true },
    actorId: reference("UserProfile", false),
  },
  { _id: false },
);

const schema = new Schema<CollectionRequest>(
  {
    requestNumber: { type: String, trim: true, required: true },
    customerId: reference("UserProfile"),
    customerSnapshot: { type: customerSnapshotSchema, required: true },
    operatorId: reference("UserProfile", false),
    areaId: reference("CollectionArea"),
    pickup: { type: pickupSchema, required: true },
    schedule: { type: scheduleSchema, default: null },
    categories: {
      type: [categorySchema],
      required: true,
      default: undefined,
      validate: {
        validator(values: RequestCategory[]) {
          if (!Array.isArray(values) || values.length === 0) return false;
          const ids = values.map((value) => value.categoryId?.toString());
          return ids.every(Boolean) && new Set(ids).size === ids.length;
        },
        message: "Categories must be non-empty and have distinct category IDs",
      },
    },
    estimatedFee: decimalField(2, "nonnegative"),
    finalFee: decimalField(2, "nonnegative", false),
    currency: { type: String, enum: [PLATFORM_CURRENCY], required: true },
    requestStatus: {
      type: String,
      enum: [...REQUEST_STATUSES],
      required: true,
      default: "REQUESTED",
    },
    paymentStatus: {
      type: String,
      enum: [...PAYMENT_STATUSES],
      required: true,
      default: "UNPAID",
    },
    collectionDate: { type: Date, default: null },
    collectionNotes: { type: String, trim: true },
    proofImage: { type: imageReferenceSchema },
    requestImages: { type: [imageReferenceSchema], default: [] },
    rejectionReason: {
      type: String,
      trim: true,
      required(this: CollectionRequest) {
        return this.requestStatus === "REJECTED";
      },
    },
    statusHistory: { type: [statusEntrySchema], required: true, default: [] },
  },
  modelOptions("collectionRequests"),
);
schema.index({ requestNumber: 1 }, { unique: true });
schema.index({ customerId: 1, createdAt: 1 });
schema.index({ operatorId: 1, requestStatus: 1, createdAt: 1 });
schema.index({ requestStatus: 1, paymentStatus: 1, createdAt: 1 });
schema.index({ areaId: 1, createdAt: 1 });
schema.index({ createdAt: 1 });
schema.index({ collectionDate: 1 });
schema.index({ "statusHistory.status": 1, "statusHistory.at": 1 });

export const CollectionRequestModel =
  (models.CollectionRequest as Model<CollectionRequest> | undefined) ??
  model<CollectionRequest>("CollectionRequest", schema);
