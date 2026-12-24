import { MongoClient } from "mongodb";
import type { Db } from "mongodb";

let client: MongoClient | undefined;

export async function connectAuthDatabase(uri: string) {
  if (client) return;
  const connection = new MongoClient(uri);
  await connection.connect();
  client = connection;
}

export function getAuthDatabase(): { client: MongoClient; database: Db } {
  if (!client) {
    throw new Error(
      "The Better Auth MongoDB connection must be established first.",
    );
  }
  return { client, database: client.db() };
}

export async function disconnectAuthDatabase() {
  const connection = client;
  client = undefined;
  if (connection) await connection.close();
}
