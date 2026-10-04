"use client";

import { useEffect } from "react";

export default function Error({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
      <h2 className="text-base font-semibold">Algo salió mal</h2>
      <p className="max-w-xs text-sm text-muted-foreground">
        No pudimos mostrar esta pantalla. Puedes intentarlo de nuevo.
      </p>
      <button
        type="button"
        onClick={() => retry()}
        className="h-10 rounded-full bg-foreground px-5 text-sm font-medium text-background"
      >
        Reintentar
      </button>
    </div>
  );
}
