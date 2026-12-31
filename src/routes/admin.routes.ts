import { Router } from "express";
import { z } from "zod";
import { parseInput } from "../validators/master-data.js";
import { getPlatformAnalytics } from "../services/platform-analytics.service.js";
import {
  getAdminOverview,
  getOperatorDirectoryEntry,
  listOperatorDirectory,
} from "../services/admin-overview.service.js";
import {
  authenticateIdentity,
  requireRole,
} from "../middleware/authenticate.js";
import {
  approveRequest,
  cancelRequest,
  getAdminRequest,
  listAdminRequests,
  reassignRequest,
  rejectRequest,
} from "../services/admin-requests.service.js";
import { listRequestRecyclingRecords } from "../services/recycling.service.js";
import {
  createArea,
  createCategory,
  createCenter,
  deleteUnusedArea,
  deleteUnusedCategory,
  getArea,
  getCategory,
  getCenter,
  listAreas,
  listCategories,
  listCenters,
  updateArea,
  updateCategory,
  updateCenter,
} from "../services/master-data.service.js";
import { toApiValue, getExpectedVersion } from "./route-utils.js";
import {
  activateOperator,
  deactivateOperator,
  provisionOperator,
} from "../services/admin-operators.service.js";
import { createNotification } from "../services/notification.service.js";

export const adminRouter = Router();

adminRouter.use(authenticateIdentity, requireRole("ADMIN"));

adminRouter.get("/overview", async (_request, response) => {
  response.json({ data: toApiValue(await getAdminOverview()) });
});
adminRouter.get("/analytics", async (request, response) => {
  response.json({ data: toApiValue(await getPlatformAnalytics(request.query)) });
});
adminRouter.get("/operators", async (request, response) => {
  response.json(await listOperatorDirectory(request.query));
});
adminRouter.get("/operators/:id", async (request, response) => {
  response.json({ data: await getOperatorDirectoryEntry(request.params.id) });
});
adminRouter.post("/operators", async (request, response) => {
  response.status(201).json({
    data: await provisionOperator(request.body),
  });
});
adminRouter.post("/operators/:id/activate", async (request, response) => {
  response.json({
    data: await activateOperator(request.params.id),
  });
});
adminRouter.post("/operators/:id/deactivate", async (request, response) => {
  response.json({
    data: await deactivateOperator(request.params.id),
  });
});

// JSON versions allow browser clients to use the existing JSON request convention.
function actionInput(request: import("express").Request) {
  if (request.get("if-match")) {
    return { version: getExpectedVersion(request), body: request.body };
  }
  const { version, ...body } = parseInput(
    z.object({ version: z.number().int().nonnegative() }).passthrough(),
    request.body,
  );
  return { version, body };
}

adminRouter.get("/categories", async (request, response) => {
  response.json(toApiValue(await listCategories(request.query)));
});
adminRouter.get("/categories/:id", async (request, response) => {
  response.json({ data: toApiValue(await getCategory(request.params.id)) });
});
adminRouter.post("/categories", async (request, response) => {
  response.status(201).json({
    data: toApiValue(await createCategory(request.body)),
  });
});
adminRouter.patch("/categories/:id", async (request, response) => {
  response.json({
    data: toApiValue(await updateCategory(request.params.id, request.body)),
  });
});
adminRouter.delete("/categories/:id", async (request, response) => {
  await deleteUnusedCategory(request.params.id);
  response.status(204).end();
});

adminRouter.get("/areas", async (request, response) => {
  response.json(toApiValue(await listAreas(request.query)));
});
adminRouter.get("/areas/:id", async (request, response) => {
  response.json({ data: toApiValue(await getArea(request.params.id)) });
});
adminRouter.post("/areas", async (request, response) => {
  response
    .status(201)
    .json({ data: toApiValue(await createArea(request.body)) });
});
adminRouter.patch("/areas/:id", async (request, response) => {
  response.json({
    data: toApiValue(await updateArea(request.params.id, request.body)),
  });
});
adminRouter.delete("/areas/:id", async (request, response) => {
  await deleteUnusedArea(request.params.id);
  response.status(204).end();
});

adminRouter.get("/recycling-centers", async (request, response) => {
  response.json(toApiValue(await listCenters(request.query)));
});
adminRouter.get("/recycling-centers/:id", async (request, response) => {
  response.json({ data: toApiValue(await getCenter(request.params.id)) });
});
adminRouter.post("/recycling-centers", async (request, response) => {
  response.status(201).json({
    data: toApiValue(await createCenter(request.body)),
  });
});
adminRouter.patch("/recycling-centers/:id", async (request, response) => {
  response.json({
    data: toApiValue(await updateCenter(request.params.id, request.body)),
  });
});

adminRouter.get("/requests", async (request, response) => {
  response.json(toApiValue(await listAdminRequests(request.query)));
});
adminRouter.get("/requests/:id", async (request, response) => {
  const resource = await getAdminRequest(request.params.id);
  const recyclingRecords = await listRequestRecyclingRecords(resource._id);
  response.json({ data: toApiValue({ ...resource, recyclingRecords }) });
});
adminRouter.post("/requests/:id/approve", async (request, response) => {
  const { version, body } = actionInput(request);
  const result = await approveRequest(request.params.id, version, body);
  await createNotification({ recipientId: result.customerId, type: "REQUEST_APPROVED", message: "Your collection request was approved.", requestId: result._id, dedupeKey: `REQUEST_APPROVED:${result._id}` });
  if (result.operatorId) await createNotification({ recipientId: result.operatorId, type: "REQUEST_ASSIGNED", message: "A collection request was assigned to you.", requestId: result._id, dedupeKey: `REQUEST_ASSIGNED:${result._id}:v${result.__v}` });
  response.json({ data: toApiValue(result) });
});
adminRouter.post("/requests/:id/reassign", async (request, response) => {
  const { version, body } = actionInput(request);
  const result = await reassignRequest(request.params.id, version, body);
  await createNotification({ recipientId: result.customerId, type: "REQUEST_REASSIGNED", message: "Your assigned collection Operator was updated.", requestId: result._id, dedupeKey: `REQUEST_REASSIGNED:${result._id}:v${result.__v}` });
  if (result.operatorId) await createNotification({ recipientId: result.operatorId, type: "REQUEST_ASSIGNED", message: "A collection request was reassigned to you.", requestId: result._id, dedupeKey: `REQUEST_ASSIGNED:${result._id}:v${result.__v}` });
  response.json({ data: toApiValue(result) });
});
adminRouter.post("/requests/:id/reject", async (request, response) => {
  const { version, body } = actionInput(request);
  const result = await rejectRequest(request.params.id, version, body);
  await createNotification({ recipientId: result.customerId, type: "REQUEST_REJECTED", message: "Your collection request was rejected.", requestId: result._id, dedupeKey: `REQUEST_REJECTED:${result._id}` });
  response.json({ data: toApiValue(result) });
});
adminRouter.post("/requests/:id/cancel", async (request, response) => {
  const { version } = actionInput(request);
  const result = await cancelRequest(request.params.id, version);
  await createNotification({ recipientId: result.customerId, type: "REQUEST_CANCELLED", message: "Your collection request was cancelled.", requestId: result._id, dedupeKey: `REQUEST_CANCELLED:${result._id}` });
  if (result.operatorId) await createNotification({ recipientId: result.operatorId, type: "REQUEST_CANCELLED", message: "An assigned collection request was cancelled.", requestId: result._id, dedupeKey: `REQUEST_CANCELLED:${result._id}:operator` });
  response.json({ data: toApiValue(result) });
});
