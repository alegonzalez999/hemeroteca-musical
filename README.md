# Hemeroteca musical · v1.1

Archivo personal de recitales, festivales, venues, CDs y To-Do, con fichas cruzadas por artista.
Es una web estática (Vite + TypeScript, sin framework) que corre en local o en cualquier hosting estático.

**Desde v1.1 se publica en Cloudflare:** un Worker sirve la app, los datos y las fotos viven en R2, y la sección **Cargar** permite agregar o editar recitales y discos con login de Google (Cloudflare Access). La guía paso a paso está en [`docs/cloudflare.md`](docs/cloudflare.md).

## Por qué Vite + TypeScript vanilla (sin React)

- **Menos cosas que mantener.** Solo hay 3 dependencias de desarrollo (`vite`, `typescript`, `vitest`) y **ninguna de runtime**. No hay que seguir actualizaciones de un framework ni de su ecosistema.
- **El dominio pide pocos componentes y mucho cálculo.** Lo difícil está en el motor de cruces (TS puro, testeable) y en la mesa de fotos (pointer events directos sobre el DOM). Un virtual DOM no suma nada en ninguno de los dos casos.
- **Con tipado estricto alcanza.** `src/data/schema.ts` define el modelo y `tsc` frena los errores. El helper `h()` de `src/dom.ts` arma el DOM sin `innerHTML`, así que una nota o un epígrafe nunca inyectan HTML.
- **Si más adelante hace falta**, las vistas son funciones `(ctx) => HTMLElement` y se pueden migrar a Preact o Lit de a una.

## Correr en local

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # tests del motor de cruces y de la integridad de datos
npm run build      # build en dist/ (con tus datos privados si existen)
npm run preview    # sirve dist/
npm run dev:cf     # app + Worker + R2 simulado (editor incluido), ver docs/cloudflare.md
npm run media -- <id> <fotos>   # comprime y sube fotos a R2
```

Requiere Node 22.18 o superior (los scripts importan el validador en TypeScript directamente).

## Estructura

```
hemeroteca-musical/
├─ index.html
├─ public/
│  ├─ data/
│  │  ├─ sample/            ← dataset de ejemplo (versionado)
│  │  │  ├─ artists.json  venues.json  events.json  cds.json  todo.json
│  │  └─ private/           ← TUS datos reales (en .gitignore)
│  └─ media/
│     └─ private/           ← tus fotos, entradas y carátulas (en .gitignore)
├─ src/
│  ├─ main.ts               ← arranque + router por hash
│  ├─ dom.ts  media.ts  router.ts  util.ts
│  ├─ data/
│  │  ├─ schema.ts          ← modelo relacional tipado
│  │  ├─ load.ts            ← carga private → sample (fetch en runtime)
│  │  └─ validate.ts        ← integridad referencial
│  ├─ engine/
│  │  ├─ crossref.ts        ← motor de cruces
│  │  └─ crossref.test.ts
│  ├─ components/
│  │  ├─ photoTable.ts      ← mesa de fotos arrastrable
│  │  └─ modal.ts
│  ├─ views/                ← recitales, mesa, venues, cds, todo, artista
│  └─ styles/main.css
├─ worker/                 ← Worker de Cloudflare: API de datos, fotos y editor (Access)
├─ wrangler.jsonc          ← config del Worker y del bucket R2
├─ scripts/
│  ├─ guard-public.mjs     ← quita lo privado del build público y falla si algo se filtra
│  ├─ media.mjs            ← comprime fotos (WebP + miniatura, sin GPS) y las sube a R2
│  └─ r2.mjs               ← sube/baja el dataset entre tu máquina y R2
├─ docs/cloudflare.md      ← guía de configuración (R2, Access con Google, secrets)
└─ .github/workflows/      ← ci.yml (tests) y pages.yml (demo en GitHub Pages, manual)
```

## Modelo de datos

Hay seis colecciones y cada registro tiene un `id` único y estable con prefijo (`art-`, `ven-`, `evt-`, `cd-`, `todo-`, `want-`; las fotos usan `ph-` y los videos `vid-`). Las relaciones se arman siempre por id:

| Colección | Relaciones |
|---|---|
| `artists` | — |
| `venues` | — |
| `events` | `venueId`, `lineup[].artistId` (con `status`: `visto` / `no-visto` / `ignorado`); opcional `videos[]` (clips en R2 o links de YouTube) y `cover` (id de la foto o video de la postal, o `"entrada"`) |
| `cds` | `artistId` |
| `todo` | `artistId`, opcional `fulfilledByEventId` |
| `wishlist` | `artistId`, opcional `cdId`. CDs a buscar: pasan a "ya lo tenés" solos cuando entra a `cds` uno del mismo artista y título. Si el archivo no existe cuenta como `[]`. |

**Lo derivado no se carga a mano.** `engine/crossref.ts` calcula al iniciar:

- **Shows por artista:** slots del line-up con `status: "visto"`.
- **Near-misses:** slots `no-visto` o `ignorado` en eventos a los que fuiste.
- **Descubrimientos tardíos:** near-misses seguidos de un CD (`acquiredAt` posterior) o de un show visto después.
- **To-Do:** queda **cumplido** con un vínculo manual o, si no lo hay, con el primer show visto desde `addedAt`. Si la banda figura como `separado`, queda **improbable**.
- **Pila por venue** y **línea de tiempo personal** por artista.

El dataset de ejemplo muestra la cadena completa con Spoon: lo **ignoré en el festival de 2018** (se superponía), **compré el CD en 2019** y **lo vi en Niceto en 2022**, y con eso el To-Do pasó a cumplido solo. Khruangbin queda como near-miss sin consecuencias, y Radiohead como To-Do pendiente.

Si cargás un dato con una referencia rota, un id duplicado o una fecha mal escrita, aparece un aviso arriba de la app y se registra en la consola.

## Cargar tus datos

1. Copiá `public/data/sample/` a `public/data/private/` y editá los JSON. **Tienen que existir los archivos de las colecciones** (si no usás alguno, dejalo como `[]`; `wishlist.json` es opcional). Si falta alguno, la app vuelve al dataset de ejemplo.
2. Poné las imágenes en `public/media/private/…` y referencialas con rutas relativas:
   ```json
   { "id": "ph-2018-fest-01", "src": "media/private/2018/festival/01.webp", "thumb": "media/private/2018/festival/01-thumb.webp", "caption": "Fila de ingreso" }
   ```
3. Entradas: `ticket.image` con la foto del ticket, la pulsera o la captura del QR.
4. Fechas siempre en formato `YYYY-MM-DD`.
5. Corré `npm test`: valida también el dataset de ejemplo. Para validar el tuyo, mirá el aviso en la app.

**Imágenes (rendimiento):** usá WebP o AVIF, con originales de hasta ~2000 px y miniaturas (`thumb`) de hasta ~600 px. La mesa y las grillas cargan la miniatura con `loading="lazy"` y el original recién se pide en el modal. Guardá los RAW y HEIC en `media-raw/`, que está ignorada.

## Privacidad: cómo no publicar material privado

- `public/data/private/`, `public/media/private/` y `media-raw/` están en **`.gitignore`**: nunca llegan al repo.
- Los datos se cargan con `fetch` en tiempo de ejecución, **no** se importan en el bundle. Si la carpeta privada no está en el servidor, esos datos no existen para la app.
- Ojo: **Vite copia todo `public/` a `dist/`**. Por eso:
  - `npm run build` deja tus datos privados dentro de `dist/`. Sirve para uso local o para un hosting con control de acceso. **No lo subas a un hosting público.**
  - `npm run build:public` (con `VITE_DATA_SOURCE=sample`) borra las carpetas privadas de `dist/` y **falla** si queda alguna ruta con "private".
- **GitHub Pages:** el workflow `.github/workflows/pages.yml` publica **solo la demo**, se corre a mano y nunca en cada push. En un repo privado, Pages requiere un plan pago, y **el sitio publicado igual es público** (salvo Pages privadas de Enterprise Cloud). No es un lugar para tus fotos ni tus entradas.
- `index.html` lleva `noindex, nofollow`, pero eso no es control de acceso.
- **Opciones para tus datos reales:**
  1. Local: `npm run dev` o `npm run preview`.
  2. Un hosting estático con login, como Cloudflare Pages + Cloudflare Access o Netlify con contraseña, subiendo `dist/` desde tu máquina.
  3. Un NAS o servidor casero detrás de VPN (Tailscale).
- Para el backup de `private/`, usá un repo privado **aparte** o un disco externo, separado del código.

## Mesa de fotos: decisiones de interacción

- **Pointer Events + `setPointerCapture`:** el mismo código sirve para mouse, touch y lápiz. Cada foto tiene `touch-action: none`, así que el fondo sigue scrolleando en el celular.
- **Drag vs click:** el arrastre recién arranca después de 5 px con mouse o 10 px con el dedo. Si soltás antes, se abre el modal con el epígrafe y las notas.
- **Rendimiento:** mientras arrastrás, solo cambia `transform` dentro de `requestAnimationFrame`. Al soltar se guarda la posición como fracción de la mesa (left/top en %), con un solo reflow por gesto, y así sobrevive a cambios de tamaño de pantalla.
- **z-index:** tocar una foto la trae al frente. Las posiciones, la rotación y el orden se guardan en `localStorage` por mesa. Los botones Mezclar, Desplegar y Restablecer reacomodan todo.
- **Teclado:** Tab para recorrer, Enter para ampliar, flechas para mover (Shift para saltos más largos).

## Pendientes

### v1.1
- **Mapa de calor real:** MapLibre GL o Leaflet con tiles y un plugin de heatmap. `heatPoints()` en `views/venues.ts` ya devuelve `[lat, lng, peso]`. Agregar clustering por ciudad.
- **Script de compresión de imágenes** (`scripts/media.mjs` con `sharp`): pasar de `media-raw/` a WebP/AVIF con original y miniatura, y quitar los EXIF (sobre todo el GPS).
- Validación del dataset privado por CLI (`npm run validate`) y un JSON Schema para autocompletar en el editor.
- Editor mínimo en el navegador para cargar eventos y exportar el JSON.
- Carátulas cuadradas en los placeholders y lazy-loading de la mesa por viewport con cientos de fotos.

### v2.0
- **Venues en 3D:** modelos glTF/GLB optimizados (Draco/meshopt, < 2 MB) con `<model-viewer>` o three.js, cargados bajo demanda.
- Línea de tiempo global con zoom (años → meses), y estadísticas por año, venue y etapa.
- Import de setlists (setlist.fm) y de colección (Discogs) mediante archivos exportados, sin credenciales en el cliente.
- PWA offline con service worker y caché de miniaturas.
