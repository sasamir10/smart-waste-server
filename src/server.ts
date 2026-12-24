import { app } from "./app.js";
import { initializeAuth } from "./auth/auth.js";
import {
  connectAuthDatabase,
  disconnectAuthDatabase,
} from "./auth/database.js";
import { assertIdentityIndex } from "./auth/profile-index.js";
import { env } from "./config/env.js";
import { connectDatabase, disconnectDatabase } from "./database/mongodb.js";

async function startServer() {
  try {
    await connectDatabase(env.MONGODB_URI);
    await connectAuthDatabase(env.MONGODB_URI);
    await assertIdentityIndex();
    initializeAuth();
  } catch (error) {
    console.error(
      error instanceof Error ? error.message : "Server initialization failed.",
    );
    try {
      await disconnectAuthDatabase();
    } catch (cleanupError) {
      console.error(
        cleanupError instanceof Error
          ? cleanupError.message
          : "Better Auth database cleanup failed.",
      );
    }
    try {
      await disconnectDatabase();
    } catch (cleanupError) {
      console.error(
        cleanupError instanceof Error
          ? cleanupError.message
          : "Mongoose cleanup failed.",
      );
    }
    process.exitCode = 1;
    return;
  }

  const server = app.listen(env.PORT, () => {
    console.log(`Smart Waste server listening on port ${env.PORT}`);
  });

  let shuttingDown = false;
  async function shutdown() {
    if (shuttingDown) return;
    shuttingDown = true;

    try {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
    } catch {
      console.error("HTTP server shutdown failed.");
      process.exitCode = 1;
    } finally {
      try {
        await disconnectAuthDatabase();
      } catch (error) {
        console.error(
          error instanceof Error
            ? error.message
            : "Better Auth database shutdown failed.",
        );
        process.exitCode = 1;
      }
      try {
        await disconnectDatabase();
      } catch (error) {
        console.error(
          error instanceof Error ? error.message : "Mongoose shutdown failed.",
        );
        process.exitCode = 1;
      }
    }
  }

  server.on("error", () => {
    console.error("HTTP server could not start or continue listening.");
    process.exitCode = 1;
    void shutdown();
  });
  process.once("SIGINT", () => void shutdown());
  process.once("SIGTERM", () => void shutdown());
}

void startServer();
