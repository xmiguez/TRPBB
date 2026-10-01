"use client";

import { Search, X } from "lucide-react";
import { Input } from "@/components/ui/input";

type RouteSearchProps = {
  resultCount: number;
  query: string;
  onQueryChange: (value: string) => void;
};

export function RouteSearch({
  resultCount,
  query,
  onQueryChange,
}: RouteSearchProps) {
  const searching = query.trim().length > 0;

  return (
    <div className="space-y-2">
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={query}
          onChange={(event) => onQueryChange(event.target.value)}
          placeholder="Buscar empresa, línea o paradero"
          className="h-10 pr-9 pl-8"
          aria-label="Buscar empresa, línea o paradero"
        />
        {searching && (
          <button
            type="button"
            aria-label="Limpiar búsqueda"
            onClick={() => onQueryChange("")}
            className="absolute top-1/2 right-2 flex size-6 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground transition-colors duration-200 hover:bg-muted hover:text-foreground"
          >
            <X className="size-3.5" />
          </button>
        )}
      </div>
      {searching && (
        <p className="text-xs text-muted-foreground">
          {resultCount === 0
            ? "Sin resultados"
            : `${resultCount} ${resultCount === 1 ? "resultado" : "resultados"}`}
        </p>
      )}
    </div>
  );
}
