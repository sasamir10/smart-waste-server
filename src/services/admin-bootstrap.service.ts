import mongoose from "mongoose";
import { UserProfileModel } from "../models/index.js";
import { assertIdentityIndex } from "../auth/profile-index.js";

const bootstrapKey = "initial-admin";
const objectIdPattern = /^[a-f\d]{24}$/i;

export type BootstrapAdminResult =
  | "configured"
  | "already_configured";

export function parseIdentityObjectId(rawIdentityId: string | undefined): {
  identityId: string;
  objectId: mongoose.Types.ObjectId;
} {
  const identityId = rawIdentityId?.trim() ?? "";
  if (!objectIdPattern.test(identityId)) {
    throw new Error(
      "Provide a valid 24-character MongoDB ObjectId for the Better Auth identity ID.",
    );
  }
  return {
    identityId: identityId.toLowerCase(),
    objectId: new mongoose.Types.ObjectId(identityId),
  };
}

export async function bootstrapInitialAdmin(
  rawIdentityId: string | undefined,
  dbOverride?: NonNullable<typeof mongoose.connection.db>,
): Promise<BootstrapAdminResult> {
  const { identityId, objectId } = parseIdentityObjectId(rawIdentityId);

  if (!dbOverride) {
    await assertIdentityIndex();
  }

  const database = dbOverride ?? mongoose.connection.db;
  if (!database) {
    throw new Error("MongoDB connection is unavailable.");
  }

  const setupCollectionName = "platformSetup";
  const setupCollectionExists = await database
    .listCollections({ name: setupCollectionName }, { nameOnly: true })
    .hasNext();
  if (!setupCollectionExists) {
    await database.createCollection(setupCollectionName);
  }

  const setupCollection = database.collection<{
    [key: string]: unknown;
    _id: string;
    identityId: string;
    createdAt: Date;
  }>(setupCollectionName);

  const previous = await setupCollection.findOne({ _id: bootstrapKey });
  if (previous) {
    const profile = await UserProfileModel.findOne({
      identityId: previous.identityId,
      role: "ADMIN",
      isActive: true,
    }).lean();
    if (previous.identityId === identityId && profile) {
      return "already_configured";
    }
    throw new Error("Initial Admin bootstrap has already been completed.");
  }

  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const identity = await database
        .collection<{
          [key: string]: unknown;
          _id: mongoose.Types.ObjectId;
          emailVerified?: boolean;
        }>("user")
        .findOne({ _id: objectId }, { session });
      if (!identity || identity.emailVerified !== true) {
        throw new Error(
          "The selected identity must exist and have a verified email.",
        );
      }

      const existingAdmin = await UserProfileModel.exists({
        role: "ADMIN",
        isActive: true,
      }).session(session);
      if (existingAdmin) {
        throw new Error(
          "An active Admin already exists; bootstrap cannot promote another identity.",
        );
      }

      const profile = await UserProfileModel.findOne({ identityId }).session(
        session,
      );
      if (profile) {
        profile.role = "ADMIN";
        profile.isActive = true;
        await profile.save({ session });
      } else {
        await UserProfileModel.create(
          [{ identityId, role: "ADMIN", isActive: true }],
          { session },
        );
      }

      await setupCollection.insertOne(
        { _id: bootstrapKey, identityId, createdAt: new Date() },
        { session },
      );
    });
  } finally {
    await session.endSession();
  }

  return "configured";
}
