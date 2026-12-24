import { PICKUP_SLOT_IDS, PICKUP_TIME_ZONE } from "../config/pickup-slots.js";
import { BusinessError } from "../errors/business-error.js";

// Existing callers may supply booking bounds. No horizon is assumed by default.
export interface PickupDateBounds {
  minDaysAhead?: number;
  maxDaysAhead?: number;
}

export function isCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + "T00:00:00.000Z");
  return (
    !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
  );
}

export function dhakaBusinessDate(now: Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: PICKUP_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((item) => item.type === type)?.value;
  return [part("year"), part("month"), part("day")].join("-");
}

export function validatePickupSchedule(
  localDate: string,
  slot: string,
  now: Date,
  bounds: PickupDateBounds = {},
): Date {
  if (!PICKUP_SLOT_IDS.some((approved) => approved === slot)) {
    throw new BusinessError(
      422,
      "INVALID_SLOT",
      "Choose an available pickup slot.",
    );
  }
  if (!isCalendarDate(localDate)) {
    throw new BusinessError(
      422,
      "INVALID_PICKUP_DATE",
      "Choose a valid pickup date.",
    );
  }
  // This UTC midnight value stores the local calendar date, not the pickup instant.
  const date = new Date(localDate + "T00:00:00.000Z");
  const today = new Date(dhakaBusinessDate(now) + "T00:00:00.000Z");
  const days = (date.getTime() - today.getTime()) / 86400000;
  if (
    days < 0 ||
    (bounds.minDaysAhead !== undefined && days < bounds.minDaysAhead) ||
    (bounds.maxDaysAhead !== undefined && days > bounds.maxDaysAhead)
  ) {
    throw new BusinessError(
      422,
      "INVALID_PICKUP_DATE",
      "Choose a date within the pickup booking window.",
    );
  }
  return date;
}
