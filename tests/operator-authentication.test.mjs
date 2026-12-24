import assert from "node:assert/strict";
import test from "node:test";
import mongoose from "mongoose";
import { UserProfileModel } from "../dist/models/index.js";
import {
  requireRole,
  resolveProfileForIdentity,
} from "../dist/middleware/authenticate.js";

test("profile activity is re-read for the authenticated identity on every request", async (t) => {
  const identityId = "better-auth-operator";
  const profileId = new mongoose.Types.ObjectId();
  let current = {
    _id: profileId,
    role: "OPERATOR",
    phone: "0123456789",
    isActive: true,
  };
  const lookups = [];
  t.mock.method(UserProfileModel, "findOne", (filter) => {
    lookups.push(filter);
    return {
      select() {
        return this;
      },
      lean: async () => current,
    };
  });

  const active = await resolveProfileForIdentity(identityId);
  assert.deepEqual(active, {
    id: String(profileId),
    role: "OPERATOR",
    phone: "0123456789",
    isActive: true,
  });

  current = { ...current, isActive: false };
  await assert.rejects(
    resolveProfileForIdentity(identityId),
    (error) => error.code === "ACCOUNT_INACTIVE" && error.status === 403,
  );
  assert.deepEqual(lookups, [{ identityId }, { identityId }]);
});

test("missing profile mappings and non-operator roles cannot satisfy the operator guard", async (t) => {
  let current = null;
  t.mock.method(UserProfileModel, "findOne", () => ({
    select() {
      return this;
    },
    lean: async () => current,
  }));
  assert.equal(await resolveProfileForIdentity("unmapped-identity"), null);

  function roleError(role, profile = true) {
    let error;
    requireRole("OPERATOR")(
      {
        identity: {
          identityId: "identity",
          name: null,
          email: null,
          profile: profile
            ? {
                id: String(new mongoose.Types.ObjectId()),
                role,
                isActive: true,
              }
            : null,
        },
      },
      {},
      (nextError) => {
        error = nextError;
      },
    );
    return error;
  }

  assert.equal(roleError("CUSTOMER").code, "FORBIDDEN");
  assert.equal(roleError("ADMIN").code, "FORBIDDEN");
  assert.equal(roleError("OPERATOR", false).code, "PROFILE_SETUP_REQUIRED");
  assert.equal(roleError("OPERATOR"), undefined);
});
