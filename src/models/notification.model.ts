import mongoose, { type Model } from "mongoose";
import {
  NOTIFICATION_TYPES,
  reference,
  type ApplicationId,
  type NotificationType,
} from "./shared.js";

const { model, models, Schema } = mongoose;

export interface Notification {
  recipientId: ApplicationId;
  type: NotificationType;
  message: string;
  requestId?: ApplicationId | null;
  dedupeKey?: string | null;
  readAt?: Date | null;
  createdAt?: Date;
}

const schema = new Schema<Notification>(
  {
    recipientId: reference("UserProfile"),
    type: { type: String, enum: [...NOTIFICATION_TYPES], required: true },
    message: { type: String, trim: true, required: true },
    requestId: reference("CollectionRequest", false),
    dedupeKey: { type: String, trim: true },
    readAt: { type: Date, default: null },
  },
  {
    collection: "notifications",
    timestamps: { createdAt: true, updatedAt: false },
    autoIndex: false,
    autoCreate: false,
  },
);
schema.index({ recipientId: 1, createdAt: 1 });
schema.index({ recipientId: 1, readAt: 1, createdAt: 1 });
schema.index({ recipientId: 1, type: 1, createdAt: 1 });
schema.index(
  { recipientId: 1, dedupeKey: 1 },
  {
    unique: true,
    partialFilterExpression: { dedupeKey: { $type: "string" } },
  },
);

export const NotificationModel =
  (models.Notification as Model<Notification> | undefined) ??
  model<Notification>("Notification", schema);
