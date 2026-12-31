import crypto from "node:crypto";
import { z } from "zod";
import { env } from "../config/env.js";
import { BusinessError } from "../errors/business-error.js";
import { CollectionRequestModel, RecyclingRecordModel, UserProfileModel, WasteCategoryModel } from "../models/index.js";
import { objectIdInput, parseInput } from "../validators/master-data.js";

const uploadInput = z.object({
  purpose: z.enum(["CATEGORY_IMAGE", "PROFILE_IMAGE", "REQUEST_IMAGE", "COLLECTION_PROOF", "RECYCLING_EVIDENCE"]),
  recordId: objectIdInput.optional(),
  fileName: z.string().trim().min(1).max(255),
  mimeType: z.enum(["image/jpeg", "image/png", "image/webp"]),
  base64: z.string().min(1).max(7_000_000),
});

const CLOUDINARY_UPLOAD_TIMEOUT_MS = 20_000;
const CLOUDINARY_DESTROY_TIMEOUT_MS = 10_000;

type CloudinaryFailureCategory =
  | "authentication"
  | "invalid_configuration"
  | "rejected_file"
  | "timeout"
  | "network"
  | "invalid_response"
  | "provider_error";

type CloudinaryConfig = {
  cloudName: string;
  apiKey: string;
  apiSecret: string;
};

function getCloudinaryConfig(): CloudinaryConfig | null {
  const cloudName = env.CLOUDINARY_CLOUD_NAME?.trim();
  const apiKey = env.CLOUDINARY_API_KEY?.trim();
  const apiSecret = env.CLOUDINARY_API_SECRET?.trim();
  if (!cloudName || !apiKey || !apiSecret) {
    return null;
  }
  return { cloudName, apiKey, apiSecret };
}

function sanitizeDiagnosticText(raw: unknown, config: CloudinaryConfig): string | null {
  if (typeof raw !== "string") return null;
  let cleaned = raw.replace(/[\r\n\t]+/g, " ").trim();
  if (!cleaned) return null;
  for (const secret of [config.apiSecret, config.apiKey]) {
    if (secret) {
      cleaned = cleaned.split(secret).join("[REDACTED]");
    }
  }
  cleaned = cleaned.replace(/https?:\/\/\S+/gi, "[URL_REDACTED]");
  return cleaned.slice(0, 240);
}

function classifyCloudinaryHttpFailure(
  httpStatus: number,
  providerMessage: string | null,
): CloudinaryFailureCategory {
  const normalized = (providerMessage ?? "").toLowerCase();
  if (httpStatus === 401 || httpStatus === 403 || normalized.includes("invalid signature") || normalized.includes("unknown api_key")) {
    return "authentication";
  }
  if (
    httpStatus === 404 ||
    normalized.includes("cloud_name") ||
    normalized.includes("upload_preset") ||
    normalized.includes("api_key")
  ) {
    return "invalid_configuration";
  }
  if (httpStatus === 400 || httpStatus === 413 || httpStatus === 415 || httpStatus === 422) {
    return "rejected_file";
  }
  return "provider_error";
}

function logCloudinaryFailure(details: {
  purpose: string;
  httpStatus: number | null;
  failureCategory: CloudinaryFailureCategory;
  providerCode: string | null;
  providerMessage: string | null;
}) {
  console.error("[cloudinary] upload failed", details);
}

async function destroyCloudinaryAsset(publicId: string) {
  const config = getCloudinaryConfig();
  if (!config || /[\s/?#]/.test(config.cloudName)) return;
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = crypto
    .createHash("sha1")
    .update(`public_id=${publicId}&timestamp=${timestamp}${config.apiSecret}`)
    .digest("hex");
  const form = new FormData();
  form.set("public_id", publicId);
  form.set("api_key", config.apiKey);
  form.set("timestamp", String(timestamp));
  form.set("signature", signature);
  await fetch(`https://api.cloudinary.com/v1_1/${config.cloudName}/image/destroy`, {
    method: "POST",
    body: form,
    signal: AbortSignal.timeout(CLOUDINARY_DESTROY_TIMEOUT_MS),
  }).catch(() => undefined);
}

export async function uploadImage(profileId: string, role: string, raw: unknown) {
  const input = parseInput(uploadInput, raw);
  const config = getCloudinaryConfig();
  if (!config) {
    throw new BusinessError(503, "UPLOAD_PROVIDER_UNAVAILABLE", "Cloudinary is not configured.");
  }
  if (/[\s/?#]/.test(config.cloudName)) {
    logCloudinaryFailure({
      purpose: input.purpose,
      httpStatus: null,
      failureCategory: "invalid_configuration",
      providerCode: "INVALID_CLOUD_NAME",
      providerMessage: "Configured CLOUDINARY_CLOUD_NAME contains invalid characters.",
    });
    throw new BusinessError(502, "UPLOAD_PROVIDER_ERROR", "Cloudinary could not process the image.");
  }
  let oldReference: { publicId: string } | null = null;
  if (input.purpose === "PROFILE_IMAGE") {
    if (role !== "CUSTOMER") throw new BusinessError(403, "FORBIDDEN", "Only customers may replace their profile image.");
    const profile = await UserProfileModel.findById(profileId).select("image").lean();
    oldReference = profile?.image ?? null;
  } else if (input.purpose === "CATEGORY_IMAGE") {
    if (role !== "ADMIN" || !input.recordId) throw new BusinessError(403, "FORBIDDEN", "Category images require an Admin and category ID.");
    const category = await WasteCategoryModel.findById(input.recordId).select("image").lean();
    oldReference = category?.image ?? null;
  } else if (input.purpose === "COLLECTION_PROOF") {
    if (role !== "OPERATOR" || !input.recordId) throw new BusinessError(403, "FORBIDDEN", "Collection proof requires an assigned Operator.");
    const request = await CollectionRequestModel.findOne({ _id: input.recordId, operatorId: profileId, requestStatus: { $in: ["SCHEDULED", "COLLECTED"] } }).lean();
    if (!request) throw new BusinessError(403, "FORBIDDEN", "This request is not assigned to you.");
    oldReference = request.proofImage ?? null;
  } else if (input.purpose === "REQUEST_IMAGE") {
    if (role !== "CUSTOMER") {
      throw new BusinessError(403, "FORBIDDEN", "Request images require a Customer account.");
    }
    if (input.recordId) {
      const request = await CollectionRequestModel.findOne({
        _id: input.recordId,
        customerId: profileId,
        requestStatus: { $nin: ["CANCELLED", "REJECTED", "COMPLETED"] },
      }).lean();
      if (!request) {
        throw new BusinessError(403, "FORBIDDEN", "This request is not eligible for image uploads.");
      }
    }
  } else if (input.purpose === "RECYCLING_EVIDENCE") {
    if ((role !== "ADMIN" && role !== "OPERATOR") || !input.recordId) {
      throw new BusinessError(403, "FORBIDDEN", "Recycling evidence requires an authorized Admin or assigned Operator and record ID.");
    }
    const record = await RecyclingRecordModel.findById(input.recordId).select("requestId").lean();
    if (!record) {
      throw new BusinessError(404, "NOT_FOUND", "Recycling record was not found.");
    }
    const parentRequest = await CollectionRequestModel.findById(record.requestId)
      .select("operatorId requestStatus paymentStatus")
      .lean();
    if (!parentRequest) {
      throw new BusinessError(404, "NOT_FOUND", "Collection request was not found.");
    }
    if (role === "OPERATOR" && String(parentRequest.operatorId) !== profileId) {
      throw new BusinessError(403, "FORBIDDEN", "This recycling record is not assigned to you.");
    }
    if (parentRequest.requestStatus !== "PAID" || parentRequest.paymentStatus !== "PAID") {
      throw new BusinessError(409, "RECYCLING_STATE_CONFLICT", "Recycling evidence can only be uploaded for paid, active recycling requests.");
    }
  }
  const bytes = Buffer.from(input.base64, "base64");
  if (bytes.length > 5 * 1024 * 1024) throw new BusinessError(413, "FILE_TOO_LARGE", "Image must be no larger than 5 MB.");
  const sig = bytes.subarray(0, 12).toString("hex");
  const valid = (input.mimeType === "image/jpeg" && bytes[0] === 0xff && bytes[1] === 0xd8) ||
    (input.mimeType === "image/png" && sig.startsWith("89504e470d0a1a0a")) ||
    (input.mimeType === "image/webp" && bytes.subarray(0, 4).toString("ascii") === "RIFF" && bytes.subarray(8, 12).toString("ascii") === "WEBP");
  if (!valid) throw new BusinessError(422, "INVALID_IMAGE", "The file content does not match the declared image format.");

  const timestamp = Math.floor(Date.now() / 1000);
  const folder =
    input.purpose === "REQUEST_IMAGE" && !input.recordId
      ? `smart-waste/request_image/${profileId}`
      : `smart-waste/${input.purpose.toLowerCase()}`;
  const signature = crypto.createHash("sha1").update(`folder=${folder}&timestamp=${timestamp}${config.apiSecret}`).digest("hex");
  const form = new FormData();
  form.set("file", `data:${input.mimeType};base64,${input.base64}`);
  form.set("api_key", config.apiKey);
  form.set("timestamp", String(timestamp));
  form.set("signature", signature);
  form.set("folder", folder);
  form.set("resource_type", "image");

  let response: Response;
  try {
    response = await fetch(`https://api.cloudinary.com/v1_1/${config.cloudName}/image/upload`, {
      method: "POST",
      body: form,
      signal: AbortSignal.timeout(CLOUDINARY_UPLOAD_TIMEOUT_MS),
    });
  } catch (error) {
    const isTimeout =
      error instanceof Error &&
      (error.name === "TimeoutError" || error.name === "AbortError");
    logCloudinaryFailure({
      purpose: input.purpose,
      httpStatus: null,
      failureCategory: isTimeout ? "timeout" : "network",
      providerCode: error instanceof Error ? error.name : "FETCH_ERROR",
      providerMessage: sanitizeDiagnosticText(
        error instanceof Error ? error.message : "Network request to Cloudinary failed.",
        config,
      ),
    });
    throw new BusinessError(502, "UPLOAD_PROVIDER_ERROR", "Cloudinary could not process the image.");
  }

  type CloudinaryUploadResponse = {
    public_id?: string;
    secure_url?: string;
    width?: number;
    height?: number;
    error?: { message?: string; http_code?: number; code?: string };
  };
  let provider: CloudinaryUploadResponse | null = null;
  try {
    provider = (await response.json()) as CloudinaryUploadResponse;
  } catch (error) {
    logCloudinaryFailure({
      purpose: input.purpose,
      httpStatus: response.status,
      failureCategory: "invalid_response",
      providerCode: "INVALID_JSON_RESPONSE",
      providerMessage: sanitizeDiagnosticText(
        error instanceof Error ? error.message : "Cloudinary returned a non-JSON response.",
        config,
      ),
    });
    throw new BusinessError(502, "UPLOAD_PROVIDER_ERROR", "Cloudinary could not process the image.");
  }

  if (!response.ok || !provider?.public_id || !provider?.secure_url) {
    const providerMessage = sanitizeDiagnosticText(provider?.error?.message, config);
    const providerCode =
      typeof provider?.error?.code === "string"
        ? provider.error.code.slice(0, 64)
        : typeof provider?.error?.http_code === "number"
          ? String(provider.error.http_code)
          : null;
    const failureCategory = response.ok
      ? "invalid_response"
      : classifyCloudinaryHttpFailure(response.status, providerMessage);
    logCloudinaryFailure({
      purpose: input.purpose,
      httpStatus: response.status,
      failureCategory,
      providerCode,
      providerMessage: providerMessage ?? (response.ok ? "Missing public_id or secure_url in Cloudinary response." : null),
    });
    throw new BusinessError(502, "UPLOAD_PROVIDER_ERROR", "Cloudinary could not process the image.");
  }
  const reference = { publicId: provider.public_id, url: provider.secure_url, width: provider.width ?? null, height: provider.height ?? null };

  let persisted = false;
  try {
    if (input.purpose === "PROFILE_IMAGE") {
      const result = await UserProfileModel.findOneAndUpdate(
        { _id: profileId, role: "CUSTOMER", isActive: true },
        { $set: { image: reference } },
        { new: true },
      ).lean();
      if (!result) throw new BusinessError(403, "FORBIDDEN", "The customer profile is unavailable.");
    } else if (input.purpose === "CATEGORY_IMAGE" && input.recordId) {
      const result = await WasteCategoryModel.findOneAndUpdate({ _id: input.recordId }, { $set: { image: reference } }, { new: true }).lean();
      if (!result) throw new BusinessError(404, "NOT_FOUND", "Category was not found.");
    } else if (input.purpose === "COLLECTION_PROOF" && input.recordId) {
      const result = await CollectionRequestModel.findOneAndUpdate(
        { _id: input.recordId, operatorId: profileId, requestStatus: { $in: ["SCHEDULED", "COLLECTED"] } },
        { $set: { proofImage: reference } },
        { new: true },
      ).lean();
      if (!result) throw new BusinessError(403, "FORBIDDEN", "This request is not assigned to you.");
    } else if (input.purpose === "REQUEST_IMAGE" && input.recordId) {
      const result = await CollectionRequestModel.findOneAndUpdate(
        {
          _id: input.recordId,
          customerId: profileId,
          requestStatus: { $nin: ["CANCELLED", "REJECTED", "COMPLETED"] },
        },
        { $push: { requestImages: reference } },
        { new: true },
      ).lean();
      if (!result) throw new BusinessError(403, "FORBIDDEN", "This request is not yours.");
    } else if (input.purpose === "RECYCLING_EVIDENCE" && input.recordId) {
      const result = await RecyclingRecordModel.findOneAndUpdate(
        { _id: input.recordId },
        { $push: { evidenceImages: reference } },
        { new: true },
      ).lean();
      if (!result) throw new BusinessError(404, "NOT_FOUND", "Recycling record was not found.");
    }
    persisted = true;
  } catch (error) {
    await destroyCloudinaryAsset(reference.publicId);
    throw error;
  }
  if (persisted && oldReference?.publicId && oldReference.publicId !== reference.publicId) {
    await destroyCloudinaryAsset(oldReference.publicId);
  }
  return reference;
}
