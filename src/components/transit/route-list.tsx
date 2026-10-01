"use client";

import { ChevronRight } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import type { BusLine } from "@/lib/types";
import { cn } from "@/lib/utils";

type RouteListProps = {
  lines: BusLine[];
  selectedLineId?: string | null;
  onSelectLine: (lineId: string) => void;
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
  selectedLineId,
  onSelectLine,
}: RouteListProps) {
  if (lines.length === 0) {
    return (
      <div className="flex h-40 items-center justify-center px-4 text-center text-sm text-muted-foreground">
        Sin resultados para tu búsqueda.
      </div>
    );
  }

  const groups = groupByOperator(lines);

  return (
    <div className="h-full overflow-y-auto">
      {groups.map(([operator, group]) => (
        <section key={operator}>
          <h3 className="sticky top-0 z-10 border-b border-border/60 bg-background/95 px-4 py-2 text-xs font-semibold tracking-tight text-foreground backdrop-blur-sm">
            {operator}
            <span className="ml-2 font-normal text-muted-foreground tabular-nums">
              {group.length}
            </span>
          </h3>
          <ul className="flex flex-col gap-1 p-2">
        {group.map((line) => {
          const selected = selectedLineId === line.id;

          return (
            <li key={line.id}>
              <button
                type="button"
                onClick={() => onSelectLine(line.id)}
                className={cn(
                  "group flex w-full items-start gap-3 rounded-lg border border-transparent px-3 py-3 text-left transition-all duration-200",
                  "hover:border-border/80 hover:bg-muted/50",
                  selected &&
                    "border-border bg-muted/70 hover:bg-muted/70"
                )}
              >
                <span
                  className={cn(
                    "mt-0.5 flex h-10 min-w-10 shrink-0 items-center justify-center rounded-md border border-border/80 bg-background px-1.5 text-center text-[11px] font-semibold leading-none tracking-tight text-foreground transition-all duration-200",
                    line.code.length <= 3 && "text-sm",
                    selected && "border-slate-400/60 bg-slate-800 text-slate-50"
                  )}
                  style={
                    selected
                      ? { backgroundColor: line.color, borderColor: line.color }
                      : undefined
                  }
                >
                  {line.code}
                </span>

                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium tracking-tight text-foreground">
                    {line.name}
                  </span>
                  <span className="mt-2 flex flex-wrap gap-1.5">
                    {line.variants.map((variant) => (
                      <Badge
                        key={variant.id}
                        variant="secondary"
                        className="rounded-md border border-border/60 bg-background px-1.5 py-0 text-[10px] font-medium tracking-wide text-muted-foreground shadow-none"
                      >
                        {variant.code}
                      </Badge>
                    ))}
                  </span>
                </span>

                <ChevronRight
                  className={cn(
                    "mt-1 size-4 shrink-0 text-muted-foreground/50 transition-all duration-200",
                    selected
                      ? "translate-x-0.5 text-foreground"
                      : "group-hover:translate-x-0.5"
                  )}
                />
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
