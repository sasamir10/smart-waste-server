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
import { listCenters } from "../services/master-data.service.js";
import {
  assertAssignedOperatorRequest,
  completeRecyclingRequest,
  createRecyclingRecord,
  listOperatorRecyclingRequests,
  listRequestRecyclingRecords,
  processRecyclingRecord,
  updatePendingRecyclingRecord,
} from "../services/recycling.service.js";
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

operatorRouter.get("/recycling-centers", async (request, response) => {
  response.json(
    toApiValue(
      await listCenters({
        ...request.query,
        isActive: "true",
      }),
    ),
  );
});

operatorRouter.get("/recycling", async (request, response) => {
  response.json(
    toApiValue(
      await listOperatorRecyclingRequests(
        getProfileId(request),
        request.query,
      ),
    ),
  );
});

operatorRouter.get("/requests/:id/recycling", async (request, response) => {
  const requestId = getRequestId(request);
  await assertAssignedOperatorRequest(requestId, getProfileId(request));
  response.json({
    data: toApiValue(await listRequestRecyclingRecords(requestId)),
  });
});

operatorRouter.post("/requests/:id/recycling", async (request, response) => {
  const requestId = getRequestId(request);
  await assertAssignedOperatorRequest(requestId, getProfileId(request));
  const result = await createRecyclingRecord(requestId, request.body);
  response.status(201).json({ data: toApiValue(result) });
});

operatorRouter.patch(
  "/requests/:id/recycling/:recordId",
  async (request, response) => {
    const requestId = getRequestId(request);
    await assertAssignedOperatorRequest(requestId, getProfileId(request));
    const result = await updatePendingRecyclingRecord(
      requestId,
      request.params.recordId,
      request.body,
    );
    response.json({ data: toApiValue(result) });
  },
);

operatorRouter.post(
  "/requests/:id/recycling/:recordId/process",
  async (request, response) => {
    const requestId = getRequestId(request);
    await assertAssignedOperatorRequest(requestId, getProfileId(request));
    const result = await processRecyclingRecord(
      requestId,
      request.params.recordId,
    );
    await createNotification({
      recipientId: getProfileId(request),
      type: "RECYCLING_PROCESSED",
      message: "A recycling record was processed.",
      requestId: result.requestId,
      dedupeKey: `RECYCLING_PROCESSED:${result._id}`,
    });
    response.json({ data: toApiValue(result) });
  },
);

operatorRouter.post(
  "/requests/:id/recycling/complete",
  async (request, response) => {
    const requestId = getRequestId(request);
    await assertAssignedOperatorRequest(requestId, getProfileId(request));
    const result = await completeRecyclingRequest(requestId);
    await createNotification({
      recipientId: result.customerId,
      type: "RECYCLING_COMPLETED",
      message: "Recycling processing is complete.",
      requestId: result._id,
    });
    response.json({ data: toApiValue(result) });
  },
);
