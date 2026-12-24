import { Router } from "express";
import { healthRouter } from "./health.routes.js";
import { categoriesRouter } from "./categories.routes.js";

export const apiRouter = Router();

apiRouter.use(healthRouter);
apiRouter.use("/v1/categories", categoriesRouter);
