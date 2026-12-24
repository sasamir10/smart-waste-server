import { Router } from "express";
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
  const result = await scheduleAssignedRequest(
    getRequestId(request),
    getExpectedVersion(request),
    profileId,
    request.body,
  );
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
  const result = await recordAssignedCollection(
    getRequestId(request),
    getExpectedVersion(request),
    profileId,
    request.body,
  );
  response.json({ data: toApiValue(result) });
});
