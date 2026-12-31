import "dotenv/config";
import { z } from "zod";

const optionalString = z.preprocess(
  (value) => {
    if (typeof value !== "string") return value;
    const trimmed = value.trim();
    return trimmed === "" ? undefined : trimmed;
  },
  z.string().min(1).optional(),
);

const serverEnvironmentSchema = z
  .object({
    PORT: z.coerce.number().int().min(1).max(65535).default(5000),
    NODE_ENV: z
      .enum(["development", "test", "production"])
      .default("development"),
    CLIENT_ORIGIN: z.url().default("http://localhost:3000"),
    BETTER_AUTH_URL: z.url().optional(),
    BETTER_AUTH_SECRET: z.string().min(32).optional(),
    GOOGLE_CLIENT_ID: z.string().min(1).optional(),
    GOOGLE_CLIENT_SECRET: z.string().min(1).optional(),
    MONGODB_URI: z.string().regex(/^mongodb(?:\+srv)?:\/\/.+/, {
      message: "MONGODB_URI must be a MongoDB connection URI.",
    }),
    SSLCOMMERZ_STORE_ID: z.string().min(1).optional(),
    SSLCOMMERZ_STORE_PASSWORD: z.string().min(1).optional(),
    SSLCOMMERZ_BASE_URL: z.url().optional(),
    SSLCOMMERZ_SUCCESS_URL: z.url().optional(),
    SSLCOMMERZ_FAIL_URL: z.url().optional(),
    SSLCOMMERZ_CANCEL_URL: z.url().optional(),
    SSLCOMMERZ_IPN_URL: z.url().optional(),
    GEMINI_API_KEY: optionalString,
    GEMINI_MODEL: optionalString,
    CLOUDINARY_CLOUD_NAME: optionalString,
    CLOUDINARY_API_KEY: optionalString,
    CLOUDINARY_API_SECRET: optionalString,
  })
  .refine(
    (value) =>
      (value.GOOGLE_CLIENT_ID === undefined) ===
      (value.GOOGLE_CLIENT_SECRET === undefined),
    {
      message: "Google OAuth client ID and secret must be configured together.",
      path: ["GOOGLE_CLIENT_ID"],
    },
  )
  .refine(
    (value) =>
      value.NODE_ENV !== "production" ||
      (value.BETTER_AUTH_URL?.startsWith("https://") &&
        value.CLIENT_ORIGIN.startsWith("https://")),
    {
      message:
        "Authentication and client origins must use HTTPS in production.",
      path: ["BETTER_AUTH_URL"],
    },
  );

export const env = serverEnvironmentSchema.parse(process.env);
