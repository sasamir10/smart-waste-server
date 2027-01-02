import { Router } from "express";
import { fromNodeHeaders } from "better-auth/node";
import {
  authenticateIdentity,
  requireProfile,
} from "../middleware/authenticate.js";
import { UserProfileModel } from "../models/index.js";
import { parseInput } from "../validators/master-data.js";
import { customerProfileInput } from "../validators/profile.js";
import {
  changeAccountPassword,
  getAccountSecurity,
  setAccountPassword,
} from "../services/account-security.service.js";
import { getIdentity } from "./route-utils.js";

export const profileRouter = Router();

profileRouter.use(authenticateIdentity);

profileRouter.get("/", requireProfile, (request, response) => {
  const identity = getIdentity(request);
  response.json({
    data: {
      id: identity.profile!.id,
      name: identity.name,
      email: identity.email,
      phone: identity.profile!.phone ?? null,
      role: identity.profile!.role,
      isActive: identity.profile!.isActive,
    },
  });
});

profileRouter.post("/", async (request, response) => {
  const identity = getIdentity(request);
  const { phone } = parseInput(customerProfileInput, request.body);

  let profile = await UserProfileModel.findOneAndUpdate(
    {
      identityId: identity.identityId,
      role: "CUSTOMER",
      isActive: true,
      $or: [{ phone: null }, { phone: { $exists: false } }, { phone: "" }],
    },
    { $set: { phone } },
    { new: true, runValidators: true },
  ).lean();

  if (!profile) {
    const existing = await UserProfileModel.findOne({
      identityId: identity.identityId,
    }).lean();
    if (existing) {
      response.status(409).json({
        error: {
          code: "PROFILE_ALREADY_EXISTS",
          message: "This account already has an application profile.",
        },
      });
      return;
    }

    profile = await UserProfileModel.findOneAndUpdate(
      { identityId: identity.identityId },
      {
        $setOnInsert: {
          identityId: identity.identityId,
          role: "CUSTOMER",
          phone,
          isActive: true,
        },
      },
      { upsert: true, new: true, runValidators: true },
    ).lean();
  }

  if (!profile) {
    throw new Error("Customer profile provisioning did not return a profile.");
  }

  response.status(201).json({
    data: {
      id: String(profile._id),
      name: identity.name,
      email: identity.email,
      phone: profile.phone ?? null,
      role: profile.role,
      isActive: profile.isActive,
    },
  });
});

profileRouter.patch("/", requireProfile, async (request, response) => {
  const identity = getIdentity(request);
  const { phone } = parseInput(customerProfileInput, request.body);
  const profile = await UserProfileModel.findOneAndUpdate(
    { identityId: identity.identityId, isActive: true },
    { $set: { phone } },
    { new: true, runValidators: true },
  ).lean();
  if (!profile) {
    response.status(404).json({
      error: { code: "NOT_FOUND", message: "Profile was not found." },
    });
    return;
  }
  response.json({
    data: {
      id: String(profile._id),
      name: identity.name,
      email: identity.email,
      phone: profile.phone ?? null,
      role: profile.role,
      isActive: profile.isActive,
    },
  });
});

profileRouter.get("/security", requireProfile, async (request, response) => {
  const identity = getIdentity(request);
  response.json({
    data: await getAccountSecurity(
      identity.identityId,
      fromNodeHeaders(request.headers),
    ),
  });
});

profileRouter.post(
  "/set-password",
  requireProfile,
  async (request, response) => {
    const identity = getIdentity(request);
    response.json({
      data: await setAccountPassword(
        identity.identityId,
        fromNodeHeaders(request.headers),
        request.body,
      ),
    });
  },
);

profileRouter.post(
  "/change-password",
  requireProfile,
  async (request, response) => {
    const identity = getIdentity(request);
    response.json({
      data: await changeAccountPassword(
        identity.identityId,
        fromNodeHeaders(request.headers),
        request.body,
      ),
    });
  },
);
