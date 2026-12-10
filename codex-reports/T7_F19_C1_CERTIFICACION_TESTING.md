# T7-F19-C1 · Certificación manual focalizada en TESTING

**Estado:** `F19_C1_CERTIFIED_IN_TESTING_OFF` (dictamen de ChatGPT y del operador, 2026-12-09). Seis bloques funcionales aprobados. Ventana manual 2026-12-09T21:00:28.731Z – 21:10:58.774Z.
**Candidato desplegado:** `6496a2eb55df2a7e94c87a9f781f674f9375c2c7` · DeliGO Copy `4146d702-8ef2-4a57-ab8d-5ad4d2f0565b` · CI de `testing-codex` run 48401767918, job 148653126218, 147/147.
**Entorno:** TESTING (`https://deligo-copy-production.up.railway.app`), compras invitadas OFF y cobertura comercial OFF.

Alcance: sólo la lectura invitada de C1. No hay interfaz nueva: las rutas se abren como JSON en el navegador. No se crean
pedidos ni se cambian interruptores. Paginación masiva, concurrencia, bordes de 30 días, fechas inválidas, 500 genérico,
cursores manipulados y cero escrituras ya están acreditados por CI (`acceso-comprador-pedido.test.ts`, `t7-f19-c1-acceso.integration.test.ts`, `invitado/pedidos/route.test.ts`, `proxy.test.ts`) y no se repiten acá.

## Preparación

- **Navegador A:** el mismo navegador y perfil con que se compraron los pedidos invitados de F19-B (`xqcyzs`, `751jnc`, `g37hvz`, `zymgsx`, `bt039u`). Conserva la cookie invitada.
- **Navegador B:** otro navegador o una ventana privada, sin la cookie invitada de A.
- **Cuenta registrada:** la que compró `uxnbr5` en B-02.
- En cada paso, anotar la hora UTC aproximada. Con eso Claude contrasta los logs HTTP de Railway (sólo lectura).
- En DevTools → Red, verificar en cada respuesta `Cache-Control: private, no-store` y la ausencia de `Set-Cookie`.

## Matriz

| # | Navegador | Acción exacta | Resultado esperado |
|---|---|---|---|
| M-01 | A | Abrir `/api/invitado/pedidos` | 200. `activos` y `recientes` contienen sólo pedidos invitados de A (por `codigo`, entre los de F19-B comprados en A). No aparecen `uxnbr5` (registrado), `gzl8ce` (registrado) ni `4w9xql` (mesa). Funciona con compras OFF |
| M-02 | A | Copiar el `id` completo de un pedido de M-01 y abrir `/api/invitado/pedidos/<id>` | 200 con alias, ítems (agregados con nombre y precio), totales, estado y fechas. Sin teléfono, notas, ids internos ni coordenadas del destino. `ubicacionLocal` sólo si es retiro en `listo_para_retirar` |
| M-03 | A | Abrir `/api/invitado/pedidos/<id>/tracking` con el mismo id | 200 `{"trackable":false}` salvo que el pedido esté `en_camino` con seguimiento habilitado |
| M-04 | B | Abrir `/api/invitado/pedidos` | 200 con las cuatro listas vacías y ambos cursores `null` |
| M-05 | B | Abrir `/api/invitado/pedidos/<id de M-02>` y `/tracking` | Ambos 404 `{"code":"PEDIDO_NO_DISPONIBLE"}`, idénticos |
| M-06 | B | Abrir `/api/invitado/pedidos/zzzz000000000000inexistente` | El mismo 404 que M-05: un pedido ajeno no se distingue de uno inexistente |
| M-07 | A + cuenta | En A, iniciar sesión con la cuenta registrada. Abrir `/api/invitado/pedidos` y luego `/api/cliente/pedidos` | La lista invitada sigue mostrando los pedidos invitados de A. La lista de cuenta muestra `uxnbr5` y no los pedidos invitados. Ambas cookies coexisten |
| M-08 | A + cuenta | Con ambas sesiones, abrir `/api/invitado/pedidos/<id completo de uxnbr5>` | 404 `PEDIDO_NO_DISPONIBLE`: la cuenta no abre la ruta invitada |
| M-09 | A + cuenta | En la app, Mis pedidos de la cuenta: abrir `uxnbr5` y su seguimiento | Igual que antes del despliegue (lista, detalle y tracking de cuenta sin cambios). `GET /api/pedidos/<id>/tracking` 200 |
| M-10 | A | Cerrar la sesión de cuenta, volver a `/api/invitado/pedidos` y comprobar que la compra invitada sigue ausente en la interfaz | Mismos pedidos que en M-01 y compras invitadas OFF |

Si sólo uno de los navegadores tiene pedidos invitados, el aislamiento entre dos invitados con pedidos queda acreditado
por CI (`t7-f19-c1-acceso.integration.test.ts`) y M-04 a M-06 cubren el navegador sin permiso.

## Notas de alcance registradas

- **Cursores:** un cursor estructuralmente válido no constituye autorización. Sólo marca una posición. Cada página vuelve a aplicar el filtro de acceso de la cookie invitada. Un cursor ajeno o inventado devuelve, a lo sumo, pedidos propios o una página vacía.
- **Sentencias SQL:** una llamada de Prisma con relaciones no acredita por sí sola una sentencia SQL única. El generador no usa `relationJoins`.
  - En detalle y tracking, el permiso y la fila principal del pedido se resuelven en una sentencia. Los ítems y el negocio se leen en sentencias siguientes por id, sin volver a aplicar el permiso.
  - Residual acotado: si el permiso se revoca exactamente entre esas sentencias, se devuelven los ítems y la marca del negocio de un pedido que estaba autorizado en la primera.
  - La primera página del listado sí lee todo dentro de una transacción `REPEATABLE READ` de sólo lectura.
  - Endurecimiento posible, a decidir en una subfase posterior: envolver detalle y tracking en la misma transacción de lectura.

## Resultados

### Conciliación con la matriz

Sólo se atribuye a la prueba manual lo que el operador informó. El resto queda acreditado por CI o queda sin ejecutar.

| # | Resultado manual (hora UTC) | Estado | Lo que no se verificó manualmente |
|---|---|---|---|
| M-01 | 21:00:28Z. Listado invitado 200 con `private, no-store`. Único pedido `g37hvz`, `recibido`, $1.400 | APROBADO | Que el listado excluya pedidos registrados y de mesa: lo acredita `t7-f19-c1-acceso.integration.test.ts` en CI |
| M-02 | 21:02:10Z. Detalle de `g37hvz` 200 con `private, no-store`: un ítem, total $1.400 | APROBADO | La ausencia campo por campo de teléfono, notas, ids internos y coordenadas: lo acreditan `acceso-comprador-pedido.test.ts` y `t7-f19-c1-acceso.integration.test.ts` |
| M-03 | 21:02:10Z. Tracking de `g37hvz` 200 `trackable:false` con `private, no-store` | APROBADO (lectura autorizada sin ubicación) | Tracking con coordenadas activas: `t7-f19-c1-acceso.integration.test.ts` |
| M-04 | 21:04:24Z. Navegador incógnito sin sesión invitada: listado 200 vacío | APROBADO | — |
| M-05 | Misma ventana. Detalle y tracking del pedido ajeno: 404 `PEDIDO_NO_DISPONIBLE` | APROBADO | La igualdad byte a byte de las respuestas: `t7-f19-c1-acceso.integration.test.ts` (una sola firma en 16 casos) |
| M-06 | Misma ventana. Detalle y tracking de un pedido inexistente: 404 `PEDIDO_NO_DISPONIBLE` | APROBADO | — |
| M-07 | 21:10:12Z. Con cuenta e invitado a la vez: listado invitado 200 con `g37hvz` y listado registrado 200 con 20 pedidos distintos (entre ellos `ih4ovm`, `m7w5aj` y `hamjxn`, de certificaciones anteriores) | APROBADO | Se usó una cuenta registrada que no es necesariamente la de `uxnbr5` |
| M-08 | 21:10:58Z. Pedido registrado abierto por la ruta invitada: 404 `PEDIDO_NO_DISPONIBLE` | APROBADO | El pedido registrado no fue `uxnbr5` |
| M-09 | 21:10:58Z. Tracking registrado propio de `ih4ovm`: 200 `trackable:false`. Además, el pedido invitado por la ruta registrada: 404 «Pedido no encontrado», el código histórico | APROBADO a nivel API | El recorrido por la interfaz de Mis pedidos de la cuenta no se informó. Regresión del contrato de cuenta: `t7-f19-c1-acceso.integration.test.ts` y `src/proxy.test.ts` |
| M-10 | No informado | NO EJECUTADO | Compras OFF y su ausencia en la interfaz: acreditadas por los smokes del despliegue (`{"habilitados":false}`) y por B-08 de F19-B. El cierre de la sesión de cuenta no se probó |

### Efecto de D-C2-6 sobre C1 (2026-12-09)

**El certificado no cambia:** el operador decidió que el invitado no recibe el seguimiento geográfico del repartidor. La certificación sigue siendo válida tal como se ejecutó: M-03 observó `trackable:false`.

**Lo que cambiará C2 en la ruta invitada:**
- El tracking responderá siempre `{"trackable":false}`, sin leer datos del repartidor.
- El detalle perderá `seguimientoDisponible`.

**Hasta entonces:**
- El binario `6496a2eb` puede devolver coordenadas a un invitado si un pedido invitado de TESTING llega a `en_camino` con un repartidor que reporta posición. No hay que provocar ese caso.
- C1 no se promueve a Production sin C2.

Detalle en [T7_F19_C2_DISENO_TECNICO.md](T7_F19_C2_DISENO_TECNICO.md) §1 y §10.

### Logs del despliegue exacto

Contados por ChatGPT en Railway, intervalo 21:00:00Z–21:11:15Z (Claude no repitió el conteo):
- **Totales:** 209 solicitudes HTTP. 180 respuestas 200, 8 respuestas 304, 5 respuestas 307 y 3 respuestas 308.
- **401:** 3 respuestas, no identificadas como incidencias de C1.
- **404:** 10 respuestas, las esperadas de los controles manuales.
- **Errores:** 0 respuestas 5xx y 0 errores de aplicación en los registros disponibles.

### Evidencia automatizada en la que se apoya la certificación

| Fuente | Qué acredita |
|---|---|
| CI de `testing-codex` 48401767918 (147/147): `acceso-comprador-pedido.test.ts`, `t7-f19-c1-acceso.integration.test.ts`, `invitado/pedidos/route.test.ts` y `proxy.test.ts` | Matriz de permisos completa, paginación con más de 100 activos, cursores, coherencia en `REPEATABLE READ`, bordes de 30 días, 500 genérico, cero escrituras, contrato de cuenta y tracking con coordenadas |
| Smokes del despliegue (20:53Z) | Lectura anónima vacía, 404 uniforme, cursor inválido 400, `private, no-store`, ningún `Set-Cookie`, interruptores OFF/OFF y catálogo público sin regresión |
