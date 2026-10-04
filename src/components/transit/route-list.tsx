"use client";

import type { BusLine } from "@/lib/types";
import type { PlateHit } from "@/lib/search-plates";
import { cn } from "@/lib/utils";

type RouteListProps = {
  lines: BusLine[];
  plateHits?: PlateHit[];
  selectedLineId?: string | null;
  pending?: boolean;
  onSelectLine: (lineId: string, variantId?: string, plate?: string) => void;
};

function groupByOperator(lines: BusLine[]) {
  const groups = new Map<string, BusLine[]>();
  for (const line of lines) {
    const list = groups.get(line.operator) ?? [];
    list.push(line);
    groups.set(line.operator, list);
  }

  return [...groups.entries()].sort(([left], [right]) =>
    left.localeCompare(right, "es")
  );
}

export function RouteList({
  lines,
  plateHits = [],
  selectedLineId,
  pending = false,
  onSelectLine,
}: RouteListProps) {
  if (lines.length === 0 && plateHits.length === 0) {
    return (
      <div className="flex h-32 items-center justify-center px-4 text-center text-sm text-muted-foreground">
        {pending ? "Buscando patente…" : "Sin resultados."}
      </div>
    );
  }

  const groups = groupByOperator(lines);

  return (
    <div className="h-full overflow-y-auto">
      {plateHits.length > 0 && (
        <section>
          <h3 className="sticky top-0 z-10 bg-background/80 px-3 py-1.5 text-[11px] text-muted-foreground backdrop-blur-sm">
            Patente
          </h3>
          <ul>
            {plateHits.map((hit) => (
              <li key={`${hit.plate}:${hit.line.id}`}>
                <button
                  type="button"
                  onClick={() => onSelectLine(hit.line.id, hit.variantId, hit.plate)}
                  className={cn(
                    "flex w-full items-center gap-2.5 px-3 py-2.5 text-left transition-colors md:py-1.5",
                    "hover:bg-muted/50"
                  )}
                >
                  <span
                    className="flex h-6 min-w-9 shrink-0 items-center justify-center rounded px-1 text-[11px] font-semibold tracking-tight text-white"
                    style={{ backgroundColor: hit.line.color }}
                  >
                    {hit.line.code}
                  </span>
                  <span className="min-w-0 truncate text-[13px] text-foreground">
                    {hit.plate}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {groups.map(([operator, group]) => (
        <section key={operator}>
          <h3 className="sticky top-0 z-10 bg-background/80 px-3 py-1.5 text-[11px] text-muted-foreground backdrop-blur-sm">
            {operator}
          </h3>
          <ul>
            {group.map((line) => {
              const selected = selectedLineId === line.id;

              return (
                <li key={line.id}>
                  <button
                    type="button"
                    onClick={() => onSelectLine(line.id)}
                    className={cn(
                      "flex w-full items-center gap-2.5 px-3 py-2.5 text-left transition-colors md:py-1.5",
                      "hover:bg-muted/50",
                      selected && "bg-muted/70"
                    )}
                  >
                    <span
                      className={cn(
                        "flex h-6 min-w-9 shrink-0 items-center justify-center rounded px-1 text-[11px] font-semibold tracking-tight",
                        selected
                          ? "text-white"
                          : "bg-muted text-foreground"
                      )}
                      style={
                        selected
                          ? { backgroundColor: line.color }
                          : undefined
                      }
                    >
                      {line.code}
                    </span>
                    <span className="min-w-0 truncate text-[13px] text-foreground">
                      {line.name}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}
