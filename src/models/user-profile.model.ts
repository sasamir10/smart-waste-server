import mongoose, { type Model } from "mongoose";
import {
  imageReferenceSchema,
  modelOptions,
  ROLES,
  type ImageReference,
  type Role,
  type Timestamps,
} from "./shared.js";

const { model, models, Schema } = mongoose;

export interface UserProfile extends Timestamps {
  identityId: string;
  role: Role;
  phone?: string | null;
  image?: ImageReference | null;
  isActive: boolean;
}

const schema = new Schema<UserProfile>(
  {
    identityId: { type: String, trim: true, required: true },
    role: { type: String, enum: [...ROLES], required: true },
    phone: {
      type: String,
      trim: true,
      required(this: UserProfile) {
        return this.role === "CUSTOMER" || this.role === "OPERATOR";
      },
    },
    image: { type: imageReferenceSchema },
    isActive: { type: Boolean, required: true, default: true },
  },
  modelOptions("userProfiles"),
);
schema.index({ identityId: 1 }, { unique: true });
schema.index({ role: 1, isActive: 1 });

export const UserProfileModel =
  (models.UserProfile as Model<UserProfile> | undefined) ??
  model<UserProfile>("UserProfile", schema);
