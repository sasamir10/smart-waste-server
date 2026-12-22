import "dotenv/config";
import { z } from "zod";

const serverEnvironmentSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(5000),
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  CLIENT_ORIGIN: z.url().default("http://localhost:3000"),
});

export const env = serverEnvironmentSchema.parse(process.env);
