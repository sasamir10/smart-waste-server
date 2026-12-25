import assert from "node:assert/strict";
import test from "node:test";
import { askGemini } from "../dist/services/gemini.service.js";
import { uploadImage } from "../dist/services/cloudinary.service.js";
import { NotificationModel } from "../dist/models/index.js";
import { listNotifications } from "../dist/services/notification.service.js";
import { initiatePayment } from "../dist/services/payment.service.js";

test("Gemini rejects out-of-scope and missing-provider requests safely", async () => {
  await assert.rejects(
    askGemini("507f1f77bcf86cd799439011", { message: "Tell me a joke about football" }),
    (error) => error.code === "TOPIC_RESTRICTED",
  );
});

test("Cloudinary missing credentials return an unavailable provider result", async () => {
  await assert.rejects(
    uploadImage("507f1f77bcf86cd799439011", "CUSTOMER", {
      purpose: "PROFILE_IMAGE",
      fileName: "profile.png",
      mimeType: "image/png",
      base64: "iVBORw0KGgoAAAANSUhEUg==",
    }),
    (error) => error.code === "UPLOAD_PROVIDER_UNAVAILABLE",
  );
});

test("SSLCommerz missing credentials return an unavailable provider result", async () => {
  await assert.rejects(
    initiatePayment("507f1f77bcf86cd799439011", "507f1f77bcf86cd799439012"),
    (error) => error.code === "PAYMENT_PROVIDER_UNAVAILABLE",
  );
});

test("notification pagination reads only the resolved recipient scope", async () => {
  const originalFind = NotificationModel.find;
  const originalCount = NotificationModel.countDocuments;
  let receivedFilter;
  NotificationModel.find = (filter) => {
    receivedFilter = filter;
    return {
      sort() { return this; },
      skip() { return this; },
      limit() { return this; },
      lean: async () => [],
    };
  };
  NotificationModel.countDocuments = async () => 0;
  try {
    const result = await listNotifications("507f1f77bcf86cd799439011", { page: 1, limit: 20, unread: "true" });
    assert.equal(result.meta.total, 0);
    assert.equal(String(receivedFilter.recipientId), "507f1f77bcf86cd799439011");
  } finally {
    NotificationModel.find = originalFind;
    NotificationModel.countDocuments = originalCount;
  }
});
