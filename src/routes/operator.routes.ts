import { Router } from "express";
import { z } from "zod";
import { parseInput } from "../validators/master-data.js";
import { BusinessError } from "../errors/business-error.js";
import {
  authenticateIdentity,
  requireRole,
} from "../middleware/authenticate.js";
import { CollectionRequestModel } from "../models/index.js";
import {
  listOperatorRequests,
  recordAssignedCollection,
  scheduleAssignedRequest,
} from "../services/request-operations.service.js";
import {
  getExpectedVersion,
  getProfileId,
  getRequestId,
  toApiValue,
} from "./route-utils.js";
import { createNotification } from "../services/notification.service.js";

export const operatorRouter = Router();

operatorRouter.use(authenticateIdentity, requireRole("OPERATOR"));

operatorRouter.get("/requests", async (request, response) => {
  response.json(
    toApiValue(
      await listOperatorRequests(getProfileId(request), request.query),
    ),
  );
});

operatorRouter.get("/requests/:id", async (request, response) => {
  const resource = await CollectionRequestModel.findOne({
    _id: getRequestId(request),
    operatorId: getProfileId(request),
  }).lean();
  if (!resource) {
    throw new BusinessError(404, "NOT_FOUND", "Request was not found.");
  }
  response.json({ data: toApiValue(resource) });
});

function workflowInput(request: import("express").Request) {
  if (request.get("if-match"))
    return { version: getExpectedVersion(request), body: request.body };
  const { version, ...body } = parseInput(
    z.object({ version: z.number().int().nonnegative() }).passthrough(),
    request.body,
  );
  return { version, body };
}

operatorRouter.post("/requests/:id/schedule", async (request, response) => {
  const profileId = getProfileId(request);
  const resource = await CollectionRequestModel.findOne({
    _id: getRequestId(request),
    operatorId: profileId,
  })
    .select("_id")
    .lean();
  if (!resource) {
    throw new BusinessError(404, "NOT_FOUND", "Request was not found.");
  }
  const input = workflowInput(request);
  const result = await scheduleAssignedRequest(
    getRequestId(request),
    input.version,
    profileId,
    input.body,
  );
  await createNotification({ recipientId: result.customerId, type: "REQUEST_SCHEDULED", message: "Your collection pickup schedule was confirmed.", requestId: result._id });
  response.json({ data: toApiValue(result) });
});

operatorRouter.post("/requests/:id/collection", async (request, response) => {
  const profileId = getProfileId(request);
  const resource = await CollectionRequestModel.findOne({
    _id: getRequestId(request),
    operatorId: profileId,
  })
    .select("_id")
    .lean();
  if (!resource) {
    throw new BusinessError(404, "NOT_FOUND", "Request was not found.");
  }
  const input = workflowInput(request);
  const result = await recordAssignedCollection(
    getRequestId(request),
    input.version,
    profileId,
    input.body,
  );
  await createNotification({ recipientId: result.customerId, type: "REQUEST_COLLECTED", message: "Collection completed and your final fee is available.", requestId: result._id });
  response.json({ data: toApiValue(result) });
});
