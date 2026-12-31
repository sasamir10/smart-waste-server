import crypto from "node:crypto";
import mongoose from "mongoose";
import { z } from "zod";
import { env } from "../config/env.js";
import { BusinessError } from "../errors/business-error.js";
import { CollectionRequestModel, PaymentModel } from "../models/index.js";
import { objectIdInput, parseInput } from "../validators/master-data.js";
import { withBusinessTransaction } from "./business-transaction.js";
import { createNotification } from "./notification.service.js";

const SSLCOMMERZ_TIMEOUT_MS = 20_000;

function getSslCommerzCredentials() {
  const storeId = env.SSLCOMMERZ_STORE_ID?.trim();
  const storePassword = env.SSLCOMMERZ_STORE_PASSWORD?.trim();
  if (!storeId || !storePassword) {
    throw new BusinessError(
      503,
      "PAYMENT_PROVIDER_UNAVAILABLE",
      "SSLCommerz is not configured.",
    );
  }
  return { storeId, storePassword };
}

function sanitizeSslCommerzDiagnostic(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  let cleaned = raw.replace(/[\r\n\t]+/g, " ").trim();
  if (!cleaned) return null;
  for (const secret of [env.SSLCOMMERZ_STORE_PASSWORD, env.SSLCOMMERZ_STORE_ID]) {
    const trimmed = secret?.trim();
    if (trimmed) {
      cleaned = cleaned.split(trimmed).join("[REDACTED]");
    }
  }
  cleaned = cleaned.replace(/https?:\/\/\S+/gi, "[URL_REDACTED]");
  return cleaned.slice(0, 240);
}

function configured() {
  getSslCommerzCredentials();
}

function normalizedAmount(value: unknown) {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const text = String(value).trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(text)) return null;
  const [whole, fraction = ""] = text.split(".");
  return `${whole}.${fraction.padEnd(2, "0")}`;
}

async function queryTransactionByTranId(transactionId: string) {
  const base = (
    env.SSLCOMMERZ_BASE_URL ?? "https://sandbox.sslcommerz.com"
  ).replace(/\/$/, "");
  const { storeId, storePassword } = getSslCommerzCredentials();
  const params = new URLSearchParams({
    tran_id: transactionId,
    store_id: storeId,
    store_passwd: storePassword,
    v: "1",
    format: "json",
  });
  let payload: Record<string, unknown>;
  try {
    const response = await fetch(
      `${base}/validator/api/merchantTransIDvalidationAPI.php?${params}`,
    );
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    payload = (await response.json()) as Record<string, unknown>;
  } catch {
    throw new BusinessError(
      502,
      "PAYMENT_PROVIDER_ERROR",
      "Provider transaction verification could not be completed.",
    );
  }
  if (
    payload.APIConnect !== undefined &&
    String(payload.APIConnect).toUpperCase() !== "DONE"
  ) {
    throw new BusinessError(
      502,
      "PAYMENT_PROVIDER_ERROR",
      "Provider transaction query did not complete.",
    );
  }
  if (
    payload.no_of_trans_found !== undefined &&
    Number(payload.no_of_trans_found) <= 0
  ) {
    return [];
  }
  if (Array.isArray(payload.element)) {
    return (payload.element as Array<Record<string, unknown>>).filter(
      (entry) => entry?.tran_id === transactionId,
    );
  }
  return payload.tran_id === transactionId ? [payload] : [];
}

export async function initiatePayment(profileId: string, requestId: unknown) {
  configured();
  const customerId = parseInput(objectIdInput, profileId);
  const id = parseInput(objectIdInput, requestId);
  const transactionId = `SW-${Date.now()}-${crypto.randomBytes(5).toString("hex")}`;

  const { payment, amount, customerName, customerPhone } =
    await withBusinessTransaction(
    async (session) => {
      const request = await CollectionRequestModel.findOne({
        _id: id,
        customerId,
      })
        .session(session)
        .lean();
      if (!request) {
        throw new BusinessError(404, "NOT_FOUND", "Request was not found.");
      }
      if (
        request.requestStatus !== "AWAITING_PAYMENT" ||
        !["UNPAID", "FAILED", "PENDING"].includes(request.paymentStatus) ||
        !request.finalFee
      ) {
        throw new BusinessError(
          409,
          "PAYMENT_NOT_ELIGIBLE",
          "This request is not awaiting payment.",
        );
      }

      const now = new Date();
      const pendingAttempts = await PaymentModel.find({
        requestId: id,
        status: "PENDING",
      })
        .session(session)
        .lean();
      const hasActiveUnexpired = pendingAttempts.some(
        (attempt) => attempt.expiresAt && attempt.expiresAt > now,
      );
      if (hasActiveUnexpired) {
        throw new BusinessError(
          409,
          "PAYMENT_SESSION_ACTIVE",
          "A pending payment session already exists.",
        );
      }

      if (pendingAttempts.length > 0) {
        await PaymentModel.updateMany(
          { requestId: id, customerId, status: "PENDING" },
          {
            $set: {
              status: "FAILED",
              outcomeDetail: "Expired payment session superseded",
            },
          },
          { session },
        );
      }

      const claimed = await CollectionRequestModel.findOneAndUpdate(
        {
          _id: id,
          customerId,
          requestStatus: "AWAITING_PAYMENT",
          paymentStatus: { $in: ["UNPAID", "FAILED", "PENDING"] },
        },
        { $set: { paymentStatus: "PENDING" } },
        { new: true, session },
      ).lean();
      if (!claimed) {
        throw new BusinessError(
          409,
          "PAYMENT_NOT_ELIGIBLE",
          "This request is not awaiting a new payment.",
        );
      }

      const feeAmount = request.finalFee.toString();
      const [created] = await PaymentModel.create(
        [
          {
            requestId: id,
            customerId,
            transactionId,
            amount: mongoose.Types.Decimal128.fromString(feeAmount),
            currency: "BDT",
            status: "PENDING",
            expiresAt: new Date(Date.now() + 30 * 60 * 1000),
          },
        ],
        { session },
      );
      return {
        payment: created,
        amount: feeAmount,
        customerName: request.customerSnapshot.name,
        customerPhone: request.customerSnapshot.phone,
      };
    },
  );

  const { storeId, storePassword } = getSslCommerzCredentials();
  const base = (
    env.SSLCOMMERZ_BASE_URL ?? "https://sandbox.sslcommerz.com"
  ).replace(/\/$/, "");
  const backendOrigin = env.BETTER_AUTH_URL
    ? new URL(env.BETTER_AUTH_URL).origin
    : undefined;
  const successUrl =
    env.SSLCOMMERZ_SUCCESS_URL?.trim() ||
    (backendOrigin
      ? `${backendOrigin}/api/v1/payments/callback/success`
      : `${env.CLIENT_ORIGIN}/dashboard/payments?status=success`);
  const failUrl =
    env.SSLCOMMERZ_FAIL_URL?.trim() ||
    (backendOrigin
      ? `${backendOrigin}/api/v1/payments/callback/fail`
      : `${env.CLIENT_ORIGIN}/dashboard/payments?status=failed`);
  const cancelUrl =
    env.SSLCOMMERZ_CANCEL_URL?.trim() ||
    (backendOrigin
      ? `${backendOrigin}/api/v1/payments/callback/cancel`
      : `${env.CLIENT_ORIGIN}/dashboard/payments?status=cancelled`);
  const ipnUrl =
    env.SSLCOMMERZ_IPN_URL?.trim() ||
    (backendOrigin ? `${backendOrigin}/api/v1/payments/ipn` : undefined);
  const bodyParams: Record<string, string> = {
    store_id: storeId,
    store_passwd: storePassword,
    total_amount: amount,
    currency: "BDT",
    tran_id: transactionId,
    success_url: successUrl,
    fail_url: failUrl,
    cancel_url: cancelUrl,
    shipping_method: "NO",
    product_name: "EcoLoop Waste Collection Service",
    product_category: "Service",
    product_profile: "non-physical-goods",
    cus_name: customerName?.trim() || "EcoLoop Customer",
    cus_email: "customer@ecoloop.app",
    cus_phone: customerPhone,
    cus_add1: "Bangladesh",
    cus_city: "Dhaka",
    cus_country: "Bangladesh",
  };
  if (ipnUrl) {
    bodyParams.ipn_url = ipnUrl;
  }
  const body = new URLSearchParams(bodyParams);

  const rollbackFailedInit = async (outcomeDetail: string) => {
    await withBusinessTransaction(async (session) => {
      await PaymentModel.updateOne(
        { _id: payment._id, status: "PENDING" },
        { $set: { status: "FAILED", outcomeDetail } },
        { session },
      );
      await CollectionRequestModel.updateOne(
        {
          _id: id,
          customerId,
          requestStatus: "AWAITING_PAYMENT",
          paymentStatus: "PENDING",
        },
        { $set: { paymentStatus: "UNPAID" } },
        { session },
      );
    });
  };

  let response: Response;
  let provider: Record<string, unknown>;
  try {
    response = await fetch(`${base}/gwprocess/v4/api.php`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
      signal: AbortSignal.timeout(SSLCOMMERZ_TIMEOUT_MS),
    });
    provider = (await response.json()) as Record<string, unknown>;
  } catch (error) {
    console.error("[sslcommerz] session initiation request failed", {
      requestId: id,
      transactionId,
      errorName: error instanceof Error ? error.name : "FETCH_ERROR",
      errorMessage: sanitizeSslCommerzDiagnostic(
        error instanceof Error ? error.message : "Network request failed.",
      ),
    });
    await rollbackFailedInit("Provider unavailable");
    await createNotification({
      recipientId: customerId,
      type: "PAYMENT_FAILED",
      message: "The payment provider is unavailable. You can retry later.",
      requestId: id,
      dedupeKey: `PAYMENT_FAILED:${transactionId}`,
    });
    throw new BusinessError(
      502,
      "PAYMENT_PROVIDER_ERROR",
      "The payment provider could not be reached.",
    );
  }
  if (
    !response.ok ||
    !provider?.status ||
    provider.status !== "SUCCESS" ||
    !provider.GatewayPageURL
  ) {
    console.error("[sslcommerz] session initiation rejected", {
      requestId: id,
      transactionId,
      httpStatus: response.status,
      providerStatus:
        typeof provider?.status === "string" ? provider.status : null,
      failedReason: sanitizeSslCommerzDiagnostic(
        provider?.failedreason ?? provider?.error ?? null,
      ),
    });
    await rollbackFailedInit("Invalid provider response");
    throw new BusinessError(
      502,
      "PAYMENT_PROVIDER_ERROR",
      "The payment session could not be created.",
    );
  }
  await PaymentModel.updateOne(
    { _id: payment._id, status: "PENDING" },
    { $set: { redirectUrl: provider.GatewayPageURL } },
  );
  return {
    transactionId,
    redirectUrl: provider.GatewayPageURL,
    amount,
    currency: "BDT",
    expiresAt: payment.expiresAt,
  };
}

export async function listPayments(profileId: string, raw: unknown) {
  const query = parseInput(
    z
      .object({
        page: z.coerce.number().int().min(1).default(1),
        limit: z.coerce.number().int().min(1).max(100).default(20),
        q: z.string().trim().min(1).max(100).optional(),
        status: z.enum(["PENDING", "PAID", "FAILED", "CANCELLED"]).optional(),
        sort: z.enum(["createdAt", "amount", "status"]).default("createdAt"),
        order: z.enum(["asc", "desc"]).default("desc"),
      })
      .strict(),
    raw,
  );
  const filter = { customerId: parseInput(objectIdInput, profileId) };
  if (query.status) Object.assign(filter, { status: query.status });
  if (query.q) {
    Object.assign(filter, {
      $or: [
        {
          transactionId: new RegExp(
            query.q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
            "i",
          ),
        },
        {
          gatewayReference: new RegExp(
            query.q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
            "i",
          ),
        },
      ],
    });
  }
  const [data, total] = await Promise.all([
    PaymentModel.find(filter)
      .sort({ [query.sort]: query.order === "asc" ? 1 : -1, _id: 1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit)
      .populate("requestId", "requestNumber createdAt")
      .lean(),
    PaymentModel.countDocuments(filter),
  ]);
  return {
    data,
    meta: {
      page: query.page,
      limit: query.limit,
      total,
      totalPages: Math.ceil(total / query.limit),
    },
  };
}

export async function listAdminPayments(raw: unknown) {
  const query = parseInput(
    z
      .object({
        page: z.coerce.number().int().min(1).default(1),
        limit: z.coerce.number().int().min(1).max(100).default(20),
        q: z.string().trim().min(1).max(100).optional(),
        status: z.enum(["PENDING", "PAID", "FAILED", "CANCELLED"]).optional(),
        customerId: objectIdInput.optional(),
        requestId: objectIdInput.optional(),
        sort: z
          .enum(["createdAt", "amount", "status", "verifiedAt"])
          .default("createdAt"),
        order: z.enum(["asc", "desc"]).default("desc"),
      })
      .strict(),
    raw,
  );
  const filter: Record<string, unknown> = {};
  if (query.status) filter.status = query.status;
  if (query.customerId) filter.customerId = query.customerId;
  if (query.requestId) filter.requestId = query.requestId;
  if (query.q) {
    const search = new RegExp(
      query.q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
      "i",
    );
    filter.$or = [{ transactionId: search }, { gatewayReference: search }];
  }
  const [data, total] = await Promise.all([
    PaymentModel.find(filter)
      .sort({ [query.sort]: query.order === "asc" ? 1 : -1, _id: 1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit)
      .populate("requestId", "requestNumber")
      .populate("customerId", "phone isActive")
      .lean(),
    PaymentModel.countDocuments(filter),
  ]);
  return {
    data,
    meta: {
      page: query.page,
      limit: query.limit,
      total,
      totalPages: Math.ceil(total / query.limit),
    },
  };
}

export async function processPaymentNotification(
  raw: unknown,
  _trustedStatusUpdate = false,
) {
  const input = z
    .object({
      tran_id: z.string().min(1),
      val_id: z.string().min(1).optional(),
      status: z.string().optional(),
    })
    .passthrough()
    .parse(raw);

  const initialPayment = await PaymentModel.findOne({
    transactionId: input.tran_id,
  }).lean();
  if (!initialPayment) {
    throw new BusinessError(
      404,
      "PAYMENT_ATTEMPT_NOT_FOUND",
      "Payment attempt was not found.",
    );
  }
  configured();

  if (initialPayment.status === "PAID") {
    return { status: "PAID", transactionId: initialPayment.transactionId };
  }

  if (input.status === "FAILED" || input.status === "CANCELLED") {
    if (initialPayment.status !== "PENDING") {
      return {
        status: initialPayment.status,
        transactionId: initialPayment.transactionId,
      };
    }
    const verifiedEntries = await queryTransactionByTranId(
      initialPayment.transactionId,
    );
    const statuses = verifiedEntries.map((entry) =>
      String(entry?.status ?? "").toUpperCase(),
    );
    const hasBlockingStatus = statuses.some((s) =>
      ["VALID", "VALIDATED", "PENDING", "PROCESSING", "UNATTEMPTED"].includes(s),
    );
    const providerConfirmedCancelled =
      input.status === "CANCELLED" && statuses.includes("CANCELLED");
    const providerConfirmedFailed = statuses.includes("FAILED");

    if (
      hasBlockingStatus ||
      (input.status === "FAILED" && !providerConfirmedFailed) ||
      (input.status === "CANCELLED" &&
        !providerConfirmedCancelled &&
        !providerConfirmedFailed)
    ) {
      throw new BusinessError(
        422,
        "PAYMENT_VALIDATION_FAILED",
        "The provider transaction status did not confirm this callback.",
      );
    }

    const resolvedAttemptStatus = providerConfirmedCancelled
      ? ("CANCELLED" as const)
      : ("FAILED" as const);
    const resolvedRequestPaymentStatus = providerConfirmedCancelled
      ? ("UNPAID" as const)
      : ("FAILED" as const);
    const resolvedOutcomeDetail = providerConfirmedCancelled
      ? "Provider verified cancellation"
      : input.status === "CANCELLED"
        ? "Provider confirmed unsuccessful attempt after cancel callback"
        : "Provider verified failure";

    const result = await withBusinessTransaction(async (session) => {
      const current = await PaymentModel.findById(initialPayment._id)
        .session(session)
        .lean();
      if (!current) {
        throw new BusinessError(
          404,
          "PAYMENT_ATTEMPT_NOT_FOUND",
          "Payment attempt was not found.",
        );
      }
      if (current.status !== "PENDING") {
        return {
          status: current.status,
          transactionId: current.transactionId,
          notified: false,
        };
      }
      const updated = await PaymentModel.findOneAndUpdate(
        { _id: current._id, status: "PENDING" },
        {
          $set: {
            status: resolvedAttemptStatus,
            outcomeDetail: resolvedOutcomeDetail,
          },
        },
        { new: true, session },
      ).lean();
      if (!updated) {
        const latest = await PaymentModel.findById(current._id)
          .session(session)
          .lean();
        return {
          status: latest?.status ?? current.status,
          transactionId: current.transactionId,
          notified: false,
        };
      }
      const otherActivePending = await PaymentModel.exists({
        requestId: current.requestId,
        status: "PENDING",
      }).session(session);
      if (!otherActivePending) {
        await CollectionRequestModel.updateOne(
          {
            _id: current.requestId,
            customerId: current.customerId,
            requestStatus: "AWAITING_PAYMENT",
            paymentStatus: "PENDING",
          },
          {
            $set: {
              paymentStatus: resolvedRequestPaymentStatus,
            },
          },
          { session },
        );
      }
      return {
        status: resolvedAttemptStatus,
        transactionId: current.transactionId,
        notified: true,
      };
    });

    if (result.notified) {
      await createNotification({
        recipientId: initialPayment.customerId,
        type: "PAYMENT_FAILED",
        message:
          resolvedAttemptStatus === "FAILED"
            ? "Your payment did not complete. You can retry when the request is eligible."
            : "Your payment was cancelled. You can retry when the request is eligible.",
        requestId: initialPayment.requestId,
        dedupeKey: `PAYMENT_FAILED:${initialPayment.transactionId}`,
      });
    }
    return { status: result.status, transactionId: result.transactionId };
  }

  if (initialPayment.status !== "PENDING") {
    throw new BusinessError(
      409,
      "PAYMENT_STATE_CONFLICT",
      "This payment attempt is no longer pending.",
    );
  }
  if (!input.val_id) {
    throw new BusinessError(
      422,
      "PAYMENT_VALIDATION_FAILED",
      "No validation transaction ID was provided.",
    );
  }

  const { storeId, storePassword } = getSslCommerzCredentials();
  const base = (
    env.SSLCOMMERZ_BASE_URL ?? "https://sandbox.sslcommerz.com"
  ).replace(/\/$/, "");
  const params = new URLSearchParams({
    val_id: input.val_id,
    store_id: storeId,
    store_passwd: storePassword,
    v: "1",
    format: "json",
  });
  let validation: Record<string, unknown>;
  try {
    const response = await fetch(
      `${base}/validator/api/validationserverAPI.php?${params}`,
      { signal: AbortSignal.timeout(SSLCOMMERZ_TIMEOUT_MS) },
    );
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    validation = (await response.json()) as Record<string, unknown>;
  } catch (error) {
    console.error("[sslcommerz] validation API request failed", {
      transactionId: initialPayment.transactionId,
      errorName: error instanceof Error ? error.name : "FETCH_ERROR",
      errorMessage: sanitizeSslCommerzDiagnostic(
        error instanceof Error ? error.message : "Validation request failed.",
      ),
    });
    throw new BusinessError(
      502,
      "PAYMENT_PROVIDER_ERROR",
      "Provider validation could not be completed.",
    );
  }

  const isValidSuccess =
    (validation.status === "VALID" || validation.status === "VALIDATED") &&
    validation.tran_id === initialPayment.transactionId &&
    (validation.risk_level === undefined ||
      validation.risk_level === null ||
      String(validation.risk_level).trim() === "" ||
      String(validation.risk_level).trim() === "0") &&
    validation.currency === "BDT" &&
    normalizedAmount(validation.amount) ===
      normalizedAmount(initialPayment.amount.toString());

  if (!isValidSuccess) {
    console.error("[sslcommerz] validation mismatch", {
      transactionId: initialPayment.transactionId,
      providerStatus:
        typeof validation.status === "string" ? validation.status : null,
      currency:
        typeof validation.currency === "string" ? validation.currency : null,
      riskLevel:
        validation.risk_level === undefined || validation.risk_level === null
          ? null
          : String(validation.risk_level),
    });
    await withBusinessTransaction(async (session) => {
      const updated = await PaymentModel.findOneAndUpdate(
        { _id: initialPayment._id, status: "PENDING" },
        { $set: { status: "FAILED", outcomeDetail: "Validation mismatch" } },
        { new: true, session },
      ).lean();
      if (updated) {
        await CollectionRequestModel.updateOne(
          {
            _id: initialPayment.requestId,
            customerId: initialPayment.customerId,
            requestStatus: "AWAITING_PAYMENT",
            paymentStatus: "PENDING",
          },
          { $set: { paymentStatus: "FAILED" } },
          { session },
        );
      }
    });
    throw new BusinessError(
      422,
      "PAYMENT_VALIDATION_FAILED",
      "The provider validation did not match the payment.",
    );
  }

  const txResult = await withBusinessTransaction(async (session) => {
    const current = await PaymentModel.findById(initialPayment._id)
      .session(session)
      .lean();
    if (!current) {
      throw new BusinessError(
        404,
        "PAYMENT_ATTEMPT_NOT_FOUND",
        "Payment attempt was not found.",
      );
    }
    if (current.status === "PAID") {
      return {
        status: "PAID" as const,
        transactionId: current.transactionId,
        completedNow: false,
      };
    }
    if (current.status !== "PENDING") {
      throw new BusinessError(
        409,
        "PAYMENT_STATE_CONFLICT",
        "This payment attempt is no longer pending.",
      );
    }

    let saved;
    try {
      saved = await PaymentModel.findOneAndUpdate(
        { _id: current._id, status: "PENDING" },
        {
          $set: {
            status: "PAID",
            gatewayReference: validation.bank_tran_id ?? validation.tran_id,
            valId: input.val_id,
            method: validation.card_type,
            riskLevel: validation.risk_level,
            verifiedAt: new Date(),
          },
        },
        { new: true, session },
      ).lean();
    } catch (error) {
      if (
        error instanceof mongoose.mongo.MongoServerError &&
        error.code === 11000
      ) {
        throw new BusinessError(
          409,
          "PAYMENT_ALREADY_COMPLETED",
          "A successful payment already exists for this request.",
        );
      }
      throw error;
    }

    if (!saved) {
      const latest = await PaymentModel.findById(current._id)
        .session(session)
        .lean();
      if (latest?.status === "PAID") {
        return {
          status: "PAID" as const,
          transactionId: current.transactionId,
          completedNow: false,
        };
      }
      throw new BusinessError(
        409,
        "PAYMENT_STATE_CONFLICT",
        "This payment attempt is no longer pending.",
      );
    }

    const requestUpdate = await CollectionRequestModel.findOneAndUpdate(
      {
        _id: current.requestId,
        customerId: current.customerId,
        requestStatus: "AWAITING_PAYMENT",
        paymentStatus: { $in: ["UNPAID", "PENDING", "FAILED"] },
      },
      {
        $set: { paymentStatus: "PAID", requestStatus: "PAID" },
        $push: { statusHistory: { status: "PAID", at: new Date() } },
      },
      { new: true, session },
    ).lean();
    if (!requestUpdate) {
      throw new BusinessError(
        409,
        "PAYMENT_STATE_CONFLICT",
        "Collection request is not eligible for payment completion.",
      );
    }

    return {
      status: "PAID" as const,
      transactionId: current.transactionId,
      completedNow: true,
    };
  });

  if (txResult.completedNow) {
    await createNotification({
      recipientId: initialPayment.customerId,
      type: "PAYMENT_COMPLETED",
      message: "Your payment was verified successfully.",
      requestId: initialPayment.requestId,
      dedupeKey: `PAYMENT_COMPLETED:${initialPayment.transactionId}`,
    });
  }

  return { status: txResult.status, transactionId: txResult.transactionId };
}
