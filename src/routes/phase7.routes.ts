import { Router } from "express";
import { authenticateIdentity, requireProfile, requireRole } from "../middleware/authenticate.js";
import { getProfileId, getRequestId, toApiValue } from "./route-utils.js";
import { createRecyclingRecord, listRecyclingRecords, updatePendingRecyclingRecord, processRecyclingRecord, completeRecyclingRequest } from "../services/recycling.service.js";
import { getRecyclingSummary } from "../services/recycling-summary.service.js";
import { RecyclingRecordModel } from "../models/index.js";
import { initiatePayment, listAdminPayments, listPayments } from "../services/payment.service.js";
import { processPaymentNotification } from "../services/payment.service.js";
import { listNotifications, markNotificationRead, markAllNotificationsRead } from "../services/notification.service.js";
import { askGemini } from "../services/gemini.service.js";
import { uploadImage } from "../services/cloudinary.service.js";
import { createNotification } from "../services/notification.service.js";

export const phase7Router = Router();

phase7Router.get("/v1/phase7/open", (_req, res) => res.json({ data: { phase: 7, status: "application-ready" } }));

phase7Router.post("/v1/payments/ipn", async (req, res) => res.json({ data: await processPaymentNotification(req.body, true) }));
phase7Router.post("/v1/payments/callback/success", async (req, res) => res.json({ data: await processPaymentNotification(req.body) }));
phase7Router.post("/v1/payments/callback/fail", async (req, res) => res.json({ data: await processPaymentNotification({ ...req.body, status: "FAILED" }) }));
phase7Router.post("/v1/payments/callback/cancel", async (req, res) => res.json({ data: await processPaymentNotification({ ...req.body, status: "CANCELLED" }) }));

phase7Router.use("/v1/admin/recycling", authenticateIdentity, requireRole("ADMIN"));
phase7Router.get("/v1/admin/recycling", async (req, res) => res.json(toApiValue(await listRecyclingRecords(req.query))));
phase7Router.get("/v1/admin/recycling/summary", async (_req, res) => res.json({ data: toApiValue(await getRecyclingSummary()) }));
phase7Router.post("/v1/admin/recycling", async (req, res) => {
  const result = await createRecyclingRecord(req.body.requestId, req.body);
  await createNotification({ recipientId: result.operatorId, type: "RECYCLING_ASSIGNED", message: "A recycling record was assigned.", requestId: result.requestId, dedupeKey: `RECYCLING_ASSIGNED:${result._id}` });
  res.status(201).json({ data: toApiValue(result) });
});
phase7Router.get("/v1/admin/recycling/:id", async (req, res) => {
  const record = await RecyclingRecordModel.findById(req.params.id).populate("requestId", "requestNumber").populate("centerId", "name isActive").lean();
  if (!record) return res.status(404).json({ error: { code: "NOT_FOUND", message: "Recycling record was not found." } });
  res.json({ data: toApiValue(record) });
});
phase7Router.patch("/v1/admin/recycling/:id", async (req, res) => {
  const record = await RecyclingRecordModel.findById(req.params.id).lean();
  if (!record) return res.status(404).json({ error: { code: "NOT_FOUND", message: "Recycling record was not found." } });
  res.json({ data: toApiValue(await updatePendingRecyclingRecord(record.requestId, record._id, req.body)) });
});
phase7Router.post("/v1/admin/recycling/:id/process", async (req, res) => {
  const record = await RecyclingRecordModel.findById(req.params.id).lean();
  if (!record) return res.status(404).json({ error: { code: "NOT_FOUND", message: "Recycling record was not found." } });
  const result = await processRecyclingRecord(record.requestId, record._id);
  await createNotification({ recipientId: result.operatorId, type: "RECYCLING_PROCESSED", message: "A recycling record was processed.", requestId: result.requestId, dedupeKey: `RECYCLING_PROCESSED:${result._id}` });
  res.json({ data: toApiValue(result) });
});
phase7Router.post(
  "/v1/admin/requests/:id/recycling/complete",
  authenticateIdentity,
  requireRole("ADMIN"),
  async (req, res) => {
    const result = await completeRecyclingRequest(req.params.id);
    await createNotification({ recipientId: result.customerId, type: "RECYCLING_COMPLETED", message: "Recycling processing is complete.", requestId: result._id });
    res.json({ data: toApiValue(result) });
  },
);

phase7Router.get("/v1/admin/payments", authenticateIdentity, requireRole("ADMIN"), async (req, res) => {
  res.json(toApiValue(await listAdminPayments(req.query)));
});

phase7Router.post("/v1/me/payments/request/:id/initiate", authenticateIdentity, requireRole("CUSTOMER"), async (req, res) => {
  res.status(201).json({ data: await initiatePayment(getProfileId(req), getRequestId(req)) });
});
phase7Router.get("/v1/me/payments", authenticateIdentity, requireRole("CUSTOMER"), async (req, res) => res.json(toApiValue(await listPayments(getProfileId(req), req.query))));

phase7Router.get("/v1/me/notifications", authenticateIdentity, async (req, res) => res.json(toApiValue(await listNotifications(getProfileId(req), req.query))));
phase7Router.post("/v1/me/notifications/read-all", authenticateIdentity, async (req, res) => res.json({ data: await markAllNotificationsRead(getProfileId(req)) }));
phase7Router.post("/v1/me/notifications/:id/read", authenticateIdentity, async (req, res) => {
  const result = await markNotificationRead(getProfileId(req), req.params.id);
  if (!result) return res.status(404).json({ error: { code: "NOT_FOUND", message: "Notification was not found." } });
  res.json({ data: toApiValue(result) });
});

phase7Router.post("/v1/assistant/waste", authenticateIdentity, async (req, res) => res.json({ data: await askGemini(getProfileId(req), req.body) }));
phase7Router.post("/v1/uploads", authenticateIdentity, requireProfile, async (req, res) => {
  const role = req.identity!.profile!.role;
  res.status(201).json({ data: await uploadImage(getProfileId(req), role, req.body) });
});
