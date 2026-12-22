import { app } from "./app.js";
import { env } from "./config/env.js";
import { connectDatabase, disconnectDatabase } from "./database/mongodb.js";

async function startServer() {
  try {
    await connectDatabase(env.MONGODB_URI);
  } catch (error) {
    console.error(
      error instanceof Error ? error.message : "MongoDB connection failed.",
    );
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
        await disconnectDatabase();
      } catch {
        console.error("MongoDB shutdown failed.");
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
