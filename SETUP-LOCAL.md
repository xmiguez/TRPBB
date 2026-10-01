# Continuar en tu desktop

## 1. Descomprimir

```bash
unzip concepion-transit-source.zip -d concepion-transit
cd concepion-transit
```

o con el tar:

```bash
mkdir concepion-transit && tar -xzf concepion-transit-source.tar.gz -C concepion-transit
cd concepion-transit
```

## 2. Instalar y correr

Requisitos: Node.js 20+ y npm.

```bash
npm install
npm run dev
```

Abre http://localhost:3000

## 3. Scripts útiles

```bash
npm run build   # build de producción
npm run start   # servir build
npm run lint    # ESLint
```

## Archivos principales

| Ruta | Rol |
|------|-----|
| `src/app/page.tsx` | Página principal |
| `src/app/layout.tsx` | Layout + fuentes |
| `src/components/transit/` | UI de búsqueda, listado, detalle y mapa |
| `src/lib/mock-routes.ts` | Datos de prueba (líneas de Concepción) |
| `src/components/ui/` | Primitivas shadcn/ui |

Para conectar Mapbox/Leaflet, reemplaza el placeholder en `src/components/transit/route-map.tsx` usando `variant.path`.
