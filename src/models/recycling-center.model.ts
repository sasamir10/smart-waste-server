import mongoose, { type Model } from "mongoose";
import { modelOptions, type Timestamps } from "./shared.js";

const { model, models, Schema } = mongoose;

export interface RecyclingCenter extends Timestamps {
  name: string;
  location?: string | null;
  isActive: boolean;
}

const schema = new Schema<RecyclingCenter>(
  {
    name: { type: String, trim: true, required: true },
    location: { type: String, trim: true },
    isActive: { type: Boolean, required: true },
  },
  modelOptions("recyclingCenters"),
);
schema.index({ isActive: 1, name: 1 });

export const RecyclingCenterModel =
  (models.RecyclingCenter as Model<RecyclingCenter> | undefined) ??
  model<RecyclingCenter>("RecyclingCenter", schema);
