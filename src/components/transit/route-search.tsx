"use client";

import { Search, X } from "lucide-react";
import { Input } from "@/components/ui/input";

type RouteSearchProps = {
  resultCount: number;
  query: string;
  onQueryChange: (value: string) => void;
  onFocus?: () => void;
};

export function RouteSearch({
  resultCount,
  query,
  onQueryChange,
  onFocus,
}: RouteSearchProps) {
  const searching = query.trim().length > 0;

  return (
    <div className="relative">
      <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
      <Input
        value={query}
        onChange={(event) => onQueryChange(event.target.value)}
        placeholder="Buscar"
        className="h-10 border-border/50 bg-muted/40 pr-10 pl-8 md:pr-8 text-base shadow-none md:h-8 md:text-sm"
        aria-label="Buscar línea, paradero o patente"
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        enterKeyHint="search"
        onFocus={onFocus}
      />
      {searching && (
        <button
          type="button"
          aria-label="Limpiar búsqueda"
          onClick={() => onQueryChange("")}
          className="absolute top-1/2 right-1 flex size-8 -translate-y-1/2 items-center justify-center rounded text-muted-foreground hover:text-foreground md:right-1.5 md:size-5"
        >
          <X className="size-3.5" />
        </button>
      )}
      {searching && resultCount === 0 && (
        <span className="sr-only">Sin resultados</span>
      )}
    </div>
  );
}
