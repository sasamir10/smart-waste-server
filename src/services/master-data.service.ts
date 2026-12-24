import mongoose from "mongoose";
import { BusinessError } from "../errors/business-error.js";
import {
  CollectionAreaModel,
  CollectionRequestModel,
  RecyclingCenterModel,
  RecyclingRecordModel,
  WasteCategoryModel,
} from "../models/index.js";
import {
  areaInput,
  areaUpdate,
  categoryInput,
  categoryListQuery,
  categoryUpdate,
  centerInput,
  centerUpdate,
  masterListQuery,
  objectIdInput,
  parseInput,
  type CategoryListQuery,
} from "../validators/master-data.js";
import { withBusinessTransaction } from "./business-transaction.js";

function missing(resource: string): never {
  throw new BusinessError(404, "NOT_FOUND", resource + " was not found.");
}

function categoryView(category: {
  _id: unknown;
  name: string;
  description: string;
  acceptedExamples: string[];
  image: {
    publicId: string;
    url: string;
    width?: number | null;
    height?: number | null;
  };
  pricePerKg: mongoose.Types.Decimal128;
  isActive: boolean;
}) {
  return {
    id: String(category._id),
    name: category.name,
    description: category.description,
    acceptedExamples: category.acceptedExamples,
    image: category.image,
    pricePerKg: category.pricePerKg.toString(),
    isActive: category.isActive,
  };
}

function literalSearch(value: string) {
  return new RegExp(value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
}

function listOptions(input: unknown) {
  const query = parseInput(masterListQuery, input);
  return {
    query,
    sort: {
      [query.sort]: query.order === "asc" ? (1 as const) : (-1 as const),
      _id: 1 as const,
    },
    filter: {
      ...(query.isActive !== undefined ? { isActive: query.isActive } : {}),
    },
    search: query.q ? literalSearch(query.q) : undefined,
    skip: (query.page - 1) * query.limit,
  };
}

function listResult<T>(data: T[], total: number, page: number, limit: number) {
  return {
    data,
    meta: { page, limit, total, totalPages: Math.ceil(total / limit) },
  };
}

export async function listCategories(input: unknown) {
  const { query, sort, filter, search, skip } = listOptions(input);
  const where = { ...filter, ...(search ? { name: search } : {}) };
  const [items, total] = await Promise.all([
    WasteCategoryModel.find(where)
      .sort(sort)
      .skip(skip)
      .limit(query.limit)
      .lean(),
    WasteCategoryModel.countDocuments(where),
  ]);
  return listResult(items.map(categoryView), total, query.page, query.limit);
}

export async function getCategory(inputId: unknown) {
  const category = await WasteCategoryModel.findById(
    parseInput(objectIdInput, inputId),
  ).lean();
  if (!category) return missing("Category");
  return categoryView(category);
}

export async function listAreas(input: unknown) {
  const { query, sort, filter, search, skip } = listOptions(input);
  const where = {
    ...filter,
    ...(search ? { $or: [{ name: search }, { cityOrDistrict: search }] } : {}),
  };
  const [data, total] = await Promise.all([
    CollectionAreaModel.find(where)
      .sort(sort)
      .skip(skip)
      .limit(query.limit)
      .lean(),
    CollectionAreaModel.countDocuments(where),
  ]);
  return listResult(data, total, query.page, query.limit);
}

export async function getArea(inputId: unknown) {
  const area = await CollectionAreaModel.findById(
    parseInput(objectIdInput, inputId),
  ).lean();
  if (!area) return missing("Area");
  return area;
}

export async function listCenters(input: unknown) {
  const { query, sort, filter, search, skip } = listOptions(input);
  const where = { ...filter, ...(search ? { name: search } : {}) };
  const [data, total] = await Promise.all([
    RecyclingCenterModel.find(where)
      .sort(sort)
      .skip(skip)
      .limit(query.limit)
      .lean(),
    RecyclingCenterModel.countDocuments(where),
  ]);
  return listResult(data, total, query.page, query.limit);
}

export async function getCenter(inputId: unknown) {
  const center = await RecyclingCenterModel.findById(
    parseInput(objectIdInput, inputId),
  ).lean();
  if (!center) return missing("Center");
  return center;
}

export async function listActiveCategories(input: unknown) {
  const query: CategoryListQuery = parseInput(categoryListQuery, input);
  const filter = {
    isActive: true,
    ...(query.q ? { name: literalSearch(query.q) } : {}),
  };
  const [categories, total] = await Promise.all([
    WasteCategoryModel.find(filter)
      .sort({ name: query.order === "asc" ? 1 : -1, _id: 1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit)
      .lean(),
    WasteCategoryModel.countDocuments(filter),
  ]);
  return {
    data: categories.map(categoryView),
    meta: {
      page: query.page,
      limit: query.limit,
      total,
      totalPages: Math.ceil(total / query.limit),
    },
  };
}

export async function getActiveCategory(input: unknown) {
  const id = parseInput(objectIdInput, input);
  const category = await WasteCategoryModel.findOne({
    _id: id,
    isActive: true,
  }).lean();
  if (!category) return missing("Category");
  return categoryView(category);
}

// These business operations are not mounted as HTTP routes.
async function saveNamedRecord<T>(save: Promise<T>): Promise<T> {
  try {
    return await save;
  } catch (error) {
    if (
      error instanceof mongoose.mongo.MongoServerError &&
      error.code === 11000
    ) {
      throw new BusinessError(
        409,
        "DUPLICATE_NAME",
        "A record with this name already exists.",
      );
    }
    throw error;
  }
}

export async function createCategory(input: unknown) {
  const data = parseInput(categoryInput, input);
  return saveNamedRecord(
    new WasteCategoryModel({
      ...data,
      pricePerKg: mongoose.Types.Decimal128.fromString(data.pricePerKg),
    }).save(),
  );
}

export async function updateCategory(inputId: unknown, input: unknown) {
  const id = parseInput(objectIdInput, inputId);
  const data = parseInput(categoryUpdate, input);
  const category = await WasteCategoryModel.findById(id);
  if (!category) return missing("Category");
  const { pricePerKg, ...rest } = data;
  category.set(rest);
  if (pricePerKg !== undefined)
    category.pricePerKg = mongoose.Types.Decimal128.fromString(pricePerKg);
  return saveNamedRecord(category.save());
}

export async function createArea(input: unknown) {
  return saveNamedRecord(
    new CollectionAreaModel(parseInput(areaInput, input)).save(),
  );
}

export async function updateArea(inputId: unknown, input: unknown) {
  const id = parseInput(objectIdInput, inputId);
  const data = parseInput(areaUpdate, input);
  const area = await CollectionAreaModel.findById(id);
  if (!area) return missing("Area");
  area.set(data);
  return saveNamedRecord(area.save());
}

export async function createCenter(input: unknown) {
  return new RecyclingCenterModel(parseInput(centerInput, input)).save();
}

export async function updateCenter(inputId: unknown, input: unknown) {
  const id = parseInput(objectIdInput, inputId);
  const data = parseInput(centerUpdate, input);
  const center = await RecyclingCenterModel.findById(id);
  if (!center) return missing("Center");
  center.set(data);
  return center.save();
}

async function requireUnused(reference: Promise<unknown>) {
  if (await reference) {
    throw new BusinessError(
      409,
      "RESOURCE_IN_USE",
      "This record is in use. Deactivate it instead.",
    );
  }
}

export async function deleteUnusedCategory(inputId: unknown) {
  const id = parseInput(objectIdInput, inputId);
  return withBusinessTransaction(async (session) => {
    const category = await WasteCategoryModel.findOneAndUpdate(
      { _id: id },
      { $inc: { __v: 1 } },
      { session, timestamps: false },
    );
    if (!category) return missing("Category");
    await requireUnused(
      CollectionRequestModel.exists({ "categories.categoryId": id }).session(
        session,
      ),
    );
    await WasteCategoryModel.deleteOne({ _id: id }, { session });
  });
}

export async function deleteUnusedArea(inputId: unknown) {
  const id = parseInput(objectIdInput, inputId);
  return withBusinessTransaction(async (session) => {
    const area = await CollectionAreaModel.findOneAndUpdate(
      { _id: id },
      { $inc: { __v: 1 } },
      { session, timestamps: false },
    );
    if (!area) return missing("Area");
    await requireUnused(
      CollectionRequestModel.exists({ areaId: id }).session(session),
    );
    await CollectionAreaModel.deleteOne({ _id: id }, { session });
  });
}

export async function deleteUnusedCenter(inputId: unknown) {
  const id = parseInput(objectIdInput, inputId);
  return withBusinessTransaction(async (session) => {
    const center = await RecyclingCenterModel.findOneAndUpdate(
      { _id: id },
      { $inc: { __v: 1 } },
      { session, timestamps: false },
    );
    if (!center) return missing("Center");
    await requireUnused(
      RecyclingRecordModel.exists({ centerId: id }).session(session),
    );
    await RecyclingCenterModel.deleteOne({ _id: id }, { session });
  });
}
