import { defineConfig } from 'vite';

// base relativa: el build funciona igual en GitHub Pages (/<repo>/), en un
// subdirectorio de cualquier servidor o abriendo `vite preview` en local.
// El ruteo es por hash (#/...), así que no hace falta configurar fallbacks 404.
export default defineConfig({
  base: './',
  build: {
    target: 'es2022',
    assetsInlineLimit: 0,
  },
});
