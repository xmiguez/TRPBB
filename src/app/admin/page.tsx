import type { Metadata } from "next";
import { adminConfigured, isAdmin } from "@/lib/admin-auth";
import { serverClient } from "@/lib/supabase/server";
import { login, logout, setReportStatus } from "./actions";

export const metadata: Metadata = {
  title: "Reportes · TRPBB",
  robots: { index: false, follow: false },
};

const KIND_LABEL: Record<string, string> = {
  stop_wrong: "Paradero mal ubicado",
  bus_missing: "Micro no aparece o no pasa",
  schedule_wrong: "Horario no coincide",
  address_wrong: "Dirección mal ubicada",
  other: "Otro problema",
};

const STATUS_LABEL = { open: "Pendientes", reviewed: "Revisados", closed: "Cerrados" } as const;
type Status = keyof typeof STATUS_LABEL;

type Report = {
  id: string;
  kind: string;
  service_id: string | null;
  stop_id: string | null;
  lat: number | null;
  lng: number | null;
  note: string | null;
  status: Status;
  created_at: string;
};

const FIELD =
  "h-10 rounded-md border border-border bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring";
const BUTTON =
  "inline-flex h-9 items-center justify-center rounded-md border border-border bg-background px-3 text-xs font-medium hover:bg-muted";

function Shell({ children }: { children: React.ReactNode }) {
  // The app shell locks page scrolling, so this screen scrolls inside its own container.
  return (
    <div className="fixed inset-0 overflow-y-auto bg-background text-foreground">
      <main className="mx-auto w-full max-w-3xl px-4 py-8">{children}</main>
    </div>
  );
}

function LoginView({ error }: { error?: string }) {
  return (
    <Shell>
      <form action={login} className="mx-auto mt-16 flex max-w-xs flex-col gap-3">
        <h1 className="text-lg font-semibold">Reportes</h1>
        <input
          name="password"
          type="password"
          required
          autoFocus
          autoComplete="current-password"
          placeholder="Clave de administrador"
          className={FIELD}
        />
        {error && (
          <p className="text-xs text-destructive">
            {error === "limit"
              ? "Demasiados intentos. Espera unos minutos."
              : "Clave incorrecta."}
          </p>
        )}
        <button
          type="submit"
          className="h-10 rounded-md bg-primary text-sm font-medium text-primary-foreground"
        >
          Entrar
        </button>
      </form>
    </Shell>
  );
}

export default async function AdminPage({ searchParams }: PageProps<"/admin">) {
  const params = await searchParams;
  const error = typeof params.error === "string" ? params.error : undefined;

  if (!adminConfigured()) {
    return (
      <Shell>
        <h1 className="text-lg font-semibold">Reportes</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Define la variable de entorno <code>ADMIN_PASSWORD</code> (mínimo 8 caracteres) y reinicia
          la app para activar este panel.
        </p>
      </Shell>
    );
  }
  if (!(await isAdmin())) return <LoginView error={error} />;

  const supabase = serverClient();
  if (!supabase) {
    return (
      <Shell>
        <p className="text-sm text-muted-foreground">
          Falta <code>SUPABASE_SERVICE_ROLE_KEY</code> en el entorno.
        </p>
      </Shell>
    );
  }

  const requested = typeof params.status === "string" ? params.status : "open";
  const status: Status = requested in STATUS_LABEL ? (requested as Status) : "open";

  const [list, ...counts] = await Promise.all([
    supabase
      .from("reports")
      .select("id, kind, service_id, stop_id, lat, lng, note, status, created_at")
      .eq("status", status)
      .order("created_at", { ascending: false })
      .limit(200),
    ...(Object.keys(STATUS_LABEL) as Status[]).map((item) =>
      supabase.from("reports").select("id", { count: "exact", head: true }).eq("status", item)
    ),
  ]);
  const reports = (list.data ?? []) as Report[];
  const countOf = Object.fromEntries(
    (Object.keys(STATUS_LABEL) as Status[]).map((item, index) => [item, counts[index].count ?? 0])
  ) as Record<Status, number>;

  return (
    <Shell>
      <header className="flex items-center justify-between gap-3">
        <h1 className="text-lg font-semibold">Reportes</h1>
        <form action={logout}>
          <button type="submit" className={BUTTON}>
            Salir
          </button>
        </form>
      </header>

      <nav className="mt-4 flex gap-2" aria-label="Estado">
        {(Object.keys(STATUS_LABEL) as Status[]).map((item) => (
          <a
            key={item}
            href={`/admin?status=${item}`}
            aria-current={item === status ? "page" : undefined}
            className={`rounded-full border px-3 py-1.5 text-xs font-medium ${
              item === status
                ? "border-primary bg-primary text-primary-foreground"
                : "border-border hover:bg-muted"
            }`}
          >
            {STATUS_LABEL[item]} · {countOf[item]}
          </a>
        ))}
      </nav>

      {list.error && (
        <p className="mt-4 text-sm text-destructive">No se pudieron cargar los reportes.</p>
      )}
      {!list.error && reports.length === 0 && (
        <p className="mt-6 text-sm text-muted-foreground">No hay reportes en esta lista.</p>
      )}

      <ul className="mt-4 flex flex-col gap-3">
        {reports.map((report) => (
          <li key={report.id} className="rounded-lg border border-border bg-card p-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p className="text-sm font-medium">{KIND_LABEL[report.kind] ?? report.kind}</p>
              <time className="text-xs text-muted-foreground" dateTime={report.created_at}>
                {new Date(report.created_at).toLocaleString("es-CL", {
                  timeZone: "America/Santiago",
                  dateStyle: "medium",
                  timeStyle: "short",
                })}
              </time>
            </div>

            {report.note && (
              <p className="mt-2 whitespace-pre-wrap break-words text-sm">{report.note}</p>
            )}

            <dl className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
              {report.service_id && (
                <div>
                  <dt className="inline">Servicio: </dt>
                  <dd className="inline font-mono">{report.service_id}</dd>
                </div>
              )}
              {report.stop_id && (
                <div>
                  <dt className="inline">Parada: </dt>
                  <dd className="inline font-mono">{report.stop_id}</dd>
                </div>
              )}
              {report.lat !== null && report.lng !== null && (
                <div>
                  <a
                    className="underline underline-offset-2"
                    href={`https://www.openstreetmap.org/?mlat=${report.lat}&mlon=${report.lng}#map=18/${report.lat}/${report.lng}`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Ver en el mapa
                  </a>
                </div>
              )}
            </dl>

            <div className="mt-3 flex gap-2">
              {(Object.keys(STATUS_LABEL) as Status[])
                .filter((item) => item !== report.status)
                .map((item) => (
                  <form key={item} action={setReportStatus}>
                    <input type="hidden" name="id" value={report.id} />
                    <input type="hidden" name="status" value={item} />
                    <button type="submit" className={BUTTON}>
                      {item === "open" ? "Reabrir" : item === "reviewed" ? "Marcar revisado" : "Cerrar"}
                    </button>
                  </form>
                ))}
            </div>
          </li>
        ))}
      </ul>
    </Shell>
  );
}
