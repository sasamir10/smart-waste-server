import mongoose from "mongoose";
import { env } from "../config/env.js";
import { connectDatabase, disconnectDatabase } from "../database/mongodb.js";
import { assertIdentityIndex } from "../auth/profile-index.js";
import { UserProfileModel } from "../models/index.js";
import type { Role } from "../models/shared.js";

async function main() {
  await connectDatabase(env.MONGODB_URI);
  await assertIdentityIndex();

  const identities = {
    ADMIN: process.env.DEMO_ADMIN_IDENTITY_ID?.trim(),
    OPERATOR: process.env.DEMO_OPERATOR_IDENTITY_ID?.trim(),
    CUSTOMER: process.env.DEMO_CUSTOMER_IDENTITY_ID?.trim(),
  } as const;
  const database = mongoose.connection.db;
  if (!database) throw new Error("MongoDB connection is unavailable.");

  for (const [roleName, identityId] of Object.entries(identities)) {
    const role = roleName as Role;
    if (!identityId) continue;
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(identityId)) {
      throw new Error(`Invalid demo ${role} identity ID.`);
    }
    const identity = await database.collection<{ _id: string }>("user").findOne({ _id: identityId });
    if (!identity) throw new Error(`Demo ${role} identity does not exist.`);
    const profile = await UserProfileModel.findOne({ identityId });
    if (profile) {
      if (profile.role !== role) {
        throw new Error(`Demo ${role} identity already has a conflicting application role.`);
      }
    } else {
      await UserProfileModel.create({
        identityId,
        role,
        phone: role === "CUSTOMER" || role === "OPERATOR" ? process.env[`DEMO_${role}_PHONE`]?.trim() || undefined : undefined,
        isActive: true,
      });
    }
  }
  console.log("Demo application profiles are provisioned or already current.");
}

void main()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : "Demo profile provisioning failed.");
    process.exitCode = 1;
  })
  .finally(async () => {
    await disconnectDatabase();
  });
