import mongoose, { type Model, type Types } from "mongoose";
import { decimalField } from "./decimal.js";
import {
  modelOptions,
  PAYMENT_ATTEMPT_STATUSES,
  PLATFORM_CURRENCY,
  reference,
  type ApplicationId,
  type Currency,
  type PaymentAttemptStatus,
  type Timestamps,
} from "./shared.js";

const { model, models, Schema } = mongoose;

export interface Payment extends Timestamps {
  requestId: ApplicationId;
  customerId: ApplicationId;
  transactionId: string;
  gatewayReference?: string | null;
  amount: Types.Decimal128;
  currency: Currency;
  status: PaymentAttemptStatus;
  method?: string | null;
  outcomeDetail?: string | null;
  verifiedAt?: Date | null;
  redirectUrl?: string | null;
  expiresAt?: Date | null;
  valId?: string | null;
  riskLevel?: string | null;
}

const schema = new Schema<Payment>(
  {
    requestId: reference("CollectionRequest"),
    customerId: reference("UserProfile"),
    transactionId: { type: String, trim: true, required: true },
    gatewayReference: { type: String, trim: true },
    amount: decimalField(2, "nonnegative"),
    currency: { type: String, enum: [PLATFORM_CURRENCY], required: true },
    status: {
      type: String,
      enum: [...PAYMENT_ATTEMPT_STATUSES],
      required: true,
    },
    method: { type: String, trim: true },
    outcomeDetail: { type: String, trim: true },
    verifiedAt: { type: Date, default: null },
    redirectUrl: { type: String, trim: true },
    expiresAt: { type: Date, default: null },
    valId: { type: String, trim: true },
    riskLevel: { type: String, trim: true },
  },
  modelOptions("payments"),
);
schema.index({ transactionId: 1 }, { unique: true });
schema.index({ requestId: 1, createdAt: 1 });
schema.index({ customerId: 1, createdAt: 1 });
schema.index({ createdAt: 1 });
schema.index({ status: 1, verifiedAt: 1 });
// Enforce the application rule of one successful attempt per request.
schema.index(
  { requestId: 1 },
  { unique: true, partialFilterExpression: { status: "PAID" } },
);

export const PaymentModel =
  (models.Payment as Model<Payment> | undefined) ??
  model<Payment>("Payment", schema);
