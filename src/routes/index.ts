import { Router } from "express";
import { healthRouter } from "./health.routes.js";
import { categoriesRouter } from "./categories.routes.js";
import { adminRouter } from "./admin.routes.js";
import { customerRouter } from "./customer.routes.js";
import { operatorRouter } from "./operator.routes.js";
import { profileRouter } from "./profile.routes.js";
import { phase7Router } from "./phase7.routes.js";

export const apiRouter = Router();

apiRouter.use(healthRouter);
apiRouter.use("/v1/categories", categoriesRouter);
apiRouter.use("/v1/me/profile", profileRouter);
apiRouter.use("/v1/admin", adminRouter);
apiRouter.use("/v1/operator", operatorRouter);
apiRouter.use("/v1", customerRouter);
apiRouter.use(phase7Router);
