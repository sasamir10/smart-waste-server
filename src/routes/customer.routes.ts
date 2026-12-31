import mongoose from "mongoose";
import { Router } from "express";
import { z } from "zod";
import { parseInput } from "../validators/master-data.js";
import {
  authenticateIdentity,
  requireRole,
} from "../middleware/authenticate.js";
import { CollectionRequestModel } from "../models/index.js";
import {
  cancelOwnedCustomerRequest,
  listCustomerRequests,
} from "../services/request-operations.service.js";
import { createCollectionRequest } from "../services/collection-request.service.js";
import { listAreas } from "../services/master-data.service.js";
import { listRequestRecyclingRecords } from "../services/recycling.service.js";
import { BusinessError } from "../errors/business-error.js";
import {
  getExpectedVersion,
  getIdentity,
  getProfileId,
  getRequestId,
  toApiValue,
} from "./route-utils.js";
import { createNotification } from "../services/notification.service.js";

export const customerRouter = Router();

customerRouter.use(authenticateIdentity, requireRole("CUSTOMER"));

customerRouter.get("/areas", async (request, response) => {
  response.json(
    toApiValue(
      await listAreas({
        ...request.query,
        isActive: "true",
      }),
    ),
  );
});

customerRouter.post("/requests", async (request, response) => {
  const identity = getIdentity(request);
  if (!identity.name) {
    throw new BusinessError(
      422,
      "PROFILE_INCOMPLETE",
      "Your identity profile must include a name.",
    );
  }
  const phone = identity.profile?.phone;
  if (!phone) {
    throw new BusinessError(
      422,
      "PROFILE_INCOMPLETE",
      "Add a phone number to your profile before creating a request.",
    );
  }
  const result = await createCollectionRequest(request.body, {
    id: new mongoose.Types.ObjectId(getProfileId(request)),
    name: identity.name,
    phone,
  });
  await createNotification({
    recipientId: getProfileId(request),
    type: "REQUEST_SUBMITTED",
    message: `Collection request ${result.requestNumber} was submitted.`,
    requestId: result._id,
  });
  response.status(201).json({ data: toApiValue(result) });
});

customerRouter.get("/me/requests", async (request, response) => {
  response.json(
    toApiValue(
      await listCustomerRequests(getProfileId(request), request.query),
    ),
  );
});

customerRouter.get("/requests/:id", async (request, response) => {
  const profileId = getProfileId(request);
  const resource = await CollectionRequestModel.findOne({
    _id: getRequestId(request),
    customerId: profileId,
  }).lean();
  if (!resource) {
    throw new BusinessError(404, "NOT_FOUND", "Request was not found.");
  }
  const recyclingRecords = await listRequestRecyclingRecords(resource._id);
  response.json({ data: toApiValue({ ...resource, recyclingRecords }) });
});

customerRouter.post("/requests/:id/cancel", async (request, response) => {
  const profileId = getProfileId(request);
  const resource = await CollectionRequestModel.findOne({
    _id: getRequestId(request),
    customerId: profileId,
  })
    .select("_id")
    .lean();
  if (!resource) {
    throw new BusinessError(404, "NOT_FOUND", "Request was not found.");
  }
  const result = await cancelOwnedCustomerRequest(
    getRequestId(request),
    request.get("if-match")
      ? getExpectedVersion(request)
      : parseInput(z.object({ version: z.number().int().nonnegative() }).strict(), request.body).version,
    profileId,
  );
  await createNotification({
    recipientId: profileId,
    type: "REQUEST_CANCELLED",
    message: "Your collection request was cancelled.",
    requestId: getRequestId(request),
    dedupeKey: `REQUEST_CANCELLED:${getRequestId(request)}`,
  });
  if (result.operatorId) {
    await createNotification({
      recipientId: result.operatorId,
      type: "REQUEST_CANCELLED",
      message: "An assigned collection request was cancelled by the customer.",
      requestId: getRequestId(request),
      dedupeKey: `REQUEST_CANCELLED:${getRequestId(request)}:operator`,
    });
  }
  response.json({ data: toApiValue(result) });
});
