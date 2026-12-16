# T7-F19-C6 — Vinculación de un pedido invitado a una cuenta · Diseño técnico

**Estado:** DISEÑO PARA REVISIÓN INDEPENDIENTE (2026-12-16). Sin código ni migración. Base relevada: rama funcional
`4a4a2ad8`, TESTING `e8be76a9`, 83 migraciones. Actualiza F19-C §5.1–§5.2 y la fila C6 de §7
([T7_F19_C_DISENO_TECNICO.md](T7_F19_C_DISENO_TECNICO.md)). La migración prevista allí como «82» pasa a ser **M84**.

## 0. Decisiones del operador (2026-12-16)

| Id | Decisión |
|---|---|
| D-C6-1 | Vinculación individual por pedido. Nunca automática ni masiva (tampoco al recuperar con C5 ni al iniciar sesión). |
| D-C6-2 | Se pueden vincular pedidos cerrados dentro de su ventana válida, sin modificar estados, importes, tarifa ni plazos de conservación. |
| D-C6-3 | Se puede vincular con las compras invitadas OFF. |
| D-C6-4 | Exige autenticación real reciente de hasta 10 minutos, por contraseña o Google. |
| D-C6-5 | Irreversible, incluso después del borrado de la cuenta. |

## 1. Baseline relevado

- **Sesiones de cuenta (`sesiones`):** `createdAt` y `expiresAt` se fijan al crear y no se extienden. La única
  actualización existente (`findSesionByToken`) migra un token legacy a hash y no toca `createdAt`. Se crean en
  `auth/login`, `auth/google/callback`, `auth/google/consent` y `auth/verify-email` (todas por
  `createSessionWithClient`). Caja ya usa `createdAt` como instante de autenticación (`sesionOperativaReciente`).
  La tabla no registra el método de autenticación.
- **Google:** el inicio usa `prompt=consent` (siempre hay una interacción del usuario), sin `max_age`.
- **Cookies:** la de cuenta y la invitada son `httpOnly`, `secure`, `SameSite=Lax`. Las rutas invitadas rechazan otro
  origen con `rechazarMutacionInvitadoDeOtroOrigen` (Origin + Fetch Metadata).
- **Acceso invitado (C1):** `bloquearAccesoPedidoInvitado` bloquea la sesión invitada y el acceso `FOR SHARE` y exige
  ventana de 30 días y familia (`clienteId` nulo, no mesa). Un único acceso activo por pedido (H5 de C4).
- **Autoría (C3-C):** un mensaje del invitado tiene `remitente = 'cliente'`, `autorInvitado = true`,
  `autorTipo = 'invitado'` y `autorRef` = id de la **sesión invitada que lo escribió**. Los adjuntos guardan la misma
  autoría. `autorRef` no es FK: sobrevive a la purga de la sesión. La proyección nunca expone `autorTipo/autorRef`.
- **C5 (M83):** `motivoRevocacion = 'vinculacion'` ya está admitido en claves y accesos.
- **C4:** orden `revocar-acceso` (G3) por pedido y seudónimo de sesión; G2 filtra destinatarios con el predicado
  completo de acceso, calculado en el monolito. C6 no necesita cambios en el servicio de chat.
- **Borrado de cuenta:** bloquea `clientes` `FOR UPDATE`, exige pedidos terminales, anula `Pedido.clienteId` y sanea
  sus datos personales, enmascara los mensajes con `clienteId` = cuenta y `remitente = 'cliente'` (decidiendo cada
  adjunto por mensaje) y al final **borra la fila `clientes`**.
- **Autoridad de cuenta en el chat (`actores.ts`):** pedido primero, después `clientes` `FOR SHARE`.

## 2. Migración M84 (aditiva, sin backfill)

**`pedidos_invitado`**
- `"vinculadoClienteId" TEXT NULL` con FK a `clientes(id)` `ON DELETE SET NULL ON UPDATE CASCADE`.
- `"vinculadoEn" TIMESTAMP(3) NULL`.
- `CHECK pedidos_invitado_vinculo_check ("vinculadoClienteId" IS NULL OR "vinculadoEn" IS NOT NULL)`.
- Índice parcial `("vinculadoClienteId") WHERE "vinculadoClienteId" IS NOT NULL`, para el `SET NULL` del borrado.
- **Trigger `BEFORE UPDATE` de inmutabilidad** (hay precedente en las migraciones de caja de F10). Rechaza:
  1. cambiar `vinculadoEn` una vez que no es nulo;
  2. poner `vinculadoEn` sin `vinculadoClienteId` en la primera vinculación;
  3. asignar un `vinculadoClienteId` no nulo cuando `OLD.vinculadoEn` ya no era nulo (impide re-vincular después del
     `SET NULL` del borrado);
  4. cambiar `vinculadoClienteId` de un valor no nulo a otro;
  5. cambiar `pedidoId` o `sesionOrigenId`.

  Admite el paso de no nulo a `NULL` con `vinculadoEn` intacto, que es lo que hace la FK al borrar la cuenta. No
  bloquea `DELETE` (la cascada desde `pedidos` de las pruebas sigue funcionando; los pedidos no se borran en la app).

**`sesiones`** (sólo si se adopta P1 de §12)
- `"metodoAutenticacion" TEXT NULL CHECK IN ('password', 'google', 'verificacion_correo')`. Las sesiones anteriores
  quedan en `NULL` y no califican como recientes: el usuario confirma su identidad una vez.

**Procedimiento:** el mismo de M83 (conteo, respaldo, ensayo aislado con PostgreSQL 18.7, verificador y Postdeploy).
El código anterior ignora las columnas nuevas y nunca actualiza `pedidos_invitado`, así que un rollback de código no
choca con el trigger.

## 3. Autenticación reciente

- **Guarda nueva `sesionClienteReciente(tx, token)`**, dentro de la transacción y después de los bloqueos de §4:
  `sesiones` por hash `FOR SHARE`; `userType = 'cliente'`; `expiresAt > clock_timestamp()`;
  `createdAt >= clock_timestamp() - 10 min`; método `password` o `google` (más `verificacion_correo` según P1);
  cliente existente y no bloqueado. Se usa `clock_timestamp()` y no la hora de inicio de la solicitud (lección de
  F-C5-01).
- **Sin renovación:** ninguna ruta actualiza `createdAt` ni el método. Una prueba de contrato lo verifica. Si en el
  futuro se rota o extiende una sesión, tiene que conservar el instante de autenticación: rotar no es reautenticar.
- **Flujo:** si la sesión no es reciente, la ruta responde 401 `REAUTENTICACION_REQUERIDA`. Sólo se emite después de
  validar el acceso invitado, así que no revela nada que el invitado no vea ya. El cliente guarda el `pedidoId` (no
  es credencial) en `sessionStorage`, lleva al login (contraseña o Google) y vuelve a «Mis pedidos». Al volver se
  reabre el diálogo y **el usuario tiene que confirmar otra vez**: nunca se vincula sola (D-C6-1).
- **Google:** con `prompt=consent` el usuario interactúa, pero si ya tiene la sesión de Google abierta no vuelve a
  escribir la contraseña. Ver P2 y R2.
- **Cookie invitada durante el login:** el login no debe borrar la cookie invitada; si lo hiciera, la vinculación
  sería imposible después de reautenticar. Se cubre con una prueba (R6).

## 4. Ruta `POST /api/cliente/pedidos/vincular-invitado`

**Cuerpo:** sólo `{ pedidoId }` (claves estrictas). JSON mal formado o claves extra → 400.

**Comprobaciones previas, sin efectos:** mismo origen (la función de las rutas invitadas, modo estricto) → si no,
403; cookie de cuenta → si no, 401 `SESION_REQUERIDA`; cookie invitada y `pedidoId` con formato válido → si no, 404.

**Transacción**, con el orden global «pedido primero»:
1. `pedidos` `FOR UPDATE`.
2. `pedidos_invitado` `FOR UPDATE`.
3. `clientes` `FOR SHARE` (igual que la autoridad de cuenta del chat).
4. `sesiones` de cuenta `FOR SHARE` (sesión vigente).
5. Si `vinculadoClienteId` = esta cuenta → **200 `vinculado`, idempotente y sin efectos** (un reintento tras una
   respuesta perdida ya no tiene acceso invitado, por eso se decide antes). Si `vinculadoEn` no es nulo con otra
   cuenta o con `NULL` → 404.
6. Sesión invitada `FOR SHARE` y su acceso `FOR UPDATE`, con el predicado completo de C1 y `clock_timestamp()`:
   sesión no revocada, acceso vigente, ventana, familia (`clienteId` nulo, no mesa) y `vinculadoEn` nulo → si no, 404.
7. Autenticación reciente (§3) → si no, 401 `REAUTENTICACION_REQUERIDA`.
8. Efectos:
   1. `UPDATE pedidos SET "clienteId" = cuenta WHERE id = $1 AND "clienteId" IS NULL` (CAS, una fila). Ningún otro
      campo: ni alias, teléfono, dirección, estado, importes, tarifa, `deudaAcumulada`, `confirmado` ni fechas.
   2. `pedidos_invitado`: `vinculadoClienteId` = cuenta, `vinculadoEn = clock_timestamp()`.
   3. Accesos del pedido no revocados (el único activo, más cualquier resto por defensa): `revocadoEn`,
      `motivoRevocacion = 'vinculacion'`. La sesión invitada **no** se revoca y sus demás accesos no cambian.
   4. Clave `ACTIVA` del pedido → `REVOCADA` con motivo `vinculacion`, y sus reservas pendientes se liberan como en la
      regeneración de C5. Los presupuestos no cambian.
   5. Mensajes: §5.
   6. `AuditLog`: `userId` = cuenta, `userType = 'cliente'`, `accion = 'pedido.invitado_vinculado'`,
      `recurso = 'pedido'`, `detalle` = `{ sesionInvitadaId, mensajesAtribuidos, claveRevocada, estadoPedido }`. Sin
      datos personales ni claves.
9. Después del commit: orden `revocar-acceso` (G3) para el pedido y la sesión vinculante. Es la expulsión inmediata;
   aunque fallara, G2 ya no autoriza (§4.1).

**Respuestas:** 200 `{ estado: 'vinculado', pedidoId }`; 400 cuerpo inválido; 401 `SESION_REQUERIDA` o
`REAUTENTICACION_REQUERIDA`; 403 origen; 404 uniforme para inexistente, ajeno, sin acceso, acceso de otra sesión,
fuera de ventana, mesa, pedido de cuenta o vinculado a otra cuenta. Un reintento acotado ante `40P01`/`40001`, como en
F-C3-01. Sin presupuesto nuevo: el 404 no da información y exige las dos cookies.

**CSRF:** `SameSite=Lax` en ambas cookies más la verificación estricta de origen. La ruta no acepta `GET`.

### 4.1 Exclusión permanente

Se agrega `vinculadoEn IS NULL` al predicado invitado en el resolver de C1 (detalle, listas de «Mis pedidos»,
acciones de C3-B y chat de C3-C), en la emisión, la reserva y la confirmación de C5, y en el token, la sala y G2 de
C4. Hace falta porque, después del borrado de la cuenta, `Pedido.clienteId` vuelve a ser nulo y la familia invitada
volvería a calzar. Los accesos y la clave ya quedan revocados, así que no hay otro camino de re-concesión; la
condición lo garantiza igual.

## 5. Autoría de mensajes

- **Nunca se reescriben** `remitente`, `autorInvitado`, `autorTipo`, `autorRef`, texto ni adjuntos.
- **Sólo se atribuyen a la cuenta los mensajes de la sesión vinculante:**
  `UPDATE chat_mensajes SET "clienteId" = cuenta WHERE "pedidoId" = $1 AND "autorTipo" = 'invitado' AND "autorRef" =
  sesión vinculante AND "clienteId" IS NULL AND "enmascaradoEn" IS NULL`. Es la misma sesión (navegador) que acaba de
  probar la titularidad de la cuenta con una autenticación reciente.
- **Los mensajes de otras sesiones** (por ejemplo, del dispositivo anterior a un canje de C5) conservan su autoría
  invitada y quedan con `clienteId` nulo: no se atribuyen al titular.
- **Presentación:** en la vista de la cuenta, todo mensaje con `autorInvitado = true` muestra «Enviado como invitado»,
  sea de la sesión vinculante o no, así ningún mensaje anterior aparece como escrito desde la cuenta. La vista del
  negocio no cambia. La proyección sigue sin exponer `autorTipo/autorRef`. `chatRevision` no cambia, porque el
  historial visible no cambia.
- **Efecto en el borrado de cuenta:** los mensajes atribuidos se enmascaran con la regla actual (con su adjunto según
  la retención). Los de otras sesiones no los toca el borrado: su retención queda en C7 (§11).
- **Adjuntos:** sin cambios. Un adjunto pendiente de la sesión invitada ya no se puede confirmar, porque la
  revalidación invitada falla, y lo limpia el cleanup vigente.

## 6. Concurrencia

Cada caso se prueba sobre PostgreSQL con dos conexiones y en los dos órdenes, forzados reteniendo el bloqueo del
pedido desde otra conexión (técnica de H-C5-04).

| Contra | Vinculación primero | La otra operación primero |
|---|---|---|
| Otra vinculación, misma cuenta | La segunda responde 200 idempotente | Igual |
| Otra vinculación, otra cuenta | La segunda, 404 | La primera, 404 |
| Canje de C5 desde otro navegador | Canje 404 y reserva liberada (clave revocada) | Acceso vinculante revocado por canje → vinculación 404 |
| Cancelación del invitado | Cancelación 404 | Se cancela con el permiso vigente y después se vincula el pedido cerrado |
| Confirmación de recepción del invitado | Confirmación 404 | Se confirma; vinculación sin cambios de tarifa; tarifa acumulada una vez |
| Cambio de estado del negocio | Ambas aplican; la vinculación no toca el estado | Igual |
| Mensaje del invitado | Mensaje 404 | Se guarda con `autorRef` = sesión y la vinculación lo atribuye |
| Emisión o regeneración de clave | Emisión 404 | La clave nueva queda revocada por la vinculación |
| Borrado de la cuenta | Pedido no terminal → borrado bloqueado; terminal → saneado, `vinculadoClienteId` nulo, `vinculadoEn` intacto | Cuenta inexistente → vinculación 401/404, sin efectos |
| Revocación de la sesión invitada | Sesión revocada; el pedido ya es de la cuenta | Vinculación 404 |
| Cierre de sesión de la cuenta | Vinculado | Vinculación 401 |
| Marcado de leídos del negocio o de la cuenta | Ver R1 (F-C3-17) | Ver R1 |

**Borrado de cuenta sin ciclo de bloqueos:** el borrado bloquea `clientes` `FOR UPDATE` y después actualiza los
pedidos con `clienteId` = cuenta. Mientras la vinculación no haga commit, el pedido invitado no cumple ese predicado
y el borrado no lo espera; la vinculación espera el `FOR SHARE` de `clientes`, y si el borrado terminó, no encuentra
la cuenta y responde sin efectos. Se prueba en los dos órdenes.

## 7. Revocación exclusiva

Sólo se revocan el acceso invitado del pedido vinculado, su clave, sus reservas y sus sockets (`revocar-acceso`, nunca
`revocar-sesion`). Los demás pedidos de la sesión conservan acceso, clave, chat y sala, y la sesión sigue vigente.
Prueba: sesión con P1 y P2, vincular P1; P2 intacto en detalle, chat, clave y tiempo real.

## 8. Interfaz y cachés

- **Dónde:** en el detalle de un pedido de la pestaña Invitado, botón «Vincular a mi cuenta», sólo con una cuenta
  cliente abierta y un pedido sin vincular. Sin cuenta no aparece (P7).
- **Diálogo previo:** el pedido pasa a la cuenta abierta (correo parcialmente oculto); deja de verse como invitado en
  este y en cualquier otro dispositivo; la clave guardada deja de servir; no cambian estado, importes ni tarifa; los
  mensajes anteriores quedan marcados como enviados como invitado; **es irreversible**.
- **Reautenticación:** §3. Al volver se reabre el diálogo sin confirmar solo.
- **Al recibir 200:** se invalidan las consultas invitadas (resumen, primera página, detalle y chat de ese pedido) y
  las de pedidos de la cuenta; el chat invitado sale de la sala; «Mis pedidos» pasa a la pestaña Cuenta y abre el
  pedido con la ruta de la cuenta. La burbuja sigue visible por la sesión de cuenta.
- **Otras pestañas del mismo navegador:** G3 cierra el chat invitado y la próxima lectura recibe el 404 uniforme,
  con el texto «ya no disponible» de F-C5-02.
- Sin sondeos nuevos.

## 9. Conservación

No cambian: estado, ítems, importes, tarifa, `deudaAcumulada`, `confirmado`, fechas, pagos, operaciones y
movimientos financieros, reservas de stock (R3A), inventario, auditorías anteriores, adjuntos (objetos y estados),
texto y orden del chat, notificaciones existentes ni `pedidos_invitado.sesionOrigenId`. No hay puntos ni beneficios
retroactivos. Las pruebas comparan una foto de esas tablas antes y después, salvo las columnas de §4.

**Plazos de conservación:** la vinculación no cambia los relojes de retención de los datos capturados como invitado
(alias y destino, mensajes de otras sesiones, accesos y claves como auditoría de 180 días). Esto ajusta la frase de
F19-C §5.3 «los pedidos vinculados siguen la política de cuenta» (P4). El borrado de la cuenta sí sanea antes los
datos personales del pedido vinculado, como cualquier pedido de cuenta; eso acorta, no extiende, la conservación.

## 10. Pruebas y certificación

**Unitarias:** guarda reciente (9:59, 10:00 y 10:01 min, vencida, otro tipo de usuario, método no admitido o nulo);
contrato estático (nadie actualiza `createdAt` ni el método; la migración legacy sólo cambia el token); validación
del cuerpo.

**Integración con las rutas reales sobre PostgreSQL:**
- vinculación de un pedido abierto y de pedidos entregado y cancelado dentro de la ventana, con compras OFF;
- todos los 404 de §4, los 401, el 403 y el 400;
- efectos exactos: CAS, columnas nuevas, acceso con motivo `vinculacion`, clave `REVOCADA` con `vinculacion`,
  reservas liberadas, sólo los mensajes de la sesión vinculante con `clienteId`, auditoría sin datos personales y
  foto sin otros cambios;
- P2 de la misma sesión intacto;
- exclusión permanente después de borrar la cuenta: detalle, acciones y chat de C1/C3, emisión y canje con una clave
  previa de C5, token y sala de C4 → 404;
- trigger: re-vincular, cambiar la fecha o `sesionOrigenId` falla; el `SET NULL` de la FK conserva `vinculadoEn`;
- borrado de cuenta: pedido vinculado terminal saneado, mensajes atribuidos enmascarados, mensajes de otras sesiones
  intactos; pedido vinculado no terminal bloquea el borrado;
- después de vincular, las notificaciones de estado van a la cuenta.

**Concurrencia:** la matriz completa de §6.

**Tiempo real:** publicación de `revocar-acceso` después del commit con el seudónimo correcto; G2 excluye el pedido
vinculado.

**Interfaz (happy-dom):** botón sólo con cuenta; diálogo con avisos; 401 de reautenticación → navegación con el
`pedidoId`; al volver no confirma solo; 200 → invalidaciones y cambio de pestaña; etiqueta «Enviado como invitado».

Los archivos nuevos se agregan al workflow del CI.

**Certificación manual en TESTING** (con una ventana breve de compras invitadas para crear los pedidos y una cuenta QA
que se pueda borrar):

| Prueba | Qué se comprueba |
|---|---|
| MC6-1 | Vincular un pedido abierto con login reciente por contraseña: pasa a Cuenta, desaparece de Invitado y el chat sigue en la cuenta |
| MC6-2 | Con una sesión de más de 10 min pide confirmar identidad; al volver hay que confirmar otra vez |
| MC6-3 | Reautenticación con Google |
| MC6-4 | Pedido cerrado dentro de la ventana, con compras OFF |
| MC6-5 | P2 de la misma sesión sigue como invitado, con chat y clave intactos |
| MC6-6 | Expulsión del chat invitado con el socket conectado (`sockets=1`) y 404 posterior |
| MC6-7 | La clave guardada antes de vincular da 404 en otro navegador |
| MC6-8 | Borrar la cuenta QA con un pedido vinculado terminal: no reaparece como invitado y `vinculadoEn` se conserva |

Una consulta SQL de sólo lectura verifica las invariantes: `vinculadoClienteId ⇒ vinculadoEn`;
`Pedido.clienteId = vinculadoClienteId` cuando ambos existen; ningún acceso vigente ni clave `ACTIVA` en un pedido
vinculado; mensajes atribuidos sólo de la sesión vinculante; sin cambios financieros ni de stock.

## 11. Dependencias

- **C7:** tiene que recorrer `pedidos_invitado` también para los vinculados y aplicar los plazos invitados a los datos
  de la etapa invitada (P4), incluidos los mensajes de otras sesiones que el borrado de cuenta no toca. Purga de
  accesos y claves revocados por `vinculacion` a los 180 días, con `SKIP LOCKED`.
- **F19-D:** después de vincular, `/api/denuncias` funciona con el `clienteId`; antes sigue F-C5-04 (obligatorio antes
  de Production). La vinculación no debe borrar ni eludir restricciones sobre la sesión o el navegador invitado, y su
  auditoría alimenta la moderación.
- **F-C3-17:** C6 agrega una escritura en `chat_mensajes` bajo el bloqueo del pedido (ver R1).
- **F-C5-01:** C6 toca el predicado del resolver de C1 (§4.1); es el momento natural para pasar su revalidación a la
  hora posterior al bloqueo (P6).
- Siguen obligatorios antes de Production: F-C3-12, F-C3-17, F-C5-04, F-C3-13 y los demás registrados.

## 12. Decisiones pendientes

| Id | Pregunta | Recomendación |
|---|---|---|
| P1 | ¿La sesión creada al verificar el correo cuenta como autenticación reciente? | No, para cumplir D-C6-4 al pie de la letra. Requiere `sesiones.metodoAutenticacion` en M84. La alternativa (contarla) evita la columna y simplifica «me registro y vinculo». |
| P2 | Google: ¿alcanza `prompt=consent` o se exige `max_age=600` y se verifica `auth_time`? | `prompt=consent` en C6 y registrar R2. `max_age` agrega dependencia del token de identidad. |
| P3 | ¿Atribuir a la cuenta los mensajes de la sesión vinculante o ninguno? | Los de la sesión vinculante: así el borrado de cuenta los cubre. Ninguno es más simple, pero deja esos mensajes fuera del derecho de borrado de la cuenta. |
| P4 | Retención de los datos de la etapa invitada en un pedido vinculado | Conservar los plazos invitados (ajusta F19-C §5.3), como pide D-C6-2. |
| P5 | F-C3-17 | Resolverlo dentro del ciclo de C6, antes de su certificación. |
| P6 | F-C5-01 en C1 | Corregirlo en C6, porque se toca el mismo predicado. |
| P7 | ¿Sugerir «Ingresá para guardarlo en tu cuenta» a un invitado sin cuenta? | No en C6; queda como mejora de UX. |

## 13. Riesgos

- **R1 — Bloqueos con F-C3-17.** El GET de la cuenta (y posiblemente el del negocio) actualiza `chat_mensajes` antes
  de bloquear el pedido. La vinculación bloquea el pedido y después actualiza mensajes del mismo pedido: puede haber
  un interbloqueo si coinciden. Mitigación: reintento acotado y P5.
- **R2 — Google sin contraseña.** Con la sesión de Google abierta, la reautenticación prueba el control de esa sesión,
  no una contraseña nueva.
- **R3 — Navegador compartido.** Los mensajes de la sesión vinculante se atribuyen a quien vincula desde ese
  navegador con una autenticación reciente. Es la mejor evidencia disponible; la etiqueta «Enviado como invitado»
  evita presentarlos como escritos desde la cuenta.
- **R4 — Trigger y FK.** El `SET NULL` del borrado pasa por el trigger; se prueba explícitamente.
- **R5 — Rollback.** Después de M84, el código anterior no tiene la exclusión de §4.1. Sin accesos ni clave no hay
  re-concesión posible, pero se documenta.
- **R6 — Login con cookie invitada.** Si el login borrara la cookie invitada, la vinculación sería imposible tras
  reautenticar. Se prueba.
- **R7 — Borrado bloqueado.** Vincular un pedido no terminal impide borrar la cuenta hasta que termine; es el
  comportamiento vigente para pedidos de cuenta y se informa en el diálogo.

## 14. Archivos previstos

- `prisma/migrations/<fecha>_t7_f19_c6_vinculacion_invitado/migration.sql` y `prisma/schema.prisma`.
- `src/lib/auth.ts` y las cuatro rutas de autenticación, sólo si se adopta P1.
- Nuevos: `src/lib/sesion-cliente-reciente.ts`, `src/lib/pedidos-invitado-vinculacion.ts`,
  `src/app/api/cliente/pedidos/vincular-invitado/route.ts`.
- Predicado de §4.1: `src/lib/sesion-invitado.ts`, el servicio de recuperación de C5, el token y la sala de C4 y la
  consulta de destinatarios de G2.
- Interfaz: detalle del pedido invitado, `use-pedidos-invitado.ts`, la sección «Mis pedidos» y la burbuja de mensajes.
- Pruebas nuevas y el workflow del CI. Sin cambios en el servicio de chat.
