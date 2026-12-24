import mongoose, { type Model } from "mongoose";
import { modelOptions, type Timestamps } from "./shared.js";

const { model, models, Schema } = mongoose;

export interface CollectionArea extends Timestamps {
  name: string;
  cityOrDistrict: string;
  description: string;
  isActive: boolean;
}

const schema = new Schema<CollectionArea>(
  {
    name: { type: String, trim: true, required: true },
    cityOrDistrict: { type: String, trim: true, required: true },
    description: { type: String, trim: true, required: true },
    isActive: { type: Boolean, required: true },
  },
  modelOptions("collectionAreas"),
);
schema.index({ isActive: 1, cityOrDistrict: 1, name: 1 });
schema.index(
  { cityOrDistrict: 1, name: 1 },
  { unique: true, collation: { locale: "en", strength: 2 } },
);

export const CollectionAreaModel =
  (models.CollectionArea as Model<CollectionArea> | undefined) ??
  model<CollectionArea>("CollectionArea", schema);
