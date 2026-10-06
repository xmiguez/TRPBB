"use client";

import { Star } from "lucide-react";
import { favoriteLinesStore, toggleFavoriteLine } from "@/lib/saved";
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
  const favoriteIds = favoriteLinesStore.use();

  if (lines.length === 0 && plateHits.length === 0) {
    return (
      <div className="flex h-32 items-center justify-center px-4 text-center text-sm text-muted-foreground">
        {pending ? "Buscando patente…" : "Sin resultados."}
      </div>
    );
  }

  const groups = groupByOperator(lines);

  const renderLine = (line: BusLine, scope: string) => {
    const selected = selectedLineId === line.id;
    const favorite = favoriteIds.includes(line.id);

    return (
      <li key={`${scope}:${line.id}`} className="flex items-center hover:bg-muted/50">
        <button
          type="button"
          onClick={() => onSelectLine(line.id)}
          className={cn(
            "flex min-w-0 flex-1 items-center gap-2.5 py-2.5 pr-1 pl-3 text-left transition-colors md:py-1.5",
            selected && "bg-muted/70"
          )}
        >
          <span
            className={cn(
              "flex h-6 min-w-9 shrink-0 items-center justify-center rounded px-1 text-[11px] font-semibold tracking-tight",
              selected ? "text-white" : "bg-muted text-foreground"
            )}
            style={selected ? { backgroundColor: line.color } : undefined}
          >
            {line.code}
          </span>
          <span className="min-w-0 truncate text-[13px] text-foreground">{line.name}</span>
        </button>
        <button
          type="button"
          onClick={() => toggleFavoriteLine(line.id)}
          aria-pressed={favorite}
          aria-label={
            favorite ? `Quitar la ${line.code} de favoritas` : `Marcar la ${line.code} como favorita`
          }
          className="shrink-0 px-3 py-3 text-muted-foreground/60 transition-colors hover:text-foreground md:px-2.5 md:py-2"
        >
          <Star className={cn("size-3.5", favorite && "fill-current text-foreground")} />
        </button>
      </li>
    );
  };
  const favorites = lines.filter((line) => favoriteIds.includes(line.id));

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
      {favorites.length > 0 && (
        <section>
          <h3 className="sticky top-0 z-10 bg-background/80 px-3 py-1.5 text-[11px] text-muted-foreground backdrop-blur-sm">
            Favoritas
          </h3>
          <ul>{favorites.map((line) => renderLine(line, "fav"))}</ul>
        </section>
      )}
      {groups.map(([operator, group]) => (
        <section key={operator}>
          <h3 className="sticky top-0 z-10 bg-background/80 px-3 py-1.5 text-[11px] text-muted-foreground backdrop-blur-sm">
            {operator}
          </h3>
          <ul>{group.map((line) => renderLine(line, "all"))}</ul>
        </section>
      ))}
    </div>
  );
}
