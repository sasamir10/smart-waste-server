import mongoose from "mongoose";
import { APIError } from "better-auth";
import { getAuth } from "../auth/auth.js";
import { getAuthDatabase } from "../auth/database.js";
import { BusinessError } from "../errors/business-error.js";
import { UserProfileModel } from "../models/index.js";
import { parseInput } from "../validators/master-data.js";
import { operatorProvisionInput } from "../validators/operator.js";
import { objectIdInput } from "../validators/master-data.js";

async function compensateIdentity(identityId: string) {
  try {
    const { database } = getAuthDatabase();
    await database
      .collection<{ _id: string; userId: string }>("account")
      .deleteMany({ userId: identityId });
    await database
      .collection<{ _id: string; userId: string }>("session")
      .deleteMany({ userId: identityId });
    await database
      .collection<{ _id: string }>("user")
      .deleteOne({ _id: identityId });
  } catch {
    // The provisioning transaction will return a clear failure even if
    // emergency cleanup is unavailable.
  }
}

async function provisionIdentity(input: {
  name: string;
  email: string;
  password: string;
}) {
  try {
    const result = await getAuth().api.signUpEmail({
      body: {
        name: input.name,
        email: input.email,
        password: input.password,
        rememberMe: false,
      },
    });
    if (!result?.user?.id) {
      throw new BusinessError(
        500,
        "PROVISIONING_FAILED",
        "The Operator identity could not be created.",
      );
    }
    return result.user.id;
  } catch (error) {
    if (error instanceof APIError) {
      if (error.status === 422 || error.status === 409) {
        throw new BusinessError(
          409,
          "EMAIL_ALREADY_EXISTS",
          "An account already exists for this email.",
        );
      }
    }
    throw error;
  }
}

export async function provisionOperator(raw: unknown) {
  const input = parseInput(operatorProvisionInput, raw);
  const { database } = getAuthDatabase();
  const existingIdentity = await database.collection("user").findOne({
    email: input.email,
  });
  if (existingIdentity) {
    throw new BusinessError(
      409,
      "EMAIL_ALREADY_EXISTS",
      "An account already exists for this email.",
    );
  }

  const identityId = await provisionIdentity(input);
  try {
    const session = await mongoose.startSession();
    try {
      const profile = await session.withTransaction(async () => {
        const existingProfile = await UserProfileModel.findOne({
          identityId,
        }).session(session);
        if (existingProfile) return existingProfile;
        const created = await UserProfileModel.create(
          [
            {
              identityId,
              role: "OPERATOR",
              phone: input.phone,
              isActive: true,
            },
          ],
          { session },
        );
        return created[0];
      });
      if (!profile) {
        throw new Error("Operator profile provisioning returned no profile.");
      }
      if (profile.role !== "OPERATOR") {
        throw new BusinessError(
          409,
          "PROFILE_ALREADY_EXISTS",
          "This identity already has an application profile.",
        );
      }
      return {
        id: String(profile._id),
        identityId,
        name: input.name,
        email: input.email,
        phone: profile.phone ?? null,
        isActive: profile.isActive,
      };
    } finally {
      await session.endSession();
    }
  } catch (error) {
    await compensateIdentity(identityId);
    throw error;
  }
}

async function setOperatorActivity(rawId: unknown, isActive: boolean) {
  const id = parseInput(objectIdInput, rawId);
  const profile = await UserProfileModel.findOneAndUpdate(
    { _id: id, role: "OPERATOR" },
    { $set: { isActive }, $inc: { __v: 1 } },
    { new: true, runValidators: true, timestamps: true },
  ).lean();
  if (!profile) {
    throw new BusinessError(404, "NOT_FOUND", "Operator was not found.");
  }
  return {
    id: String(profile._id),
    phone: profile.phone ?? null,
    isActive: profile.isActive,
  };
}

export function activateOperator(id: unknown) {
  return setOperatorActivity(id, true);
}

export function deactivateOperator(id: unknown) {
  return setOperatorActivity(id, false);
}
