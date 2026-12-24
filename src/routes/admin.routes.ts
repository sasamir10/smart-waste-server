import { Router } from "express";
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

export const adminRouter = Router();

adminRouter.use(authenticateIdentity, requireRole("ADMIN"));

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
  response.json({ data: toApiValue(resource) });
});
adminRouter.post("/requests/:id/approve", async (request, response) => {
  const result = await approveRequest(
    request.params.id,
    getExpectedVersion(request),
    request.body,
  );
  response.json({ data: toApiValue(result) });
});
adminRouter.post("/requests/:id/reassign", async (request, response) => {
  const result = await reassignRequest(
    request.params.id,
    getExpectedVersion(request),
    request.body,
  );
  response.json({ data: toApiValue(result) });
});
adminRouter.post("/requests/:id/reject", async (request, response) => {
  const result = await rejectRequest(
    request.params.id,
    getExpectedVersion(request),
    request.body,
  );
  response.json({ data: toApiValue(result) });
});
adminRouter.post("/requests/:id/cancel", async (request, response) => {
  const result = await cancelRequest(
    request.params.id,
    getExpectedVersion(request),
  );
  response.json({ data: toApiValue(result) });
});
