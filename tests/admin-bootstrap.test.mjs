import assert from "node:assert/strict";
import test from "node:test";
import mongoose from "mongoose";
import { UserProfileModel } from "../dist/models/index.js";
import {
  bootstrapInitialAdmin,
  parseIdentityObjectId,
} from "../dist/services/admin-bootstrap.service.js";

const id = () => new mongoose.Types.ObjectId();

test("parseIdentityObjectId validates 24-character hex ObjectId strings", () => {
  const sample = "6b360a3cfb47b9548dd18410";
  const parsed = parseIdentityObjectId(`  ${sample.toUpperCase()}  `);
  assert.equal(parsed.identityId, sample);
  assert.ok(parsed.objectId instanceof mongoose.Types.ObjectId);
  assert.equal(parsed.objectId.toHexString(), sample);

  for (const invalid of [undefined, "", "   ", "not-an-objectid", "1234"]) {
    assert.throws(() => parseIdentityObjectId(invalid), /24-character MongoDB ObjectId/);
  }
});

test("bootstrapInitialAdmin converts CLI string to BSON ObjectId, enforces emailVerified, lock, and active Admin checks", async (t) => {
  const targetIdStr = "6b360a3cfb47b9548dd18410";
  const targetObjectId = new mongoose.Types.ObjectId(targetIdStr);
  const otherIdStr = String(id());

  let users = [
    { _id: targetObjectId, emailVerified: true },
  ];
  let setupDocs = [];
  let profiles = [];
  let sessionEnded = 0;

  const fakeDb = {
    listCollections: () => ({
      hasNext: async () => true,
    }),
    collection: (name) => {
      if (name === "user") {
        return {
          findOne: async (query) => {
            assert.ok(
              query._id instanceof mongoose.Types.ObjectId,
              "Expected user._id query to use BSON ObjectId",
            );
            return (
              users.find((u) => u._id.equals(query._id)) ?? null
            );
          },
          listIndexes: () => ({ toArray: async () => [] }),
        };
      }
      if (name === "platformSetup") {
        return {
          findOne: async (query) =>
            setupDocs.find((d) => d._id === query._id) ?? null,
          insertOne: async (doc) => {
            setupDocs.push(doc);
            return { acknowledged: true };
          },
        };
      }
      if (name === "userProfiles") {
        return {
          listIndexes: () => ({
            toArray: async () => [{ key: { identityId: 1 }, unique: true }],
          }),
        };
      }
      throw new Error(`Unexpected collection: ${name}`);
    },
  };

  t.mock.method(mongoose, "startSession", async () => ({
    withTransaction: async (fn) => fn(),
    endSession: async () => {
      sessionEnded++;
    },
  }));

  t.mock.method(UserProfileModel, "exists", (filter) => ({
    session: async () =>
      profiles.some(
        (p) => p.role === filter.role && p.isActive === filter.isActive,
      )
        ? { _id: id() }
        : null,
  }));
  t.mock.method(UserProfileModel, "findOne", (filter) => ({
    session: async () =>
      profiles.find((p) => p.identityId === filter.identityId) ?? null,
    lean: async () =>
      profiles.find(
        (p) =>
          p.identityId === filter.identityId &&
          (!filter.role || p.role === filter.role) &&
          (!filter.isActive || p.isActive === filter.isActive),
      ) ?? null,
  }));
  t.mock.method(UserProfileModel, "create", async (docs) => {
    const created = { _id: id(), ...docs[0] };
    profiles.push(created);
    return [created];
  });

  // 1. Unverified identity is rejected
  users = [{ _id: targetObjectId, emailVerified: false }];
  await assert.rejects(
    bootstrapInitialAdmin(targetIdStr, fakeDb),
    /verified email/,
  );
  assert.equal(setupDocs.length, 0);
  assert.equal(profiles.length, 0);

  // 2. Verified BSON ObjectId identity succeeds and stores string identityId
  users = [{ _id: targetObjectId, emailVerified: true }];
  const first = await bootstrapInitialAdmin(targetIdStr, fakeDb);
  assert.equal(first, "configured");
  assert.equal(profiles.length, 1);
  assert.equal(profiles[0].identityId, targetIdStr);
  assert.equal(profiles[0].role, "ADMIN");
  assert.equal(setupDocs.length, 1);
  assert.equal(setupDocs[0].identityId, targetIdStr);

  // 3. Re-running with same identityId is idempotent
  const repeat = await bootstrapInitialAdmin(targetIdStr, fakeDb);
  assert.equal(repeat, "already_configured");

  // 4. Re-running with a different identityId is blocked by bootstrap lock
  await assert.rejects(
    bootstrapInitialAdmin(otherIdStr, fakeDb),
    /already been completed/,
  );

  // 5. Existing active Admin blocks bootstrap even if platformSetup is absent
  setupDocs = [];
  users.push({ _id: new mongoose.Types.ObjectId(otherIdStr), emailVerified: true });
  await assert.rejects(
    bootstrapInitialAdmin(otherIdStr, fakeDb),
    /active Admin already exists/,
  );

  assert.ok(sessionEnded >= 2);
});
