import { z } from "zod";
import { env } from "../config/env.js";
import { BusinessError } from "../errors/business-error.js";
import { parseInput } from "../validators/master-data.js";
import { GoogleGenAI } from "@google/genai";

const historyEntrySchema = z
  .object({
    role: z.enum(["user", "model"]),
    text: z.string().trim().min(1).max(1000),
  })
  .strict();

const inputSchema = z
  .object({
    message: z.string().trim().min(3).max(1000),
    history: z.array(historyEntrySchema).max(10).optional(),
  })
  .strict();

const allowed =
  /waste|trash|garbage|recycl|compost|plastic|paper|metal|glass|ewaste|e-waste|organic|segregat|sort|bin|landfill|disposal|separation|reduce|reuse|biodegrad|household|pickup|eco/i;
const windows = new Map<string, { count: number; resetAt: number }>();
const GEMINI_TIMEOUT_MS = 15_000;

export const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite" as const;
export const SUPPORTED_FREE_TIER_GEMINI_MODELS = [
  "gemini-3.5-flash-lite",
] as const;

export function resolveGeminiModel(configuredModel = env.GEMINI_MODEL): string {
  const candidate = configuredModel?.trim();
  if (!candidate) {
    return DEFAULT_GEMINI_MODEL;
  }
  if (
    !(SUPPORTED_FREE_TIER_GEMINI_MODELS as readonly string[]).includes(
      candidate,
    )
  ) {
    throw new BusinessError(
      422,
      "ASSISTANT_MODEL_UNSUPPORTED",
      `The configured Gemini model is not eligible for the Free Tier policy. Use ${DEFAULT_GEMINI_MODEL}.`,
    );
  }
  return candidate;
}

function pruneExpiredWindows(now: number) {
  if (windows.size <= 1000) return;
  for (const [key, entry] of windows.entries()) {
    if (entry.resetAt <= now) windows.delete(key);
  }
}

export async function askGemini(profileId: string, raw: unknown) {
  const input = parseInput(inputSchema, raw);
  const history = (input.history ?? []).slice(-10);
  if (!allowed.test(input.message)) {
    throw new BusinessError(
      422,
      "TOPIC_RESTRICTED",
      "The assistant only answers waste and recycling questions.",
    );
  }
  if (!env.GEMINI_API_KEY) {
    throw new BusinessError(
      503,
      "ASSISTANT_UNAVAILABLE",
      "Gemini is not configured.",
    );
  }
  const model = resolveGeminiModel(env.GEMINI_MODEL);
  const now = Date.now();
  pruneExpiredWindows(now);
  const current = windows.get(profileId);
  if (!current || current.resetAt <= now) {
    windows.set(profileId, { count: 1, resetAt: now + 60_000 });
  } else {
    if (current.count >= 10) {
      throw new BusinessError(
        429,
        "ASSISTANT_RATE_LIMITED",
        "Wait before sending another waste question.",
      );
    }
    current.count++;
  }

  const contents = [
    ...history.map((entry) => ({
      role: entry.role,
      parts: [{ text: entry.text }],
    })),
    { role: "user" as const, parts: [{ text: input.message }] },
  ];

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const ai = new GoogleGenAI({ apiKey: env.GEMINI_API_KEY });
    const response = await Promise.race([
      ai.models.generateContent({
        model,
        contents,
        config: {
          systemInstruction:
            "You are EcoLoop's waste-management and recycling educational assistant. Stay strictly within waste classification, recycling, separation, disposal, and household waste reduction. Never invent platform records, collection statistics, or provide payment or account decisions.",
          maxOutputTokens: 350,
          temperature: 0.2,
        },
      }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error("GEMINI_TIMEOUT"));
        }, GEMINI_TIMEOUT_MS);
      }),
    ]);
    const text = response.text?.trim();
    return { message: text || "No response was generated.", model };
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (message === "GEMINI_TIMEOUT") {
      throw new BusinessError(
        504,
        "ASSISTANT_TIMEOUT",
        "Gemini took too long to respond. Please try again.",
      );
    }
    if (/429|quota|resource exhausted/i.test(message)) {
      throw new BusinessError(
        429,
        "ASSISTANT_QUOTA",
        "Gemini quota is temporarily unavailable.",
      );
    }
    throw new BusinessError(
      502,
      "ASSISTANT_UNAVAILABLE",
      "Gemini is currently unavailable.",
    );
  } finally {
    if (timer) clearTimeout(timer);
  }
}
