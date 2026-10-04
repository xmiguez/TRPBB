import { ImageResponse } from "next/og";

const SIZES = new Set([180, 192, 512]);

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ size: string }> }
) {
  const size = Number((await params).size);
  if (!SIZES.has(size)) return new Response("Not found", { status: 404 });

  // Everything is drawn inside the central 60% so the icon survives maskable cropping.
  const unit = size / 100;
  const window = { width: 14 * unit, height: 12 * unit, borderRadius: 2 * unit, background: "#0f172a" };

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "#0f172a",
        }}
      >
        <div style={{ display: "flex", flexDirection: "column", alignItems: "center" }}>
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              width: 56 * unit,
              height: 34 * unit,
              padding: 5 * unit,
              borderRadius: 8 * unit,
              background: "#ffffff",
              justifyContent: "space-between",
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between" }}>
              <div style={{ display: "flex", ...window }} />
              <div style={{ display: "flex", ...window }} />
              <div style={{ display: "flex", ...window }} />
            </div>
            <div style={{ display: "flex", height: 4 * unit, borderRadius: 2 * unit, background: "#2563eb" }} />
          </div>
          <div style={{ display: "flex", width: 44 * unit, justifyContent: "space-between", marginTop: -3 * unit }}>
            <div style={{ display: "flex", width: 10 * unit, height: 10 * unit, borderRadius: 999, background: "#ffffff", border: `${2 * unit}px solid #2563eb` }} />
            <div style={{ display: "flex", width: 10 * unit, height: 10 * unit, borderRadius: 999, background: "#ffffff", border: `${2 * unit}px solid #2563eb` }} />
          </div>
        </div>
      </div>
    ),
    {
      width: size,
      height: size,
      headers: { "Cache-Control": "public, max-age=31536000, immutable" },
    }
  );
}
