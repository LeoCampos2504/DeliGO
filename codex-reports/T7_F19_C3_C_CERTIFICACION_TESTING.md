# T7-F19-C3-C — Promoción a TESTING y certificación (chat del invitado, M82)

Estado: **F19_C3_C_CERTIFIED_IN_TESTING_OFF** (2026-12-15; `testing-codex` = `15acee70`, ver §10). Diseño e implementación:
[T7_F19_C3_DISENO_TECNICO.md §16](T7_F19_C3_DISENO_TECNICO.md). Evidencia fuera del repositorio:
`C:\Leo Campos\Trabajo\deligo-testing-backups\`.

## 1. Autorización

Operador, 2026-12-14: promover exclusivamente `c1a0f580` a `testing-codex` por fast-forward y aplicar M82 en TESTING,
con el ensayo aprobado `m82-f19-c3-c-ensayo-20261214T220323Z` como referencia. Sin compras invitadas ni cobertura, sin
`main` ni Production, sin repetir suites locales. Documentar la incompatibilidad PostgreSQL 18.6/18.7 y registrar el
experimento de Atajos de iPhone.

## 2. Respaldo previo y ensayo

| Paso | Resultado |
|---|---|
| Conteo de sólo lectura (`m82-f19-c3-c-conteo-20261214T215116Z`) | 81 migraciones, OFF/OFF, M82 ausente; `chat_mensajes` 69 filas, 0 de comprador sin cuenta |
| Respaldo (`deligo-testing-pre-t7-f19-c3-c-m82-20261214T215235Z.dump`) | 1.782.390 bytes, SHA-256 `ba84fa46…e7d01e`, 118 tablas con datos, inventario y lectura completa PASS |
| Ensayo dentro de la fase Respaldo | **FAIL** en la restauración local: `unrecognized parameter "pg_attver"` (§3) |
| Ensayo repetido con `-Fase Ensayo` (`m82-f19-c3-c-ensayo-20261214T220323Z`) | **PASS** con PostgreSQL local 18.7, reutilizando el mismo respaldo |

Ensayo PASS: restauración completa; 81 → 82 migraciones, sólo M82 aplicada (2,95 s, 0 fallidas); datos históricos de
las 118 tablas y catálogo histórico (3661 elementos) **idénticos** antes y después de M82; 15 objetos nuevos; verificador
de M82 PASS (columnas 6/6, CHECK validados 4/4, índices válidos 2/2, trigger activo, 5 invariantes en 0); OFF/OFF;
SHA-256 del respaldo igual antes, durante y después.

## 3. Incompatibilidad PostgreSQL 18.6 / 18.7 (F-C3-13, resuelta)

- **Versiones:** servidor TESTING **18.7** (Debian 18.7-1.pgdg13+5, según la cabecera del respaldo); herramientas
  locales (`tools\pgsql18`: psql, pg_dump, pg_restore, postgres, initdb) **18.6**.
- **Causa:** el commit de PostgreSQL «Introduce attribute versioning to prevent unsafe deforming» (CVE-2026-6460,
  aplicado hasta la versión 14) agrega `pg_attver` a las columnas. Según su mensaje, un pg_dump sin el cambio vuelca esos
  valores como `ALTER COLUMN … SET (pg_attver=…)`; un servidor sin el cambio los rechaza y uno con el cambio los ignora.
  El respaldo trae 64 de esas sentencias, todas sobre las tablas de M80/M81; el servidor local 18.6 falló al restaurar.
- **Corrección:**
  - PostgreSQL 18.7-2 de EDB (`postgresql-18.7-2-windows-x64-binaries.zip`, 389.514.869 bytes, SHA-256 de la
    descarga `74f3740a…cd60a79`) en `C:\Leo Campos\Trabajo\tools\pgsql18.7`. Los 67 ejecutables y bibliotecas tienen
    firma Authenticode válida de EnterpriseDB Corporation (la única excepción es `libcurl.lib`, biblioteca estática que
    no admite firma); todos los binarios usados informan 18.7. `tools\pgsql18` (18.6) queda intacta.
  - El script `respaldar-y-verificar-m82-f19-c3-c-testing.ps1` usa `tools\pgsql18.7` y exige que todas las herramientas
    locales tengan la misma versión, la misma versión mayor que el servidor y una menor igual o posterior; si no, se
    detiene antes de volcar (Respaldo) o de restaurar (Ensayo). Nueva fase `-Fase Ensayo -Referencia <carpeta>`:
    reutiliza un respaldo cuyo volcado, inventario y lectura fueron PASS (verifica SHA-256, tamaño, inventario y versión
    de origen) y repite sólo el ensayo, sin conectarse a TESTING. Ninguna sentencia SQL se elimina ni se ignora.
  - Además: `tar` de Windows con ruta explícita y el script guardado con BOM para PowerShell 5.1.
- **Regla vigente:** antes de un respaldo o ensayo sobre una base persistente, comparar la versión del servidor con la
  de las herramientas locales. **Production** registró 18.6 en sus últimos respaldos: comprobar su versión antes del
  respaldo previo a la promoción de C3; si ya es 18.7, usar `tools\pgsql18.7`.

## 4. Comprobaciones previas a la promoción (2026-12-14, 22:03–22:06Z)

- Identidad: entorno TESTING `f37d0c49-…`, servicio Postgres `4271f29d-…` (resumen del respaldo); DeliGO Copy en
  `87b5b5e2` (`f8fee4e8`, «81 migrations found», «No pending migrations»).
- Respaldo vigente: SHA-256 `ba84fa46…e7d01e` igual inmediatamente antes del push.
- Sin cambios de esquema posteriores al respaldo: `testing-codex` seguía en `f8fee4e8` (el mismo baseline del
  respaldo) y no hubo despliegues entre el respaldo (21:53Z) y la promoción; `git diff f8fee4e8 c1a0f580 -- prisma`
  sólo agrega M82 y su reflejo en `schema.prisma`.
- Interruptores: `{"habilitados":false}` y `{"modo":"OFF"}` leídos sin sesión.

## 5. Promoción y despliegue

| Control | Resultado |
|---|---|
| Git | `testing-codex` `f8fee4e8` → `c1a0f580d1808051da67a7a0ad7293811f6f6af4` (fast-forward, sin force, 22:06Z); `main` `35c3b2d8` sin cambios |
| CI `testing-codex` | run 49404664627 success (`c1a0f580`) |
| DeliGO Copy | `49b84c04-e7da-4b0a-8c0f-029897843265` SUCCESS, commitHash `c1a0f580` |
| Migración | «82 migrations found» · «Applying migration `20261214200000_t7_f19_c3_c_chat_invitado`» · «All migrations have been successfully applied.» (22:08:25Z) |
| Checksum de M82 | `281df8db…3d13214` verificado contra Git en el ensayo; el Postdeploy lo compara con `_prisma_migrations` |
| Arranque | Next.js 16.1.3 «Ready in 76ms» (22:08:43Z) |
| Otros servicios | chat en vivo `f1aa44b9` SUCCESS · Review Moderation Expiry `7d456035` SUCCESS · Mesa Occupancy Cron `5a7ff05f` SUCCESS (esta vez construyó; en C3-B quedó SKIPPED) |
| Logs | sin errores después del arranque; tráfico HTTP 22:08–22:13Z sólo el humo propio, sin 5xx |
| Humo (sin sesión) | `/` 307 · `/cliente` 200 · interruptores OFF/OFF · chat invitado GET/POST y descarga de adjunto con mismo origen → 404 `PEDIDO_NO_DISPONIBLE` · sin Fetch Metadata u otro origen → 403 |

## 6. Postdeploy y conciliación de huellas (preparado; lo corre el operador)

`respaldar-y-verificar-m82-f19-c3-c-testing.ps1 -Fase Postdeploy -Referencia <carpeta del ensayo>`: identidad, 82
migraciones, checksum de M82 en la base, verificador de M82, catálogo histórico idéntico al respaldo, objetos nuevos
idénticos al ensayo y huellas de las 118 tablas frente a la lectura previa al respaldo (M82 excluida: columnas nuevas de
`chat_mensajes` y su fila de `_prisma_migrations`).

Conciliación agregada (sólo lectura, misma transacción): para cada tabla cuya huella cambió, cada columna de fecha
informa cuántas filas tienen una fecha igual o posterior a la lectura previa al respaldo (21:52:35Z) y hasta 50 ids
(`conciliacion-huellas.txt`). No decide legitimidad: los cambios se cruzan con los logs HTTP de Railway y sus actores;
un cambio sin fecha posterior o sin tráfico que lo explique queda como hallazgo. El Postdeploy debe correrse **antes**
de las pruebas manuales. Acepta que la rama funcional esté adelantada sólo con documentación (`codex-reports/` y `.md`
de la raíz); `testing-codex` tiene que ser exactamente `c1a0f580`.

## 7. Certificación manual MC3-11 a MC3-14 (preparada)

Instrucciones: `F19-C3-C-MATRIZ-CERTIFICACION-TESTING.txt`. Inventario y evidencia de sólo lectura:
`consultar-preparacion-f19-c3-c-testing.ps1` (+ `F19-C3-C-PREPARACION-TESTING.sql`, validada sobre el esquema del
respaldo con M82 en un clúster 18.7 desechable), sin texto de mensajes ni nombres de archivo.

| # | Caso | Esperado |
|---|---|---|
| MC3-11 | Invitado y negocio se escriben, con imagen y PDF; el negocio responde con la hoja cerrada | Mensajes en los dos lados; indicador de no leídos que se limpia al abrir; un aviso por mensaje; SQL: autoría invitada, `clienteId` nulo |
| MC3-12 | Compartir un comprobante desde Android (PWA cliente instalada) | El pedido aparece en «Pedidos como invitado»; «Ir al chat» abre ese pedido; mensaje con autoría invitada |
| MC3-13 | Cerrar la sesión invitada (`DELETE /api/invitado/sesion`, 204) y reintentar chat y descarga | 404 «Este pedido ya no está disponible» |
| MC3-14 | Cuenta e invitado en dos pestañas | Sin mezcla de chats ni de indicadores; el chat de la cuenta igual que antes |

Preparación: si no hay un pedido invitado no terminal con acceso vigente (16cwmb está entregado y mnf68b cancelado),
hace falta una ventana breve de compras invitadas que decide el operador; la cobertura sigue OFF.

## 8. Pendiente

Postdeploy y su conciliación · MC3-11 a MC3-14 · revisión independiente del cierre. Production intacta; antes de
Production siguen C3-D (adopción del núcleo por la cuenta y PyR) y F-C3-12.

## 9. MC3-11: mensajes en vivo y «escribiendo…» (F-C3-14, 2026-12-14)

**Observado por el operador** (pedido invitado 3g6wxq): (1) el negocio en PC, con el chat abierto, no veía los
mensajes nuevos hasta salir y volver a entrar; con el chat cerrado sí llegaban los avisos; (2) el cliente registrado
en el celular tampoco los veía al instante; (3) en PC, «Escribiendo…» quedaba cortado debajo del historial; (4) el
invitado recibía bien los mensajes, pero sin animación de escritura.

**Causa raíz de (1) y (2), confirmada en los logs del servicio chat en vivo:** cada `chat.message.created` publicado
después del despliegue de `c1a0f580` fue rechazado con `internal_publish_rejected category=SCHEMA_UNKNOWN_FIELD`
(10 de 10 entre 02:38 y 02:44Z del 15/12; ningún `result=published` de mensajes). Antes, con `f8fee4e8`, se
publicaban (último a las 21:58Z). C3-C agregó `autorInvitado` a `MensajeChatProyectado`, que también era el payload del
evento, y `internal-publish-schema.js` rechaza cualquier clave fuera del contrato A0. No era un problema de
suscripción, autorización de la sala ni del store: las conexiones y la escritura en vivo funcionaban (los sockets se
conectaban y «escribiendo…» llegaba). Los mensajes aparecían al reabrir o con la recuperación de seguridad del
historial. El invitado no usa realtime: su hoja consulta cada 10 s, por eso no se vio afectado.

**Correcciones (`984fa198`, rama funcional):**
- `publishRealtimeEvent` rearma `chat.message.created` campo por campo con las claves A0
  (`CLAVES_EVENTO_MENSAJE_CHAT`), en el único punto por el que pasan todas las publicaciones (texto de la cuenta,
  adjuntos y mensajes invitados). La respuesta HTTP conserva `autorInvitado`; la UI de la cuenta no lo usa en el
  evento. El servicio de chat no cambia y su validación estricta se mantiene.
- Nueva prueba de contrato cruzado (`realtime-chat-evento-contrato.test.ts`): el cuerpo que realmente sale de
  `publishRealtimeEvent` pasa por el validador real del servicio, con texto y comprobante invitados, texto de cuenta y
  de negocio, y adjunto heredado; además comprueba que el servicio sigue rechazando claves desconocidas. Esta prueba
  faltaba: el fixture de `realtime-publish.test.ts` se había ampliado con `autorInvitado` y ocultó la deriva.
- (3) `ChatView`: al aparecer el indicador, el historial baja al final sólo si el usuario ya estaba al final
  (umbral existente de 100 px); si está leyendo mensajes anteriores no se mueve. Mismo componente en escritorio y
  móvil.
- Sin aumento del sondeo, sin cambios en la autorización de salas, en los avisos ni en los adjuntos privados.

**(4) Registrado como F19-C4:** realtime y escritura en vivo para el invitado (ver roadmap). No se implementa ahora.

**Pruebas locales:** contrato cruzado 6/6 · `realtime-publish` 7/7 · ruta del chat de la cuenta, contrato de
privacidad A0 y `ChatView` estático, todos en verde · tipos 0 errores · ESLint y `git diff --check` limpios. Un contrato
estático de `chat-history-resync.ts` falla sólo en esta copia local por finales de línea CRLF (archivo no tocado); el CI
es la autoridad.

**Pendiente:** promoción a TESTING (autorización del operador) y repetir MC3-11 desde el paso de mensajes en vivo,
comprobando en los logs de chat en vivo `result=published` para cada mensaje.

**Revisión independiente (2026-12-15):** aprobada; pidió incorporar el contrato cruzado al CI antes de promover.
`20fac01c` lo agrega como paso propio del workflow (`bun --no-env-file test src/lib/realtime-chat-evento-contrato.test.ts`).
Su CI 49451703364 falló sólo en el paso «Chat en vivo (esquema del evento y relay heredado)», las pruebas propias del
servicio, que no cambiaron desde `2bf76fac` (CI 49450638789 verde). Sin acceso al log del paso (requiere permisos de
administrador); localmente, con las dependencias del lockfile, esas pruebas dieron 104/104 sobre `20fac01c`. Usan
esperas de red reales (1,5–2,5 s), así que se trata como fallo transitorio no reproducido: se promueve sólo con una
corrida verde posterior.

**Promoción (2026-12-15):** CI de la rama 49452564037 verde (183/183, con el paso nuevo) → `testing-codex`
`c1a0f580` → `15acee70` por fast-forward (03:15Z), sin cambios en `prisma/`. CI de `testing-codex` 49453461197 verde.
DeliGO Copy `9712ace7` SUCCESS («82 migrations found», «No pending migrations to apply», Ready 03:17:10Z); chat en
vivo `cd0b1231` SUCCESS; Review Moderation Expiry SUCCESS; Mesa Occupancy Cron SKIPPED. OFF/OFF, sin errores ni 5xx
después del arranque. **Siguiente:** retomar MC3-11 desde los mensajes en vivo, con `result=published` en los logs de
chat en vivo para cada mensaje.

## 10. Cierre de la certificación (2026-12-15)

**Postdeploy de M82:** aprobado por el operador.

**Certificación manual (operador, verificada en Railway), compras invitadas y cobertura OFF:**

| # | Resultado | Evidencia |
|---|---|---|
| MC3-11 | APROBADA tras F-C3-14 (`15acee70`) | Chat invitado ↔ negocio con imagen y PDF; desde 03:17Z, 14 `chat.message.created` con `result=published` y 0 rechazos en chat en vivo |
| MC3-12 | APROBADA | Compartir un comprobante desde Android al pedido invitado |
| MC3-13 | APROBADA en la repetición | Pedido c69uc8: descarga 200 (03:55:19Z) → DELETE 204 (03:55:20Z) → sesión 401 y pedido, chat y adjunto 404; segunda comprobación 03:55:36–37Z igual; la interfaz cerró el chat y mostró cero pedidos |
| MC3-14 | APROBADA | Cuenta e invitado en dos pestañas, sin mezcla |

**Primer intento de MC3-13 (no es un defecto):** el DELETE de las 03:47:27Z se ejecutó en la ventana normal de Chrome
y revocó la sesión de esa ventana (la de g37hvz). El pedido c69uc8 pertenecía a la sesión de la ventana de incógnito,
creada a las 03:46:42Z, que siguió vigente: los 200 posteriores eran suyos. Lo confirmó la consulta de sólo lectura
(`consultar-diagnostico-mc3-13-testing.ps1`); evidencia HTTP saneada en `mc3-13-evidencia-http-20261215.txt`.

**Evidencia SQL final** (`consultar-preparacion-f19-c3-c-testing.ps1 -InicioUtc 2026-12-15T02:30:00Z`, 03:57:56Z,
revisada por el operador): 82 migraciones con M82; OFF/OFF; 24 mensajes en la ventana; 4 adjuntos vinculados, ninguno
sin mensaje; las tres invariantes de autoría en 0; c69uc8, kxxxnf y g37hvz con 0 accesos vigentes; 3g6wxq y e8xjm1
conservan los suyos.

**Sin errores:** ninguna respuesta 5xx en DeliGO Copy desde el despliegue de `15acee70`.

**Pendientes registrados (no bloquean el cierre):**
- **F-C3-15:** el indicador de mensajes no leídos queda encendido después de salir del chat (observación del operador,
  sin investigar).
- **F-C3-16:** comprar como invitado en un navegador con cookie de cuenta muestra un mensaje genérico. La preparación
  de la compra responde 404 `no_verificable` cuando hay cookie de cuenta (`hayCookieDeCuenta`, regla de identidad
  explícita de F19); los 4 rechazos de 03:40:10–36Z coinciden con ese patrón, pero la causa exacta en ese navegador
  falta confirmarla.

**Antes de Production:** C3-D (obligatorio), F-C3-12 y la versión de PostgreSQL de Production antes de su respaldo.
