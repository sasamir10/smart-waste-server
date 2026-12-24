import mongoose from "mongoose";
import { env } from "../config/env.js";
import { connectDatabase, disconnectDatabase } from "../database/mongodb.js";
import { UserProfileModel } from "../models/index.js";
import { assertIdentityIndex } from "../auth/profile-index.js";

const bootstrapKey = "initial-admin";

async function main() {
  const identityId = process.argv[2]?.trim();
  if (!identityId || identityId.length > 128) {
    throw new Error(
      "Provide the existing Better Auth identity ID as the only argument.",
    );
  }

  await connectDatabase(env.MONGODB_URI);
  await assertIdentityIndex();

  const database = mongoose.connection.db;
  if (!database) throw new Error("MongoDB connection is unavailable.");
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
      console.log("The initial Admin is already configured.");
      return;
    }
    throw new Error("Initial Admin bootstrap has already been completed.");
  }

  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const identity = await database
        .collection<{
          [key: string]: unknown;
          _id: string;
          emailVerified?: boolean;
        }>("user")
        .findOne({ _id: identityId }, { session });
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
  console.log("The initial Admin has been configured.");
}

void main()
  .catch((error: unknown) => {
    console.error(
      error instanceof Error ? error.message : "Initial Admin setup failed.",
    );
    process.exitCode = 1;
  })
  .finally(async () => {
    await disconnectDatabase();
  });
