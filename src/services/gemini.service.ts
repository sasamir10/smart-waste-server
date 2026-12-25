import { z } from "zod";
import { env } from "../config/env.js";
import { BusinessError } from "../errors/business-error.js";
import { parseInput } from "../validators/master-data.js";
import { GoogleGenAI } from "@google/genai";

const inputSchema = z.object({ message: z.string().trim().min(3).max(1000) });
const allowed = /waste|trash|garbage|recycl|compost|plastic|paper|metal|glass|disposal|separation|reduce|reuse|biodegrad|household/i;
const windows = new Map<string, { count: number; resetAt: number }>();

export async function askGemini(profileId: string, raw: unknown) {
  const input = parseInput(inputSchema, raw);
  if (!allowed.test(input.message)) {
    throw new BusinessError(422, "TOPIC_RESTRICTED", "The assistant only answers waste and recycling questions.");
  }
  if (!env.GEMINI_API_KEY) {
    throw new BusinessError(503, "ASSISTANT_UNAVAILABLE", "Gemini is not configured.");
  }
  const model = env.GEMINI_MODEL ?? "gemini-2.0-flash";
  if (!["gemini-2.0-flash", "gemini-2.5-flash", "gemini-2.5-flash-lite"].includes(model)) {
    throw new BusinessError(422, "ASSISTANT_MODEL_UNSUPPORTED", "The configured Gemini model is not eligible for the Free Tier policy.");
  }
  const now = Date.now();
  const current = windows.get(profileId);
  if (!current || current.resetAt <= now) {
    windows.set(profileId, { count: 1, resetAt: now + 60_000 });
  } else {
    if (current.count >= 10) {
      throw new BusinessError(429, "ASSISTANT_RATE_LIMITED", "Wait before sending another waste question.");
    }
    current.count++;
  }
  try {
    const ai = new GoogleGenAI({ apiKey: env.GEMINI_API_KEY });
    const response = await ai.models.generateContent({
      model,
      contents: input.message,
      config: {
        systemInstruction: "You are a waste-management and recycling educational assistant. Stay strictly within waste classification, recycling, separation, disposal, and household waste reduction. Never provide payment or account decisions.",
        maxOutputTokens: 300,
        temperature: 0.2,
      },
    });
    const text = response.text?.trim();
    return { message: text || "No response was generated.", model };
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (/429|quota|resource exhausted/i.test(message)) {
      throw new BusinessError(429, "ASSISTANT_QUOTA", "Gemini quota is temporarily unavailable.");
    }
    throw new BusinessError(502, "ASSISTANT_UNAVAILABLE", "Gemini is currently unavailable.");
  }
}
