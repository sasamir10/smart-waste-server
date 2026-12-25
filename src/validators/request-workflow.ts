import mongoose from "mongoose";
import { z } from "zod";
import { PICKUP_SLOT_IDS } from "../config/pickup-slots.js";
import { PAYMENT_STATUSES, REQUEST_STATUSES } from "../models/shared.js";
import { isCalendarDate } from "../utils/pickup-schedule.js";
import { imageInput, objectIdInput } from "./master-data.js";

const actualWeight = z
  .string()
  .regex(/^\d+\.\d{3}$/)
  .refine((value) => {
    try {
      mongoose.Types.Decimal128.fromString(value);
      return true;
    } catch {
      return false;
    }
  }, "Use a non-negative weight with three decimal places");

export const assignmentInput = z.object({ operatorId: objectIdInput }).strict();
export const rejectionInput = z
  .object({ reason: z.string().trim().min(1) })
  .strict();
export const scheduleInput = z
  .object({
    date: z.string().refine(isCalendarDate, "Use a valid calendar date"),
    slot: z.enum(PICKUP_SLOT_IDS),
  })
  .strict();
export const collectionInput = z
  .object({
    categories: z
      .array(
        z
          .object({
            categoryId: objectIdInput,
            actualKg: actualWeight,
          })
          .strict(),
      )
      .min(1),
    collectionDate: z.iso.datetime({ offset: true }),
    collectionNotes: z.string().trim().min(1).max(1000).optional(),
    proofImage: imageInput.optional(),
  })
  .strict();

export const requestListQuery = z
  .object({
    page: z.coerce
      .number()
      .int()
      .min(1)
      .max(Math.floor(Number.MAX_SAFE_INTEGER / 100))
      .default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    q: z.string().trim().min(1).optional(),
    requestStatus: z.enum(REQUEST_STATUSES).optional(),
    paymentStatus: z.enum(PAYMENT_STATUSES).optional(),
    sort: z.literal("createdAt").default("createdAt"),
    order: z.enum(["asc", "desc"]).default("desc"),
  })
  .strict();

export const operatorListQuery = requestListQuery.extend({
  areaId: objectIdInput.optional(),
  scheduledDate: z
    .string()
    .refine(isCalendarDate, "Use a valid calendar date")
    .optional(),
  slot: z.enum(PICKUP_SLOT_IDS).optional(),
});

export const adminRequestListQuery = requestListQuery
  .extend({
    sort: z.enum(["createdAt", "requestNumber", "requestStatus", "paymentStatus"]).default("createdAt"),
    areaId: objectIdInput.optional(),
    operatorId: objectIdInput.optional(),
    createdFrom: z.iso.datetime({ offset: true }).optional(),
    createdTo: z.iso.datetime({ offset: true }).optional(),
  })
  .refine(
    (query) =>
      !query.createdFrom ||
      !query.createdTo ||
      Date.parse(query.createdFrom) <= Date.parse(query.createdTo),
    {
      path: ["createdTo"],
      message: "End date must follow the start date",
    },
  );
