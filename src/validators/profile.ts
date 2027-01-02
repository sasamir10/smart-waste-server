import { z } from "zod";

export const customerProfileInput = z
  .object({ phone: z.string().trim().min(1).max(32) })
  .strict();

export const passwordPolicy = z
  .string()
  .min(8, "Password must be at least 8 characters.")
  .max(128, "Password must be at most 128 characters.")
  .regex(/[A-Za-z]/, "Password must contain a letter.")
  .regex(/\d/, "Password must contain a number.");

export const setPasswordInput = z
  .object({
    newPassword: passwordPolicy,
  })
  .strict();

export const changePasswordInput = z
  .object({
    currentPassword: z.string().min(1, "Current password is required.").max(128),
    newPassword: passwordPolicy,
  })
  .strict();
