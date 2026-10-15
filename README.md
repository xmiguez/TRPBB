# TRPBB

Aplicación web para el transporte público del Gran Concepción: mapa con micros en vivo, buscador de líneas y patentes, y planificador de viajes con transbordos.

## Stack

- Next.js (App Router) + React 19 + TypeScript
- Tailwind CSS 4 + shadcn/ui (base-ui)
- Mapbox GL JS (estilo Standard, claro/oscuro)
- Datos: GTFS de Red Regional y posiciones en vivo de Transapp

## Desarrollo

```bash
pnpm install
pnpm dev
```

Abre [http://localhost:3000](http://localhost:3000).

| Comando | Qué hace |
| --- | --- |
| `pnpm dev` | Servidor de desarrollo |
| `pnpm build` / `pnpm start` | Compilación y servidor de producción |
| `pnpm lint` | ESLint |
| `pnpm typecheck` | TypeScript sin emitir |
| `pnpm test` | Pruebas unitarias (Vitest) |
| `pnpm import:routes` | Regenera `src/data/*.json` desde `data/gtfs-concepcion` (trazados simplificados y empaquetados como polilíneas) |
| `pnpm optimize:data` | Reaplica la simplificación/empaquetado sobre `concepcion-lines.json` |
| `node scripts/record-fleet.mjs` | Registra posiciones de la flota en `data/fleet-log.jsonl` para validar modelos de predicción |

## Variables de entorno

| Variable | Uso |
| --- | --- |
| `NEXT_PUBLIC_MAPBOX_TOKEN` | Token público de Mapbox (el mapa no carga sin él) |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Proyecto de Supabase (clave pública). Sin ellas la app funciona igual, sin las funciones de backend |
| `SUPABASE_SERVICE_ROLE_KEY` | Clave de servicio, sólo servidor. La usan `/api/cron/ingest`, `/api/speeds` y `/api/health` |
| `CRON_SECRET` | Secreto que `pg_cron` envía a `/api/cron/ingest` |
| `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Claves Web Push (`npx web-push generate-vapid-keys`) y contacto `mailto:` |

Hay una plantilla en `.env.example`.

## Estructura

- `src/app` — página principal, rutas de API (`/api/live`, `/api/live/all`, `/api/geocode`, `/api/health`), manifest y errores
- `src/components/transit` — shell, planificador, mapa y paneles
- `src/components/transit/map` — capas, íconos y controles del mapa
- `src/lib` — lógica pura: planificador (`plan-trip`), predicción de micros (`predict-bus`), geocodificación, hooks de datos en vivo
- `src/data` — líneas, paraderos e índice del planificador generados desde GTFS
- `data/gtfs-concepcion` — GTFS original (fuente para `pnpm import:routes`)
- `scripts` — importador y optimizador de datos
- `supabase` — migración del esquema y script del cron (ver «Backend con Supabase»)

## Datos en vivo

Las posiciones vienen de `phone.dtpr.transapp.cl`, una API no oficial. Cada posición llega con 20 a 60 s de retraso y cada ~30 s por micro, por eso `predict-bus.ts` proyecta el recorrido hacia adelante y la interfaz muestra la antigüedad del dato. Las rutas `/api/live*` responden con caché compartida de pocos segundos para no sobrecargar el origen.

## App instalable

`src/app/manifest.ts`, los íconos de `/pwa-icon/[size]` y `public/sw.js` permiten instalarla en el teléfono y abrir la interfaz sin conexión (recorridos y paraderos van en el bundle). Las posiciones en vivo siempre requieren red. Los avisos de llegada usan la API de Notificaciones y sólo funcionan con la app abierta.

## Mapa y búsqueda de direcciones

- Mapa: Mapbox Standard (día/noche según el tema). El service worker guarda las últimas ~600 peticiones a `api.mapbox.com` para que el mapa siga mostrándose sin conexión.
- Direcciones: Geocoding de Mapbox (números de casa en Chile). Si no hay token o no hay resultado, Nominatim y Overpass siguen como respaldo. Caché y límite de uso en `/api/geocode`.

## Horarios y avisos de servicio

- Los horarios publicados en el GTFS (`Lun–Vie 06:00–21:00 · Sáb …`) se interpretan en hora de Chile (`src/lib/service-hours.ts`). El planificador envía al final las opciones fuera de horario y avisa cuándo parte el servicio; el detalle de línea y el paradero indican si la línea está en servicio.
- "Sal en X min" resta el tiempo de caminata hasta el paradero a la llegada estimada de la micro más cercana.
- "Paraderos cerca de mí" lista los paraderos a menos de 600 m con sus líneas y abre el panel de próximas micros.

## Monitoreo

`GET /api/health` responde 200 si la fuente de posiciones en vivo contesta y 503 si no (con caché de 15 s y límite de uso). Úsalo con cualquier monitor de uptime. Los eventos de uso (`trip_planned`, `trip_shared`, `arrival_alert_set`, `nearby_stops_opened`) se envían a Vercel Analytics.

## Backend con Supabase

Todo es opcional: sin las variables de Supabase la app sólo pierde estas funciones.

| Función | Cómo funciona |
| --- | --- |
| Historial | `pg_cron` llama cada 30 s a `POST /api/cron/ingest`, que guarda como máximo una posición por minuto por micro (con su distancia a lo largo del recorrido). El crudo se borra a las 48 h |
| Velocidades aprendidas | Cada noche se calcula la velocidad mediana por tramo de 250 m, hora y tipo de día; `/api/speeds` la sirve y mejora los tiempos del planificador y de los paraderos |
| Frecuencia observada | Micros por hora que cruzan la mitad de cada recorrido; se muestra en el detalle de línea. El GTFS no trae horarios por viaje, por eso no se mide puntualidad contra un horario |
| Avisos push | La campana de un paradero crea un aviso en el servidor; la ingesta lo evalúa y envía Web Push aunque la app esté cerrada. En iPhone requiere instalar la app (iOS 16.4+) |
| Reportes | Paradero, línea y dirección tienen un botón de reporte que guarda una fila en `reports` (máx. 10 por hora por dispositivo) |

Los dispositivos usan sesión anónima de Supabase: no hay cuentas ni datos personales. Lo único que se guarda del usuario es el endpoint de push, los avisos activos y el texto libre de los reportes.

### Puesta en marcha

1. Crea un proyecto en [supabase.com](https://supabase.com) y activa **Authentication > Sign In / Providers > Anonymous sign-ins**.
2. Aplica el esquema: `supabase link --project-ref <ref>` y `supabase db push` (activa `pg_cron` y `pg_net`, crea las tablas con RLS y programa el mantenimiento nocturno).
3. Copia `.env.example` a `.env` y completa las claves (Project settings > API) y las claves VAPID.
4. Despliega la app en una URL pública con las mismas variables.
5. Edita los dos valores de `supabase/cron.sql` (URL de la app y `CRON_SECRET`) y ejecútalo una vez en el SQL editor.
6. Comprueba `GET /api/health`: `history.ok` pasa a `true` cuando ya hay posiciones guardadas.

Para probar la ingesta en local: `curl -X POST -H "Authorization: Bearer $CRON_SECRET" localhost:3000/api/cron/ingest`.

Las revisiones de reportes se hacen desde el Table editor de Supabase (`reports`, columna `status`).
