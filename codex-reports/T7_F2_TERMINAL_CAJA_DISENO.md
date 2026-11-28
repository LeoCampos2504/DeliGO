# T7-F2 — Caja en el modo Terminal de DeliGO Operaciones (PROPUESTA DE DISEÑO, pendiente de aprobación)

Segunda funcionalidad de T7 (operador, 2026-11-28). Rama: `codex/terminal-caja` (desde `e5955bad`, que lleva los
documentos de cierre de T7-F1). **Estado: sólo análisis y diseño — no hay código.** Riesgo **alto** (identidad del
responsable de operaciones de dinero, sesiones, permisos).

## 1. Lo que ya existe (y se reutiliza tal cual)

| Pieza | Hoy | Uso en T7-F2 |
|---|---|---|
| `TerminalOperativa` (`terminales_salon`) | dispositivo compartido; `areas`/`scopes` JSON (salon, pyr); emparejamiento QR/código de 2 min; sesión opaca propia (`deligo_operaciones_terminal`, 90 días, sólo hash en DB); permisos releídos en cada request; revocación remota | se agrega el área **`caja`** y el perfil **«Caja»**; la columna es texto JSON → **sin migración** para el área |
| `CuentaOperativa` + login operativo | cuenta personal (email + contraseña, o Google) → `deligo_operativo_session` (12 h) | **es la identidad del cajero** en la terminal |
| Caja operativa personal (`/operaciones/mi-panel/[slug]/caja`) | `resolveOperativoAreaForSlug(…, "caja")` en todas las rutas `/api/operativo/caja/**`; motor único de ventas, turnos, devoluciones, egresos, retiros, recepciones, idempotencia, auditoría | **las mismas rutas y servicios**: la terminal no agrega ninguna API de dinero ni de stock |
| `VenderView` | un solo componente para dueño y cajero; ya tiene diseño de dos columnas desde `lg` (catálogo + carrito de 440 px) | se reutiliza; la página de terminal lo muestra a ancho completo |
| Intentos pendientes | `sessionStorage` por `operativo:<empleado>:<negocio>` (cobros y retiros) | un cambio de cajero nunca mezcla intentos: cada empleado recupera los suyos |
| Turnos | una caja física = un turno abierto; cierre ciego; recuperación del dueño (F10-B2.2-G) | sin cambios: la terminal nunca abre, cierra ni transfiere turnos por su cuenta |

## 2. Cómo funciona

### Dueño
1. Panel → Configuración → Terminales operativas → **Crear terminal** → perfil **«Caja (punto de venta)»** y nombre
   (p. ej. «Caja principal»). Sólo para negocios genéricos (mismo requisito que la Caja personal); **no exige Salón**.
2. Activa la PC con el mecanismo existente (QR o código de 16 caracteres en `/operaciones/activar`). La PC queda
   activada hasta 90 días sin que el dueño vuelva a iniciar sesión.
3. Ve el estado y el último uso, edita nombre y áreas (una terminal puede combinar Caja con Pedidos y reseñas), y
   **revoca** en cualquier momento: la terminal y las sesiones de cajero abiertas en ella dejan de funcionar en el
   acto (ver 3.2).

### Empleado (cajero)
1. En la PC activada abre **Caja**: si no hay cajero identificado, ve «Identificar cajero» con el nombre del negocio y
   de la terminal.
2. Ingresa con **su** cuenta operativa. Sólo entra un empleado activo de ESTE negocio con área Caja (la misma regla
   de siempre).
3. Trabaja en la vista de escritorio: catálogo y búsqueda a la izquierda, carrito siempre visible a la derecha,
   total y **Cobrar** destacados; arriba, el cajero activo, la terminal, la caja y el estado del turno; accesos a
   Turno, Ventas anteriores (devoluciones y cambios), Salidas (egresos), Recepciones, Etiquetas y Productos, según
   **sus** permisos de siempre. Retiros personales aparece sólo si tiene el permiso.
4. **Lector USB**: los lectores que escriben como teclado (código + Enter) agregan el producto al carrito, con la
   misma resolución que el escáner de cámara (`resolveScannedBarcode`: variantes, códigos repetidos, avisos de stock).
5. **Cambiar cajero** (siempre visible) o **bloqueo por inactividad**: se cierra la sesión del cajero (logout
   operativo existente) y vuelve «Identificar cajero». Antes avisa si quedó un cobro o retiro sin confirmar (queda
   guardado para ese mismo empleado) y si tiene un turno abierto (no se cierra solo: el cajero lo cierra desde Turno,
   o el próximo usa otra caja libre, o el dueño lo resuelve con la recuperación existente).

## 3. Autorización (estrategia)

### 3.1 Principio
La terminal autoriza **el dispositivo**; el cajero autoriza **cada operación**. Toda operación de dinero, stock o
auditoría sigue pasando por `resolveOperativoAreaForSlug(…, "caja")` con la sesión **personal** del empleado: mismo
actor `EMPLEADO`, mismos permisos individuales, mismo cierre ciego, misma idempotencia, misma autoridad de stock. Una
terminal sin cajero identificado no puede llamar a ninguna ruta de Caja (401). Nunca se lee la cookie del dueño.

### 3.2 Sesión de cajero ligada a la terminal (RECOMENDADO — una migración aditiva)
- `sesiones.terminalOperativaId` (TEXT NULL, FK a `terminales_salon` ON DELETE CASCADE).
- `POST /api/operativo/login` acepta `modoTerminal: true` **sólo** si el mismo request trae una sesión de terminal
  válida, activa, del área Caja. El negocio sale de la terminal; el empleado tiene que pertenecer a ese negocio con
  área Caja. Así la sesión creada:
  - queda vinculada a esa terminal (columna nueva);
  - dura menos (p. ej. 10 h, decisión D5) y su cookie es de sesión del navegador (se borra al cerrar el navegador);
  - no registra notificaciones push del empleado en la PC compartida.
- `resolveOperativoAreaForSlug`: **única** verificación adicional, sólo para sesiones con `terminalOperativaId`: la
  terminal sigue activa, no revocada, con área Caja y del MISMO negocio del slug. Las sesiones del celular no
  cambian en nada.
- Efecto: revocar la terminal corta al instante las sesiones de cajero abiertas en ella. Una sesión de terminal no
  sirve en otro negocio ni en otras áreas (mozo, salón).

*Alternativa sin migración (no recomendada):* el cajero usa la sesión personal común. Funciona, pero revocar la
terminal no cierra las sesiones de cajero abiertas en esa PC (duran 12 h) y la cookie sobrevive al cierre del
navegador.

### 3.3 Permisos de la terminal
- Perfil «Caja» = `areas: ["caja"]`, `scopes: ["caja.ver"]` («esta PC puede alojar cajeros»). Lo que cada cajero
  puede hacer lo deciden SUS permisos individuales (no hay una segunda autoridad de permisos).
- `hasTerminalArea("caja")` exige, en cada request, que el negocio siga siendo genérico, igual que el área `salon`
  exige `salonActivo`. Crear y activar una terminal con área Caja en un negocio no genérico se rechaza.

## 4. Defecto en Production: `/api/operativo/mozos/unirse` exige `salonActivo`

- **Hoy:** todas las invitaciones son `rol: "mozo"`; el área real del empleado es `areaOperativa`. El canje exige
  `salonActivo: true` para cualquier empleado, así que un negocio genérico sin Salón **no puede vincular a nadie**
  (tampoco cajeros para el celular). La creación de invitaciones del dueño no tiene ese requisito.
- **Relación con T7-F2:** dependencia directa. Sin esta corrección no hay cajeros con cuenta, ni en el celular ni en
  la terminal.
- **Corrección exacta propuesta:** en la misma transacción, leer el área efectiva del empleado objetivo de la
  invitación y exigir `areaOperativaDisponibleEnNegocio(areaEfectiva, negocio)`, la regla única ya existente:
  - Mozo, Salón, Salón personal y «sin asignar» siguen exigiendo `salonActivo`;
  - PyR no la exige (mismo criterio que la terminal);
  - Caja exige rubro genérico.

  Se mantienen `aprobado`, `suspendido`, `empleadosActivos`, el canje atómico del código, `rol: "mozo"` y el resto de
  las validaciones. Nada más se toca.

## 5. Interfaz de escritorio

- Página nueva `/operaciones/caja` (modo terminal) que reutiliza el contenido de la Caja personal. Ese contenido se
  extrae, **sin cambiar su comportamiento**, a un componente común (`CajaOperativaEspacio`) con dos marcos: personal
  (igual que hoy) y terminal (ancho completo).
- La vista de terminal tiene encabezado fijo (negocio · terminal · cajero · caja/turno · Cambiar cajero) y `VenderView`
  ocupando el espacio principal con el carrito siempre visible (el diseño `lg` existente, sin el límite `max-w-5xl`).
  Las secciones secundarias se muestran como pestañas o accesos rápidos, no apiladas como en el celular.
- Lector USB: al presionar Enter en el buscador, si el texto es un código de barras exacto se agrega el producto y se
  limpia el campo. El mismo comportamiento llega al celular y no cambia nada si nadie presiona Enter.
- Claro, oscuro y adaptable. La pantalla de terminal en un celular cae al diseño móvil existente.
- Inicio de la terminal (`/operaciones/terminal`): suma la tarjeta «Abrir Caja».

## 6. Migraciones

| Cambio | Migración |
|---|---|
| Área / perfil / scope `caja` en terminales | **no** (JSON) |
| Sesión de cajero ligada a la terminal (D1) | **sí, una aditiva**: `sesiones.terminalOperativaId` NULL + FK + índice. Sin datos nuevos ni backfill |
| Vincular la terminal a una caja física (D4) | sí si se aprueba ahora (`terminales_salon.cajaFisicaId` NULL); recomendado diferirlo |
| PIN de cambio rápido (D2) | sí (hash de PIN + intentos); recomendado diferirlo |

## 7. Archivos afectados (estimado)

- **Terminal:** `src/lib/operaciones-terminal-permissions.ts` (área, perfil y scope caja), `operaciones-terminal-access.ts`
  (gate de rubro para caja), `operaciones-terminal-auth.ts` (contexto con rubro);
  `src/app/api/negocio/terminales-operativas/route.ts` y `[id]/route.ts` (crear/editar con gate de rubro);
  `src/app/api/operaciones/terminal/activar/route.ts` (gate al activar);
  `src/components/business/terminales-operativas-section.tsx` (perfil «Caja»); `src/app/operaciones/terminal/page.tsx`
  (tarjeta Caja).
- **Sesión del cajero:** `prisma/schema.prisma` + migración (D1), `src/lib/auth.ts` (opción TTL / terminal en
  `createOperationalSession`), `src/app/api/operativo/login/route.ts` (`modoTerminal`),
  `src/lib/operativo-mozo.ts` (`resolveOperativoAreaForSlug`: chequeo de la terminal).
- **Interfaz:** `src/app/operaciones/caja/page.tsx` (nueva), extracción de `CajaOperativaEspacio` desde
  `src/app/operaciones/mi-panel/[slug]/caja/page.tsx`, `src/components/business/caja-tab.tsx` (Enter de código de barras
  en `VenderView`).
- **Defecto unirse:** `src/app/api/operativo/mozos/unirse/route.ts` (+ su `route.test.ts`).
- **Pruebas y CI:** suites nuevas (abajo) + `.github/workflows/f10-b2-2-e-testing.yml`. Contratos que fijan
  `salon|pyr` (`f10-b1-cashier`, `f10-b1-static-contract`): se actualizan a propósito con el área nueva, sin quitar
  ninguna aserción.
- **Sin cambios:** motor de ventas, turnos, egresos, devoluciones, cambios, retiros, recepciones, stock, dinero y rutas
  del dueño.

## 8. Riesgos y mitigaciones

| Riesgo | Mitigación |
|---|---|
| Un empleado opera con la sesión de otro en la PC compartida | sesión ligada a la terminal, cookie de sesión del navegador, bloqueo por inactividad, «Cambiar cajero» siempre visible, nombre del cajero siempre en pantalla |
| Google deja la cuenta abierta en el navegador compartido | en modo terminal sólo contraseña (D2) |
| Tocar el resolver compartido de sesiones operativas | una sola verificación nueva, sólo para sesiones con `terminalOperativaId`; pruebas de que el celular no cambia |
| Turno abierto de un cajero al cambiar de persona | nunca se cierra ni transfiere solo; aviso claro; reglas y recuperación existentes |
| Cobro o retiro incierto al cambiar de cajero | queda guardado para ese empleado y sólo él lo resuelve |
| Notificaciones del empleado en la PC compartida | el modo terminal no registra push personal |
| Corrección de `unirse` | regla única existente; pruebas de que Mozo/Salón siguen exigiendo Salón |
| Revocar la terminal con una venta en curso | el servidor rechaza (401) y no queda nada a medias; el intento incierto queda guardado y se resuelve con otra sesión del mismo empleado |

## 9. Pruebas

- **Integración (PostgreSQL efímero, rutas reales):**
  - crear y activar una terminal Caja en un negocio genérico sin Salón; rechazo en rubros no genéricos y si el rubro
    cambia después;
  - login en modo terminal sólo con una terminal Caja válida y para un empleado de ESE negocio con área Caja;
  - TTL y cookie de la sesión de terminal; revocar la terminal corta la sesión del cajero en todas las rutas
    `/api/operativo/caja/**`, mientras la sesión del celular del mismo empleado sigue funcionando;
  - una sesión de terminal no sirve en otro negocio ni en otras áreas;
  - una venta, un egreso y un retiro desde la terminal quedan con actor EMPLEADO, auditoría e idempotencia iguales a
    las del celular;
  - `unirse`: un cajero se vincula en un negocio genérico sin Salón, y un mozo sigue rechazado sin Salón.
- **Contratos estáticos:**
  - la terminal no agrega escritores de dinero ni de stock;
  - ninguna ruta nueva lee `deligo_session`;
  - la página de terminal usa solo `/api/operativo/caja/**`;
  - el resolver sólo agrega la verificación de terminal.
- **Interfaz (happy-dom):**
  - identificación del cajero;
  - cambio de cajero con un cobro o retiro pendiente y con turno abierto;
  - bloqueo por inactividad;
  - lector USB (Enter);
  - la vista móvil de la Caja personal sin cambios.
- Se mantienen las 1.077 pruebas actuales.

## 10. Decisiones pendientes del operador

- **D1** — Sesión de cajero ligada a la terminal, con una migración aditiva. **Recomendado: sí.**
- **D2** — Identificación del cajero:
  - **recomendado:** contraseña de la cuenta operativa, sin Google en la terminal;
  - PIN de cambio rápido en una entrega posterior (credencial nueva + migración).
- **D3** — Bloqueo por inactividad. **Recomendado: 10 minutos fijos en la primera entrega**; configurable más adelante.
- **D4** — Vincular la terminal a una caja física (preselección y restricción al abrir turno). **Recomendado:
  diferirlo**; el cajero elige la caja como hoy.
- **D5** — Duración de la sesión de cajero en la terminal. **Recomendado: 10 h y cookie de sesión del navegador.**
- **D6** — Quién puede ingresar en una terminal Caja. **Recomendado: cualquier empleado activo con área Caja**; una
  lista por terminal queda para más adelante.
- **D7** — Corregir `unirse` dentro de T7-F2, como primer commit de la misma rama y en la misma certificación.
  **Recomendado: sí** (es una dependencia directa).

## 11. Plan T7

Una funcionalidad, una sola rama (`codex/terminal-caja`), en este orden:
1. corrección de `unirse` (D7);
2. área y perfil Caja en terminales;
3. sesión de cajero ligada a la terminal (D1, migración aditiva);
4. página de escritorio + cambio de cajero + inactividad + lector USB;
5. pruebas y CI.

Después: CI completo → revisión de ChatGPT → respaldo de TESTING → TESTING → una certificación manual focalizada (PC
real + lector USB + celular sin regresiones) → respaldo y ensayo de la migración sobre una copia de Production → el
mismo SHA en Production.

Pendiente aparte: el verificador de base de T7-F1 en Production quedó diferido por decisión del operador.
