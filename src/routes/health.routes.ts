import { Router } from "express";

export const healthRouter = Router();

healthRouter.get("/health", (_request, response) => {
  response.json({ data: { status: "ok", service: "smart-waste-server" } });
});
