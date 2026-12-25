import mongoose, { type Types } from "mongoose";

const { Schema } = mongoose;

export const ROLES = ["ADMIN", "OPERATOR", "CUSTOMER"] as const;
export type Role = (typeof ROLES)[number];

export const REQUEST_STATUSES = [
  "REQUESTED",
  "APPROVED",
  "REJECTED",
  "SCHEDULED",
  "COLLECTED",
  "AWAITING_PAYMENT",
  "PAID",
  "COMPLETED",
  "CANCELLED",
] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];

export const PAYMENT_STATUSES = [
  "UNPAID",
  "PENDING",
  "PAID",
  "FAILED",
] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const PAYMENT_ATTEMPT_STATUSES = [
  "PENDING",
  "PAID",
  "FAILED",
  "CANCELLED",
] as const;
export type PaymentAttemptStatus = (typeof PAYMENT_ATTEMPT_STATUSES)[number];

export const RECYCLING_STATUSES = ["PENDING", "PROCESSED"] as const;
export type RecyclingStatus = (typeof RECYCLING_STATUSES)[number];

// Event names correspond to the notification events in the blueprint.
export const NOTIFICATION_TYPES = [
  "REQUEST_SUBMITTED",
  "REQUEST_APPROVED",
  "REQUEST_REJECTED",
  "REQUEST_CANCELLED",
  "REQUEST_SCHEDULED",
  "REQUEST_ASSIGNED",
  "REQUEST_REASSIGNED",
  "REQUEST_COLLECTED",
  "PAYMENT_CREATED",
  "PAYMENT_COMPLETED",
  "PAYMENT_FAILED",
  "RECYCLING_ASSIGNED",
  "RECYCLING_PROCESSED",
  "RECYCLING_COMPLETED",
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

export const PLATFORM_CURRENCY = "BDT" as const;
export type Currency = typeof PLATFORM_CURRENCY;
export interface Timestamps {
  createdAt?: Date;
  updatedAt?: Date;
}

export interface ImageReference {
  publicId: string;
  url: string;
  width?: number | null;
  height?: number | null;
}

const positiveInteger = {
  type: Number,
  validate: (value: number | null | undefined) =>
    value == null || (Number.isInteger(value) && value > 0),
};

export const imageReferenceSchema = new Schema<ImageReference>(
  {
    publicId: { type: String, trim: true, required: true },
    url: { type: String, trim: true, required: true },
    width: positiveInteger,
    height: positiveInteger,
  },
  { _id: false },
);

export function reference(model: string, required = true) {
  return {
    type: Schema.Types.ObjectId,
    ref: model,
    required,
    ...(required ? {} : { default: null }),
  };
}

export type ApplicationId = Types.ObjectId;

// Index creation is an explicit deployment step, independent of app startup.
export function modelOptions(collection: string) {
  return { collection, timestamps: true, autoIndex: false, autoCreate: false };
}
