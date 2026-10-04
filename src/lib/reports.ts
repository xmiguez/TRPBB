"use client";

import { browserClient, ensureAnonymousUser } from "@/lib/supabase/browser";

export type ReportKind = "stop_wrong" | "bus_missing" | "schedule_wrong" | "address_wrong" | "other";

export type ReportContext = {
  serviceId?: string;
  stopId?: string;
  lat?: number;
  lng?: number;
  /** Shown to the reviewer ahead of the user's note, e.g. the address being reported. */
  subject?: string;
};

export const REPORT_LABEL: Record<ReportKind, string> = {
  stop_wrong: "El paradero está mal ubicado",
  bus_missing: "Una micro no aparece o no pasa",
  schedule_wrong: "El horario no coincide",
  address_wrong: "La dirección está mal ubicada",
  other: "Otro problema",
};

export const NOTE_LIMIT = 500;

export function buildNote(subject: string | undefined, note: string) {
  return [subject?.trim(), note.trim()].filter(Boolean).join("\n").slice(0, NOTE_LIMIT);
}

export type ReportResult = "sent" | "limit" | "error";

export async function sendReport(kind: ReportKind, context: ReportContext, note: string): Promise<ReportResult> {
  const supabase = browserClient();
  const userId = await ensureAnonymousUser();
  if (!supabase || !userId) return "error";

  const { error } = await supabase.from("reports").insert({
    user_id: userId,
    kind,
    service_id: context.serviceId ?? null,
    stop_id: context.stopId ?? null,
    lat: context.lat ?? null,
    lng: context.lng ?? null,
    note: buildNote(context.subject, note) || null,
  });
  if (!error) return "sent";
  // Row-level security rejects the insert once the hourly cap is reached.
  return error.code === "42501" ? "limit" : "error";
}
