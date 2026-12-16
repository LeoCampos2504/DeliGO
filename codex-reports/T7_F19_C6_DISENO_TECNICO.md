# T7-F19-C6 — Vinculación de un pedido invitado a una cuenta · Diseño técnico

**Estado:** DISEÑO, REVISIÓN 1, PARA REVISIÓN INDEPENDIENTE (2026-12-16). Sin código ni migración. Base relevada: rama
funcional `4f4f20ce`, TESTING `e8be76a9`, 83 migraciones. Actualiza F19-C §5.1–§5.2 y la fila C6 de §7
([T7_F19_C_DISENO_TECNICO.md](T7_F19_C_DISENO_TECNICO.md)). La migración prevista allí como «82» pasa a ser **M84**.
La revisión 1 resuelve H-C6-01 a H-C6-05 e incorpora P1–P7 (§15).

## 0. Decisiones del operador (2026-12-16)

| Id | Decisión |
|---|---|
| D-C6-1 | Vinculación individual por pedido. Nunca automática ni masiva (tampoco al recuperar con C5 ni al iniciar sesión). |
| D-C6-2 | Se pueden vincular pedidos cerrados dentro de su ventana válida, sin modificar estados, importes, tarifa ni plazos de conservación. |
| D-C6-3 | Se puede vincular con las compras invitadas OFF. |
| D-C6-4 | Exige autenticación real reciente de hasta 10 minutos, por contraseña o Google. |
| D-C6-5 | Irreversible, incluso después del borrado de la cuenta. |
| P1 | La verificación de correo **no** cuenta como autenticación reciente. |
| P2 | Google exige evidencia verificable de autenticación reciente. |
| P3 | Sólo se asocian los mensajes de la sesión vinculante, y sólo para gestionar su borrado, sin tocar la autoría. |
| P4 | Se conservan los plazos originales de retención de los datos de la etapa invitada. |
| P5 | F-C3-17 se resuelve dentro del ciclo de C6. |
| P6 | Se corrige el residuo de F-C5-01 en C1. |
| P7 | El acceso promocional para visitantes sin cuenta queda diferido. |

## 1. Baseline relevado

- **Sesiones de cuenta (`sesiones`):** `createdAt` y `expiresAt` fijos, sin renovación; sólo `findSesionByToken` migra
  un token legacy a hash. Se crean en `auth/login`, `auth/google/callback`, `auth/google/consent` y
  `auth/verify-email`. La tabla no registra el método ni el instante real de autenticación.
- **Google (hoy):** `response_type=code`, `scope=openid email profile`, `prompt=consent`, `state` en cookie (10 min),
  sin `nonce` ni PKCE. El callback canjea el código y lee la identidad de **`userinfo`**: no valida el `id_token` ni el
  instante de autenticación. `prompt=consent` sólo fuerza la pantalla de permisos.
- **Google (documentación, consultada el 2026-12-16):**
  - `auth_time` existe como claim del `id_token` desde junio de 2026, sólo para apps **verificadas y en producción** con
    «Session age claims» activado (Google Auth Platform → Settings → Advanced Settings). Está apagado por defecto.
  - Se pide con `claims={"id_token":{"auth_time":{"essential":true}}}`. Los ejemplos de Google usan
    `response_type=id_token`; para el flujo con código no hay ejemplo, y hay que confirmarlo con una prueba real.
  - El documento de descubrimiento no anuncia `auth_time` ni `claims_parameter_supported`. `max_age` y
    `prompt=login` no figuran en lo leído.
  - Google declara que no admite pedidos de reautenticación de la cuenta: `auth_time` es una señal de sólo lectura
    sobre el último inicio de sesión en Google y no hay forma de obligar a Google a pedir la contraseña.
  - El `id_token` es un JWT RS256 que se valida con las claves de `https://www.googleapis.com/oauth2/v3/certs`.
- **Cuentas sólo Google:** tienen `password` nulo (`PUT /api/cliente/password` las rechaza). El flujo
  `forgot-password` → `reset-password` existente puede darles una contraseña.
- **Cookies:** la de cuenta y la invitada son `httpOnly`, `secure`, `SameSite=Lax`. Las rutas invitadas rechazan otro
  origen con `rechazarMutacionInvitadoDeOtroOrigen`.
- **Acceso invitado (C1):** sesión invitada y acceso `FOR SHARE`, ventana de 30 días, familia (`clienteId` nulo, no
  mesa). Un único acceso activo por pedido (H5 de C4).
- **Autoría (C3-C):** un mensaje del invitado tiene `remitente = 'cliente'`, `autorInvitado = true`,
  `autorTipo = 'invitado'`, `autorRef` = sesión invitada que lo escribió, y `clienteId` nulo.
- **Consumidores de `chat_mensajes.clienteId`** (relevados para H-C6-03):
  - escritores de la cuenta (`adjuntos-chat/mensajes.ts`, `autoridad.ts`): lo ponen como **autor** del mensaje;
  - borrado de cuenta: enmascara `clienteId = X AND remitente = 'cliente'` y anula los restos;
  - `limpieza.ts` (`finalizarMensajesDeCuentasEliminadas`): trata `remitente = 'cliente' AND clienteId IS NULL` como
    mensaje de una cuenta eliminada, salvo los invitados sin enmascarar (`autorInvitado AND enmascaradoEn IS NULL`);
  - la proyección enmascara por la misma regla (defensa en profundidad de 19-B0.2D1);
  - `verificador-m82.ts` comprueba las invariantes de autoría de M82.

  Conclusión: hoy `chat_mensajes.clienteId` significa «la cuenta que escribió el mensaje». Ponerlo en un mensaje escrito
  como invitado lo convertiría en mensaje de la cuenta para todos esos consumidores. **C6 no lo usa** (§5).
- **Marcado de leídos y bloqueos (F-C3-17):** el GET de `chat/mensajes` (cuenta y negocio) y los dos GET de PyR
  actualizan `chat_mensajes` y después el pedido; el GET invitado (`chat-invitado.ts`) ya bloquea el pedido primero; la
  limpieza va pedido → mensajes; el borrado de cuenta corre en SERIALIZABLE y bloquea `clientes`, pedidos y mensajes.
- **F-C3-12:** `client-account-deletion.test.ts` tiene 21 fallos porque su mock de `$queryRaw` no admite `Prisma.sql`
  desde A1; no está en el CI.
- **AuditLog:** `userId`, `userType`, `accion`, `recurso`, `recursoId`, `detalle` (JSON).

## 2. Migración M84 (aditiva, sin backfill)

### 2.1 `pedidos_invitado`

- `"vinculadoClienteId" TEXT NULL` con FK a `clientes(id)` `ON DELETE SET NULL ON UPDATE CASCADE`.
- `"vinculadoEn" TIMESTAMP(3) NULL`.
- `CHECK pedidos_invitado_vinculo_check ("vinculadoClienteId" IS NULL OR "vinculadoEn" IS NOT NULL)`.
- Índice parcial `("vinculadoClienteId") WHERE "vinculadoClienteId" IS NOT NULL`.

### 2.2 Evidencia de autenticación reciente

Tabla nueva `autenticaciones_recientes`, en lugar de columnas en `sesiones`:
- `id`, `sesionId` (FK `sesiones(id)` `ON DELETE CASCADE`), `clienteId` (FK `clientes(id)` `ON DELETE CASCADE`),
  `metodo` (`CHECK IN ('password', 'google')`), `autenticadaEn TIMESTAMP(3)` (instante real de la autenticación),
  `registradaEn TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP`.
- `CHECK (autenticadaEn <= registradaEn + interval '1 minute')`, para no admitir instantes en el futuro.
- Índice `(sesionId, autenticadaEn DESC)`.
- Purga: las filas de más de 24 h se borran en el mantenimiento existente; la cascada borra las de sesiones cerradas.

`sesiones` no cambia. `createdAt` e `iat` **nunca** sirven como instante de autenticación.

### 2.3 `chat_mensajes`: alcance de borrado

- `"borradoConClienteId" TEXT NULL` con FK a `clientes(id)` `ON DELETE SET NULL`.
- `CHECK chat_mensajes_borrado_con_check ("borradoConClienteId" IS NULL OR ("autorInvitado" AND "remitente" =
  'cliente' AND "clienteId" IS NULL))`.
- Índice parcial `("borradoConClienteId") WHERE "borradoConClienteId" IS NOT NULL`.

No es autoría: sólo dice que el mensaje se borra junto con esa cuenta (§5).

### 2.4 Triggers de invariantes (precedente: migraciones de caja de F10)

1. **`pedidos_invitado` `BEFORE UPDATE`:** rechaza cambiar `vinculadoEn` una vez no nulo; poner `vinculadoEn` sin
   `vinculadoClienteId`; asignar un `vinculadoClienteId` no nulo si `OLD.vinculadoEn` ya no era nulo (re-vincular
   después del borrado); cambiar `vinculadoClienteId` entre dos valores no nulos; cambiar `pedidoId` o
   `sesionOrigenId`; y, en la primera vinculación, que `pedidos.clienteId` no sea nulo. Admite el paso de no nulo a
   `NULL` con `vinculadoEn` intacto (el `SET NULL` de la FK).
2. **`pedidos` `BEFORE UPDATE OF "clienteId"`**, con `WHEN (OLD."clienteId" IS DISTINCT FROM NEW."clienteId")`: si el
   pedido tiene fila en `pedidos_invitado`, sólo admite `NEW.clienteId = vinculadoClienteId` (la vinculación, que
   escribe primero `pedidos_invitado`) o `NULL` (el borrado de cuenta). Impide asignar el pedido a otra cuenta y
   reasignarlo después del borrado.
3. **`accesos_pedido_invitado`, `claves_recuperacion_invitado` y `reservas_canje_invitado`** `BEFORE INSERT OR UPDATE`:
   rechazan dejar vigente un acceso (`revocadoEn` nulo), una clave `ACTIVA` o una reserva sin consumir ni liberar en un
   pedido con `vinculadoEn` no nulo.

Estos triggers sostienen las invariantes aunque se revierta el código (§9.2).

### 2.5 Procedimiento

El mismo de M83: conteo, respaldo, ensayo aislado con PostgreSQL 18.7, verificador de catálogo e invariantes y
Postdeploy. El código anterior no escribe ninguna columna nueva, así que los triggers 1 y 3 no lo afectan; el 2 sólo
actúa sobre pedidos invitados, que el código anterior nunca reasigna.

## 3. Autenticación reciente (H-C6-01)

### 3.1 Regla

Una solicitud tiene autenticación reciente si existe una fila de `autenticaciones_recientes` para su sesión de cuenta
vigente, con `metodo` `password` o `google` y `autenticadaEn >= clock_timestamp() - 10 min`. Se lee dentro de la
transacción, con `clock_timestamp()` (lección de F-C5-01). La verificación de correo, el login normal con Google y el
consentimiento no generan evidencia (P1).

### 3.2 Contraseña

- `POST /api/auth/reautenticar` con `{ password }`: mismo origen, sesión de cuenta vigente, límite de intentos como el
  de `cliente/password`, comparación con el hash existente. Si coincide, inserta la evidencia con
  `autenticadaEn` = hora del servidor. No crea ni rota la sesión.
- `auth/login` con contraseña también inserta la evidencia para la sesión que crea.

### 3.3 Google: evidencia verificable

**Inicio** `GET /api/auth/google/reautenticar`:
- exige una sesión de cuenta vigente de una cuenta con `googleId`;
- genera `state` y `nonce` aleatorios (32 bytes cada uno) y un verificador PKCE;
- los guarda en una cookie `httpOnly` firmada (con la infraestructura de `google-oauth-pending.ts`) atada al hash de
  la sesión de cuenta, al `clienteId` y al propósito `reautenticacion`, con vencimiento de 10 min;
- redirige con `response_type=code`, `scope=openid email`, `prompt=select_account`, `login_hint` = correo de la cuenta,
  `nonce`, `code_challenge` (S256) y `claims={"id_token":{"auth_time":{"essential":true}}}`, sin `access_type=offline`.

**Callback propio** `/api/auth/google/reautenticar/callback` (requiere registrar la URI en el cliente OAuth de cada
entorno):
1. cookie firmada válida y vigente, `state` igual en tiempo constante, y la sesión de cuenta actual es la misma a la
   que se ató;
2. canje del código con el verificador PKCE;
3. `id_token`: firma RS256 con las claves de Google (caché por `kid`, recarga ante un `kid` desconocido), `iss` en
   `https://accounts.google.com` o `accounts.google.com`, `aud` igual al client id (y `azp`, si viene), `exp` futuro,
   `iat` no futuro (tolerancia 60 s), `nonce` igual al guardado, `sub` igual a `clientes.googleId`,
   `email_verified = true`;
4. `auth_time` presente y numérico, no futuro (tolerancia 60 s), y `ahora - auth_time <= 600 s`. **Nunca** se usa
   `iat` ni `createdAt` en su lugar;
5. si todo pasa, inserta la evidencia con `autenticadaEn = auth_time`. No crea ni rota la sesión, y no lee `userinfo`.

**Si `auth_time` falta:** la app no está verificada, el claim está apagado o no llega en el flujo con código. La
interfaz explica que no se pudo confirmar la identidad con Google y ofrece la alternativa decidida en §3.4.

**Si `auth_time` es viejo:** Google no admite forzar la reautenticación. La interfaz indica cerrar la sesión de Google
en el navegador, volver a entrar y reintentar; con la app verificada, eso siempre produce un `auth_time` nuevo.

### 3.4 Viabilidad para cuentas sólo Google: decisión del operador (G1)

La vía de §3.3 sólo está garantizada si las dos apps OAuth (TESTING y Production) están verificadas, en producción y con
«Session age claims» activado, y si una prueba real confirma que `auth_time` llega en el flujo con código. Hasta
confirmarlo:

| Opción | Cómo | Costo y riesgo |
|---|---|---|
| G1-A (recomendada) | `auth_time` de §3.3. Etapa 0: el operador verifica la configuración y una prueba manual confirma el claim | Depende de la verificación de Google; con `auth_time` viejo el usuario cierra y abre su sesión de Google |
| G1-B | Si G1-A no es posible, la cuenta sólo Google crea una contraseña con el flujo existente `forgot-password` → `reset-password` y se reautentica con ella | Sin código nuevo de Google; agrega un paso por correo y una contraseña que el usuario no tenía |
| G1-C | Código de un solo uso enviado al correo verificado de la cuenta | Prueba el control del correo, no una autenticación con Google o contraseña; choca con el espíritu de P1 |
| G1-D | Las cuentas sólo Google no pueden vincular hasta completar G1-A | No cumple el requisito de una vía viable |

Recomendación: G1-A con G1-B como respaldo documentado mientras la verificación no esté confirmada.

### 3.5 Flujo de interfaz

Si la ruta responde 401 `REAUTENTICACION_REQUERIDA`, un diálogo pide la contraseña (§3.2) o lleva al flujo de Google
(§3.3), guardando el `pedidoId` (no es credencial) en `sessionStorage`. Al volver se reabre el diálogo de vinculación y
**el usuario tiene que confirmar otra vez**: nunca se vincula sola (D-C6-1). Ni la reautenticación ni el login tocan
la cookie invitada; se prueba (R6).

## 4. Ruta `POST /api/cliente/pedidos/vincular-invitado` (H-C6-02)

**Cuerpo:** sólo `{ pedidoId }` (claves estrictas). JSON mal formado o claves extra → 400.

**Comprobaciones comunes, sin efectos:** mismo origen (modo estricto) → si no, 403; cookie de cuenta de un cliente con
sesión vigente → si no, 401 `SESION_REQUERIDA`; `pedidoId` con formato válido → si no, 404. **La cookie invitada no se
exige acá.**

**Transacción**, con el orden global «pedido primero»:
1. `pedidos` `FOR UPDATE`; `pedidos_invitado` `FOR UPDATE`; `clientes` `FOR SHARE`; `sesiones` de cuenta `FOR SHARE`.
   Si el pedido o su fila invitada no existen → 404.
2. **Rama A, reintento idempotente.** Si `vinculadoEn` no es nulo:
   - `vinculadoClienteId` = cuenta autenticada **y** `pedidos.clienteId` = cuenta autenticada → 200 `vinculado`, sin
     efectos. No exige cookie invitada ni autenticación reciente: sólo confirma al titular actual algo que ya es suyo.
   - cualquier otro caso (otra cuenta, cuenta borrada, o titularidad incoherente) → 404.
3. **Rama B, vinculación nueva.** Si `vinculadoEn` es nulo:
   1. `pedidos.clienteId` nulo y no mesa → si no, 404;
   2. cookie invitada presente; sesión invitada `FOR SHARE` y su acceso `FOR UPDATE`, con el predicado completo de C1 y
      `clock_timestamp()` (sesión no revocada, acceso vigente, ventana, familia y `vinculadoEn` nulo) → si no, 404;
   3. autenticación reciente (§3.1) de **esta** sesión de cuenta → si no, 401 `REAUTENTICACION_REQUERIDA`;
   4. efectos, en este orden:
      1. `pedidos_invitado`: `vinculadoClienteId` = cuenta, `vinculadoEn = clock_timestamp()`;
      2. `UPDATE pedidos SET "clienteId" = cuenta WHERE id = $1 AND "clienteId" IS NULL` (una fila). Ningún otro campo;
      3. accesos no revocados del pedido: `revocadoEn`, `motivoRevocacion = 'vinculacion'`. La sesión invitada no se
         revoca y sus demás accesos no cambian;
      4. clave `ACTIVA` → `REVOCADA` con motivo `vinculacion`, y sus reservas pendientes se liberan como en la
         regeneración de C5;
      5. mensajes de la sesión vinculante: §5;
      6. `AuditLog`: `accion = 'pedido.invitado_vinculado'`, `detalle` = `{ sesionInvitadaId, mensajesAsociados,
         claveRevocada, estadoPedido, metodoAutenticacion }`, sin datos personales ni claves.
4. Después del commit de la rama B: orden `revocar-acceso` (G3) para el pedido y la sesión vinculante.

**Respuestas:** 200 `{ estado: 'vinculado', pedidoId }` en ambas ramas; 400; 401 `SESION_REQUERIDA` o
`REAUTENTICACION_REQUERIDA`; 403; 404 uniforme. Un reintento acotado ante `40P01`/`40001`. Sin presupuesto nuevo.

**CSRF:** `SameSite=Lax` en ambas cookies, verificación estricta de origen y sólo `POST`.

### 4.1 Exclusión permanente

`vinculadoEn IS NULL` se agrega al predicado invitado en el resolver de C1 (detalle, listas, acciones de C3-B y chat
de C3-C), en la emisión, la reserva y la confirmación de C5, y en el token, la sala y G2 de C4. Junto con P6, el
resolver de C1 pasa a revalidar con la hora posterior al bloqueo.

## 5. Mensajes: asociación para el borrado, sin autoría (H-C6-03)

- **Nunca se escriben** `clienteId`, `remitente`, `autorInvitado`, `autorTipo`, `autorRef`, texto ni adjuntos de un
  mensaje existente.
- **Asociación:** `UPDATE chat_mensajes SET "borradoConClienteId" = cuenta WHERE "pedidoId" = $1 AND "autorTipo" =
  'invitado' AND "autorRef" = sesión vinculante AND "enmascaradoEn" IS NULL`. Como `clienteId` sigue nulo, ningún
  consumidor de §1 lo toma como mensaje de la cuenta.
- **Qué significa:** sólo que, si la cuenta se borra, esos mensajes se enmascaran con ella. No dice quién los escribió.
  Una sesión es un navegador, no una persona: en un navegador compartido la asociación puede incluir mensajes de otra
  persona. Por eso no se presenta en ninguna interfaz, exportación ni moderación como autoría, y el efecto de un borrado
  es enmascarar (proteger datos), con las retenciones de C3-A1 conservando la evidencia que haga falta.
- **Mensajes de otras sesiones** (por ejemplo, del dispositivo anterior a un canje de C5): sin asociación; siguen los
  plazos invitados de C7 (P4).
- **Borrado de cuenta:** pasa a enmascarar `(clienteId = X OR borradoConClienteId = X) AND remitente = 'cliente'`,
  escribe `enmascaradoEn` y decide los adjuntos con la regla actual de retención. Después, el `SET NULL` de la FK limpia
  la asociación; el mensaje queda enmascarado y `limpieza.ts` lo puede finalizar porque cumple
  `enmascaradoEn IS NOT NULL`.
- **Presentación:** en la vista de la cuenta, todo mensaje con `autorInvitado = true` muestra «Enviado como invitado».
  La vista del negocio no cambia. La proyección no expone `autorTipo`, `autorRef` ni `borradoConClienteId`.
  `chatRevision` no cambia.
- **Adjuntos:** sin cambios. Un adjunto pendiente de la sesión invitada no se puede confirmar después de vincular y lo
  limpia el cleanup vigente.

## 6. F-C3-17 y F-C3-12 dentro del ciclo (H-C6-04)

**Objetivo:** un único orden **pedido → mensajes** para toda escritura en filas existentes de `chat_mensajes`.

- **Marcado de leídos:** el GET de `chat/mensajes` (cuenta y negocio) y los GET de PyR (Operaciones y Terminal) toman
  `SELECT … FROM pedidos WHERE id = $1 FOR UPDATE` antes del `updateMany` de leídos y del aumento de `chatRevision`. El
  GET invitado ya lo hace. Si no hay nada que marcar, no se bloquea (lectura previa sin bloqueo y bloqueo sólo cuando
  hay mensajes no leídos), para no serializar lecturas.
- **Borrado de cuenta:** después de bloquear `clientes`, bloquea los pedidos afectados en orden de id
  (`ORDER BY id FOR UPDATE`): los pedidos de la cuenta **y** los pedidos de los mensajes asociados por §5. Recién después
  bloquea mensajes. Sigue en SERIALIZABLE con su reintento.
- **Limpieza (`limpieza.ts`):** ya va pedido → mensajes; se verifica que sus lotes bloqueen pedidos en orden de id.
- **Vinculación:** pedido → mensajes por construcción.
- **Medición:** una prueba de integración instrumenta `pg_locks` para registrar el orden real de cada ruta antes y
  después del cambio.
- **Pruebas de concurrencia reales** (dos conexiones, ambos órdenes): marcado de leídos contra limpieza, contra borrado
  de cuenta, contra envío de mensajes y contra vinculación. Ninguna termina en `40P01`.
- **F-C3-12:** se corrige el mock de `$queryRaw` para aceptar `Prisma.sql` (sin debilitar aserciones), los 21 casos
  vuelven a pasar y el archivo entra al workflow del CI.
- **Commits separados** (§14): F-C3-12 primero, después F-C3-17 con sus pruebas, antes de cualquier código de C6.

## 7. Concurrencia de la vinculación

Cada caso se prueba sobre PostgreSQL con dos conexiones y en los dos órdenes, forzados reteniendo el bloqueo del pedido
desde otra conexión (técnica de H-C5-04).

| Contra | Vinculación primero | La otra operación primero |
|---|---|---|
| Otra vinculación, misma cuenta | La segunda: rama A, 200 sin efectos | Igual |
| Otra vinculación, otra cuenta | La segunda, 404 | La primera, 404 |
| Canje de C5 desde otro navegador | Canje 404 y reserva liberada | Acceso vinculante revocado por canje → 404 |
| Cancelación del invitado | Cancelación 404 | Se cancela y después se vincula el pedido cerrado |
| Confirmación de recepción del invitado | Confirmación 404 | Se confirma; la tarifa se acumula una vez |
| Cambio de estado del negocio | Ambas aplican; la vinculación no toca el estado | Igual |
| Mensaje del invitado | Mensaje 404 | Se guarda y la vinculación lo asocia (§5) |
| Marcado de leídos (cuenta, negocio, PyR) | Espera; sin `40P01` | La vinculación espera; sin `40P01` |
| Emisión o regeneración de clave | Emisión 404 | La clave nueva queda revocada |
| Borrado de la cuenta | No terminal → borrado bloqueado; terminal → saneado, asociación enmascarada, `vinculadoEn` intacto | Cuenta inexistente → 401/404, sin efectos |
| Revocación de la sesión invitada | Sin efecto sobre el pedido ya vinculado | Vinculación 404 |
| Cierre de sesión de la cuenta | Vinculado | Vinculación 401 |
| Vencimiento de la evidencia (10:00 min) | Vinculado si la evidencia era válida bajo el bloqueo | 401 `REAUTENTICACION_REQUERIDA` |

## 8. Revocación exclusiva

Sólo se revocan el acceso invitado del pedido vinculado, su clave, sus reservas y sus sockets (`revocar-acceso`, nunca
`revocar-sesion`). Los demás pedidos de la sesión conservan acceso, clave, chat y sala, y la sesión sigue vigente.

## 9. Invariantes (H-C6-05)

### 9.1 Estados y reglas

| Estado | `vinculadoEn` | `vinculadoClienteId` | `pedidos.clienteId` |
|---|---|---|---|
| Invitado sin vincular | NULL | NULL | NULL |
| Vinculado | no nulo | cuenta | la misma cuenta |
| Vinculado con la cuenta borrada | no nulo (igual al original) | NULL | NULL |

Reglas, con su garantía:
- I1 `vinculadoClienteId ⇒ vinculadoEn` — CHECK.
- I2 `vinculadoEn` se escribe una vez y no cambia ni vuelve a nulo — trigger 1.
- I3 no se puede re-vincular ni reasignar el pedido a otra cuenta, tampoco después del borrado — triggers 1 y 2.
- I4 `vinculadoClienteId` no nulo ⇒ `pedidos.clienteId` igual — trigger 2 y verificador.
- I5 `vinculadoEn` no nulo ⇒ ningún acceso vigente, ninguna clave `ACTIVA`, ninguna reserva pendiente — trigger 3 y
  verificador.
- I6 `borradoConClienteId` sólo en mensajes invitados con `clienteId` nulo — CHECK; y sólo en pedidos cuyo
  `vinculadoClienteId` es esa cuenta — verificador.
- I7 `sesionOrigenId` nunca cambia — trigger 1.
- I8 cada vinculación tiene su `AuditLog` — verificador.
- I9 ninguna ruta invitada responde por un pedido con `vinculadoEn` no nulo — §4.1 y pruebas.

### 9.2 Rollback

- **De código, con M84 aplicada:** los triggers 1–3 siguen activos. El código anterior no tiene la exclusión de §4.1,
  pero no puede crear accesos, claves ni reservas en un pedido vinculado (trigger 3) ni reasignarlo (trigger 2). Un
  pedido vinculado con la cuenta borrada tiene `clienteId` nulo y el resolver anterior lo vería de la familia invitada,
  pero sin acceso vigente responde 404. El borrado de cuenta anterior no conoce `borradoConClienteId`: esos mensajes no
  se enmascararían en un borrado ocurrido durante el rollback; se documenta y el verificador lo detecta.
- **De la migración:** no se prevé. Si hiciera falta, se quitan triggers, índices y columnas en ese orden, sólo con
  autorización y respaldo previo, y se pierde la marca de vinculación (los pedidos quedan como de la cuenta).

## 10. Interfaz y cachés

- **Dónde:** en el detalle de un pedido de la pestaña Invitado, botón «Vincular a mi cuenta», sólo con una cuenta
  cliente abierta y un pedido sin vincular. Sin cuenta no aparece (P7).
- **Diálogo previo:** el pedido pasa a la cuenta abierta (correo parcialmente oculto); deja de verse como invitado en
  este y en cualquier otro dispositivo; la clave guardada deja de servir; no cambian estado, importes ni tarifa; los
  mensajes anteriores quedan marcados como enviados como invitado; si el pedido sigue abierto, la cuenta no se podrá
  borrar hasta que termine; **es irreversible**.
- **Reautenticación:** §3.5.
- **Al recibir 200:** se invalidan las consultas invitadas (resumen, primera página, detalle y chat de ese pedido) y las
  de pedidos de la cuenta; el chat invitado sale de la sala; «Mis pedidos» pasa a la pestaña Cuenta y abre el pedido con
  la ruta de la cuenta.
- **Otras pestañas del mismo navegador:** G3 cierra el chat invitado y la próxima lectura recibe el 404 uniforme
  (texto de F-C5-02).

## 11. Conservación

No cambian: estado, ítems, importes, tarifa, `deudaAcumulada`, `confirmado`, fechas, pagos, operaciones y movimientos
financieros, reservas de stock (R3A), inventario, auditorías anteriores, adjuntos, texto, autoría y orden del chat,
notificaciones existentes ni `sesionOrigenId`. Sin beneficios retroactivos. **Plazos:** la vinculación no cambia los
relojes de retención de la etapa invitada (P4; ajusta F19-C §5.3). El borrado de la cuenta sanea antes los datos
personales del pedido vinculado, como cualquier pedido de cuenta: acorta, no extiende.

## 12. Pruebas y certificación

**Unitarias:**
- regla de evidencia reciente (9:59, 10:00 y 10:01 min, otra sesión, método no admitido, instante futuro);
- validación del `id_token` con claves de prueba: firma, `iss`, `aud`, `azp`, `exp`, `iat`, `nonce`, `sub`,
  `email_verified`, `auth_time` ausente, viejo, futuro o no numérico; `kid` desconocido; algoritmo distinto de RS256;
- cookie de reautenticación: firma, vencimiento, `state` y atadura a la sesión;
- contrato estático: ninguna ruta usa `createdAt` ni `iat` como instante de autenticación; el login normal con Google,
  el consentimiento y la verificación de correo no insertan evidencia;
- validación del cuerpo de la ruta.

**Integración con las rutas reales sobre PostgreSQL:**
- rama A: reintento del titular sin cookie invitada → 200; cuenta distinta → 404; titularidad incoherente → 404;
- rama B: vinculación de un pedido abierto, entregado y cancelado dentro de la ventana, con compras OFF; los 404, los
  401, el 403 y el 400;
- efectos exactos y foto sin otros cambios; P2 de la misma sesión intacto;
- asociación sólo de los mensajes de la sesión vinculante, con `clienteId` intacto en todos;
- exclusión permanente después del borrado: C1/C3, C5 (emisión y canje con una clave previa) y C4 → 404;
- triggers e invariantes I1–I9, incluido el `SET NULL` de la FK;
- borrado de cuenta: mensajes asociados enmascarados, mensajes de otras sesiones intactos, pedido no terminal bloquea;
- reautenticación con contraseña: límite de intentos y evidencia; con Google, el callback con un `id_token` firmado por
  claves de prueba (sin red);
- notificaciones de estado a la cuenta después de vincular.

**Concurrencia:** la matriz de §7 y las pruebas de F-C3-17 de §6.

**Tiempo real:** `revocar-acceso` después del commit con el seudónimo correcto; G2 excluye el pedido vinculado.

**Interfaz (happy-dom):** botón sólo con cuenta; diálogo y avisos; 401 → reautenticación con el `pedidoId`; al volver
no confirma solo; 200 → invalidaciones y cambio de pestaña; etiqueta «Enviado como invitado»; mensajes de Google
(`auth_time` ausente o viejo).

Todos los archivos nuevos, más `client-account-deletion.test.ts`, entran al workflow del CI.

**Certificación manual en TESTING** (ventana breve de compras invitadas, cuentas QA con contraseña y sólo Google, y una
cuenta QA que se pueda borrar):

| Prueba | Qué se comprueba |
|---|---|
| MC6-0 | Etapa 0: con la app de TESTING configurada, el flujo de Google devuelve un `id_token` con `auth_time` válido |
| MC6-1 | Vincular un pedido abierto con la contraseña recién confirmada: pasa a Cuenta y el chat sigue en la cuenta |
| MC6-2 | Con la evidencia vencida pide confirmar identidad; al volver hay que confirmar otra vez |
| MC6-3 | Cuenta sólo Google: vincular con `auth_time` reciente; con `auth_time` viejo, el mensaje de cerrar y abrir la sesión de Google |
| MC6-4 | Pedido cerrado dentro de la ventana, con compras OFF |
| MC6-5 | P2 de la misma sesión sigue como invitado, con chat y clave intactos |
| MC6-6 | Expulsión del chat invitado con el socket conectado (`sockets=1`) y 404 posterior |
| MC6-7 | La clave guardada antes de vincular da 404 en otro navegador |
| MC6-8 | Borrar la cuenta QA con un pedido vinculado terminal: no reaparece como invitado, `vinculadoEn` se conserva y los mensajes asociados quedan enmascarados |
| MC6-9 | Marcado de leídos y envío simultáneos desde cuenta y negocio sin errores (F-C3-17) |

Una consulta SQL de sólo lectura verifica I1–I9 y que no hubo cambios financieros ni de stock.

## 13. Dependencias

- **C7:** recorre `pedidos_invitado` también para los vinculados y aplica los plazos invitados a los datos de la etapa
  invitada (P4), incluidos los mensajes no asociados. Purga de accesos y claves revocados por `vinculacion` a los
  180 días, con `SKIP LOCKED` y el orden pedido → mensajes de §6.
- **F19-D (obligatorio antes de Production):** F-C5-04 (denuncia de compradores invitados). Además, **la vinculación no
  debe permitir eludir una restricción de comprador invitado**: si la sesión o el navegador tienen una restricción
  vigente, F19-D decide si la vinculación se rechaza o si la restricción se traslada a la cuenta; la vinculación nunca
  borra ni anula restricciones, y su auditoría queda disponible para moderación. C6 deja el punto de extensión en la
  rama B (antes de los efectos) sin implementar la política.
- **Siguen obligatorios antes de Production:** F-C3-12 y F-C3-17 (resueltos en este ciclo), F-C5-04, F-C3-13 y los
  demás registrados.

## 14. Estrategia de implementación por etapas

Cada etapa es un commit (o un grupo pequeño) en la rama funcional con su CI verde y revisión antes de la siguiente.

| Etapa | Contenido | Depende de |
|---|---|---|
| 0 | Configuración de Google (operador): verificación de la app y «Session age claims» en TESTING y Production, URI del callback nuevo; MC6-0 con un script manual de sólo lectura. Decide G1 | — |
| 1 | F-C3-12: mock corregido, 21 casos en verde, archivo al CI | — |
| 2 | F-C3-17: orden pedido → mensajes en marcado de leídos y borrado de cuenta; medición con `pg_locks`; pruebas de concurrencia | 1 |
| 3 | M84 completa (§2) con verificador, ensayo en base efímera y pruebas de triggers e invariantes. Sin uso todavía | 2 |
| 4 | Evidencia de autenticación: `auth/reautenticar`, evidencia en el login con contraseña y flujo de Google con validación del `id_token` | 0 y 3 |
| 5 | Predicado de exclusión y P6 en C1, C3, C4 y C5 | 3 |
| 6 | Ruta de vinculación (ramas A y B), asociación de mensajes y borrado de cuenta con `borradoConClienteId` | 4 y 5 |
| 7 | Interfaz: botón, diálogos, reautenticación, cachés y etiqueta | 6 |
| 8 | Promoción a TESTING (respaldo y ensayo de M84) y certificación MC6-0 a MC6-9 | Autorización |

Las etapas 1 y 2 sirven aunque C6 se postergara, porque F-C3-12 y F-C3-17 son obligatorios antes de Production.

## 15. Cambios de la revisión 1

- **H-C6-01:** evidencia de autenticación en una tabla propia (§2.2); flujo de Google con `state`, `nonce`, PKCE,
  validación completa del `id_token` y `auth_time` (§3.3); viabilidad para cuentas sólo Google como decisión G1 (§3.4).
- **H-C6-02:** la cookie invitada sale de las comprobaciones comunes; ramas A y B separadas; la rama A exige que la
  cuenta coincida con la vinculación y con la titularidad actual del pedido (§4).
- **H-C6-03:** `chat_mensajes.clienteId` no se toca; la asociación para el borrado va en `borradoConClienteId` (§2.3 y
  §5).
- **H-C6-04:** F-C3-17 y F-C3-12 como etapas previas y separadas, con medición y concurrencia reales (§6 y §14).
- **H-C6-05:** triggers sobre `pedidos_invitado`, `pedidos` y las tablas de acceso, invariantes I1–I9 y rollback (§2.4
  y §9).
- **P1:** sin columna en `sesiones`; la verificación de correo nunca genera evidencia.

## 16. Decisiones pendientes y riesgos

**Decisiones pendientes:**

| Id | Pregunta | Recomendación |
|---|---|---|
| G1 | Vía para cuentas sólo Google (§3.4) | G1-A, con G1-B como respaldo mientras no se confirme la verificación de Google |
| G2 | ¿Callback nuevo de Google o rama dentro del callback actual? | Callback nuevo: aísla la validación del `id_token` del login normal; requiere registrar la URI en ambos entornos |
| F1 | Restricción de F19-D al vincular: ¿rechazar o trasladar a la cuenta? | Decidir en F19-D; C6 deja el punto de extensión |

**Riesgos:**
- **R1 — Bloqueos:** mitigado por la etapa 2 y el reintento acotado; queda la latencia de bloquear el pedido al marcar
  leídos, limitada a cuando hay mensajes no leídos.
- **R2 — Google:** sin verificación de la app no hay `auth_time`; con `auth_time` viejo no se puede forzar la
  reautenticación. G1 lo decide.
- **R3 — Navegador compartido:** la asociación para el borrado puede incluir mensajes de otra persona; nunca se presenta
  como autoría y su efecto es enmascarar.
- **R4 — Triggers en tablas activas:** el de `pedidos` sólo actúa cuando cambia `clienteId` y hace una búsqueda por
  clave; se mide en el ensayo.
- **R5 — Rollback de código:** §9.2.
- **R6 — Cookie invitada:** ni la reautenticación ni el login la borran; se prueba.
- **R7 — Borrado bloqueado:** vincular un pedido abierto impide borrar la cuenta hasta que termine; se avisa en el
  diálogo.
- **R8 — Dependencia externa:** el comportamiento de `auth_time` en el flujo con código no está documentado con
  ejemplos; la etapa 0 lo confirma antes de escribir código de Google.

## 17. Archivos previstos

- `prisma/migrations/<fecha>_t7_f19_c6_vinculacion_invitado/migration.sql`, `prisma/schema.prisma` y un verificador.
- F-C3-12: `src/lib/client-account-deletion.test.ts` y el workflow.
- F-C3-17: `src/app/api/chat/mensajes/[pedidoId]/route.ts`, `src/app/api/operaciones/pyr/mensajes/[pedidoId]/route.ts`,
  `src/app/api/operativo/pyr/pedidos/[id]/mensajes/route.ts`, `src/lib/client-account-deletion.ts` y pruebas.
- Autenticación: `src/app/api/auth/reautenticar/route.ts`, `src/app/api/auth/google/reautenticar/route.ts`,
  `src/app/api/auth/google/reautenticar/callback/route.ts`, `src/lib/autenticacion-reciente.ts`,
  `src/lib/google-id-token.ts` y `src/app/api/auth/login/route.ts` (sólo la evidencia).
- Vinculación: `src/lib/pedidos-invitado-vinculacion.ts` y `src/app/api/cliente/pedidos/vincular-invitado/route.ts`.
- Exclusión y P6: `src/lib/sesion-invitado.ts`, el servicio de recuperación de C5, el token y la sala de C4 y la
  consulta de destinatarios de G2.
- Interfaz: detalle del pedido invitado, `use-pedidos-invitado.ts`, la sección «Mis pedidos» y la burbuja de mensajes.
- Sin cambios en el servicio de chat.
