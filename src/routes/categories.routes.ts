import { Router } from "express";
import {
  getActiveCategory,
  listActiveCategories,
} from "../services/master-data.service.js";

export const categoriesRouter = Router();

categoriesRouter.get("/", async (request, response) => {
  response.json(await listActiveCategories(request.query));
});

categoriesRouter.get("/:id", async (request, response) => {
  response.json({ data: await getActiveCategory(request.params.id) });
});
