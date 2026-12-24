import mongoose from "mongoose";
import type { Request } from "express";
import { z } from "zod";
import { BusinessError } from "../errors/business-error.js";
import { objectIdInput, parseInput } from "../validators/master-data.js";

const versionInput = z.coerce.number().int().min(0);

export function toApiValue(value: unknown): unknown {
  if (
    value instanceof mongoose.Types.Decimal128 ||
    value instanceof mongoose.Types.ObjectId
  ) {
    return value.toString();
  }
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(toApiValue);
  if (typeof value !== "object" || value === null) return value;

  const plain =
    "toObject" in value && typeof value.toObject === "function"
      ? value.toObject()
      : value;
  return Object.fromEntries(
    Object.entries(plain).map(([key, item]) => [
      key === "_id" ? "id" : key === "__v" ? "version" : key,
      toApiValue(item),
    ]),
  );
}

export function getIdentity(request: Request) {
  if (!request.identity) {
    throw new BusinessError(
      401,
      "AUTHENTICATION_REQUIRED",
      "A valid Bearer token is required.",
    );
  }
  return request.identity;
}

export function getProfileId(request: Request) {
  const profile = getIdentity(request).profile;
  if (!profile) {
    throw new BusinessError(
      403,
      "PROFILE_SETUP_REQUIRED",
      "Complete your customer profile before using this service.",
    );
  }
  return profile.id;
}

export function getRequestId(request: Request) {
  return parseInput(objectIdInput, request.params.id);
}

export function getExpectedVersion(request: Request) {
  const value = request.get("if-match");
  if (!value || !/^\d+$/.test(value)) {
    throw new BusinessError(
      428,
      "PRECONDITION_REQUIRED",
      "Reload the request and provide its current version.",
    );
  }
  const parsed = versionInput.safeParse(value);
  if (!parsed.success) {
    throw new BusinessError(
      400,
      "INVALID_VERSION",
      "The request version is invalid.",
    );
  }
  return parsed.data;
}
