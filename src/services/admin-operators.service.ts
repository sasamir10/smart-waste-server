import mongoose from "mongoose";
import { APIError } from "better-auth";
import { getAuth, runWithoutAutoCustomerProfile } from "../auth/auth.js";
import { getAuthDatabase } from "../auth/database.js";
import { BusinessError } from "../errors/business-error.js";
import { UserProfileModel } from "../models/index.js";
import { parseInput, objectIdInput } from "../validators/master-data.js";
import { operatorProvisionInput } from "../validators/operator.js";

function toAuthLookupIds(identityId: string): Array<string | mongoose.Types.ObjectId> {
  return mongoose.Types.ObjectId.isValid(identityId)
    ? [new mongoose.Types.ObjectId(identityId), identityId]
    : [identityId];
}

type AuthDbLike = Pick<ReturnType<typeof getAuthDatabase>["database"], "collection">;

async function compensateIdentity(
  identityId: string,
  options: { removeCreatedProfile?: boolean; database?: AuthDbLike } = {},
) {
  try {
    const lookupIds = toAuthLookupIds(identityId);
    const database = options.database ?? getAuthDatabase().database;
    await database
      .collection<{ _id: string | mongoose.Types.ObjectId; userId: string | mongoose.Types.ObjectId }>("account")
      .deleteMany({ userId: { $in: lookupIds } });
    await database
      .collection<{ _id: string | mongoose.Types.ObjectId; userId: string | mongoose.Types.ObjectId }>("session")
      .deleteMany({ userId: { $in: lookupIds } });
    await database
      .collection<{ _id: string | mongoose.Types.ObjectId }>("user")
      .deleteOne({ _id: { $in: lookupIds } });
    if (options.removeCreatedProfile) {
      await UserProfileModel.deleteOne({ identityId });
    }
  } catch {
    // The provisioning transaction will return a clear failure even if
    // emergency cleanup is unavailable.
  }
}

async function provisionIdentity(
  input: {
    name: string;
    email: string;
    password: string;
  },
  signUpFn?: (body: {
    name: string;
    email: string;
    password: string;
    rememberMe: boolean;
  }) => Promise<{ user?: { id?: string } } | null>,
) {
  try {
    const result = await runWithoutAutoCustomerProfile(() =>
      signUpFn
        ? signUpFn({
            name: input.name,
            email: input.email,
            password: input.password,
            rememberMe: false,
          })
        : getAuth().api.signUpEmail({
            body: {
              name: input.name,
              email: input.email,
              password: input.password,
              rememberMe: false,
            },
          }),
    );
    if (!result?.user?.id) {
      throw new BusinessError(
        500,
        "PROVISIONING_FAILED",
        "The Operator identity could not be created.",
      );
    }
    return String(result.user.id);
  } catch (error) {
    if (error instanceof APIError) {
      const status = (error as { status?: unknown; statusCode?: unknown }).statusCode ?? error.status;
      if (
        status === 422 ||
        status === 409 ||
        status === "UNPROCESSABLE_ENTITY" ||
        status === "CONFLICT"
      ) {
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

export async function provisionOperator(
  raw: unknown,
  deps?: {
    database?: AuthDbLike;
    signUpEmail?: (body: {
      name: string;
      email: string;
      password: string;
      rememberMe: boolean;
    }) => Promise<{ user?: { id?: string } } | null>;
  },
) {
  const input = parseInput(operatorProvisionInput, raw);
  const database = deps?.database ?? getAuthDatabase().database;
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

  const identityId = await provisionIdentity(input, deps?.signUpEmail);
  let createdProfile = false;
  try {
    const session = await mongoose.startSession();
    try {
      const profile = await session.withTransaction(async () => {
        const existingProfile = await UserProfileModel.findOne({
          identityId,
        }).session(session);
        if (existingProfile) {
          throw new BusinessError(
            409,
            "PROFILE_ALREADY_EXISTS",
            "This identity already has an application profile.",
          );
        }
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
        createdProfile = true;
        return created[0];
      });
      if (!profile) {
        throw new Error("Operator profile provisioning returned no profile.");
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
    await compensateIdentity(identityId, {
      removeCreatedProfile: createdProfile,
      database,
    });
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      (error as { code?: unknown }).code === 11000
    ) {
      throw new BusinessError(
        409,
        "PROFILE_ALREADY_EXISTS",
        "This identity already has an application profile.",
      );
    }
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
