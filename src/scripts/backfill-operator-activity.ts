import { env } from "../config/env.js";
import { connectDatabase, disconnectDatabase } from "../database/mongodb.js";
import { UserProfileModel } from "../models/index.js";

async function main() {
  await connectDatabase(env.MONGODB_URI);
  const result = await UserProfileModel.updateMany(
    { role: "OPERATOR", isActive: { $exists: false } },
    { $set: { isActive: true } },
  );
  console.log(
    `Backfilled ${result.modifiedCount} missing Operator activity statuses as active.`,
  );
}

void main()
  .catch((error: unknown) => {
    console.error(
      error instanceof Error ? error.message : "Operator activity backfill failed.",
    );
    process.exitCode = 1;
  })
  .finally(async () => {
    await disconnectDatabase();
  });
