import { Router } from "express";
import { getDatabaseStatus } from "../database/mongodb.js";

export const healthRouter = Router();

healthRouter.get("/health", (_request, response) => {
  response.json({ data: { status: "ok", service: "smart-waste-server" } });
});

healthRouter.get("/health/ready", (_request, response) => {
  const database = getDatabaseStatus();
  const ready = database === "connected";

  response.status(ready ? 200 : 503).json({
    data: {
      status: ready ? "ready" : "not_ready",
      service: "smart-waste-server",
      api: "running",
      database,
    },
  });
});
