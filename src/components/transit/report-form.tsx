"use client";

import { useState } from "react";
import { Flag } from "lucide-react";
import { NOTE_LIMIT, REPORT_LABEL, sendReport, type ReportContext, type ReportKind } from "@/lib/reports";
import { supabaseConfigured } from "@/lib/supabase/config";
import { track } from "@/lib/track";
import { cn } from "@/lib/utils";

type ReportFormProps = {
  kinds: ReportKind[];
  context: ReportContext;
  onClose: () => void;
  className?: string;
};

export function reportsAvailable() {
  return supabaseConfigured();
}

export function ReportForm({ kinds, context, onClose, className }: ReportFormProps) {
  const [kind, setKind] = useState<ReportKind>(kinds[0]);
  const [note, setNote] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "sent" | "limit" | "error">("idle");

  const submit = async () => {
    setState("sending");
    const result = await sendReport(kind, context, note);
    setState(result);
    if (result === "sent") track("report_sent", { kind });
  };

  if (state === "sent") {
    return (
      <div className={cn("space-y-2 text-[12px]", className)}>
        <p className="text-muted-foreground">Gracias, recibimos tu reporte.</p>
        <button type="button" onClick={onClose} className="font-medium text-foreground hover:underline">
          Cerrar
        </button>
      </div>
    );
  }

  return (
    <form
      className={cn("space-y-2", className)}
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <fieldset className="space-y-1">
        <legend className="sr-only">Tipo de problema</legend>
        {kinds.map((item) => (
          <label key={item} className="flex cursor-pointer items-center gap-2 text-[12px]">
            <input
              type="radio"
              name="report-kind"
              checked={kind === item}
              onChange={() => setKind(item)}
              className="accent-foreground"
            />
            {REPORT_LABEL[item]}
          </label>
        ))}
      </fieldset>
      <textarea
        value={note}
        onChange={(event) => setNote(event.target.value.slice(0, NOTE_LIMIT))}
        placeholder="Detalle (opcional)"
        aria-label="Detalle del problema"
        rows={2}
        className="w-full resize-none rounded-md border border-border/50 bg-muted/40 px-2 py-1.5 text-base outline-none focus:border-foreground/40 md:text-xs"
      />
      {state === "limit" && (
        <p className="text-[11px] text-muted-foreground">Llegaste al máximo de reportes por hora. Intenta más tarde.</p>
      )}
      {state === "error" && (
        <p className="text-[11px] text-muted-foreground">No se pudo enviar el reporte. Intenta de nuevo.</p>
      )}
      <div className="flex items-center gap-3">
        <button
          type="submit"
          disabled={state === "sending"}
          className="inline-flex items-center gap-1 rounded-md bg-foreground px-2.5 py-1 text-[12px] font-medium text-background transition-opacity disabled:opacity-50"
        >
          <Flag className="size-3" />
          {state === "sending" ? "Enviando…" : "Enviar reporte"}
        </button>
        <button type="button" onClick={onClose} className="text-[12px] text-muted-foreground hover:text-foreground">
          Cancelar
        </button>
      </div>
    </form>
  );
}
