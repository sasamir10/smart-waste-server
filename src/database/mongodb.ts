import mongoose from "mongoose";

mongoose.connection.on("connected", () => {
  console.log("MongoDB connected.");
});

mongoose.connection.on("disconnected", () => {
  console.warn("MongoDB disconnected.");
});

mongoose.connection.on("reconnected", () => {
  console.log("MongoDB reconnected.");
});

mongoose.connection.on("error", () => {
  console.error(
    "MongoDB connection error. Check database availability and configuration.",
  );
});

export async function connectDatabase(uri: string): Promise<void> {
  try {
    await mongoose.connect(uri, { serverSelectionTimeoutMS: 10000 });
  } catch {
    throw new Error(
      "MongoDB connection failed. Check MONGODB_URI and database availability.",
    );
  }
}

export function getDatabaseStatus(): "connected" | "disconnected" {
  return mongoose.connection.readyState === 1 ? "connected" : "disconnected";
}

export async function disconnectDatabase(): Promise<void> {
  await mongoose.disconnect();
}
