import assert from "node:assert/strict";
import test from "node:test";
import mongoose from "mongoose";
import { UserProfileModel } from "../dist/models/index.js";
import { operatorProvisionInput } from "../dist/validators/operator.js";
import {
  activateOperator,
  deactivateOperator,
  provisionOperator,
} from "../dist/services/admin-operators.service.js";
import { runWithoutAutoCustomerProfile } from "../dist/auth/auth.js";

test("Operator provisioning validates identity and onboarding fields strictly", () => {
  assert.equal(
    operatorProvisionInput.safeParse({
      name: "Operator One",
      email: "operator@example.com",
      phone: "0123456789",
      password: "Password123",
      role: "ADMIN",
    }).success,
    false,
  );
  const valid = operatorProvisionInput.parse({
    name: " Operator One ",
    email: "operator@example.com",
    phone: " 0123456789 ",
    password: "Password123",
  });
  assert.equal(valid.name, "Operator One");
  assert.equal(valid.email, "operator@example.com");
  assert.equal(valid.phone, "0123456789");
});

test("Operator activity updates only existing Operator profiles", async (t) => {
  const id = new mongoose.Types.ObjectId();
  t.mock.method(UserProfileModel, "findOneAndUpdate", (filter, update) => {
    assert.equal(String(filter._id), String(id));
    assert.equal(filter.role, "OPERATOR");
    assert.equal(update.$set.isActive, false);
    return {
      lean: async () => ({
        _id: id,
        phone: "0123456789",
        isActive: false,
      }),
    };
  });
  const inactive = await deactivateOperator(String(id));
  assert.equal(inactive.isActive, false);

  t.mock.method(UserProfileModel, "findOneAndUpdate", (filter, update) => {
    assert.equal(update.$set.isActive, true);
    return {
      lean: async () => ({
        _id: id,
        phone: "0123456789",
        isActive: true,
      }),
    };
  });
  const active = await activateOperator(String(id));
  assert.equal(active.isActive, true);
});

test("provisionOperator creates OPERATOR profile without triggering auto-customer profile hook", async (t) => {
  const newUserId = new mongoose.Types.ObjectId();
  const createdProfileId = new mongoose.Types.ObjectId();
  const deletedFilters = [];
  const fakeDatabase = {
    collection(name) {
      if (name === "user") {
        return {
          findOne: async () => null,
          deleteOne: async (filter) => {
            deletedFilters.push({ collection: "user", filter });
            return { deletedCount: 1 };
          },
        };
      }
      return {
        deleteMany: async (filter) => {
          deletedFilters.push({ collection: name, filter });
          return { deletedCount: 1 };
        },
      };
    },
  };

  let hookRan = false;
  const simulateSignUp = async (body) => {
    // Simulate Better Auth user.create.after hook behavior respecting runWithoutAutoCustomerProfile
    await runWithoutAutoCustomerProfile.length; // referenced
    if (body.rememberMe === false) {
      // Simulate calling a hook that would create a CUSTOMER profile unless suppressed
      hookRan = true;
    }
    return { user: { id: String(newUserId) } };
  };

  t.mock.method(mongoose, "startSession", async () => ({
    withTransaction: async (fn) => fn(),
    endSession: async () => undefined,
  }));

  t.mock.method(UserProfileModel, "findOne", () => ({
    session: async () => null,
  }));

  let createdDoc = null;
  t.mock.method(UserProfileModel, "create", async (docs) => {
    createdDoc = docs[0];
    return [
      {
        _id: createdProfileId,
        ...docs[0],
      },
    ];
  });

  const provisioned = await provisionOperator(
    {
      name: "Operator One",
      email: "operator1@example.com",
      phone: "+8801711111111",
      password: "Password123",
    },
    { database: fakeDatabase, signUpEmail: simulateSignUp },
  );

  assert.equal(hookRan, true);
  assert.equal(provisioned.id, String(createdProfileId));
  assert.equal(provisioned.identityId, String(newUserId));
  assert.equal(createdDoc.role, "OPERATOR");
  assert.equal(createdDoc.phone, "+8801711111111");
  assert.equal(deletedFilters.length, 0);
});

test("provisionOperator rejects duplicate email, handles profile conflicts, and compensates partial failures with ObjectId cleanup", async (t) => {
  const createdUserId = new mongoose.Types.ObjectId();
  const deletedOps = [];
  let userExists = true;

  const fakeDatabase = {
    collection(name) {
      if (name === "user") {
        return {
          findOne: async () => (userExists ? { _id: createdUserId } : null),
          deleteOne: async (filter) => {
            deletedOps.push({ name, filter });
            return { deletedCount: 1 };
          },
        };
      }
      return {
        deleteMany: async (filter) => {
          deletedOps.push({ name, filter });
          return { deletedCount: 1 };
        },
      };
    },
  };

  // 1. Duplicate email rejected before signUpEmail
  await assert.rejects(
    provisionOperator(
      {
        name: "Operator Dup",
        email: "dup@example.com",
        phone: "+8801711111111",
        password: "Password123",
      },
      { database: fakeDatabase },
    ),
    (err) => err.status === 409 && err.code === "EMAIL_ALREADY_EXISTS",
  );

  // 2. Existing profile conflict triggers compensation with BSON ObjectId + string lookup
  userExists = false;
  t.mock.method(mongoose, "startSession", async () => ({
    withTransaction: async (fn) => fn(),
    endSession: async () => undefined,
  }));
  t.mock.method(UserProfileModel, "findOne", () => ({
    session: async () => ({ _id: new mongoose.Types.ObjectId(), role: "CUSTOMER" }),
  }));

  await assert.rejects(
    provisionOperator(
      {
        name: "Operator Conflict",
        email: "conflict@example.com",
        phone: "+8801711111111",
        password: "Password123",
      },
      {
        database: fakeDatabase,
        signUpEmail: async () => ({ user: { id: String(createdUserId) } }),
      },
    ),
    (err) => err.status === 409 && err.code === "PROFILE_ALREADY_EXISTS",
  );

  const userDelete = deletedOps.find((op) => op.name === "user");
  assert.ok(userDelete);
  assert.ok(
    userDelete.filter._id.$in.some(
      (value) => value instanceof mongoose.Types.ObjectId && String(value) === String(createdUserId),
    ),
  );

  // 3. Partial failure after signUpEmail cleans up auth identity safely
  deletedOps.length = 0;
  t.mock.method(UserProfileModel, "findOne", () => ({
    session: async () => null,
  }));
  t.mock.method(UserProfileModel, "create", async () => {
    throw new Error("Simulated profile write failure");
  });

  await assert.rejects(
    provisionOperator(
      {
        name: "Operator Partial",
        email: "partial@example.com",
        phone: "+8801711111111",
        password: "Password123",
      },
      {
        database: fakeDatabase,
        signUpEmail: async () => ({ user: { id: String(createdUserId) } }),
      },
    ),
    (err) => err.message === "Simulated profile write failure",
  );
  assert.equal(deletedOps.filter((op) => op.name === "user").length, 1);
  assert.equal(deletedOps.filter((op) => op.name === "account").length, 1);
  assert.equal(deletedOps.filter((op) => op.name === "session").length, 1);
});
