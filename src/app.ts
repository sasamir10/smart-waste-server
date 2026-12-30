import cors from "cors";
import express from "express";
import { toNodeHandler } from "better-auth/node";
import { getAuth } from "./auth/auth.js";
import { env } from "./config/env.js";
import { errorHandler } from "./middleware/error-handler.js";
import { notFound } from "./middleware/not-found.js";
import { apiRouter } from "./routes/index.js";

export const app = express();

app.use(
  cors({
    origin: new URL(env.CLIENT_ORIGIN).origin,
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
  }),
);

app.all("/api/auth/*splat", async (request, response, next) => {
  try {
    await toNodeHandler(getAuth())(request, response);
  } catch (error) {
    next(error);
  }
});

app.use(express.json({ limit: "8mb" }));
app.use(express.urlencoded({ extended: true, limit: "1mb" }));
app.use("/api", apiRouter);
app.use(notFound);
app.use(errorHandler);
