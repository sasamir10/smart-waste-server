import { connectDatabase, disconnectDatabase } from "../database/mongodb.js";
import { env } from "../config/env.js";
import { ensureIdentityIndex } from "../auth/profile-index.js";

async function main() {
  try {
    await connectDatabase(env.MONGODB_URI);
    await ensureIdentityIndex();
    console.log("The userProfiles identity index is ready.");
  } catch (error) {
    console.error(
      error instanceof Error ? error.message : "Profile index setup failed.",
    );
    process.exitCode = 1;
  } finally {
    await disconnectDatabase();
  }
}

void main();
