import mongoose from "mongoose";
import { z } from "zod";
import { PICKUP_SLOT_IDS } from "../config/pickup-slots.js";
import { isCalendarDate } from "../utils/pickup-schedule.js";
import { imageInput, objectIdInput } from "./master-data.js";

const calendarDate = z
  .string()
  .refine(isCalendarDate, "Use a valid calendar date");

const weight = z
  .string()
  .regex(/^\d+\.\d{3}$/)
  .refine((value) => {
    try {
      mongoose.Types.Decimal128.fromString(value);
      return BigInt(value.replace(".", "")) > 0n;
    } catch {
      return false;
    }
  }, "Use a positive weight with three decimal places");

export const createRequestInput = z
  .object({
    categories: z
      .array(
        z
          .object({
            categoryId: objectIdInput,
            estimatedKg: weight,
            description: z.string().trim().min(1).optional(),
            image: imageInput.optional(),
          })
          .strict(),
      )
      .min(1)
      .refine(
        (entries) =>
          new Set(entries.map((entry) => entry.categoryId.toLowerCase()))
            .size === entries.length,
        "Categories must be distinct",
      ),
    areaId: objectIdInput,
    pickup: z
      .object({
        address: z.string().trim().min(1),
        cityOrArea: z.string().trim().min(1),
        preferredDate: calendarDate,
        preferredSlot: z.enum(PICKUP_SLOT_IDS),
        instructions: z.string().trim().min(1).optional(),
      })
      .strict(),
  })
  .strict();

export type CreateRequestInput = z.infer<typeof createRequestInput>;
