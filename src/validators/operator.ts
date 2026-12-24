import { z } from "zod";

export const operatorProvisionInput = z
  .object({
    name: z.string().trim().min(2).max(100),
    email: z.email().trim().toLowerCase(),
    phone: z.string().trim().min(6).max(30),
    password: z
      .string()
      .min(8)
      .max(128)
      .regex(/[A-Za-z]/, "Password must contain a letter")
      .regex(/\d/, "Password must contain a number"),
  })
  .strict();
