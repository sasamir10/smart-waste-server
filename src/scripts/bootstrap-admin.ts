import mongoose from "mongoose";
import { env } from "../config/env.js";
import { connectDatabase, disconnectDatabase } from "../database/mongodb.js";
import {
  bootstrapInitialAdmin,
  parseIdentityObjectId,
} from "../services/admin-bootstrap.service.js";

async function main() {
  const rawIdentityId = process.argv[2];
  parseIdentityObjectId(rawIdentityId);

  await connectDatabase(env.MONGODB_URI);
  const result = await bootstrapInitialAdmin(rawIdentityId);
  console.log(
    result === "already_configured"
      ? "The initial Admin is already configured."
      : "The initial Admin has been configured.",
  );
}

void main()
  .catch((error: unknown) => {
    console.error(
      error instanceof Error ? error.message : "Initial Admin setup failed.",
    );
    process.exitCode = 1;
  })
  .finally(async () => {
    try {
      if (mongoose.connection.readyState !== 0) {
        await disconnectDatabase();
      }
    } catch (cleanupError) {
      console.error(
        cleanupError instanceof Error
          ? cleanupError.message
          : "MongoDB disconnect failed.",
      );
      process.exitCode = 1;
    }
  });
