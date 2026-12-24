import mongoose, { type Model, type Types } from "mongoose";
import { decimalField } from "./decimal.js";
import {
  imageReferenceSchema,
  modelOptions,
  type ImageReference,
  type Timestamps,
} from "./shared.js";

const { model, models, Schema } = mongoose;

export interface WasteCategory extends Timestamps {
  name: string;
  description: string;
  acceptedExamples: string[];
  image: ImageReference;
  pricePerKg: Types.Decimal128;
  isActive: boolean;
}

const schema = new Schema<WasteCategory>(
  {
    name: { type: String, trim: true, required: true },
    description: { type: String, trim: true, required: true },
    acceptedExamples: {
      type: [{ type: String, trim: true, required: true }],
      required: true,
      default: undefined,
      validate: (values: string[]) =>
        Array.isArray(values) && values.length > 0,
    },
    image: { type: imageReferenceSchema, required: true },
    pricePerKg: decimalField(2, "nonnegative"),
    isActive: { type: Boolean, required: true },
  },
  modelOptions("wasteCategories"),
);
schema.index({ isActive: 1, name: 1 });
schema.index(
  { name: 1 },
  { unique: true, collation: { locale: "en", strength: 2 } },
);

export const WasteCategoryModel =
  (models.WasteCategory as Model<WasteCategory> | undefined) ??
  model<WasteCategory>("WasteCategory", schema);
