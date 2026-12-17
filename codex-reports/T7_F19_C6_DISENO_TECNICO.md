# T7-F19-C6 — Vinculación de un pedido invitado a una cuenta · Diseño técnico

**Estado:** DISEÑO, REVISIÓN 2 (2026-12-16). Etapa 1 (F-C3-12) implementada en `30ee8d08`; etapa 2 (F-C3-17 y
H-C6-06) implementada para revisión independiente (§6.2); el resto sin código ni migración. Base relevada: rama funcional `fc39dbce`, TESTING `e8be76a9`, 83 migraciones. Actualiza F19-C §5.1–§5.2 y la fila C6 de §7
([T7_F19_C_DISENO_TECNICO.md](T7_F19_C_DISENO_TECNICO.md)). La migración prevista allí como «82» pasa a ser **M84**.
La revisión 1 resuelve H-C6-01 a H-C6-05 e incorpora P1–P7; la revisión 2 resuelve H-C6-06 a H-C6-08, incorpora G1, G2 y
F1, y agrega la etapa 0 y el resultado de la etapa 1 (§15).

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
| G1 | G1-A (`auth_time`) como vía principal; G1-B (contraseña creada con el restablecimiento existente) como alternativa certificada para cuentas sólo Google. |
| G2 | Callback de reautenticación independiente del login. |
| F1 | La política ante una restricción de comprador invitado se define en F19-D, obligatoria antes de Production. |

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

### 2.4 Invariantes en la base: transiciones inmediatas y verificación diferida al commit (H-C6-07)

Dos capas. Las **transiciones** (lo que una fila puede pasar a ser) se controlan fila por fila con triggers `BEFORE`
inmediatos. Las **relaciones entre tablas** (titularidad, accesos, claves, reservas, asociación de mensajes) se verifican
**al commit** con triggers de restricción diferidos (`CREATE CONSTRAINT TRIGGER … DEFERRABLE INITIALLY DEFERRED`), que
PostgreSQL ejecuta al final de la transacción: si la foto final es inconsistente, el commit falla y no queda nada a medias.
Así el orden de las escrituras dentro de la transacción no importa, y ninguna transacción puede terminar parcialmente
consistente.

**Transiciones inmediatas** (precedente: triggers de caja de F10):

1. **`pedidos_invitado` `BEFORE UPDATE`:** rechaza cambiar `vinculadoEn` una vez no nulo; poner `vinculadoEn` sin
   `vinculadoClienteId`; asignar un `vinculadoClienteId` no nulo si `OLD.vinculadoEn` ya no era nulo (re-vincular
   después del borrado); cambiar `vinculadoClienteId` entre dos valores no nulos; cambiar `pedidoId` o
   `sesionOrigenId`; y, en la primera vinculación, que `pedidos.clienteId` no sea nulo. Admite el paso de no nulo a
   `NULL` con `vinculadoEn` intacto (el `SET NULL` de la FK).
2. **`pedidos` `BEFORE UPDATE OF "clienteId"`**, con `WHEN (OLD."clienteId" IS DISTINCT FROM NEW."clienteId")`: un
   pedido con fila en `pedidos_invitado` sólo puede pasar de `NULL` a una cuenta o de una cuenta a `NULL`; nunca de una
   cuenta a otra. (Que la cuenta sea la vinculada lo verifica la capa diferida.)

**Verificación diferida** (`fn_c6_verificar_pedido(pedidoId)`, una función, llamada al commit por triggers de
restricción `AFTER INSERT OR UPDATE` en `pedidos` —sólo si cambia `clienteId`—, `pedidos_invitado`,
`accesos_pedido_invitado`, `claves_recuperacion_invitado`, `reservas_canje_invitado` y `chat_mensajes` —sólo si
`borradoConClienteId` no es nulo—). Para un pedido con fila en `pedidos_invitado` exige:
- **sin vincular** (`vinculadoEn` nulo): `pedidos.clienteId` nulo y ningún mensaje con `borradoConClienteId`;
- **vinculado** (`vinculadoEn` no nulo): `pedidos.clienteId` = `vinculadoClienteId` (ambos pueden ser nulos sólo
  juntos, después del borrado); ningún acceso vigente, ninguna clave `ACTIVA`, ninguna reserva pendiente; todo
  `borradoConClienteId` del pedido igual a `vinculadoClienteId` o nulo.

Si el pedido ya no existe (cascada de un borrado de pedido), la función no exige nada.

**Cascadas legítimas que deben pasar** (y se prueban): el `SET NULL` de `vinculadoClienteId` y de
`borradoConClienteId` al borrar la fila `clientes` (después de que el borrado anuló `pedidos.clienteId`); el borrado en
cascada desde `pedidos` en las pruebas; la purga de sesiones invitadas (cascada a accesos y reservas).

**Escrituras inconsistentes que deben fallar al commit** (y se prueban con SQL directo): pedido invitado sin vincular
con `clienteId`; vinculado con `clienteId` distinto o nulo con `vinculadoClienteId` presente; acceso vigente, clave
`ACTIVA` o reserva pendiente en un pedido vinculado; mensaje asociado a otra cuenta o en un pedido sin vincular;
vinculación sin el `UPDATE` de `pedidos` en la misma transacción.

Ambas capas sostienen las invariantes aunque se revierta el código (§9.2).

### 2.4.1 Piso de rollback en la base (H-C6-08)

- **`clientes` `BEFORE DELETE`:** rechaza borrar una cuenta mientras exista un mensaje con
  `borradoConClienteId` = esa cuenta y `enmascaradoEn` nulo. Un borrado de cuenta de una versión que no conozca la
  asociación falla cerrado (la cuenta no se borra) en lugar de dejar mensajes sin enmascarar o perder la asociación por el
  `SET NULL`.
- Ninguna versión anterior escribe `borradoConClienteId` ni vincula pedidos, así que no puede crear asociaciones nuevas.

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

### 3.4 Viabilidad para cuentas sólo Google (G1, decidido: G1-A principal, G1-B alternativa)

La vía de §3.3 sólo está garantizada si las dos apps OAuth (TESTING y Production) están verificadas, en producción y con
«Session age claims» activado, y si una prueba real confirma que `auth_time` llega en el flujo con código. Hasta
confirmarlo:

| Opción | Cómo | Costo y riesgo |
|---|---|---|
| G1-A (recomendada) | `auth_time` de §3.3. Etapa 0: el operador verifica la configuración y una prueba manual confirma el claim | Depende de la verificación de Google; con `auth_time` viejo el usuario cierra y abre su sesión de Google |
| G1-B | Si G1-A no es posible, la cuenta sólo Google crea una contraseña con el flujo existente `forgot-password` → `reset-password` y se reautentica con ella | Sin código nuevo de Google; agrega un paso por correo y una contraseña que el usuario no tenía |
| G1-C | Código de un solo uso enviado al correo verificado de la cuenta | Prueba el control del correo, no una autenticación con Google o contraseña; choca con el espíritu de P1 |
| G1-D | Las cuentas sólo Google no pueden vincular hasta completar G1-A | No cumple el requisito de una vía viable |

**Decisión del operador:** G1-A como vía principal y G1-B como alternativa certificada.

**G1-B, relevado en el código actual** (sin cambios necesarios):
- `forgot-password` acepta una cuenta cliente sin contraseña (busca por correo, no exige `password`);
- `reset-password` reclama el token, actualiza **sólo** `clientes.password` de esa fila (`updateMany` por id), borra
  **todas** las sesiones de esa cuenta y revoca los demás tokens, en una transacción, con auditoría
  `password.reset_completado`. No crea otra cuenta y no toca `googleId`;
- `auth/login` con contraseña acepta la cuenta porque ahora tiene `password`; con la etapa 4 inserta la evidencia;
- ninguno de los tres toca la cookie invitada.

**Certificación de G1-B (MC6-10):** con una cuenta QA sólo Google y un pedido invitado en el mismo navegador:
1. «Olvidé mi contraseña» con el correo de la cuenta; el enlace del correo; contraseña nueva;
2. SQL: el mismo `clientes.id`, `googleId` intacto, `password` no nulo, ninguna cuenta nueva con ese correo, cero
   sesiones anteriores de esa cuenta y el token de restablecimiento consumido;
3. la sesión invitada sigue vigente y el pedido sigue en la pestaña Invitado;
4. login con la contraseña nueva → evidencia `password` reciente → vincular el pedido;
5. el login con Google sigue funcionando para la misma cuenta (misma fila).

Si el restablecimiento no genera evidencia por sí mismo (no la genera: no es un login), el usuario tiene que iniciar sesión
con la contraseña para obtenerla.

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

## 6. Orden global de bloqueos: F-C3-17, H-C6-06 y F-C3-12 (H-C6-04)

### 6.0 Orden global (H-C6-06)

Hoy hay dos órdenes opuestos entre cuentas y pedidos:
- **borrado de cuenta:** `clientes` `FOR UPDATE` → pedidos de la cuenta (`updateMany`) → mensajes;
- **operaciones sobre un pedido** (autoridad de cuenta del chat en `actores.ts`, cancelación y confirmación de la cuenta,
  vinculación): pedido `FOR UPDATE` → `clientes` `FOR SHARE`.

Con un pedido terminal de la cuenta, una lectura de adjunto o un mensaje que bloquea el pedido y espera `clientes`
`FOR SHARE` puede cruzarse con un borrado que tiene `clientes` `FOR UPDATE` y espera ese pedido: interbloqueo.

**Orden único adoptado** (toda transacción toma sólo los niveles que necesita, en este orden):

1. `pedidos`, en orden ascendente de id cuando son varios;
2. `pedidos_invitado`;
3. `clientes`;
4. `sesiones` (cuenta), `autenticaciones_recientes`;
5. `sesiones_invitado`, `accesos_pedido_invitado`, `claves_recuperacion_invitado`, `reservas_canje_invitado`;
6. `chat_mensajes`, en orden de id;
7. `adjuntos_chat` y jobs.

**Borrado de cuenta en ese orden:**
1. lectura sin bloqueo de los ids de pedidos de la cuenta (`clienteId` = X) y de los pedidos con mensajes asociados por
   §5 (son de la cuenta, pero se incluyen por defensa);
2. `SELECT … FROM pedidos WHERE id IN (…) ORDER BY id FOR UPDATE`;
3. `clientes` `FOR UPDATE` (bloquea además la creación de pedidos nuevos de la cuenta: el alta de un pedido toma
   `FOR KEY SHARE` sobre `clientes` por la FK);
4. relectura de los ids de pedidos: si aparece uno nuevo, la transacción se reintenta (sigue en SERIALIZABLE con su
   reintento acotado);
5. comprobación de pedidos activos, saneamiento, mensajes en orden de id, adjuntos, y borrado de la fila `clientes`.

**Rutas que se ajustan o se verifican:** borrado de cuenta (cambia), autoridad de cuenta del chat y descarga de adjuntos
(ya pedido → cliente), cancelación y confirmación de la cuenta (se verifica), marcado de leídos (§6.1), limpieza (ya pedido
→ mensajes, lotes por id), vinculación (pedido → pedido invitado → cliente → sesiones → accesos → mensajes).

**Pruebas de concurrencia reales** (PostgreSQL, dos o más conexiones, ambos órdenes forzados reteniendo bloqueos desde
otra conexión, con varios pedidos por cuenta):
- borrado de cuenta contra: mensaje de la cuenta, lectura y descarga de adjunto, marcado de leídos de la cuenta y del
  negocio, cancelación y confirmación de la cuenta, alta de un pedido nuevo de la misma cuenta, y vinculación;
- cuenta con tres pedidos terminales y operaciones simultáneas sobre dos de ellos;
- ninguna termina en `40P01`; los resultados son los de §7; la medición con `pg_locks` confirma el orden.

### 6.1 Escrituras sobre mensajes existentes (F-C3-17)

**Objetivo:** un único orden **pedido → mensajes** para toda escritura en filas existentes de `chat_mensajes`.

- **Marcado de leídos:** el GET de `chat/mensajes` (cuenta y negocio) y los GET de PyR (Operaciones y Terminal) toman
  `SELECT … FROM pedidos WHERE id = $1 FOR UPDATE` antes del `updateMany` de leídos y del aumento de `chatRevision`. El
  GET invitado ya lo hace. Si no hay nada que marcar, no se bloquea (lectura previa sin bloqueo y bloqueo sólo cuando
  hay mensajes no leídos), para no serializar lecturas.
- **Borrado de cuenta:** según §6.0 (pedidos en orden de id → `clientes` → mensajes).
- **Limpieza (`limpieza.ts`):** ya va pedido → mensajes; se verifica que sus lotes bloqueen pedidos en orden de id.
- **Vinculación:** pedido → mensajes por construcción.
- **Medición:** una prueba de integración instrumenta `pg_locks` para registrar el orden real de cada ruta antes y
  después del cambio.
- **Pruebas de concurrencia reales** (dos conexiones, ambos órdenes): marcado de leídos contra limpieza, contra borrado
  de cuenta, contra envío de mensajes y contra vinculación. Ninguna termina en `40P01`.
- **F-C3-12 (etapa 1, implementada en `30ee8d08`):** el mock de la transacción acepta `Prisma.sql` y `$executeRaw`,
  reconoce cada sentencia por su tabla y falla ante una sentencia desconocida. Las dos secuencias completas listan el
  orden real (incluidas las lecturas y escrituras de A1 y el enmascarado aparte de los retenidos) y las aserciones del chat
  verifican la consulta acotada al Cliente (`clienteId` y `remitente = 'cliente'`), el filtro por id y la marca
  `enmascaradoEn`. Ninguna aserción quitada. 43/43 (antes 21 fallos); TypeScript y ESLint sin errores; el archivo
  entra al workflow del CI.
- **Commits separados** (§14): F-C3-12 (hecho), después el orden global (§6.0 y §6.1) con sus pruebas, antes de cualquier
  código de C6.

### 6.2 Etapa 2 implementada (2026-12-16)

**Cambios:**
- **Borrado de cuenta** (`client-account-deletion.ts`): lee los pedidos de la cuenta sin bloqueo, los bloquea FOR UPDATE en
  orden de id (`bloquearPedidos`), recién después bloquea la fila Cliente, y relee los pedidos. Corre en **READ COMMITTED**
  con bloqueos explícitos (antes SERIALIZABLE).
- **Alta de un pedido concurrente:** no se confía en una relectura dentro de SERIALIZABLE, que conservaría la instantánea
  del primer SELECT. La garantía son dos piezas:
  - **la barrera de la fila Cliente:** todo INSERT de un pedido de la cuenta toma FOR KEY SHARE sobre esa fila por la
    FK. Un alta en curso termina antes de que el borrado obtenga su FOR UPDATE; una posterior espera y falla por la FK
    cuando el borrado confirma;
  - **la relectura en READ COMMITTED:** después de la barrera, ve todo pedido confirmado mientras se esperaba. Si
    aparece uno que no se bloqueó, el intento se descarta sin escribir nada (`ClientAccountDeletionNewOrderError`) y
    `retryClientAccountDeletion` lo repite. El siguiente intento lo bloquea en orden, y si está activo se detiene como
    siempre (`ClientHasActiveOrdersError`).
- **Marcado de leídos** (`chat-marcar-leidos.ts`, usado por el GET de la cuenta y el negocio, el de la Terminal PyR y el
  del personal PyR): consulta previa sin bloqueo; si hay algo por marcar, bloquea el pedido, marca con `leido = false`
  repetido bajo el bloqueo y sube `chatRevision` una vez. El GET invitado ya seguía ese orden.
- **Sin cambios, verificados:** la autoridad de cuenta del chat (pedido → Cliente FOR SHARE), la limpieza y la migración
  de heredados (pedidos en orden de id → mensajes).

**Pruebas** (`t7-f19-c6-orden-bloqueos.integration.test.ts`, PostgreSQL efímero, rutas y funciones reales; agregada al CI):

| Prueba | Qué comprueba |
|---|---|
| Orden del borrado | Esperando el pedido de id mayor, el borrado ya tiene el menor y no tiene la fila Cliente ni mensajes (`pg_locks`) |
| Orden de los marcados | Dueño, cliente, Terminal y personal: esperando el pedido no tocaron `chat_mensajes`; 200 y `chatRevision` + 1 |
| Sin pendientes | Con el pedido retenido por otra conexión, la lectura responde sin esperarlo y `chatRevision` no cambia |
| Autoridad de cuenta | Esperando la fila Cliente, el envío ya tiene el pedido y no tocó mensajes |
| Limpieza contra marcado | Las dos esperan el pedido sin tocar mensajes; el residuo queda saneado y leído; 200 |
| Alta antes, terminal | El alta confirma mientras el borrado espera la fila Cliente: el pedido nuevo queda saneado |
| Alta antes, activo | Mismo orden con un pedido activo: el borrado se detiene sin escribir nada |
| Borrado antes | Con pedidos, Cliente y mensajes tomados por el borrado, el alta espera y falla por la FK (P2003): no queda ningún pedido con datos de la cuenta; el chat del dueño espera y responde 200 |
| Paralelo | Cuatro vueltas: cuenta con tres pedidos, borrado contra nueve lecturas del dueño y del cliente; ningún error ni interbloqueo y todo saneado |

- **Control:** con el código anterior (borrado y rutas de `HEAD` `6d6cbd92`) fallan 5 de las pruebas, entre ellas las
  dos mediciones con `pg_locks` y los dos órdenes contra el alta. Con el código nuevo pasan las 9.
- **Unitarias (F-C3-12):** 46/46. Las secuencias completas y las pruebas del guard listan el orden nuevo. La prueba del
  lock temprano pasa a exigir el orden global: pedidos en orden ascendente → Cliente → relectura → guard, y el lock
  Cliente antes de toda escritura y de leer mensajes. Se agregan: pedido nuevo en la relectura (descarte sin escrituras),
  reintento acotado de ese caso y READ COMMITTED en el producto. Ninguna aserción quitada.
- **Pendientes de etapas posteriores:** las pruebas contra la vinculación y contra la verificación diferida se escriben
  con esas etapas (3 y 6).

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

### 9.2 Rollback y piso seguro (H-C6-08)

- **Piso de rollback:** el primer SHA que contiene el borrado de cuenta que conoce `borradoConClienteId` (etapa 6). Una
  vez desplegado en un entorno, **no se admite revertir ese entorno a un SHA anterior al piso**. Se registra como
  `ROLLBACK_FLOOR` en `GIT_DEPLOY_HISTORY.md` y en el handoff de cada promoción, y el procedimiento de Railway prohíbe
  usar «Rollback» hacia un despliegue anterior.
- **Garantía técnica, no sólo documental:** el trigger de §2.4.1 hace fallar cerrado cualquier borrado de cuenta que deje
  mensajes asociados sin enmascarar, y las capas de §2.4 impiden que una versión anterior cree accesos, claves o reservas
  en un pedido vinculado o lo reasigne. Una versión anterior al piso no puede perder la asociación ni dejar mensajes sin
  enmascarar: a lo sumo, no puede borrar esas cuentas.
- **Entre la etapa 3 (M84) y la etapa 6:** todavía no hay asociaciones; un rollback de código a cualquier SHA con M84
  aplicada es seguro.
- **De código, con M84 aplicada (anterior al piso):** El código anterior no tiene la exclusión de §4.1,
  pero no puede crear accesos, claves ni reservas en un pedido vinculado (trigger 3) ni reasignarlo (trigger 2). Un
  pedido vinculado con la cuenta borrada tiene `clienteId` nulo y el resolver anterior lo vería de la familia invitada,
  pero sin acceso vigente responde 404. El borrado de cuenta anterior no conoce `borradoConClienteId`: con asociaciones
  existentes, el trigger de §2.4.1 lo hace fallar cerrado.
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
- capa inmediata y capa diferida de §2.4: cada escritura inconsistente directa falla al commit y cada cascada legítima
  pasa; I1–I9;
- piso de rollback (§2.4.1): borrar la fila `clientes` con mensajes asociados sin enmascarar falla; enmascarados, pasa;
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
| MC6-10 | G1-B: cuenta QA sólo Google crea contraseña con el restablecimiento, conserva su identidad y sus pedidos, pierde las sesiones anteriores, conserva la sesión invitada, inicia sesión con contraseña y vincula (§3.4) |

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
| 0 | Configuración de Google (operador): identificar el proyecto OAuth de cada entorno, estado de verificación y «Session age claims»; MC6-0 con `etapa0-auth-time-google.ps1` (§18) | — |
| 1 | F-C3-12: mock corregido, 21 casos en verde, archivo al CI — **hecha en `30ee8d08`** | — |
| 2 | Orden global de bloqueos (§6.0) y F-C3-17 (§6.1): borrado de cuenta, marcado de leídos y verificación del resto; medición con `pg_locks`; pruebas de concurrencia | 1 |
| 3 | M84 completa (§2), con las dos capas de §2.4 y el piso de §2.4.1, verificador, ensayo en base efímera y pruebas de escrituras inconsistentes y cascadas. Sin uso todavía | 2 |
| 4 | Evidencia de autenticación: `auth/reautenticar`, evidencia en el login con contraseña y flujo de Google con validación del `id_token` | 0 y 3 |
| 5 | Predicado de exclusión y P6 en C1, C3, C4 y C5 | 3 |
| 6 | Ruta de vinculación (ramas A y B), asociación de mensajes y borrado de cuenta con `borradoConClienteId` | 4 y 5 |
| 7 | Interfaz: botón, diálogos, reautenticación, cachés y etiqueta | 6 |
| 8 | Promoción a TESTING (respaldo y ensayo de M84) y certificación MC6-0 a MC6-9 | Autorización |

Las etapas 1 y 2 sirven aunque C6 se postergara, porque F-C3-12 y F-C3-17 son obligatorios antes de Production.

## 15. Cambios de las revisiones

**Revisión 2:**
- **H-C6-06:** orden global único (pedidos → pedido invitado → clientes → sesiones → acceso invitado → mensajes →
  adjuntos); el borrado de cuenta bloquea primero sus pedidos en orden de id y después la cuenta; pruebas en ambos órdenes
  con varios pedidos y el chat de la cuenta (§6.0).
- **H-C6-07:** transiciones con triggers inmediatos y relaciones entre tablas con triggers de restricción diferidos al
  commit; escrituras inconsistentes directas y cascadas legítimas en las pruebas (§2.4).
- **H-C6-08:** piso de rollback en la base (`clientes` `BEFORE DELETE`) y documentado (`ROLLBACK_FLOOR`) (§2.4.1 y §9.2).
- **G1-B:** relevado en el código y con certificación MC6-10 (§3.4).
- **Etapa 1** hecha; **etapa 0** con instrucciones y script (§18).

**Revisión 1:**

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
| E0 | Si TESTING y Production comparten proyecto o cliente OAuth: autorizar (o no) activar «Session age claims» y agregar la URI `localhost` de la etapa 0 y la del callback nuevo, cambios que alcanzarían a Production | Ver §18 |

G1, G2 y F1 quedaron decididas (§0).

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
- **R9 — Triggers diferidos:** una invariante violada aparece recién al commit, como error de la transacción; las rutas
  lo traducen a 500 genérico y se registra. Las pruebas cubren que ningún flujo legítimo lo dispara.
- **R10 — Borrado de cuenta bloqueado por el piso:** si alguna vez se desplegara por error una versión anterior al piso,
  los borrados de cuentas con mensajes asociados fallarían; es el comportamiento buscado (fallar cerrado).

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

## 18. Etapa 0: instrucciones de Google Auth Platform (operador)

**Lo relevado sin tocar nada:** el login de TESTING redirige a Google con un client id del proyecto **412850005080**
(el prefijo numérico del client id es el número del proyecto de Google Cloud) y la URI
`https://deligo-copy-production.up.railway.app/api/auth/google/callback`. No consulté Production.

**1. ¿Comparten proyecto o cliente? (sólo lectura)**
1. En Production, abrí `https://<dominio de Production>/api/auth/google` en una ventana privada y, en la página de
   Google, mirá en la barra de direcciones el `client_id`: anotá **sólo** el número inicial, hasta el primer guion. No
   inicies sesión; cerrá la ventana.
2. Si el número es 412850005080, comparten **proyecto**. En Google Cloud Console → Google Auth Platform → Clients, abrí el
   cliente cuyo id empieza con ese número y mirá sus «Authorized redirect URIs»: si figuran las URIs de TESTING y de
   Production en el mismo cliente, comparten **cliente**.

**2. Estado actual (sólo lectura, en el proyecto de TESTING):**
- Google Auth Platform → **Audience**: estado de publicación («In production» o «Testing») y tipo de usuario.
- **Verification Center**: «Verified» o no.
- **Settings → Advanced Settings**: estado de «Session age claims». **No lo cambies todavía.**

**3. Qué hacer según el resultado:**

| Caso | Acción permitida sin autorización nueva | Necesita tu autorización explícita |
|---|---|---|
| Proyectos separados | En el proyecto de TESTING: activar «Session age claims» y agregar la URI `http://localhost:53682/etapa0/` al cliente de TESTING | Publicar o verificar la app de TESTING, si no lo está |
| Mismo proyecto, clientes separados | Crear un cliente OAuth nuevo de tipo Web «DeliGO QA etapa 0» sólo con la URI `localhost` | Activar «Session age claims» (es de todo el proyecto y alcanza a Production; no cambia los flujos actuales porque ninguno pide el claim) |
| Mismo cliente | Nada | La URI `localhost` en el cliente compartido, o el cliente nuevo; y «Session age claims» |

Si la app no está verificada y en producción, Google no entrega `auth_time` y G1-A no se puede certificar en ese
entorno: queda G1-B.

**4. Prueba MC6-0 (cuando el caso lo permita):**

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "C:\Leo Campos\Trabajo\deligo-testing-backups\etapa0-auth-time-google.ps1"
```

- Pide el client id del cliente usado (no es secreto) y su client secret con entrada oculta; abre el navegador; entrás con
  una cuenta Google **de prueba**.
- Usa `state`, `nonce`, PKCE y el claim pedido; canjea el código y valida firma RS256, `iss`, `aud`, `azp`, `exp` y
  `nonce`.
- Imprime sólo resultados de validación, si `auth_time` está presente y su antigüedad. Nunca imprime el código, los
  tokens, el secreto, el correo ni el `sub`.
- Pasame la salida. Después quitá la URI `localhost` (o borrá el cliente de prueba).

**Resultado esperado para G1-A:** firma válida, `iss`/`aud`/`nonce` correctos, `auth_time presente : True` y una
antigüedad coherente con tu último ingreso a Google. Si `auth_time` no aparece, G1-A no es viable en ese proyecto
hasta verificar la app o activar el claim, y G1-B queda como vía.
