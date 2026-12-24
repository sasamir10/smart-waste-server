import mongoose from "mongoose";
import { z } from "zod";
import { BusinessError } from "../errors/business-error.js";

const text = z.string().trim().min(1);
export const objectIdInput = z.string().regex(/^[a-f\d]{24}$/i);

export const imageInput = z.object({
  publicId: text,
  url: z.string().url(),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
});

export const moneyInput = z
  .string()
  .regex(/^\d+(?:\.\d{1,2})?$/)
  .transform((value) => {
    const [whole, fraction = ""] = value.split(".");
    return whole + "." + fraction.padEnd(2, "0");
  })
  .refine((value) => {
    try {
      mongoose.Types.Decimal128.fromString(value);
      return true;
    } catch {
      return false;
    }
  }, "Value must fit Decimal128");

export const categoryInput = z.object({
  name: text,
  description: text,
  acceptedExamples: z.array(text).min(1),
  image: imageInput,
  pricePerKg: moneyInput,
  isActive: z.boolean(),
});
export const categoryUpdate = categoryInput
  .partial()
  .refine(
    (value) => Object.keys(value).length > 0,
    "Provide at least one field",
  );
export const areaInput = z.object({
  name: text,
  cityOrDistrict: text,
  description: text,
  isActive: z.boolean(),
});
export const areaUpdate = areaInput
  .partial()
  .refine(
    (value) => Object.keys(value).length > 0,
    "Provide at least one field",
  );
export const centerInput = z.object({
  name: text,
  location: text.nullable().optional(),
  isActive: z.boolean(),
});
export const centerUpdate = centerInput
  .partial()
  .refine(
    (value) => Object.keys(value).length > 0,
    "Provide at least one field",
  );

export const categoryListQuery = z.object({
  page: z.coerce
    .number()
    .int()
    .min(1)
    .max(Math.floor(Number.MAX_SAFE_INTEGER / 100))
    .default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  q: z.string().trim().min(1).optional(),
  sort: z.literal("name").default("name"),
  order: z.enum(["asc", "desc"]).default("asc"),
});
export type CategoryListQuery = z.infer<typeof categoryListQuery>;

export const masterListQuery = z.object({
  page: z.coerce
    .number()
    .int()
    .min(1)
    .max(Math.floor(Number.MAX_SAFE_INTEGER / 100))
    .default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  q: z.string().trim().min(1).optional(),
  isActive: z
    .enum(["true", "false"])
    .optional()
    .transform((value) => (value === undefined ? undefined : value === "true")),
  sort: z.enum(["name", "createdAt"]).default("name"),
  order: z.enum(["asc", "desc"]).default("asc"),
});

export function parseInput<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  const fields: Record<string, string> = {};
  for (const issue of result.error.issues) {
    fields[issue.path.join(".") || "input"] ??= issue.message;
  }
  throw new BusinessError(
    422,
    "VALIDATION_ERROR",
    "Check the supplied fields.",
    fields,
  );
}
