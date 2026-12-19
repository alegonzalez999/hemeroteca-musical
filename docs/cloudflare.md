# Cloudflare: hosting, datos, fotos y login

Lleva unos 30 minutos y se hace una sola vez. Al final vas a tener:

- La app publicada en `https://hemeroteca-musical.<tu-subdominio>.workers.dev`, que se vuelve a publicar sola con cada push a `main`.
- Tus datos (JSON) y tus fotos en **R2**, sin el tope de 1 GB de GitHub Pages.
- El editor (**Cargar**) protegido con **login de Google**. Solo pueden guardar los emails que vos habilites.

## Cómo está armado

```
GitHub (código)  ──push──▶  Workers Builds  ──deploy──▶  Worker "hemeroteca-musical"
                                                          ├─ /             app estática (dist/)
                                                          ├─ /api/data/*   JSON desde R2 (lectura pública)
                                                          ├─ /media/*      fotos (caché en el borde) y clips de video (por rangos) desde R2
                                                          └─ /admin/*      🔒 Cloudflare Access (Google)
                                                               └─ /admin/api/save → valida y escribe en R2
R2 "hemeroteca-musical"
  ├─ data/*.json              el archivo vivo (lo edita el editor y el script de fotos)
  ├─ history/<col>/<fecha>    copia automática antes de cada guardado
  └─ media/...                fotos WebP + miniaturas (las sube el editor o `npm run media`)
```

**Por qué los datos van a R2 y no se commitean al repo:** al guardar desde el editor, el cambio se ve al instante, sin esperar un build de un minuto, y no hace falta darle a Cloudflare un token con permiso de escritura sobre tu GitHub. A cambio, el historial de los datos no queda en git. Para eso está `history/` en R2, y `npm run r2 -- pull-data` te baja una copia cuando quieras.

**Por qué un Worker y no Cloudflare Pages:** Cloudflare hoy recomienda Workers con *static assets* para proyectos nuevos. Pages sigue andando, pero las novedades salen primero en Workers. Para esta app la diferencia práctica es mínima.

## 1. Crear el bucket R2

1. Panel de Cloudflare → **R2 Object Storage**. La primera vez te pide activar R2 con una tarjeta, aunque el plan gratis alcanza de sobra.
2. **Create bucket** → nombre: `hemeroteca-musical` → ubicación automática.
3. No hace falta hacerlo público: las fotos las sirve el Worker.

## 2. Conectar el repo (Workers Builds)

1. **Workers & Pages** → **Create** → **Import a repository** → autorizá la app de Cloudflare en la cuenta de GitHub **alegonzalez999** y elegí `hemeroteca-musical`.
2. Configuración del build:
   - **Build command:** `npm run build:cf`
   - **Deploy command:** `npx wrangler deploy`
   - Rama de producción: `main`
3. Deploy. El nombre del Worker y el binding de R2 salen de `wrangler.jsonc`, así que no tenés que cargarlos a mano.

Al terminar te da la URL `https://hemeroteca-musical.<subdominio>.workers.dev`. Si R2 todavía está vacío, vas a ver el dataset de ejemplo con un aviso.

## 3. Login con Google (Cloudflare Access)

### 3a. Credenciales de Google (una vez)

1. Entrá a [Google Cloud Console](https://console.cloud.google.com/) → creá un proyecto, por ejemplo "hemeroteca-login".
2. **APIs y servicios → Pantalla de consentimiento de OAuth** → tipo *Externo* → completá el nombre y tu email. En "Usuarios de prueba" agregá tu Gmail.
3. **Credenciales → Crear credenciales → ID de cliente de OAuth** → tipo *Aplicación web*.
   - **Orígenes autorizados:** `https://<tu-equipo>.cloudflareaccess.com`
   - **URI de redireccionamiento:** `https://<tu-equipo>.cloudflareaccess.com/cdn-cgi/access/callback`
   - `<tu-equipo>` lo elegís en el paso siguiente. Si todavía no lo sabés, volvé a completar esto después.
4. Copiá el **Client ID** y el **Client secret**.

### 3b. Zero Trust

1. Panel de Cloudflare → **Zero Trust**. La primera vez te pide un *team name*, que define `<tu-equipo>.cloudflareaccess.com`, y elegir el plan **Free**, que cubre hasta 50 usuarios.
2. **Settings → Authentication → Login methods → Add new → Google** → pegá el Client ID y el Client secret → **Test**.
3. **Access → Applications → Add an application → Self-hosted**:
   - **Application domain:** `hemeroteca-musical.<subdominio>.workers.dev` con **path** `admin`. Esto protege `/admin` y todo lo que cuelga de ahí; el resto del sitio queda público.
   - **Identity providers:** solo Google. Activá "Instant auth" para que vaya directo a Google.
   - **Policy:** nombre "Editores", acción **Allow**, regla **Emails** → tu Gmail y los demás que quieras habilitar.
4. Guardá y copiá el **Application Audience (AUD) Tag** desde la pestaña *Overview* de la aplicación.

### 3c. Secrets del Worker

En **Workers & Pages → hemeroteca-musical → Settings → Variables and Secrets**, agregá tres variables, **todas de tipo Secret**. Como Secret no se pierden al redeployar y no quedan en el repo, que es público:

| Nombre | Valor |
|---|---|
| `ACCESS_TEAM_DOMAIN` | `<tu-equipo>.cloudflareaccess.com` |
| `ACCESS_AUD` | el AUD Tag del paso anterior |
| `ALLOWED_EDITORS` | tu Gmail; si son varios, separados por coma |

**¿Por qué la lista de emails está dos veces, en Access y en el Worker?** Access frena a cualquiera que no esté habilitado antes de que llegue al Worker. Además, el Worker verifica la firma del token de Access y vuelve a mirar el email. Si algún día se desarma la app de Access, el editor queda cerrado en vez de abierto. Para sumar a alguien, agregalo en los dos lugares.

Probá: entrá a la URL → **Cargar** → **Ingresar con Google** → arriba tiene que decir "Editando como …".

## 4. Credenciales para el script de fotos

1. **R2 → Manage R2 API Tokens → Create API token** → permiso **Object Read & Write**, limitado al bucket `hemeroteca-musical`.
2. Copiá `.env.example` a `.env` en tu máquina, que no se sube porque está en `.gitignore`, y completá `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID` y `R2_SECRET_ACCESS_KEY`. El Account ID aparece en la página de R2.

## 5. Cargar datos

**Desde cero:** usá **Cargar** en la web. El primer guardado crea los cinco JSON en R2.

**Si ya tenés JSON armados** en `public/data/private/`:

```bash
npm run r2 -- push-data          # valida y sube los 5 archivos (no pisa datos existentes sin --force)
npm run r2 -- pull-data backup/  # baja una copia de lo que hay en R2
```

**Editar un recital o disco que ya cargaste:** con la sesión iniciada, en la ficha del recital (o del disco) aparece el botón **✎ Editar**. También podés ir a **Cargar** y elegirlo en el desplegable de arriba. Si no ves el botón, entrá una vez a **Cargar → Ingresar con Google**: la sesión dura lo que tenga configurado Access (24 h por defecto).

**Fotos desde la web:** en el formulario del recital está la sección **Fotos** (varias a la vez) y la imagen de la **Entrada**; en el de discos, **Portada** y **Contratapa**. Se comprimen en el navegador al elegirlas (WebP de 1600 px + miniatura de 480 px, sin GPS ni metadatos; en Safari salen en JPEG porque no sabe generar WebP) y se suben recién al tocar **Guardar**. Al quitar una foto ya guardada solo se saca del registro: el archivo queda en R2.

**Videos:** en el formulario del recital está la sección **Videos**, con dos caminos:
- **+ Subir clip:** clips cortos del celu (MP4, MOV del iPhone o WebM) de hasta **95 MB**, que es aproximadamente 1 minuto en 1080p o 2 minutos en 720p. No se recomprimen: se suben tal cual al tocar **Guardar**, con el porcentaje de avance. El navegador saca un cuadro a ~1 s para usarlo de tapa; con **🎞 Elegir tapa** recorrés el video con una barra (o de a un cuadro con las flechas) y elegís otro. También sirve para clips ya guardados.
- **+ Link de YouTube:** pegás el link (sirven `youtu.be/…`, `youtube.com/watch?v=…`, shorts y lives, con o sin `?t=` para que arranque en un segundo puntual). Para temas o shows enteros, subilos a YouTube como **no listados**: no aparecen en búsquedas ni en tu canal, pero se ven con el link.

En la ficha, los videos están en la mesa de **Fotos y videos** como una polaroid más, con su tapa y un ▶. Al hacer click se abre la polaroid grande y se reproduce ahí. Mientras están en la mesa no se descarga nada del video. Los de YouTube se cargan desde `youtube-nocookie.com` recién al abrirlos.

**Imagen de la postal:** al final del formulario elegís qué imagen se ve en el listado de recitales: una foto, un video o la entrada. Si dejás **Automática**, usa la primera foto, después el primer video y, si no hay ninguno, la imagen de la entrada.

**Cargas grandes** (un festival con 200 fotos, el librillo de un disco, la foto del venue vacío) siguen yendo más rápido con el script, que comprime en tu máquina (necesitás Node 22.18 o superior):

```bash
npm install
npm run media -- evt-2018-03-festival-ejemplo  media-raw/2018-festival/   # fotos del show
npm run media -- evt-2018-03-festival-ejemplo:ticket  pulsera.jpg         # entrada
npm run media -- cd-spoon-hot-thoughts:front  tapa.jpg                    # portada (también :back y :booklet)
npm run media -- ven-niceto  niceto-vacio.jpg                             # venue vacío
```

Para saber el id, abrí el recital o el disco en la web y miralo en la URL (`#/recitales/<id>`).

Qué hace el script:
- Pasa cada foto a WebP de hasta 1600 px y le arma una miniatura de 480 px. Una foto de celular de 4 a 8 MB queda en unos 300 KB más 30 KB.
- Borra todos los metadatos, **GPS incluido**, y solo guarda la fecha de la toma.
- No duplica nada si lo corrés dos veces con las mismas fotos.
- `--dry-run` muestra qué haría sin subir nada. `--local` trabaja sin internet en `public/` y después subís todo con `npm run r2 -- push-media` y `push-data`.
- Las fotos HEIC del iPhone no se pueden leer directo: exportalas como JPG, o configurá la cámara en "Más compatible".

## 6. Desarrollo local con el Worker

```bash
cp .dev.vars.example .dev.vars   # simula la sesión de Access con DEV_EDITOR_EMAIL
npm run dev:cf                   # http://localhost:8787, con R2 simulado en .wrangler/
```

`npm run dev`, el de Vite, sigue andando igual que antes para trabajar en las vistas.

## 7. Apagar GitHub Pages

Cuando la versión de Cloudflare ande, en GitHub → Settings → Pages → Source: **None**. Si no querés volver a publicar la demo ahí, borrá `.github/workflows/pages.yml`.

## Costos (plan gratis, diciembre de 2026; confirmalo en la página de precios de Cloudflare)

- **Workers:** 100.000 pedidos por día. Los archivos estáticos no cuentan.
- **R2:** 10 GB de almacenamiento por mes y descarga sin cargo. Pasados los 10 GB, cuesta centavos de dólar por GB al mes.
- **Access:** gratis hasta 50 usuarios.

Con unas 10.000 fotos procesadas (unos 3,3 GB), seguís dentro del plan gratis.

## Trade-offs y límites

- **Guardado en varias colecciones:** no es atómico. Si un disco nuevo también crea un artista, se escriben dos archivos. Primero va el artista, así que si algo fallara a mitad de camino quedaría un artista sin usar, nunca un disco roto. Cada archivo se escribe con control de concurrencia (etag): si otra pestaña o el script guardaron en el medio, te pide recargar en vez de pisar.
- **Fotos desde la web:** el navegador comprime de a una foto por vez (en un celular, ~0,3–1 s por foto y unos 50 MB de RAM mientras dura). El Worker (`/admin/api/upload`) solo acepta WebP/JPEG con firma válida, de hasta 4 MB, en rutas `media/<colección>/<id>/<hash>.webp|jpg`. Si subís fotos y no llegás a guardar, quedan archivos sueltos en R2 que no rompen nada.
- **Videos subidos (clips):** el plan gratis corta cualquier request de más de 100 MB, así que el tope es 95 MB por clip y el navegador avisa antes de subir. El Worker no lee el video en memoria: lo pasa directo a R2 y después revisa los primeros bytes (borra el archivo si no es MP4/MOV/WebM). Se sirven por rangos (`Range` → `206`), que es lo que necesitan Safari y el botón de adelantar, sin caché del borde. **Espacio:** 10 GB gratis son unos 100 clips de 90 MB. Si un video es largo, conviene YouTube.
- **Formato del iPhone:** si la cámara graba en "Alta eficiencia" (HEVC), Safari y Chrome en Mac/Windows/Android lo reproducen pero Firefox puede que no, y el clip queda sin tapa si el navegador no puede leerlo. "Más compatible" (H.264) anda en todos lados.
- **YouTube:** la miniatura de la tapa se pide a `i.ytimg.com` (sin referrer). El reproductor recién se crea al abrir la polaroid: cada uno carga ~1 MB de JS de YouTube.
- **Tapas elegidas a mano:** cada tapa se guarda con el hash de la imagen, así que cambiarla crea un archivo nuevo de ~50 KB en R2 (la anterior queda suelta, sin romper nada).
