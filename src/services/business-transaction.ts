import mongoose, { type ClientSession } from "mongoose";
import { BusinessError } from "../errors/business-error.js";

export async function withBusinessTransaction<T>(
  operation: (session: ClientSession) => Promise<T>,
): Promise<T> {
  const session = await mongoose.startSession();
  try {
    return await session.withTransaction(() => operation(session));
  } catch (error) {
    if (error instanceof mongoose.mongo.MongoServerError && error.code === 20) {
      throw new BusinessError(
        503,
        "TRANSACTIONS_UNAVAILABLE",
        "This operation requires database transaction support.",
      );
    }
    throw error;
  } finally {
    await session.endSession();
  }
}
