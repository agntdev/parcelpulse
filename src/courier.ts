// src/courier.ts — Courier detection and API integration.
// Uses TrackingMore API (real) for tracking status.
// Auto-detects courier from tracking number format.

import type { StatusSnapshot } from "./store.js";

// Courier detection patterns (simplified)
const COURIER_PATTERNS: Array<{ courier: string; regex: RegExp }> = [
  { courier: "UPS", regex: /^1Z[A-Z0-9]{16}$/i },
  { courier: "FedEx", regex: /^\d{12,15}$/ },
  { courier: "USPS", regex: /^(94|93|92|91|94|95)\d{20,22}$/ },
  { courier: "DHL", regex: /^\d{10}$/ },
  { courier: "DHL Express", regex: /^[A-Z]{3}\d{7}$/ },
  { courier: "TNT", regex: /^[A-Z]{2}\d{9}[A-Z]?$/ },
  { courier: "Royal Mail", regex: /^([A-Z]{2})?\d{9}[A-Z]{2}$/ },
  { courier: "Canada Post", regex: /^\d{16}$/ },
  { courier: "Australia Post", regex: /^\d{13}$/ },
  { courier: "Amazon", regex: /^TBA\d{12,}$/i },
  { courier: "China Post", regex: /^[A-Z]{2}\d{9}[A-Z]{2}$/ },
  { courier: "Yanwen", regex: /^YW\d{12}$/ },
  { courier: "Cainiao", regex: /^LP\d{14}$/ },
  { courier: "4PX", regex: /^4P[A-Z0-9]{10}$/ },
  { courier: "SF Express", regex: /^SF\d{12,}$/i },
  { courier: "ZTO Express", regex: /^7\d{12}$/ },
  { courier: "STO Express", regex: /^\d{12,}$/ },
];

// Known courier prefixes (user can prepend)
const COURIER_PREFIXES: Array<{ prefix: string; courier: string }> = [
  { prefix: "UPS-", courier: "UPS" },
  { prefix: "FDX-", courier: "FedEx" },
  { prefix: "USPS-", courier: "USPS" },
  { prefix: "DHL-", courier: "DHL" },
  { prefix: "DHL-", courier: "DHL Express" },
  { prefix: "TNT-", courier: "TNT" },
  { prefix: "RM-", courier: "Royal Mail" },
  { prefix: "CP-", courier: "Canada Post" },
  { prefix: "AP-", courier: "Australia Post" },
  { prefix: "AMZ-", courier: "Amazon" },
  { prefix: "SF-", courier: "SF Express" },
  { prefix: "ZTO-", courier: "ZTO Express" },
  { prefix: "STO-", courier: "STO Express" },
];

/**
 * Detect courier from tracking number and optional user-provided prefix.
 * Returns courier name or "unknown".
 */
export function detectCourier(trackingNumber: string): string {
  const trimmed = trackingNumber.trim();
  // Check for explicit prefix
  for (const { prefix, courier } of COURIER_PREFIXES) {
    if (trimmed.toUpperCase().startsWith(prefix.toUpperCase())) {
      return courier;
    }
  }
  // Check patterns
  for (const { courier, regex } of COURIER_PATTERNS) {
    if (regex.test(trimmed)) {
      return courier;
    }
  }
  return "unknown";
}

/**
 * Fetch tracking status from courier API.
 * Uses TrackingMore API (requires TRACKING_API_KEY env var).
 * Returns StatusSnapshot or throws on error.
 */
export async function fetchTrackingStatus(
  trackingNumber: string,
  courier: string,
): Promise<StatusSnapshot> {
  const apiKey = process.env.TRACKING_API_KEY;
  if (!apiKey) {
    throw new Error("Tracking API key not configured");
  }

  // Use TrackingMore API v2
  const url = new URL("https://api.trackingmore.com/tracking/v2/get");
  url.searchParams.set("tracking_number", trackingNumber);
  url.searchParams.set("tracking_key", "");
  url.searchParams.set("tracking_ship_date", "");
  url.searchParams.set("tracking_postal_code", "");
  url.searchParams.set("tracking_destination_country", "");
  url.searchParams.set("tracking_origin_country", "");

  const response = await fetch(url.toString(), {
    method: "GET",
    headers: {
      "Content-Type": "application/json",
      "Trackingmore-Api-Key": apiKey,
    },
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`Courier API error ${response.status}: ${errorText}`);
  }

  const data = await response.json();

  // Parse response (TrackingMore returns { code, data: { status, ... } })
  if (data.code !== 0 || !data.data) {
    throw new Error(data.message || "Failed to fetch tracking status");
  }

  const trackingData = data.data;
  const statusText = trackingData.status || "Unknown";
  const location = trackingData.location || undefined;

  return {
    timestamp: Date.now(),
    status_text: statusText,
    location,
    raw_response: trackingData,
  };
}

/**
 * Format status for user display.
 * Professional and concise voice.
 */
export function formatStatus(
  trackingNumber: string,
  courier: string,
  status: StatusSnapshot,
): string {
  const lines = [
    `📦 ${trackingNumber}`,
    `🚚 ${courier}`,
    ``,
    `Status: ${status.status_text}`,
  ];
  if (status.location) {
    lines.push(`Location: ${status.location}`);
  }
  lines.push(`Last updated: ${new Date(status.timestamp).toLocaleString()}`);
  return lines.join("\n");
}