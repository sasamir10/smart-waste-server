import crypto from "node:crypto";
import mongoose from "mongoose";
import { z } from "zod";
import { env } from "../config/env.js";
import { BusinessError } from "../errors/business-error.js";
import { CollectionRequestModel, PaymentModel } from "../models/index.js";
import { objectIdInput, parseInput } from "../validators/master-data.js";
import { createNotification } from "./notification.service.js";

function configured() {
  if (!env.SSLCOMMERZ_STORE_ID || !env.SSLCOMMERZ_STORE_PASSWORD) {
    throw new BusinessError(503, "PAYMENT_PROVIDER_UNAVAILABLE", "SSLCommerz is not configured.");
  }
}

export async function initiatePayment(profileId: string, requestId: unknown) {
  configured();
  const customerId = parseInput(objectIdInput, profileId);
  const id = parseInput(objectIdInput, requestId);
  const request = await CollectionRequestModel.findOne({ _id: id, customerId }).lean();
  if (!request) throw new BusinessError(404, "NOT_FOUND", "Request was not found.");
  if (request.requestStatus !== "AWAITING_PAYMENT" || request.paymentStatus !== "UNPAID" || !request.finalFee) {
    throw new BusinessError(409, "PAYMENT_NOT_ELIGIBLE", "This request is not awaiting payment.");
  }
  const active = await PaymentModel.findOne({ requestId: id, status: "PENDING", expiresAt: { $gt: new Date() } }).lean();
  if (active) throw new BusinessError(409, "PAYMENT_SESSION_ACTIVE", "A pending payment session already exists.");
  const claimed = await CollectionRequestModel.findOneAndUpdate(
    { _id: id, customerId, requestStatus: "AWAITING_PAYMENT", paymentStatus: "UNPAID" },
    { $set: { paymentStatus: "PENDING" } },
    { new: true },
  ).lean();
  if (!claimed) throw new BusinessError(409, "PAYMENT_NOT_ELIGIBLE", "This request is not awaiting a new payment.");
  await PaymentModel.updateMany(
    { requestId: id, customerId, status: "PENDING" },
    { $set: { status: "FAILED", outcomeDetail: "Superseded by a new payment attempt" } },
  );

  const amount = request.finalFee.toString();
  const transactionId = `SW-${Date.now()}-${crypto.randomBytes(5).toString("hex")}`;
  const payment = await PaymentModel.create({
    requestId: id,
    customerId,
    transactionId,
    amount: mongoose.Types.Decimal128.fromString(amount),
    currency: "BDT",
    status: "PENDING",
    expiresAt: new Date(Date.now() + 30 * 60 * 1000),
  });
  const base = (env.SSLCOMMERZ_BASE_URL ?? "https://sandbox.sslcommerz.com").replace(/\/$/, "");
  const body = new URLSearchParams({
    store_id: env.SSLCOMMERZ_STORE_ID!,
    store_passwd: env.SSLCOMMERZ_STORE_PASSWORD!,
    total_amount: amount,
    currency: "BDT",
    tran_id: transactionId,
    success_url: env.SSLCOMMERZ_SUCCESS_URL ?? `${env.CLIENT_ORIGIN}/dashboard/payments?status=success`,
    fail_url: env.SSLCOMMERZ_FAIL_URL ?? `${env.CLIENT_ORIGIN}/dashboard/payments?status=failed`,
    cancel_url: env.SSLCOMMERZ_CANCEL_URL ?? `${env.CLIENT_ORIGIN}/dashboard/payments?status=cancelled`,
    ipn_url: env.SSLCOMMERZ_IPN_URL ?? "",
    cus_name: "Smart Waste Customer",
    cus_email: "customer@example.invalid",
    cus_phone: request.customerSnapshot.phone,
    cus_add1: "Bangladesh",
    cus_city: "Dhaka",
    cus_country: "Bangladesh",
  });
  let provider: Record<string, unknown>;
  try {
    const response = await fetch(`${base}/gwprocess/v4/api.php`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body });
    provider = await response.json() as Record<string, unknown>;
  } catch {
    await PaymentModel.updateOne({ _id: payment._id }, { $set: { status: "FAILED", outcomeDetail: "Provider unavailable" } });
    await CollectionRequestModel.updateOne(
      { _id: id, customerId, paymentStatus: "PENDING" },
      { $set: { paymentStatus: "UNPAID" } },
    );
    await createNotification({ recipientId: customerId, type: "PAYMENT_FAILED", message: "The payment provider is unavailable. You can retry later.", requestId: id });
    throw new BusinessError(502, "PAYMENT_PROVIDER_ERROR", "The payment provider could not be reached.");
  }
  if (!provider?.status || provider.status !== "SUCCESS" || !provider.GatewayPageURL) {
    await PaymentModel.updateOne({ _id: payment._id }, { $set: { status: "FAILED", outcomeDetail: "Invalid provider response" } });
    await CollectionRequestModel.updateOne(
      { _id: id, customerId, paymentStatus: "PENDING" },
      { $set: { paymentStatus: "UNPAID" } },
    );
    throw new BusinessError(502, "PAYMENT_PROVIDER_ERROR", "The payment session could not be created.");
  }
  await PaymentModel.updateOne({ _id: payment._id }, { $set: { redirectUrl: provider.GatewayPageURL } });
  return { transactionId, redirectUrl: provider.GatewayPageURL, amount: amount, currency: "BDT", expiresAt: payment.expiresAt };
}

export async function listPayments(profileId: string, raw: unknown) {
  const query = parseInput(z.object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    q: z.string().trim().min(1).max(100).optional(),
    status: z.enum(["PENDING", "PAID", "FAILED", "CANCELLED"]).optional(),
    sort: z.enum(["createdAt", "amount", "status"]).default("createdAt"),
    order: z.enum(["asc", "desc"]).default("desc"),
  }).strict(), raw);
  const filter = { customerId: parseInput(objectIdInput, profileId) };
  if (query.status) Object.assign(filter, { status: query.status });
  if (query.q) Object.assign(filter, {
    $or: [
      { transactionId: new RegExp(query.q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i") },
      { gatewayReference: new RegExp(query.q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i") },
    ],
  });
  const [data, total] = await Promise.all([
    PaymentModel.find(filter).sort({ [query.sort]: query.order === "asc" ? 1 : -1, _id: 1 }).skip((query.page - 1) * query.limit).limit(query.limit).populate("requestId", "requestNumber").lean(),
    PaymentModel.countDocuments(filter),
  ]);
  return { data, meta: { page: query.page, limit: query.limit, total, totalPages: Math.ceil(total / query.limit) } };
}

export async function listAdminPayments(raw: unknown) {
  const query = parseInput(z.object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    q: z.string().trim().min(1).max(100).optional(),
    status: z.enum(["PENDING", "PAID", "FAILED", "CANCELLED"]).optional(),
    customerId: objectIdInput.optional(),
    requestId: objectIdInput.optional(),
    sort: z.enum(["createdAt", "amount", "status", "verifiedAt"]).default("createdAt"),
    order: z.enum(["asc", "desc"]).default("desc"),
  }).strict(), raw);
  const filter: Record<string, unknown> = {};
  if (query.status) filter.status = query.status;
  if (query.customerId) filter.customerId = query.customerId;
  if (query.requestId) filter.requestId = query.requestId;
  if (query.q) {
    const search = new RegExp(query.q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
    filter.$or = [{ transactionId: search }, { gatewayReference: search }];
  }
  const [data, total] = await Promise.all([
    PaymentModel.find(filter).sort({ [query.sort]: query.order === "asc" ? 1 : -1, _id: 1 }).skip((query.page - 1) * query.limit).limit(query.limit).populate("requestId", "requestNumber").populate("customerId", "phone isActive").lean(),
    PaymentModel.countDocuments(filter),
  ]);
  return { data, meta: { page: query.page, limit: query.limit, total, totalPages: Math.ceil(total / query.limit) } };
}

export async function processPaymentNotification(raw: unknown, trustedStatusUpdate = false) {
  const input = z.object({
    tran_id: z.string().min(1),
    val_id: z.string().min(1).optional(),
    status: z.string().optional(),
  }).passthrough().parse(raw);
  const payment = await PaymentModel.findOne({ transactionId: input.tran_id }).lean();
  if (!payment) throw new BusinessError(404, "PAYMENT_ATTEMPT_NOT_FOUND", "Payment attempt was not found.");
  if (!env.SSLCOMMERZ_STORE_ID || !env.SSLCOMMERZ_STORE_PASSWORD) {
    throw new BusinessError(503, "PAYMENT_PROVIDER_UNAVAILABLE", "SSLCommerz is not configured.");
  }
  if (payment.status === "PAID") return { status: "PAID", transactionId: payment.transactionId };
  if (input.status === "FAILED") {
    if (!trustedStatusUpdate) return { status: "PENDING", transactionId: payment.transactionId };
    await PaymentModel.updateOne({ _id: payment._id }, { $set: { status: "FAILED", outcomeDetail: "Provider reported failure" } });
    await CollectionRequestModel.updateOne(
      { _id: payment.requestId, customerId: payment.customerId, paymentStatus: "PENDING" },
      { $set: { paymentStatus: "UNPAID" } },
    );
    await createNotification({ recipientId: payment.customerId, type: "PAYMENT_FAILED", message: "Your payment failed. You can retry when the request is eligible.", requestId: payment.requestId });
    return { status: "FAILED", transactionId: payment.transactionId };
  }
  if (input.status === "CANCELLED") {
    if (!trustedStatusUpdate) return { status: "PENDING", transactionId: payment.transactionId };
    await PaymentModel.updateOne({ _id: payment._id }, { $set: { status: "CANCELLED", outcomeDetail: "Provider reported cancellation" } });
    await CollectionRequestModel.updateOne(
      { _id: payment.requestId, customerId: payment.customerId, paymentStatus: "PENDING" },
      { $set: { paymentStatus: "UNPAID" } },
    );
    await createNotification({ recipientId: payment.customerId, type: "PAYMENT_FAILED", message: "Your payment was cancelled. You can retry when the request is eligible.", requestId: payment.requestId });
    return { status: "CANCELLED", transactionId: payment.transactionId };
  }
  if (!input.val_id) throw new BusinessError(422, "PAYMENT_VALIDATION_FAILED", "No validation transaction ID was provided.");
  const base = (env.SSLCOMMERZ_BASE_URL ?? "https://sandbox.sslcommerz.com").replace(/\/$/, "");
  const params = new URLSearchParams({
    val_id: input.val_id,
    store_id: env.SSLCOMMERZ_STORE_ID,
    store_passwd: env.SSLCOMMERZ_STORE_PASSWORD,
    v: "1",
    format: "json",
  });
  let validation: Record<string, unknown>;
  try {
    const response = await fetch(`${base}/validator/api/validationserverAPI.php?${params}`);
    validation = await response.json() as Record<string, unknown>;
  } catch {
    throw new BusinessError(502, "PAYMENT_PROVIDER_ERROR", "Provider validation could not be completed.");
  }
  const normalizedAmount = (value: unknown) => {
    if (typeof value !== "string" && typeof value !== "number") return null;
    const text = String(value).trim();
    if (!/^\d+(?:\.\d{1,2})?$/.test(text)) return null;
    const [whole, fraction = ""] = text.split(".");
    return `${whole}.${fraction.padEnd(2, "0")}`;
  };
  if (validation.status !== "VALID" || validation.tran_id !== payment.transactionId ||
      (validation.risk_level !== undefined && validation.risk_level !== null && String(validation.risk_level).trim() !== "" && String(validation.risk_level).trim() !== "0") ||
      validation.currency !== "BDT" || normalizedAmount(validation.amount) !== normalizedAmount(payment.amount.toString())) {
    await PaymentModel.updateOne({ _id: payment._id }, { $set: { status: "FAILED", outcomeDetail: "Validation mismatch" } });
    throw new BusinessError(422, "PAYMENT_VALIDATION_FAILED", "The provider validation did not match the payment.");
  }
  const saved = await PaymentModel.findOneAndUpdate(
    { _id: payment._id, status: "PENDING" },
    { $set: { status: "PAID", gatewayReference: validation.bank_tran_id ?? validation.tran_id, valId: input.val_id, method: validation.card_type, riskLevel: validation.risk_level, verifiedAt: new Date() } },
    { new: true },
  ).lean();
  if (!saved) return { status: "PAID", transactionId: payment.transactionId };
  const requestUpdate = await CollectionRequestModel.findOneAndUpdate(
    { _id: payment.requestId, customerId: payment.customerId, requestStatus: "AWAITING_PAYMENT", paymentStatus: "PENDING" },
    { $set: { paymentStatus: "PAID", requestStatus: "PAID" }, $push: { statusHistory: { status: "PAID", at: new Date() } } },
    { new: true },
  ).lean();
  if (requestUpdate) {
    await createNotification({
      recipientId: payment.customerId,
      type: "PAYMENT_COMPLETED",
      message: "Your payment was verified successfully.",
      requestId: payment.requestId,
    });
  }
  return { status: "PAID", transactionId: payment.transactionId };
}
