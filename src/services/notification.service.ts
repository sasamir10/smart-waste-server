import mongoose from "mongoose";
import { z } from "zod";
import { NotificationModel } from "../models/index.js";
import { objectIdInput, parseInput } from "../validators/master-data.js";
import type { NotificationType } from "../models/shared.js";

function normalizeObjectIdInput(value: unknown): unknown {
  return value instanceof mongoose.Types.ObjectId ? String(value) : value;
}

export async function createNotification(input: {
  recipientId: unknown;
  type: NotificationType;
  message: string;
  requestId?: unknown;
  dedupeKey?: string;
}) {
  const recipientId = parseInput(
    objectIdInput,
    normalizeObjectIdInput(input.recipientId),
  );
  const requestId =
    input.requestId !== undefined
      ? parseInput(objectIdInput, normalizeObjectIdInput(input.requestId))
      : undefined;
  const dedupeKey =
    input.dedupeKey?.trim() ||
    (requestId ? `${input.type}:${requestId}` : `${input.type}:${input.message}`);
  const query = { recipientId, dedupeKey };

  try {
    await NotificationModel.updateOne(
      query,
      {
        $setOnInsert: {
          recipientId,
          type: input.type,
          message: input.message,
          dedupeKey,
          ...(requestId ? { requestId } : {}),
          readAt: null,
        },
      },
      { upsert: true },
    );
  } catch (error) {
    if (
      !(error instanceof mongoose.mongo.MongoServerError && error.code === 11000)
    ) {
      throw error;
    }
  }
  return NotificationModel.findOne(query).lean();
}

export async function listNotifications(profileId: string, raw: unknown) {
  const query = parseInput(z.object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    unread: z.enum(["true", "false"]).optional(),
    type: z.string().trim().min(1).max(64).optional(),
    q: z.string().trim().min(1).max(100).optional(),
  }).strict(), raw);
  const recipientId = parseInput(objectIdInput, profileId);
  const filter: Record<string, unknown> = { recipientId };
  if (query.unread === "true") filter.readAt = null;
  if (query.unread === "false") filter.readAt = { $ne: null };
  if (query.type) filter.type = query.type;
  if (query.q) filter.message = new RegExp(query.q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
  const [data, total, unreadCount] = await Promise.all([
    NotificationModel.find(filter).sort({ createdAt: -1 }).skip((query.page - 1) * query.limit).limit(query.limit).lean(),
    NotificationModel.countDocuments(filter),
    NotificationModel.countDocuments({ recipientId, readAt: null }),
  ]);
  return { data, unreadCount, meta: { page: query.page, limit: query.limit, total, totalPages: Math.ceil(total / query.limit) } };
}

export async function markNotificationRead(profileId: string, id: unknown) {
  const saved = await NotificationModel.findOneAndUpdate(
    { _id: parseInput(objectIdInput, id), recipientId: parseInput(objectIdInput, profileId) },
    { $set: { readAt: new Date() } },
    { new: true },
  ).lean();
  if (!saved) return null;
  return saved;
}

export async function markAllNotificationsRead(profileId: string) {
  const result = await NotificationModel.updateMany(
    { recipientId: parseInput(objectIdInput, profileId), readAt: null },
    { $set: { readAt: new Date() } },
  );
  return { modifiedCount: result.modifiedCount };
}
