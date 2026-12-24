import { z } from "zod";

export const customerProfileInput = z
  .object({ phone: z.string().trim().min(1).max(32) })
  .strict();
