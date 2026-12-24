export const PICKUP_TIME_ZONE = "Asia/Dhaka";

export const PICKUP_SLOT_IDS = ["MORNING", "AFTERNOON", "EVENING"] as const;
export type PickupSlot = (typeof PICKUP_SLOT_IDS)[number];

export const PICKUP_SLOTS: Readonly<
  Record<PickupSlot, { start: string; end: string }>
> = {
  MORNING: { start: "09:00", end: "12:00" },
  AFTERNOON: { start: "12:00", end: "15:00" },
  EVENING: { start: "15:00", end: "18:00" },
};
