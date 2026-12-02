# Nunito (fuente local del build)

Sustituye a `next/font/google` para que la compilación no descargue fuentes (los builds de Railway fallaban de forma
intermitente al bajar Nunito de Google Fonts). La apariencia es la misma: misma fuente, misma versión, mismos pesos.

- **Fuente:** Nunito, Version 3.602 — © 2014 The Nunito Project Authors (https://github.com/googlefonts/nunito).
- **Licencia:** SIL Open Font License 1.1 (`OFL.txt`, copiada sin cambios). Permite usarla, empaquetarla y
  redistribuirla con el software; no se renombró ni se modificó la fuente.
- **Procedencia:** repositorio oficial de Google Fonts `google/fonts`, `ofl/nunito/Nunito[wght].ttf`, commit
  `8b0a1d0f5983c89bc2b93f1b5fb55f9e252744b5` (TTF variable, eje `wght` 200–1000, 276 932 bytes,
  SHA-256 `bb55a5ca5c2042335b3991af27c4d0705d0ef41cac6164ac737fd8f2a1e85207`).
- **Conversión:** `Nunito-Variable.woff2` = el mismo TTF recomprimido a WOFF2 sin pérdidas con fontTools 4.60.1 +
  brotli 1.1.0 (`TTFont(..., recalcTimestamp=False, recalcBBoxes=False)`, `flavor="woff2"`): mismas 21 tablas, mismos
  glifos, métricas, kerning y variaciones. 100 924 bytes, SHA-256
  `fd0bff4bcc6e73295ec4f03d6ebcaecabff6292de6e04b31154e2d6fddab6b80`.
- **Equivalencia comprobada (2026-12-02):** contra los archivos que sirve Google Fonts para
  `Nunito:wght@300;400;500;600;700;800;900` (lo que pedía `next/font/google`): 5 subsets (latin, latin-ext, cyrillic,
  cyrillic-ext, vietnamese), un mismo archivo variable por subset para los 7 pesos, versión 3.602; 6 503
  comparaciones carácter × peso de contorno y ancho → 0 diferencias, ningún carácter ausente.
- **Uso:** `src/app/layout.tsx` (`next/font/local`, variable `--font-nunito`, caras 300–900 como antes).
