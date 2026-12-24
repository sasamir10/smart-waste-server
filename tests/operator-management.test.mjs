import assert from "node:assert/strict";
import test from "node:test";
import mongoose from "mongoose";
import { UserProfileModel } from "../dist/models/index.js";
import { operatorProvisionInput } from "../dist/validators/operator.js";
import {
  activateOperator,
  deactivateOperator,
} from "../dist/services/admin-operators.service.js";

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
