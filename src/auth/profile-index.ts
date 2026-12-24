import mongoose from "mongoose";

const profileCollectionName = "userProfiles";

export async function assertIdentityIndex() {
  const database = mongoose.connection.db;
  if (!database) {
    throw new Error(
      "MongoDB must be connected before checking profile indexes.",
    );
  }
  const collectionExists = await database
    .listCollections({ name: profileCollectionName }, { nameOnly: true })
    .hasNext();
  if (!collectionExists) {
    throw new Error(
      "The userProfiles collection is missing. Run the explicit auth profile index setup before starting the server.",
    );
  }
  const indexes = await database
    .collection(profileCollectionName)
    .listIndexes()
    .toArray();
  const index = indexes.find((candidate) => candidate.key.identityId === 1);
  if (!index?.unique) {
    throw new Error(
      "userProfiles.identityId must have a unique index. Run the explicit auth profile index setup before starting the server.",
    );
  }
}

export async function ensureIdentityIndex() {
  const database = mongoose.connection.db;
  if (!database) {
    throw new Error(
      "MongoDB must be connected before setting profile indexes.",
    );
  }
  const collectionExists = await database
    .listCollections({ name: profileCollectionName }, { nameOnly: true })
    .hasNext();
  if (!collectionExists) {
    await database.createCollection(profileCollectionName);
  }

  const collection = database.collection(profileCollectionName);
  const indexes = await collection.listIndexes().toArray();
  const existing = indexes.find((candidate) => candidate.key.identityId === 1);
  if (existing?.unique) return;
  if (existing) {
    throw new Error(
      "A non-unique userProfiles.identityId index exists; review and migrate it manually.",
    );
  }

  const duplicates = await collection
    .aggregate([
      { $match: { identityId: { $type: "string" } } },
      {
        $group: {
          _id: "$identityId",
          count: { $sum: 1 },
        },
      },
      { $match: { count: { $gt: 1 } } },
      { $limit: 1 },
    ])
    .toArray();
  if (duplicates.length > 0) {
    throw new Error(
      "Duplicate userProfiles.identityId values exist; resolve them before creating the unique index.",
    );
  }

  await collection.createIndex(
    { identityId: 1 },
    { unique: true, name: "identityId_1" },
  );
}
