"use client";

export default function GlobalError({
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  return (
    <html lang="es">
      <body
        style={{
          display: "flex",
          height: "100vh",
          margin: 0,
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          gap: 12,
          fontFamily: "system-ui, sans-serif",
          textAlign: "center",
        }}
      >
        <h2 style={{ fontSize: 16, margin: 0 }}>Algo salió mal</h2>
        <button
          type="button"
          onClick={() => retry()}
          style={{ height: 40, padding: "0 20px", borderRadius: 999, border: 0, background: "#0f172a", color: "#fff" }}
        >
          Reintentar
        </button>
      </body>
    </html>
  );
}
