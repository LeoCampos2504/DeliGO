# T7-F19-C2 · Certificación manual focalizada en TESTING

**Estado:** `F19_C2_CERTIFIED_IN_TESTING_OFF — MIXED_EVIDENCE` (dictamen de ChatGPT con la confirmación del operador, 2026-12-10).
**SHA certificado:** `8d399e9608b3dd8bdaa612e9b1bbcace5e58be93` (C2 `b184a212` + `0a6e3c9f` + `8d399e96` sobre `87402638`).
**Despliegue:** DeliGO Copy `90ccc4b7-2dee-4c39-8d77-87d4ce220101`, SUCCESS a las 18:08:32Z. 79 migraciones, ninguna pendiente (M79 aplicada y verificada sobre `87402638`).
**CI:** `testing-codex`, run 48612258217, job 149387479752, 152/152.
**Interruptores:** compras invitadas OFF y cobertura comercial OFF, antes y después.
**Production:** sin cambios (DeliGO `f918a582` sobre `35c3b2d8`).
**Entorno:** TESTING, `https://deligo-copy-production.up.railway.app`.
**Matriz de la ventana:** `deligo-testing-backups/F19-C2-MATRIZ-CERTIFICACION-TESTING.txt`, sección «ACCESO UNIFICADO DESPLEGADO EN TESTING».
**Diseño:** [T7_F19_C2_DISENO_TECNICO.md](T7_F19_C2_DISENO_TECNICO.md), §13 a §16.

## Evidencia del operador (confirmada)

| Bloque | Resultado |
|---|---|
| Burbuja única y BottomNav | 4/4 |
| Panel rápido, historial y regreso | Aprobado |
| Acceso al chat desde notificaciones | Aprobado |
| Cierre de sesión entre pestañas | 4/4 |
| Cambio entre cuentas | 4/4 |
| Novedades y notificaciones dentro y fuera de la app | Comprobación previa positiva |
| Última ronda | 5/5: carrito, teclado, celular, permisos de tracking y notificación con el panel abierto |

Antes de la unificación, sobre `87402638`, el operador ya había aprobado el diseño visual de C2 y la verificación posterior de M79 (PASS).

## Conciliación con la matriz

Tipos de evidencia:
- **MANUAL:** el operador lo confirmó en uno de los bloques anteriores.
- **AUTOMÁTICA:** sólo CI o los smokes de Claude.
- **MIXTA:** el operador confirmó el bloque y el CI cubre los detalles que el operador no detalló.

A ninguna prueba manual se le atribuyen comprobaciones que el operador no confirmó.

| # | Bloque del operador | Evidencia | Lo que no confirmó el operador y cómo queda cubierto |
|---|---|---|---|
| MC-10 BottomNav | Burbuja única y BottomNav 4/4 | MANUAL | El valor antiguo «pedidos» que abre Inicio: contrato estático y CI |
| MC-11 Burbuja única y contadores | Burbuja única y BottomNav 4/4 | MIXTA | Lector de pantalla con desglose, insignia de no leídos frente a la de activos y punto ámbar: pruebas de comportamiento y contratos en CI |
| MC-01 Persistencia entre negocios | Contenida en los bloques de burbuja y panel | MIXTA | El recorrido por tres rutas con la misma cuenta no se informó por separado; los layouts que montan la burbuja están cubiertos por contrato |
| MC-02 Carrito, teclado y navegación | Última ronda: carrito y teclado | MANUAL | El sistema del teléfono no se registró en este informe |
| MC-03 Panel, detalle, Atrás/Adelante, «Ver todos» | Panel rápido, historial y regreso | MANUAL | Recarga con el detalle abierto: prueba de comportamiento del historial en CI |
| MC-13 Regreso manual | Panel rápido, historial y regreso | MANUAL | El texto «Volver al inicio» sin origen: contrato en CI |
| MC-04 Cuenta e invitado coexistiendo | Cambio entre cuentas 4/4 | MIXTA | La coexistencia de cookies de cuenta e invitado en la sección no se informó por separado. CI (contratos C1/C2) y C1 M-07 manual (2026-12-09) acreditan la separación de las listas |
| MC-12 Chat desde pedidos | Acceso al chat desde notificaciones | MIXTA | «Chat» y «Conversaciones» del panel, «Ver chat del pedido» de menos de 10 días y no leídos que bajan al leer: pruebas de comportamiento en CI |
| MC-14 Enlaces y notificaciones antiguos | Acceso al chat desde notificaciones | MIXTA | Smoke de `/cliente?tab=pedidos…` con 307 a `/cliente/mis-pedidos`; `review=1` y `/?tab=pedidos` por CI |
| MC-15 Familias y seguimiento | Última ronda: permisos de tracking | MANUAL | — |
| MC-05 Sin mapa invitado | — | AUTOMÁTICA | Inspección de red del operador no informada. Lo cubren CI (`{"trackable":false}`, D-C2-6) y los smokes (404 `PEDIDO_NO_DISPONIBLE`) |
| MC-07 Novedad hasta ver el detalle | Novedades y notificaciones: comprobación previa positiva | MIXTA (parcial) | Railway no muestra escrituras de `revisado` para `g37hvz` en el intervalo: la limpieza del indicador al ver el detalle queda cubierta sólo por CI |
| MC-09 Compras OFF | — | AUTOMÁTICA | Smokes `{"habilitados":false}` antes y después, y CI |
| MC-16 Cambio de cuenta entre pestañas | Cierre de sesión entre pestañas 4/4 y cambio entre cuentas 4/4 | MANUAL + CI | Las respuestas atrasadas durante la sincronización: 6 casos diferidos en CI (§16) |
| MC-17 Notificación de chat con el panel abierto | Última ronda | MANUAL | `popstate` demorado: CI (§16.2) |
| MC-08 Prueba móvil | Última ronda: celular y teclado | MANUAL | Modelo y sistema del teléfono no registrados aquí. Zoom del sistema y lector de pantalla no informados por separado |
| «20+» | — | AUTOMÁTICA | Sin datos suficientes; CI |
| MC-06 Aviso único entre pestañas | — | NO EJECUTADO | El operador autorizó el cambio de estado de `g37hvz`, pero el caso no se volvió a ejecutar (corrección del 2026-12-11) |

## Revisión independiente de Railway (ChatGPT)

**Intervalo:** 2026-12-10, de 18:08:30 a 18:48:00 UTC.

- **Tráfico:** 853 solicitudes HTTP, 0 respuestas 5xx.
- **Push 400/403:** es el mismo patrón que [F-T7-27](FINDINGS.md), abierto desde T7-F18-A y no relacionado con C2 (C2 no cambia el código de push). Queda abierto con la misma prioridad.
- **Tres HTTP 499 en `/api/negocios/delivery-precios`:** el cliente cerró la conexión antes de la respuesta.
  - No son 5xx y el operador no informó fallas de precios.
  - La consulta de `src/app/cliente/page.tsx` no pasa `signal`, así que no son cancelaciones de TanStack Query.
  - Hipótesis sin verificar: navegación o recarga con la solicitud en vuelo.
  - Observación no bloqueante (O-C2-1); no se investiga ahora.
- **`POST /api/pedidos` 201 a las 18:34:52Z:** actividad observada en el intervalo, sin atribución confirmada.
  - Claude no hizo escrituras: sus smokes de las 18:10Z fueron GET anónimos.
  - Las compras invitadas siguieron OFF; la ruta de cuenta no depende de ese interruptor.
  - No se consulta ni se modifica el pedido para completar evidencia (O-C2-2).
- **Sin escrituras de `revisado` para `g37hvz` en el intervalo:** coherente con MC-06 sin ejecutar y con MC-07 parcial.

## Limitaciones residuales

- **Cambios consecutivos de identidad** con una sincronización pendiente pueden dejar la pestaña en «Verificando tu sesión…» o con datos sin refrescar hasta recargar. No es bloqueante en TESTING (§16).
- **Atrás de Android** con el chat o el mapa abiertos sale de la página en lugar de cerrar la hoja (R3, anterior a C2).
- **MC-06** sin ejecutar: el operador autorizó el cambio de estado de `g37hvz`, pero no se volvió a ejecutar. MC-07 sólo parcial.
- **Lecturas posteriores sin el permiso:** sin `relationJoins`, detalle y tracking leen ítems y negocio en sentencias posteriores sin volver a aplicar el permiso (C1).
- **F-T7-27** (push 400/403) sigue abierto.
- **El invitado** sigue sin chat (C3) ni mapa (D-C2-6).
- **C2 no está en Production.** C1 no se promueve a Production sin C2. Production requiere su propia autorización.
