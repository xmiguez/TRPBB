# TRPBB

Aplicación web para el transporte público del Gran Concepción: mapa con micros en vivo, buscador de líneas y patentes, y planificador de viajes con transbordos.

## Stack

- Next.js (App Router) + React 19 + TypeScript
- Tailwind CSS 4 + shadcn/ui (base-ui)
- Leaflet / react-leaflet (teselas CARTO)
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
| `NEXT_PUBLIC_CARTO_API_KEY` | Clave opcional para las teselas de CARTO |

## Estructura

- `src/app` — página principal, rutas de API (`/api/live`, `/api/live/all`, `/api/geocode`), manifest y errores
- `src/components/transit` — shell, planificador, mapa y paneles
- `src/components/transit/map` — capas, íconos y controles del mapa
- `src/lib` — lógica pura: planificador (`plan-trip`), predicción de micros (`predict-bus`), geocodificación, hooks de datos en vivo
- `src/data` — líneas, paraderos e índice del planificador generados desde GTFS
- `data/gtfs-concepcion` — GTFS original (fuente para `pnpm import:routes`)
- `scripts` — importador y optimizador de datos

## Datos en vivo

Las posiciones vienen de `phone.dtpr.transapp.cl`, una API no oficial. Cada posición llega con 20 a 60 s de retraso y cada ~30 s por micro, por eso `predict-bus.ts` proyecta el recorrido hacia adelante y la interfaz muestra la antigüedad del dato. Las rutas `/api/live*` responden con caché compartida de pocos segundos para no sobrecargar el origen.

## App instalable

`src/app/manifest.ts`, los íconos de `/pwa-icon/[size]` y `public/sw.js` permiten instalarla en el teléfono y abrir la interfaz sin conexión (recorridos y paraderos van en el bundle). Las posiciones en vivo siempre requieren red. Los avisos de llegada usan la API de Notificaciones y sólo funcionan con la app abierta.

## Mapa y búsqueda de direcciones

- Teselas: CARTO (Positron / Dark Matter).
- Direcciones: Nominatim y Overpass, con caché y límite de uso en `/api/geocode`.
