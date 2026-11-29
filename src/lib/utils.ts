import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatPrice(price: number): string {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(price);
}

export function formatPriceUSD(price: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
  }).format(price);
}

export function generateSlug(name: string, variant?: string): string {
  const base = variant ? `${name}-${variant}` : name;
  return base
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");
}

export function generateOrderNumber(): string {
  const year = new Date().getFullYear();
  const random = Math.floor(Math.random() * 9999)
    .toString()
    .padStart(4, "0");
  return `SC-${year}${random}`;
}

/**
 * Ensures an ISO/Postgres timestamp string without an explicit timezone offset
 * is treated as UTC rather than local browser time.
 */
export function ensureUtcIso(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return trimmed;
  const iso = trimmed.includes("T") ? trimmed : trimmed.replace(" ", "T");
  if (/(?:Z|[+-]\d{2}:?\d{2})$/i.test(iso)) {
    return iso;
  }
  return `${iso}Z`;
}

/** Formats a timestamp in India Standard Time (Asia/Kolkata). */
export function formatDateTimeIST(value: string | Date): string {
  const date = typeof value === "string" ? new Date(ensureUtcIso(value)) : value;
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
  });
}
