# TRPBB

Interfaz web minimalista para consultar líneas de microbuses del Gran Concepción: búsqueda, variantes, hitos y visualización de trazados.

## Stack

- Next.js App Router
- Tailwind CSS
- shadcn/ui
- TypeScript

## Desarrollo

```bash
npm install
npm run dev
```

Abre [http://localhost:3000](http://localhost:3000).

## Estructura

- `src/app` — layout y página principal
- `src/components/transit` — búsqueda, listado, detalle y mapa
- `src/lib/mock-routes.ts` — datos de prueba de líneas locales
- `src/components/ui` — primitivas shadcn/ui

## Mapa

`RouteMap` es un contenedor listo para Mapbox GL / Leaflet / react-map-gl. Usa `variant.path` (lat/lng) como fuente del trazado.
