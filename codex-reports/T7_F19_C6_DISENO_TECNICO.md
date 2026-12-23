# T7-F19-C6 — Vinculación de un pedido invitado a una cuenta · Diseño técnico

**Estado:** DISEÑO, REVISIÓN 5 (2026-12-20). Etapa 1 (F-C3-12) implementada en `30ee8d08`; etapa 2 (F-C3-17 y
H-C6-06) implementada en `e8b5ff8a`/`3992c653` y completada con la certificación complementaria (§6.3); etapa 0
relevada por el operador (§18.1); **etapa 3 (M84) implementada en la rama funcional (§2.6)**, sin aplicar en Railway. Base relevada: rama funcional `fc39dbce`, TESTING `e8be76a9`, 83 migraciones. Actualiza F19-C §5.1–§5.2 y la fila C6 de §7
([T7_F19_C_DISENO_TECNICO.md](T7_F19_C_DISENO_TECNICO.md)). La migración prevista allí como «82» pasa a ser **M84**.
La revisión 1 resuelve H-C6-01 a H-C6-05 e incorpora P1–P7; la revisión 2 resuelve H-C6-06 a H-C6-08, incorpora G1, G2 y
F1, y agrega la etapa 0 y el resultado de la etapa 1; la revisión 3 cierra las vías de incumplimiento de M84 señaladas en
la revisión independiente y registra la etapa 0 (§15).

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
Ninguna transacción puede terminar parcialmente consistente. La capa diferida mira sólo la foto final; los triggers
inmediatos, en cambio, sí imponen un orden de escrituras, que es único y obligatorio (§2.4.4, y §4 lo sigue).

**Transiciones inmediatas** (precedente: triggers de caja de F10):

1. **`pedidos_invitado` `BEFORE UPDATE`:** rechaza cambiar `vinculadoEn` una vez no nulo; poner `vinculadoEn` sin
   `vinculadoClienteId`; asignar un `vinculadoClienteId` no nulo si `OLD.vinculadoEn` ya no era nulo (re-vincular
   después del borrado); cambiar `vinculadoClienteId` entre dos valores no nulos; cambiar `pedidoId` o
   `sesionOrigenId`. **Primera vinculación** (`OLD.vinculadoEn IS NULL AND NEW.vinculadoEn IS NOT NULL`): exige
   `NEW.vinculadoClienteId` no nulo, que el pedido ya tenga `pedidos.clienteId = NEW.vinculadoClienteId` (el paso 2 de
   §2.4.4 en la misma transacción; si no, `DELIGO_C6_PRIMERA_VINCULACION`) y que la transacción corra en READ COMMITTED
   (si no, `DELIGO_C6_VINCULACION_AISLAMIENTO`; §2.4.3). Admite el paso de no nulo a
   `NULL` con `vinculadoEn` intacto **sólo si la cuenta ya no existe** (el `SET NULL` de la FK al borrarla; §2.4.2).
2. **`pedidos` `BEFORE UPDATE OF "clienteId"`**, con `WHEN (OLD."clienteId" IS DISTINCT FROM NEW."clienteId")`: un
   pedido con fila en `pedidos_invitado` sólo puede pasar de `NULL` a una cuenta (y sólo mientras su `vinculadoEn` sea
   nulo: la primera vinculación) o de una cuenta a `NULL`; nunca de una cuenta a otra. (Que la cuenta sea la vinculada,
   y que el paso a `NULL` venga de un borrado real de la cuenta, lo verifica la capa diferida.)
3. **Referencias inmutables** (revisión 5): `claves_recuperacion_invitado.pedidoId`, `accesos_pedido_invitado.pedidoId` y
   `reservas_canje_invitado.claveId` no cambian (`BEFORE UPDATE OF`, también ante la cascada de un cambio de clave del
   padre). La verificación diferida mira el pedido de la fila escrita y sólo se dispara cuando esa fila puede crear una
   inconsistencia. Sin esta regla, mover a un pedido vinculado una clave `REVOCADA` o `CONSUMIDA` que conserva una
   reserva no disparaba ninguna verificación y dejaba la reserva en ese pedido (I5). Se reprodujo sobre la M84 anterior.
   Ninguna operación de la aplicación reasigna estas referencias: C5 sólo cambia el estado de la clave, el vencimiento de
   la reserva y la revocación del acceso. Los mensajes ya no podían cambiar de pedido (`c3_mensaje_pedido_inmutable`).

**Verificación diferida** (`fn_c6_verificar_pedido(pedidoId)`, una función que primero toma el pedido
`FOR NO KEY UPDATE` (§2.4.3), llamada al commit por seis triggers de restricción, sólo en las escrituras que pueden
crear una inconsistencia: `pedidos` `AFTER UPDATE OF "clienteId"` cuando cambia; `pedidos_invitado` `AFTER INSERT OR
UPDATE`; `accesos_pedido_invitado` cuando la fila queda vigente (`revocadoEn` nulo); `claves_recuperacion_invitado`
cuando queda `ACTIVA`; `reservas_canje_invitado` en todo `INSERT` o `UPDATE`; y `chat_mensajes` cuando
`borradoConClienteId` no es nulo. Los `DELETE` y las revocaciones no la disparan). Para un pedido con fila en
`pedidos_invitado` exige:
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

### 2.4.2 Revisión 3: vías de incumplimiento de la irreversibilidad y su cierre

Regla general nueva: **un vínculo o una asociación sólo desaparece por un borrado real**: la fila del pedido borrada (la
cascada desde `pedidos`) o la fila de la cuenta borrada (el `SET NULL` de la FK). Los triggers no confían en quién
escribe: comprueban que el borrado ya ocurrió en la base. En una acción referencial (`CASCADE`/`SET NULL`), PostgreSQL
la ejecuta después de borrar la fila referenciada, así que la consulta del trigger ya no la encuentra; una escritura
directa la encuentra todavía y se rechaza.

| Vía señalada | Antes (revisión 2) | Cierre (revisión 3) |
|---|---|---|
| Borrar la fila de `pedidos_invitado` de un pedido vinculado y recrearla sin marca | Ningún trigger de `DELETE`; el `INSERT` posterior nacía sin vincular | **`pedidos_invitado` `BEFORE DELETE`**: rechaza borrar cualquier fila mientras el pedido exista (`DELIGO_C6_FILA_INVITADA_PERMANENTE`); sólo pasa la cascada desde `pedidos`. **`BEFORE TRUNCATE`** (por sentencia): rechazado. **`BEFORE INSERT`**: nace sin vincular (`vinculadoEn` y `vinculadoClienteId` nulos) y con `pedidos.clienteId` nulo. Como la fila no se puede borrar, tampoco se puede recrear (clave primaria) |
| Anular a la vez `vinculadoClienteId` y `pedidos.clienteId` sin borrar la cuenta | Admitido: el estado «ambos nulos» era válido al commit | **Inmediato:** `vinculadoClienteId` pasa a `NULL` sólo si la cuenta ya no existe; la misma escritura con la cuenta viva se rechaza (`DELIGO_C6_VINCULO_SIN_BORRADO`). **Diferido:** vinculado con `pedidos.clienteId` nulo exige `vinculadoClienteId` nulo, que sólo puede venir del `SET NULL`. Anular sólo `pedidos.clienteId` (el borrado de cuenta lo hace antes de borrar la fila) falla al commit si la cuenta no se borró en la misma transacción |
| Quitar antes de tiempo `borradoConClienteId` y eludir el piso de §2.4.1 | Ningún trigger sobre esa columna | **`chat_mensajes` `BEFORE INSERT`**: nace nulo. **`BEFORE UPDATE OF "borradoConClienteId"`**: de `NULL` a una cuenta sólo si el pedido ya está vinculado a esa cuenta en la misma transacción (y el mensaje es invitado con `clienteId` nulo, por el CHECK); de una cuenta a `NULL` sólo si la cuenta ya no existe; nunca de una cuenta a otra (`DELIGO_C6_ASOCIACION_PERMANENTE`). **`BEFORE DELETE`** (además de la protección de evidencias de C3): un mensaje asociado y sin enmascarar no se borra mientras el pedido exista |
| Transacciones concurrentes consistentes por separado e inconsistentes juntas | La verificación diferida leía sin bloquear: dos transacciones podían pasar cada una con la foto de antes de la otra | §2.4.3: la verificación toma el pedido `FOR UPDATE` antes de leer, así las verificaciones del mismo pedido se serializan y la segunda ve lo confirmado por la primera |
| Confundir borrados directos con cascadas legítimas | Sin distinción explícita | Cada regla de borrado o anulación pregunta si la fila padre (pedido o cuenta) todavía existe; las cascadas legítimas se prueban una por una (§2.4.5) |

**Alcance de la protección:** los triggers protegen frente a cualquier escritura del rol de la aplicación, incluido SQL
directo. Un rol propietario puede desactivar triggers (`ALTER TABLE … DISABLE TRIGGER`, `session_replication_role`);
eso queda fuera del modelo y se registra como riesgo R11.

**Comprobación en el ensayo:** que dentro del `SET NULL` y de la cascada la consulta del trigger ya no ve la fila
padre se prueba en la base efímera antes de dar por buena la regla (pruebas L4, N4 y B3 de §2.4.5). Si algún caso no se
comportara así, la alternativa es que el trigger `BEFORE DELETE` de `clientes` (o de `pedidos`) marque el borrado con
una variable local de la transacción (`set_config(…, true)`) y que las reglas lean esa marca; esa variante necesita otra
revisión antes de implementarse.

### 2.4.3 Concurrencia de la verificación diferida

- **Lectura fresca bajo el bloqueo del pedido.** `fn_c6_verificar_pedido` (`VOLATILE`) empieza con
  `SELECT … FROM "pedidos" WHERE "id" = p FOR NO KEY UPDATE` y recién después lee `pedidos_invitado`, accesos, claves,
  reservas y mensajes. `FOR NO KEY UPDATE` y no `FOR UPDATE`: entra en conflicto consigo mismo (serializa las
  verificaciones del mismo pedido) pero no con los `FOR KEY SHARE` que toman las claves foráneas de las tablas hijas,
  así que un escritor que sólo sostiene el bloqueo implícito de su FK nunca detiene la verificación de otro. En READ COMMITTED, cada sentencia de la función toma una instantánea nueva: si otra transacción del
  mismo pedido confirmó mientras ésta esperaba el bloqueo, la verificación ve lo confirmado.
- **Ejemplo:** T1 vincula el pedido y T2 inserta un acceso para el mismo pedido. Cada una pasaría su verificación con la
  foto anterior a la otra. Con el bloqueo, la segunda en llegar al commit espera a la primera, ve su resultado y falla.
- **REPEATABLE READ o SERIALIZABLE:** si una transacción así llega a un pedido cambiado por otra ya confirmada, el
  bloqueo falla con error de serialización (40001): falla cerrado (prueba C4). La creación de pedidos invitados corre en
  SERIALIZABLE (`runStockSerializable`) y sigue funcionando, porque verifica un pedido que ella misma acaba de crear. Por
  eso no se impone un nivel general a estas tablas; sólo la **primera vinculación** exige READ COMMITTED (trigger 1):
  una vinculación en REPEATABLE READ podría no ver un acceso confirmado después de su instantánea (prueba C7).
- **Bloqueos implícitos de las claves foráneas.** Insertar un acceso, una clave, una reserva o un mensaje toma
  `FOR KEY SHARE` sobre la fila referenciada (`pedidos`, `pedidos_invitado`, `sesiones_invitado`, `clientes`) antes de
  la verificación diferida. Por eso la vinculación bloquea la fila invitada `FOR NO KEY UPDATE`: con `FOR UPDATE`
  esperaría a ese `KEY SHARE` mientras el escritor directo espera el pedido, y se formaría un interbloqueo (PostgreSQL lo
  detecta y revierte una de las dos, sin inconsistencia; prueba de control C6b). Con `FOR NO KEY UPDATE` la vinculación
  no espera y el escritor directo falla al commit (prueba C6).
- **Sin inversión de bloqueos:** todo escritor legítimo de estas tablas ya tiene el pedido bloqueado por el orden global
  de §6.0, así que el bloqueo de la verificación no espera nada nuevo. Los `DELETE` de accesos, claves y reservas (la
  purga de sesiones y sus cascadas) no disparan la verificación, porque no pueden crear una inconsistencia, y así la purga
  nunca pide el pedido al final. Si un escritor nuevo olvidara el orden, lo peor es un interbloqueo detectado, que
  revierte una de las dos transacciones.
- **Varios pedidos en una transacción:** la verificación de cada pedido toma sólo su fila. Los escritores ya los tienen
  en orden ascendente; la prueba C5 de §2.4.5 lo comprueba.

### 2.4.4 Orden obligatorio de las escrituras

Los triggers inmediatos exigen este orden dentro de cada transacción (la verificación diferida mira sólo la foto final):

| Operación | Orden |
|---|---|
| **Vinculación** (etapa 6), en READ COMMITTED | 1. Bloqueos del orden global: `pedidos` FOR UPDATE → `pedidos_invitado` FOR NO KEY UPDATE → `clientes` FOR SHARE → sesiones de cuenta FOR SHARE → sesión invitada FOR SHARE → acceso FOR UPDATE. 2. `UPDATE pedidos SET clienteId = cuenta` (todavía `vinculadoEn` nulo). 3. `UPDATE pedidos_invitado SET vinculadoClienteId, vinculadoEn` (exige el paso 2). 4. Revocar el acceso, la clave `ACTIVA` y las reservas del pedido. 5. `UPDATE chat_mensajes SET borradoConClienteId` para los mensajes de la sesión vinculante (exige el paso 3). 6. `AuditLog` |
| **Borrado de cuenta** con pedidos vinculados | 1. Bloqueos de §6.2 (pedidos propios y asociados → `clientes`). 2. Enmascarar los mensajes con `borradoConClienteId` de la cuenta (`enmascaradoEn`). 3. `pedidos.clienteId = NULL` (ya existe). 4. `DELETE clientes` al final: el piso exige el paso 2 y el `SET NULL` anula `vinculadoClienteId` y `borradoConClienteId` |
| **Canje de C5, emisión de clave, acceso de C1** | Sin cambios: excluyen el pedido vinculado antes de escribir (§4.1); si un error lo dejara pasar, la verificación diferida rechaza el commit |

Este orden es el único válido y §4 lo repite paso por paso. Un `UPDATE pedidos_invitado` antes del `UPDATE pedidos`
falla con `DELIGO_C6_PRIMERA_VINCULACION` (prueba I2); asociar mensajes antes del paso 3 falla porque el pedido todavía no
está vinculado a esa cuenta (prueba B5). Los pasos 4 a 6 sólo tienen que quedar antes del commit.

### 2.4.5 Pruebas SQL directas de M84 (etapa 3, base efímera)

Cada caso con SQL directo en una transacción propia, sin pasar por la aplicación. «Error» es el código del trigger
inmediato; «commit» es el error de la verificación diferida.

| Id | Escritura | Resultado esperado |
|---|---|---|
| L1 | `DELETE` de la fila de `pedidos_invitado` de un pedido vinculado | Error `DELIGO_C6_FILA_INVITADA_PERMANENTE` |
| L2 | `DELETE` de la fila de un pedido invitado sin vincular | Error (ninguna fila se borra mientras el pedido exista) |
| L3 | `TRUNCATE pedidos_invitado` | Error |
| L4 | `DELETE` del pedido (sin evidencias que lo protejan) | Pasa: la cascada borra su fila invitada |
| L5 | `INSERT` en `pedidos_invitado` con `vinculadoEn` o `vinculadoClienteId`, o para un pedido con `clienteId` | Error |
| N1 | `vinculadoClienteId = NULL` con la cuenta viva | Error `DELIGO_C6_VINCULO_SIN_BORRADO` |
| N2 | `pedidos.clienteId = NULL` en un pedido vinculado, sin borrar la cuenta | Commit falla |
| N3 | N1 y N2 en la misma transacción | Error en N1 |
| N4 | Borrado legítimo: enmascarar, `pedidos.clienteId = NULL`, `DELETE clientes` | Pasa; `vinculadoEn` intacto, `vinculadoClienteId` y `pedidos.clienteId` nulos |
| N5 | Después de N4: `pedidos.clienteId = otra cuenta` o `vinculadoClienteId = otra cuenta` | Error |
| N6 | `vinculadoEn` a otro valor o a `NULL`; cambiar `sesionOrigenId` | Error |
| B1 | `borradoConClienteId = NULL` con la cuenta viva | Error `DELIGO_C6_ASOCIACION_PERMANENTE` |
| B2 | `DELETE clientes` con un mensaje asociado sin enmascarar | Error del piso (§2.4.1) |
| B3 | Enmascarar y después `DELETE clientes` | Pasa: el `SET NULL` anula `borradoConClienteId` |
| B4 | `INSERT` de un mensaje con `borradoConClienteId` | Error |
| B5 | `borradoConClienteId` de una cuenta a otra, o hacia una cuenta que no es la vinculada | Error (o commit falla si el pedido no está vinculado) |
| B6 | `DELETE` de un mensaje asociado sin enmascarar | Error |
| I1 | Pedido vinculado con un acceso vigente, una clave `ACTIVA` o una reserva pendiente | Commit falla |
| I2 | Vinculación sin el `UPDATE` de `pedidos` | Error inmediato (paso 3 sin el 2) |
| C1 | T1 vincula y no confirma; T2 inserta un acceso del mismo pedido y llega al commit | T2 espera el pedido; cuando T1 confirma, T2 falla al commit |
| C2 | Orden inverso: T2 inserta el acceso y no confirma; T1 vincula | T1 espera el pedido; cuando T2 confirma, T1 revoca ese acceso y confirma |
| C3 | Dos vinculaciones del mismo pedido a cuentas distintas | La segunda falla (de una cuenta a otra) |
| C4 | Como C1 con T2 en REPEATABLE READ | T2 falla con 40001 |
| C5 | Una transacción que vincula dos pedidos en orden ascendente contra otra que escribe en los mismos | Ningún interbloqueo (`pg_stat_database`) |
| K1 | Purga de una sesión invitada con accesos y reservas (cascada) | Pasa, sin pedir el pedido |
| K2 | Borrado de cuenta sin pedidos vinculados ni mensajes asociados | Pasa igual que hoy |
| C6 | Un acceso directo que sólo sostiene el `KEY SHARE` de su FK contra una vinculación (fila invitada FOR NO KEY UPDATE) | La vinculación no espera; el acceso falla al commit |
| C6b | Control: la misma carrera con la fila invitada FOR UPDATE | Interbloqueo detectado por PostgreSQL (el contador sube en 1); nada inconsistente |
| C7 | Primera vinculación en REPEATABLE READ | Error `DELIGO_C6_VINCULACION_AISLAMIENTO` |
| X1 | Cambiar el `id` de un pedido invitado | Error (la cascada no puede mover la fila invitada) |
| X2 | Cambiar el `id` de una cuenta vinculada o con mensajes asociados | Error (`ON UPDATE RESTRICT`) |
| X3 | `TRUNCATE chat_mensajes` o `TRUNCATE clientes` con asociaciones sin enmascarar | Error |
| R1 | Borrado de cuenta de una versión anterior (sin enmascarar los asociados) | Falla cerrado, sin cambios |
| R2 | Vinculación revertida con `ROLLBACK` | Sin rastro |
| Y1 | Mover a un pedido vinculado una clave `REVOCADA` o `CONSUMIDA` que conserva una reserva | Error `DELIGO_C6_CLAVE_PEDIDO_INMUTABLE`; ninguna reserva en el pedido vinculado |
| Y2 | Cambiar el pedido de un acceso vigente o revocado | Error `DELIGO_C6_ACCESO_PEDIDO_INMUTABLE` |
| Y3 | Cambiar la clave de una reserva, directamente o por la cascada de un cambio de `id` de la clave | Error `DELIGO_C6_RESERVA_CLAVE_INMUTABLE` |
| Y4 | Cambiar el pedido de un mensaje | Error `DELIGO_C3_MENSAJE_PEDIDO_INMUTABLE` (protección de C3) |

### 2.6 Etapa 3 implementada (2026-12-20)

- **Archivos:** `prisma/migrations/20261220120000_t7_f19_c6_vinculacion_invitado/migration.sql` (M84, aditiva, sin
  backfill, SHA-256 `7e18e9bb…ea8875` desde la revisión 5; era `dc40baa9…83bc09` en `439ed69f`); `prisma/schema.prisma` (columnas, relaciones y modelo `AutenticacionReciente`);
  `src/lib/t7-f19-c6-m84.integration.test.ts` (agregada al CI). Objetos nuevos: tabla `autenticaciones_recientes`,
  tres columnas, 4 restricciones y 2 índices parciales en tablas existentes, 19 triggers (6 de ellos triggers de restricción diferidos) y 14 funciones
  `fn_c6_*`. Las claves foráneas nuevas son `ON DELETE SET NULL ON UPDATE RESTRICT`.
- **Pruebas SQL directas sobre PostgreSQL 18.7:** 39/39 en la revisión 5 (35/35 en `439ed69f`, dos corridas), en una
  transacción por caso. Son las 26 de §2.4.5 más C6, C6b, C7, X1–X3, R1, R2, Y1–Y4 y un control final de interbloqueos (el
  único es el provocado en C6b).
- **Controles de que las pruebas detectan el defecto:** son dos controles distintos, que no se contradicen.
  - **Sin el bloqueo, en el orden de las pruebas:** en una copia sin el `FOR NO KEY UPDATE`, C1, C4 y C5 fallan, porque
    afirman que la segunda transacción espera y esa espera ya no ocurre. En ese orden los datos quedan igual
    consistentes: la segunda verificación corre después de que la primera transacción confirmó, y la ve.
  - **Sin el bloqueo, con commits simultáneos:** la anomalía necesita que las dos verificaciones corran a la vez, antes
    de que la otra confirme. Para forzarlo, un trigger de pausa de 3 s detrás de la verificación hace que una vinculación
    y un acceso directo lleguen juntos al commit. Sin el bloqueo, los dos confirman y queda 1 pedido inconsistente; con
    M84 tal como está, el acceso falla y quedan 0.
  - Conclusión: el bloqueo es lo que impide la anomalía. C1, C4 y C5 detectan que falta, aunque en su orden la
    inconsistencia no llegue a materializarse.
  - **Referencias inmutables (revisión 5):** en una copia sin `fn_c6_referencia_inmutable` y sus tres triggers, Y1, Y2 e
    Y3 fallan. Y4 pasa igual, porque C3 ya protegía los mensajes.
- **Compatibilidad con las 83 migraciones y el código de TESTING:**
  - M84 se aplicó con `migrate deploy` sobre las 83 anteriores, sin cambios fuera de las tablas que toca.
  - Entre `e8be76a9` (TESTING) y la rama, el código de ejecución sólo cambia en el marcado de leídos y el borrado de cuenta
    (etapas 1 y 2); las rutas invitadas son las mismas.
  - Las suites de integración invitadas y de chat pasan sobre la base con M84: A, B, C1, C2, C3-B, C3-C, C3-D, C4, C5,
    orden de bloqueos, borrado de cuenta con chat, verificador de M82 y retención de adjuntos.
- **Ajustes por M84, sin quitar comprobaciones:**
  - **A y C1:** armaban a propósito un pedido con cuenta y fila invitada, que la base ahora rechaza. A verifica ese
    rechazo (`DELIGO_C6_ALTA_CON_CUENTA`). C1 arma el pedido vinculado con una vinculación real, en el orden de §2.4.4.
  - **Verificador de M82:** la invariante «autor invitado en pedido de cuenta» suponía que vincular asignaba `clienteId`
    al mensaje. Con H-C6-03 la autoría invitada no se toca, así que ahora excluye los pedidos vinculados a esa misma
    cuenta. Lee la columna con `to_jsonb` y sigue sirviendo antes de M84, con la regla de antes.
  - **Prueba de M84:** limpia sus datos al final.
- **El borrado de cuenta de TESTING frente a M84:** antes de la etapa 6 no hay pedidos vinculados ni mensajes asociados.
  Sobre pedidos sin fila invitada los triggers no hacen nada, y el piso de §2.4.1 no encuentra asociaciones (K2).
- **Prueba inestable que ya existía:** «claves inválidas … 429» de C5 falló una vez y pasó en las demás corridas. El
  presupuesto usa ventanas fijas de un minuto, y si la prueba cruza el cambio de minuto el contador se reinicia. No
  depende de M84 (F-C5-05).
- **Procedimiento:** `respaldar-y-verificar-m84-f19-c6-testing.ps1`, derivado del de M83, con las fases Conteo,
  Respaldo con ensayo, Ensayo, Postdeploy y una fase nueva Simulacro (el mismo ensayo sobre un volcado local de 83
  migraciones). El verificador espera 16 valores (§2.5).
- **Simulacro de la M84 corregida (revisión 5, candidata `0a0ddd73`, checksum `7e18e9bb…ea8875`):** PASS, sobre el mismo
  volcado ficticio de 83 migraciones, reconstruido. Aplicó sólo M84 en 2,2 s; datos (121 tablas) y catálogo histórico
  (3737 elementos) idénticos; 67 objetos nuevos, los 63 anteriores más la función `fn_c6_referencia_inmutable` y sus tres
  triggers; verificador en PASS con 19 triggers c6, 6 diferidos y 14 funciones. Evidencia:
  `deligo-testing-backups/m84-f19-c6-simulacro-20261220T195248Z/`.
- **Simulacro del procedimiento, primera versión de M84 (2026-12-20, candidata `439ed69f`):** PASS. Sobre un volcado local ficticio de 83
  migraciones (pedido de cuenta, pedido invitado con sesión, acceso y mensajes), con PostgreSQL 18.7:
  - restauración y `migrate deploy` de sólo M84 en 2,2 s;
  - datos históricos (121 tablas) y catálogo histórico (3737 elementos) idénticos;
  - 63 objetos nuevos y verificador de M84 en PASS;
  - cluster detenido, copia retirada y respaldo de M83 conservado.
  Los 63 objetos: 9 columnas, 15 restricciones, 6 filas de `pg_constraint` de los triggers de restricción, 4 índices, 16
  triggers y 13 funciones. La primera corrida falló en este punto porque el script esperaba 57 y 7 triggers diferidos (el
  commit `439ed69f` también dice 7); son 6, y el script se corrigió.
  Evidencia: `deligo-testing-backups/m84-f19-c6-simulacro-20261220T193059Z/`. No usa TESTING, así que no sirve como
  referencia de Postdeploy.

### 2.5 Procedimiento

El mismo de M83: conteo, respaldo, ensayo aislado con PostgreSQL 18.7, verificador de catálogo e invariantes y
Postdeploy. El código anterior no escribe ninguna columna nueva ni reasigna claves, accesos o reservas, así que los
triggers 1 y 3 de §2.4 no lo afectan; el 2 sólo actúa sobre pedidos invitados, que el código anterior nunca reasigna.

## 3. Autenticación reciente (H-C6-01)

### 3.1 Regla

Una solicitud tiene autenticación reciente si existe una fila de `autenticaciones_recientes` para su sesión de cuenta
vigente, con `metodo` `password` o `google` y `autenticadaEn >= clock_timestamp() - 10 min`. Se lee dentro de la
transacción, con `clock_timestamp()` (lección de F-C5-01). La verificación de correo, el login normal con Google y el
consentimiento no generan evidencia (P1).

### 3.2 Contraseña

> **Contrato vigente (H-C6-13, 2026-12-23):** `POST /api/cliente/reautenticar` con `{ password, clienteEsperadoId }`. Ver
> §4.6.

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

### 3.6 Implementación de la etapa 4 (rama funcional, 2026-12-20)

**Archivos.** `src/lib/autenticacion-reciente.ts` (registro, lectura, purga y resolución de la sesión de cuenta),
`src/app/api/cliente/reautenticar/route.ts` (contraseña), `src/lib/google-reautenticacion.ts` y
`src/app/api/cliente/reautenticar/google/{route,callback/route}.ts` (G1-A), una línea en `loginCliente`
(`auth/login`), la purga en `/api/chat/cleanup` y el cupo `reautenticar` en `rate-limit.ts`. Sin migración: la tabla
`autenticaciones_recientes` ya está en M84.

**Rutas bajo `/api/cliente` (cambio respecto de §3.2–§3.3).** El diseño las ubicaba en `/api/auth/...`. Bajo `/api/cliente`
el proxy presenta la cookie de la familia cliente por path (nunca anulable) y exige el mismo origen; la ruta lo
corrobora además con Origin y Fetch Metadata. En `/api/auth` la sesión de cuenta no queda resuelta sin ambigüedad cuando
el navegador tiene cookies de varias familias. URIs: `POST /api/cliente/reautenticar`, `GET
/api/cliente/reautenticar/google` y `GET /api/cliente/reautenticar/google/callback`.

**Garantías implementadas.**
- **Sesión y cliente:** se inserta con `INSERT … SELECT` desde `sesiones` exigiendo token (hash), `userId` = cliente,
  `userType = cliente` y `expiresAt` futuro; si no hay exactamente una fila, error y nada escrito. La lectura une
  `sesiones` con `autenticaciones_recientes` y exige las mismas cuatro condiciones más `a.clienteId` = cliente. Una fila
  cruzada escrita a mano (sesión de A, cliente B) no cuenta para nadie. La regla vive en la aplicación; atarla también
  con un trigger requeriría un cambio de esquema (M85 o editar M84 aprobada), que no se hizo y queda a decisión del
  operador.
- **10 minutos con la hora de la base:** `clock_timestamp() AT TIME ZONE UTC` (como guarda Prisma), independiente de la
  zona de la sesión de PostgreSQL. Leer la evidencia no la renueva; la rotación de sesión no existe en este flujo.
- **Desaparece con la sesión:** FK `ON DELETE CASCADE` (logout, revocación, restablecimiento de contraseña, borrado de
  cuenta). Una sesión vencida no cuenta aunque su fila siga. `tieneAutenticacionReciente(…, bloquearSesion)` toma la
  sesión `FOR SHARE` para que un logout concurrente espere al commit de la operación protegida (la usará la etapa 6).
- **Qué no da evidencia:** verificación de correo, restablecimiento de contraseña, login y consentimiento de Google (una
  prueba fija que sólo el login, la reautenticación y la vuelta de G1-A llaman a `registrarAutenticacionCon*`).
- **Fuerza bruta:** cupo en memoria `reautenticar` (10 por IP y cuenta cada 10 min) y el MISMO límite persistente por
  cuenta del login (`loginThrottleKey("cliente", email)`): los fallos de una vía consumen el cupo de la otra; con el cupo
  agotado ni la contraseña correcta da evidencia.
- **Cookies:** la reautenticación no crea ni rota sesiones y no escribe ninguna cookie (la invitada queda intacta). G1-B no
  necesitó cambios: el restablecimiento ya borra las sesiones sin tocar la cookie invitada (§3.4), y el login posterior
  con contraseña crea la evidencia.
- **Cuenta sólo Google:** `POST /api/cliente/reautenticar` responde 409 `SIN_CONTRASENA`; la vía hoy es G1-B (MC6-10).
- **Purga:** filas registradas hace más de 24 h, en `/api/chat/cleanup` (aislada) y de forma oportunista por cliente al
  insertar.

**G1-A (Google con `auth_time`): preparada, apagada.** Las dos rutas responden 404 salvo
`GOOGLE_REAUTH_AUTH_TIME_HABILITADA=1`, que no se configura hasta verificar la marca, activar «Session age claims», registrar
la URI de vuelta en el cliente OAuth y aprobar MC6-0 con un `auth_time` real. Validación: RS256 con las claves de Google,
`iss`, `aud`, `azp`, `exp`, `iat` no futuro, `nonce` en tiempo constante, `sub` = googleId, `email_verified` y `auth_time`
entero, no futuro y de 600 s o menos; la base vuelve a comprobar la ventana con su hora. State, nonce y verificador PKCE
en una cookie HS256 de 10 min atada a la huella de la sesión y al cliente. Nunca `iat`, `createdAt` ni el consentimiento.

**Pruebas.** `src/lib/t7-f19-c6-autenticacion-reciente.integration.test.ts` (24, PostgreSQL real, al CI) y
`src/lib/google-reautenticacion.test.ts` (11, claves y tokens simulados, al CI). Regresiones locales en verde: integraciones
de login y sesiones (`actor-family-session-coexistence` 5, `session-login-atomicity` 7, `auth-login-throttle` 27,
`client-block-security` 19), `client-account-deletion-chat` 18, M84 39, orden de bloqueos 16 y los contratos de login y
límites que están en el CI. Observaciones locales preexistentes, fuera del CI y sin relación con este cambio: dos contratos
estáticos (`session-login-atomicity-wiring` caso 7 y `password-hash-workfactor-wiring` caso «Cliente») buscan
`setCookie(res, token…)`, que ya no existe en `HEAD` (hoy `applyLoginCookies`); `superadmin-auth.test.ts` depende de
variables de su flujo. La primera corrida local de la fuerza bruta falló porque el clúster local estaba en
America/Buenos_Aires (el límite del login compara `timestamp` con `NOW()`); con UTC, como el CI y Railway, pasa. La
evidencia de C6 no depende de la zona.

### 3.7 Revisión complementaria de la etapa 4: H1–H3 (2026-12-22)

Decisiones del operador: rutas bajo `/api/cliente` aprobadas; la regla sesión + cliente sigue en la aplicación (sin tocar
M84) y la lectura rechaza cualquier evidencia cruzada; G1-B (contraseña) es la vía certificable mientras Google no esté
verificado; M84 sin aplicar.

**H1 — vencimiento durante la espera del bloqueo (confirmado).** `tieneAutenticacionReciente(…, bloquearSesion)` evaluaba
la vigencia en la misma sentencia que esperaba `FOR SHARE`: PostgreSQL evalúa el WHERE antes de esperar y no lo repite si
quien tenía el bloqueo no modificó la fila. Reproducido: con la sesión bloqueada por otra conexión durante 6 s, una
evidencia de 596 s (o una sesión que vencía a los 3 s) seguía contando al obtener el bloqueo. **Corrección:** primero
`SELECT … FROM sesiones WHERE id = … FOR SHARE` sin condiciones de tiempo y, en una sentencia posterior, la evaluación de la
sesión y de la evidencia con la hora de ese momento. El registro de evidencia hace lo mismo (bloquea la sesión y después
inserta con las condiciones). Orden global respetado: la función sólo bloquea `sesiones` (nivel 4); quien la llama ya
tiene pedidos, pedido invitado y cliente, y la llama como último paso antes del efecto.

**H2 — contraseñas que cambian en el medio (confirmado).** El login y la reautenticación verificaban el hash antes de su
transacción: un restablecimiento confirmado en el medio dejaba una sesión con evidencia creada con la contraseña
anterior (login 200), y la reautenticación respondía 500 por la FK. Además, un cambio normal verificado con la
contraseña anterior podía pisar un restablecimiento ya confirmado. **Corrección:**
- `confirmarContrasenaVigente(tx, …)`: primera sentencia de la transacción del login y de la reautenticación; bloquea la
  fila del cliente `FOR NO KEY UPDATE` (nivel 3, antes de cualquier sesión) y, si el hash cambió, vuelve a verificar la
  contraseña contra el hash nuevo (el rehash del factor de trabajo, que conserva la contraseña, sigue valiendo). Si dejó
  de valer: el mismo 401 genérico, sin sumar fallo al límite por cuenta (no fue un intento de adivinarla).
- Orden inverso: si el login o la reautenticación confirman primero, el restablecimiento espera la fila del cliente y
  después borra esa sesión; la evidencia cae por la FK.
- Revocación concurrente de la sesión durante la reautenticación: 401 `NO_AUTENTICADO`, nunca 500.
- **Política del cambio normal de contraseña** (`PUT /api/cliente/password`): escritura condicionada al hash verificado
  (si cambió en el medio, 409 `CONTRASENA_CAMBIADA`); las sesiones abiertas se conservan como hasta ahora; se invalidan las
  evidencias de autenticación reciente de todas las sesiones de la cuenta, porque se obtuvieron con la contraseña
  anterior. Para vincular hay que reautenticarse con la nueva. Revocar las demás sesiones en el cambio normal queda como
  decisión del operador (no se cambió). El restablecimiento sigue borrando todas las sesiones y, con ellas, sus evidencias.

**H3 — `exp` obligatorio.** `jwtVerify` exige `exp`, `iat`, `iss`, `aud` y `sub` (`requiredClaims`), y además
`exp` debe ser numérico, finito y no vencido (motivo `EXP`), sin depender de la biblioteca. G1-A sigue apagada; nunca
`iat`, `createdAt` ni el consentimiento en lugar de `auth_time`.

**Pruebas.** Integración sobre PostgreSQL real: 24 → 38 (E8.1–E8.3 vencimiento durante la espera y control; E9.1–E9.11
login, reautenticación y cambio normal contra restablecimiento en ambos órdenes, con la ruta real de restablecimiento,
revocación concurrente en ambos órdenes, rehash). La concurrencia es determinista: una transacción retenida sostiene el
bloqueo y la prueba espera a ver la otra conexión en `pg_stat_activity` con `wait_event_type = Lock`. Simuladas de
Google: 11 → 13 (G1.8 `exp`, G1.9 demás claims). **Las pruebas nuevas detectan los problemas originales:** corridas contra el
código anterior, fallaron 9 de las 10 nuevas de integración (E8.1/E8.2 devolvían true; E9.1, E9.6 y E9.7 respondían 200; E9.3
y E9.9, 500; E9.5, 200 en lugar de 409; E9.8 dejaba 2 evidencias) y G1.8 (aceptaba un token sin `exp`); el control E8.3 pasó
en ambos. Con la corrección, 38/38 dos veces y 13/13.

### 3.8 Cierre complementario de la etapa 4: registro Google (2026-12-22)

**Observaciones (confirmadas con pruebas deterministas sobre PostgreSQL real, contra el código anterior):**
1. `registrarAutenticacionConGoogle` comprobaba la ventana de `auth_time` ANTES de bloquear la sesión: con la sesión
   retenida 6 s por otra conexión, un `auth_time` de 596 s se registraba (E10.1 fallaba).
2. La vuelta de Google lo llamaba con el cliente de Prisma sin transacción: el bloqueo de la sesión se soltaba antes del
   INSERT, y un logout concurrente no esperaba al registro (E10.4 fallaba). Tampoco se volvía a comprobar la identidad
   Google bajo bloqueo: una desvinculación confirmada en el medio no impedía el registro (E10.3 fallaba).

**Corrección.** `registrarAutenticacionConGoogle(db: PrismaClient, { sesionId, clienteId, googleId, authTimeSegundos })`
abre su propia transacción (el tipo exige el cliente de Prisma, no una transacción ajena; límite explícito de 10 s, si se
supera se revierte sin evidencia) y, en el orden global: 1) `clientes` FOR SHARE y `googleId` igual al `sub` validado
(si no, `IdentidadGoogleNoCoincide`); 2) `sesiones` FOR SHARE; 3) recién entonces la ventana de `auth_time` con la hora
de la base; 4) INSERT con las condiciones de sesión y cliente, y purga. La vuelta pasa `googleId: cliente.googleId` y
responde `sin_google` si la identidad ya no coincide. Contraseña: un restablecimiento concurrente borra la sesión (rechazo);
un cambio normal concurrente NO invalida la evidencia Google, porque no depende de la contraseña (E10.6, decisión
documentada). Nunca `iat`, `createdAt` ni el consentimiento; G1-A sigue apagada y G1-B es la vía certificable.

**Pruebas.** E10.1–E10.7 (vencimiento durante la espera, revocación concurrente, identidad Google directa y concurrente,
transacción única medida con dos esperas de bloqueo simultáneas, restablecimiento y cambio normal concurrentes, uso en la
vuelta). Contra el código anterior fallaron E10.1, E10.3 y E10.4; con la corrección, 45/45 dos veces.

**Recomendación (no aplicada, requiere autorización): revocar las demás sesiones en el cambio normal de contraseña.**
Cerrar, en la misma transacción del cambio, todas las sesiones de la cuenta salvo la actual (sus evidencias caen por la
FK). Motivo: quien cambia la contraseña suele sospechar que alguien más la conoce; hoy esa otra persona conserva su sesión
abierta (sólo pierde la evidencia reciente). Consecuencias: la persona tiene que volver a ingresar en sus otros
dispositivos, con la contraseña nueva o con Google; las suscripciones push de esos dispositivos quedan como están (la
conciliación de push ya trata sesiones cerradas); la cookie invitada y las cuentas de negocio u operativas no se tocan;
el comportamiento queda alineado con el restablecimiento, que ya borra todas. Costo: una línea en la transacción, un
aviso en la interfaz («cerramos tus otras sesiones») y sus pruebas de concurrencia.

### 3.5 Flujo de interfaz

Si la ruta responde 401 `REAUTENTICACION_REQUERIDA`, un diálogo pide la contraseña (§3.2) o lleva al flujo de Google
(§3.3), guardando el `pedidoId` (no es credencial) en `sessionStorage`. Al volver se reabre el diálogo de vinculación y
**el usuario tiene que confirmar otra vez**: nunca se vincula sola (D-C6-1). Ni la reautenticación ni el login tocan
la cookie invitada; se prueba (R6).

## 4. Ruta `POST /api/cliente/pedidos/vincular-invitado` (H-C6-02)

**Cuerpo (cambiado por H-C6-13, autorizado por el operador el 2026-12-23):** exactamente `{ pedidoId, clienteEsperadoId }`.
`clienteEsperadoId` es la cuenta que el usuario vio y confirmó. JSON mal formado, claves extra, o `clienteEsperadoId` ausente
o inválido → 400. El contrato anterior (`{ pedidoId }`) no se acepta: nunca se desplegó.

**Comprobaciones comunes, sin efectos:** mismo origen (modo estricto) → si no, 403; cookie de cuenta de un cliente con
sesión vigente → si no, 401 `SESION_REQUERIDA`; cuerpo → 400; `pedidoId` con formato válido → si no, 404;
`clienteEsperadoId` igual a la cuenta de la sesión → si no, 409 `CUENTA_CAMBIADA`, antes de leer el pedido y para las dos
ramas (§4.6). **La cookie invitada no se exige acá.**

**Transacción**, con el orden global «pedido primero»:
1. En READ COMMITTED (exigido por M84 para la primera vinculación): `pedidos` `FOR UPDATE`; `pedidos_invitado`
   `FOR NO KEY UPDATE` (§2.4.3); `clientes` `FOR SHARE`; `sesiones` de cuenta `FOR SHARE`.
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
   4. efectos, en el orden obligatorio de §2.4.4:
      1. `UPDATE pedidos SET "clienteId" = cuenta WHERE id = $1 AND "clienteId" IS NULL` (una fila). Ningún otro campo;
      2. `pedidos_invitado`: `vinculadoClienteId` = cuenta, `vinculadoEn = clock_timestamp()` (el trigger exige el paso 1);
      3. accesos no revocados del pedido: `revocadoEn`, `motivoRevocacion = 'vinculacion'`. La sesión invitada no se
         revoca y sus demás accesos no cambian;
      4. clave `ACTIVA` → `REVOCADA` con motivo `vinculacion`, y sus reservas pendientes se liberan como en la
         regeneración de C5;
      5. mensajes de la sesión vinculante: §5;
      6. `AuditLog`: `accion = 'pedido.invitado_vinculado'`, `detalle` = `{ sesionInvitadaId, mensajesAsociados,
         claveRevocada, estadoPedido, metodoAutenticacion }`, sin datos personales ni claves.
4. Después del commit de la rama B: orden `revocar-acceso` (G3) para el pedido y la sesión vinculante.

**Respuestas:** 200 `{ estado: 'vinculado', pedidoId }` en ambas ramas; 400; 401 `SESION_REQUERIDA` o
`REAUTENTICACION_REQUERIDA`; 403; 404 uniforme; 409 `CUENTA_CAMBIADA`. Un reintento acotado ante `40P01`/`40001`. Sin presupuesto nuevo.

**CSRF:** `SameSite=Lax` en ambas cookies, verificación estricta de origen y sólo `POST`.

### 4.1 Exclusión permanente

`vinculadoEn IS NULL` se agrega al predicado invitado en el resolver de C1 (detalle, listas, acciones de C3-B y chat
de C3-C), en la emisión, la reserva y la confirmación de C5, y en el token, la sala y G2 de C4. Junto con P6, el
resolver de C1 pasa a revalidar con la hora posterior al bloqueo.

### 4.2 Etapa 5 implementada (2026-12-22)

**Un solo predicado.** En `src/lib/sesion-invitado.ts`, `pedidoEnVentana` (ventana y familia de C1) agrega
`pedidoInvitado.vinculadoEn IS NULL`, y `pedidoVigente` (el mismo criterio visto desde la fila invitada) agrega
`vinculadoEn IS NULL`. `pedidoRecuperableInvitado` (C5) pasa a ser ese mismo predicado. No hay otra consulta invitada que
lea pedidos sin pasar por ellos: el inventario lo confirma.

| Vía invitada | Fase | Helper que aplica la exclusión |
|---|---|---|
| Detalle, seguimiento, lista (activos y recientes) | C1/C2 | `filtroPedidosComprador` → `pedidoAccesibleInvitado` |
| Resumen, novedades, no leídos del chat | C2/C3-C | `pedidoAccesibleInvitado` (+ `pedidoConNovedadInvitado` siempre combinado) |
| Revisado | C2 | `marcarEstadoRevisadoInvitado` (filtro calculado después de los bloqueos) |
| Cancelar y confirmar recepción | C3-B | `bloquearAccesoPedidoInvitado` |
| Chat: lectura, texto, adjuntos (subida) | C3-C/C3-D | `pedidoAccesibleInvitado` + `bloquearAccesoPedidoInvitado` (`autoridadInvitado`) |
| Descarga de adjuntos, sala de tiempo real, recibo idempotente de la compra | C3-C/C4/B | `resolverAccesoPedidoInvitado` |
| Token de tiempo real, sesión del servicio de chat, compra | C4/B | `sesionVigente` / `sesionInvitadoActivaPorId` (una sesión no vive por un pedido vinculado) |
| Destinatario de G2 | C4 | `sesionDestinatariaPedidoInvitado` |
| Emisión y estado de la clave, reserva y confirmación del canje | C5 | `resolverAccesoPedidoInvitado`, `bloquearAccesoPedidoInvitado`, `pedidoRecuperableInvitado` |

**P6 (residuo de F-C5-01).** `horaBajoBloqueo` se mudó de la recuperación a `sesion-invitado.ts`; `bloquearAccesoPedidoInvitado` y
`marcarEstadoRevisadoInvitado` calculan el filtro de C1 DESPUÉS de los bloqueos con `max(ahora, hora actual)`. Un cierre
confirmado mientras la operación esperaba ya no produce un 404 falso; el vencimiento de la ventana durante la espera se
evalúa con la hora real.

**Dos capas.** M84 ya rechaza al commit un acceso vigente, una clave `ACTIVA` o una reserva en un pedido vinculado; el
predicado no depende de esa verificación. Con la base coherente, el código anterior ya no exponía un pedido vinculado
(su acceso queda revocado). La exclusión cubre además un estado residual (restauración, error futuro o datos forzados) y
el borrado de la cuenta, que devuelve `clienteId` a NULL con `vinculadoEn` intacto.

**Pruebas** (`src/lib/t7-f19-c6-exclusion.integration.test.ts`, PostgreSQL efímero, rutas reales, 11):
- X1–X4: residuos forzados con `session_replication_role = replica`. Lecturas, acciones, escrituras, C4 y C5 sobre el
  pedido vinculado dan 404 sin efectos; el pedido hermano de la misma sesión sigue funcionando; una sesión que sólo vivía
  por ese pedido deja de valer para el token y el servicio.
- V1–V4: vinculación válida con las reglas de M84 y borrado de la cuenta. El pedido no reaparece; la base no deja
  reactivar accesos ni claves; una reserva previa no se confirma; concurrencia en ambos órdenes (vinculación primero:
  revisado, chat y emisión encolados dan 404; invitado primero: el mensaje y la clave quedan con su autoría, la
  vinculación revoca la clave y después todo da 404).
- P6.1–P6.3: revisado, lectura del chat y cancelación contra un cierre confirmado durante la espera.

**Prueba negativa contra el código anterior.** Fallaron X1, X2, X3, X4, P6.1 y P6.2 (en X2 y X4 sólo la verificación de
M84 al commit frenaba la escritura, con un 500). V1–V4 y P6.3 pasaban: son de regresión y concurrencia. Con la
corrección, 11/11. Regresión local: suites de integración de F19 A, B, C1, C2, C3-B, C3-C, C3-D, C4, C5 y orden de
bloqueos, todas en verde.

### 4.3 Cierre de la etapa 5: residuo de P6 en «revisado» (2026-12-22)

**H-C6-09 (confirmado y corregido).** `marcarEstadoRevisadoInvitado` bloqueaba el pedido y la sesión, evaluaba la ventana
y recién después el `updateMany` podía esperar la fila de acceso. Si la ventana vencía en esa espera, igual marcaba (P6.4
fallaba con 204). Ahora bloquea también el acceso (`FOR NO KEY UPDATE`) antes de evaluar la ventana. Las demás
operaciones (`bloquearAccesoPedidoInvitado`, emisión, canje) ya lo hacían: P6.5 lo comprueba en la emisión y el chat.

**H-C6-10 (hallado por esta revisión y corregido): interbloqueo entre dos «revisado» simultáneos.** Tomaban el pedido
`FOR SHARE`; escribir el acceso dispara la verificación diferida de M84, que al commit pide el pedido
`FOR NO KEY UPDATE`. Con dos pestañas a la vez, cada transacción esperaba a la otra (PostgreSQL cancelaba una: P6.6
fallaba). Sólo existe con M84 aplicada, así que nunca llegó a TESTING. Ahora el pedido se toma `FOR NO KEY UPDATE`.
Regla general: **quien escriba accesos, claves, reservas o la fila invitada toma el pedido `FOR NO KEY UPDATE` o más
fuerte, nunca `FOR SHARE`.** Era la única ruta que no la cumplía.

**Pruebas agregadas (18 en total en `t7-f19-c6-exclusion.integration.test.ts`):**
- P6.4 y P6.5: la ventana vence mientras se espera la fila de acceso. P6.6: 5 rondas de 4 «revisado» simultáneos, sin
  interbloqueos en `pg_stat_database`.
- L1 y L2: límite de los 30 días. A 30 días menos 1 ms, adentro; a 30 días exactos, afuera (cancelado y entregado); un
  cierre futuro, afuera; un pedido abierto no vence por antigüedad. Todas las rutas a ambos lados del límite.
- A1 y A2: carga y descarga de adjuntos con el pedido vinculado y residuos (404 en ambas; el hermano sube y descarga), y
  una subida en curso cuando el pedido se vincula (404, sin mensaje ni adjunto vinculado).

### 4.4 Etapa 6 implementada (2026-12-22, `b98002b0`)

**Código:**
- `src/lib/pedidos-invitado-vinculacion.ts`: la transacción (READ COMMITTED, 10 s, un reintento ante `40P01`/`40001`).
- `src/app/api/cliente/pedidos/vincular-invitado/route.ts`: origen estricto, sesión de cuenta, cuerpo estricto y, después
  del commit, la orden `revocar-acceso`.
- `sesion-invitado.ts`: `bloquearAccesoParaVincular` (la misma revalidación de las acciones, con el acceso `FOR UPDATE`).
- `autenticacion-reciente.ts`: `metodoAutenticacionReciente` y `bloquearSesionClienteVigente`, sobre la misma regla.
- `client-account-deletion.ts`: enmascara también lo asociado por `borradoConClienteId` y bloquea esos pedidos.

**Precisiones sobre §4:**
- Con la cuenta borrada o la sesión cerrada durante la espera, la respuesta es 401 `SESION_REQUERIDA`, antes de decir nada
  del pedido. El 404 se decide antes que la autenticación reciente: sin permiso, no revela que el pedido existe.
- La ventana, la sesión de cuenta y la evidencia se evalúan después de sus bloqueos; la evidencia, en último lugar.
- La auditoría no guarda la IP. `marca` de las revocaciones usa la hora de la aplicación posterior al bloqueo, como C5;
  `vinculadoEn`, la de la base.
- El borrado sanea también alias, teléfono, dirección y notas del pedido vinculado, como cualquier pedido de la cuenta.
- El punto de extensión de F19-D está marcado en el código antes de los efectos, sin política.

**Pruebas** (`t7-f19-c6-vinculacion.integration.test.ts`, 23, y `t7-f19-c6-sockets.integration.test.ts`, 2; al CI):

| Tema | Comprobación |
|---|---|
| Rechazos | 403, 401, 400 y 404 uniforme (inexistente, ajeno, de cuenta, de mesa, revocado, fuera de ventana, sin cookie) sin ningún cambio en la base |
| Autenticación reciente | Ninguna, de 10:01, de otra sesión → 401; 9:55 y Google → vincula |
| Efectos exactos | Huella de **todas** las tablas antes y después: sólo cambian las siete previstas. Stock, reservas de stock, caja, movimientos, tarifas, pagos y negocio, idénticos. El pedido sólo cambia `clienteId`; los mensajes, sólo la asociación |
| Aislamiento | El otro pedido de la sesión conserva acceso, clave, chat y sala; los mensajes de otra sesión invitada no se asocian |
| Idempotencia | Reintento y cuatro solicitudes simultáneas: una sola auditoría y una sola orden G3 |
| Concurrencia (§7) | Ambos órdenes contra otra cuenta, canje de C5, cancelación, confirmación (la tarifa se acumula una vez), mensaje, emisión de clave, cambio de estado, marcado de leídos, cierre de las dos sesiones y borrado de cuenta |
| Vencimientos | Evidencia, sesión de cuenta y ventana vencen durante la espera de un bloqueo: ninguna vincula |
| Borrado de cuenta | Abierto, bloqueado; terminal, saneado y enmascarado sólo lo asociado; con retención, enmascarado y conservado para el reclamo; nunca vuelve a ser invitado |
| Rollback | El borrado de una versión anterior falla cerrado (`DELIGO_C6_ASOCIACION_SIN_ENMASCARAR`) y no pierde la asociación |
| Falla posterior al commit | Red caída, 500 o servicio sin configurar: 200, vinculación firme, sin destinatario ni sala |
| Sockets reales | Servicio de chat en un proceso Node y clientes conectados: `revocar-acceso sockets=2` (dos pestañas), otra sesión intacta, los sockets siguen conectados en el otro pedido y la capacidad anterior no vuelve a entrar |
| Interbloqueos | Ninguno en todo el archivo (`pg_stat_database`) |

**Contrato ajustado:** el CI de `466d3388` (51222561214) falló en `t7-f19-c3-c-chat.test.ts`, que exigía el texto literal
`return false` de la comprobación de sesión. La revalidación pasó a una función común que devuelve la sesión o `null`; la
comprobación es la misma y sigue antes del primer bloqueo. La prueba ahora exige las tres cosas: la comprobación, su orden
y que la función pública traduzca `null` a rechazo.

**Orden G3 perdida:** ver §4.5 (H-C6-11), que reemplaza el límite de 120 s que figuraba acá.

**Piso de rollback:** `ROLLBACK_FLOOR=b98002b0c92af14c0b35a0be13195169f97ccef9`. Rige en cada entorno desde que se despliega; todavía no está desplegado en
ninguno. Ver §9.2.

### 4.5 Orden G3 perdida: permiso vigente por acción (H-C6-11, 2026-12-23)

**Observación de la revisión independiente, confirmada con el servicio de chat real.** Si `revocar-acceso` no llega, o se
aplica y el servicio se reinicia (las marcas viven en memoria), quedaban abiertas estas vías hasta 120 s:

| Vía | Antes | Ahora |
|---|---|---|
| Volver a unirse con una capacidad emitida antes de vincular (mismo socket, socket nuevo, servicio reiniciado) | Entraba | Rechazada |
| «Escribiendo…» y su cierre, del invitado al negocio | Cruzaban | No cruzan |
| «Escribiendo…» y su cierre, del negocio al invitado | Cruzaban | No cruzan |
| Mensajes nuevos al invitado | Nunca llegaban (G2) | Igual |
| Reintento de una publicación con la vinculación en el medio | Salía sin destinatario | Igual |

**Corrección.** El servicio consulta el permiso vigente al monolito **en el momento de cada acción** que sólo él decide:
la unión a la sala y cada escritura que un invitado emite o recibe. Usa la ruta interna que ya validaba la sesión al
conectar, con `pedidoId`, y el mismo predicado del destinatario de G2 (vínculo, permiso y sesión sin revocar, ventana
vigente, sin cuenta, fuera de mesa).
- **Sin caché:** la consulta empieza después de la acción; una acción posterior al commit nunca usa una lectura anterior.
- **Carga acotada:** por sesión y pedido, una consulta en curso y una en espera compartida. El navegador emite como mucho
  una escritura cada 2 s. El cierre de un invitado tiene ahora el mismo tope que la escritura (30 cada 10 s).
- **Falla cerrado:** sin una afirmación explícita (`acceso: true`) no se une ni se entrega nada; un monolito anterior, que
  contesta sólo por la sesión, tampoco autoriza. Una negativa explícita saca al socket de **ese** pedido y envía el mismo
  `acceso-revocado` que la orden; un error transitorio no expulsa.
- Las cuentas no hacen esta consulta. G1–G4 y las marcas siguen: la orden G3 es el corte inmediato, y esto, la garantía.
- Cubre también el canje de C5, el cierre de sesión invitada y otra réplica del servicio (C4 §4.5).

**Garantías efectivas con la orden perdida**

| Clase de evento | Garantía |
|---|---|
| **Nuevo, posterior al commit** (unión, escritura, cierre, mensaje) | Nunca se entrega al invitado ni se emite en su nombre |
| **Mensaje en tránsito**, autorizado antes del commit: destinatario ya resuelto y POST todavía sin procesar | Puede llegar una vez a un socket que sigue en la sala. Es un mensaje confirmado antes de vincular, que ese invitado ya podía leer. La firma del POST vence a los 60 s. Con la orden aplicada, la marca lo descarta |
| **Escritura en tránsito**: consulta contestada antes del commit | Puede llegar, en milisegundos. Si la consulta corre después del commit, se descarta |
| **Limpieza** | Al sacar al invitado, el negocio recibe un `user-stop-typing` sólo si había una escritura visible de hasta 3 s: apaga un aviso anterior, no es actividad nueva |
| **Socket en la sala** | Sigue conectado y sin recibir nada hasta la primera consulta denegada o hasta 120 s |

**Pruebas.** `t7-f19-c6-sockets.integration.test.ts` (servicio real en Node, rutas y PostgreSQL reales; 8): capacidad
anterior usada y sin usar, socket nuevo con token anterior, escritura y cierre en los dos sentidos con control previo,
mensajes posteriores, evento en tránsito con y sin orden, reintento, reinicio del servicio, y el otro pedido invitado
intacto en cada caso. Tres fallaban antes de la corrección. `invitado-realtime.test.js` (7 nuevas): orden de las consultas,
falla cerrado, monolito anterior, expulsión por pedido, carreras con órdenes y desconexiones, tope y cuentas sin
consulta. `internal/realtime/session/route.test.ts` (2 nuevas).

**Despliegue.** Sin variables ni migraciones. Si el servicio de chat queda activo antes que el monolito, los invitados no
se unen a la sala y siguen con el sondeo hasta que el monolito se actualiza.

### 4.6 Cuenta esperada en vincular y reautenticar (H-C6-13 y H-C6-14, 2026-12-23, `04de21da`)

**Problema.** El navegador guarda una sola cookie de cuenta. Si cambia en otra pestaña entre la última consulta de identidad
y la solicitud, el servidor actúa sobre otra cuenta. Reproducido con las rutas reales y PostgreSQL:

| Solicitud confirmada para A, con la cookie ya de B | Antes | Ahora |
|---|---|---|
| Vincular, B con autenticación reciente | **200: el pedido queda en B, sin vuelta atrás** | 409, sin cambios |
| Reautenticar, contraseña de A (distinta de la de B) | 401: probada contra B y descontada de sus intentos | 409, B sin intentos |
| Reautenticar, la misma contraseña en A y B | 200: evidencia registrada para B | 409, sin evidencia |
| Reautenticar, B sólo Google | 409 `SIN_CONTRASENA`: revela cómo entra B | 409 `CUENTA_CAMBIADA` |

**Regla.** Las dos rutas exigen `clienteEsperadoId` y lo comparan con la cuenta de la sesión.
- **No da permisos.** La titularidad sale siempre de la sesión, que se vuelve a comprobar bajo bloqueo dentro de la
  transacción. El valor recibido sólo puede impedir la operación; nunca se consulta en la base.
- **Alcanza con compararlo una vez, antes de la transacción:** el titular de una sesión no cambia. Si la sesión se cierra o
  se revoca después, la revalidación bajo bloqueo la rechaza (401).
- **Vincular:** se compara antes de las ramas A y B. Un reintento del titular verdadero sigue dando 200.
- **Reautenticar:** se compara antes del límite por IP y cuenta, de la comprobación de la contraseña y del límite de
  intentos de la cuenta. H1, H2 y H3 (§3.7), los límites y el orden global de bloqueos (§6.0) no cambian.
- **Respuesta única:** 409 `{ error, code: "CUENTA_CAMBIADA" }`, sin datos de ninguna cuenta ni del pedido.

**Interfaz.** Envía la cuenta que se mostró al confirmar. Ante el 409 borra la contraseña y la identidad confirmada, pide al
servidor la cuenta actual, la muestra con un aviso y vuelve a «Confirmar». No reintenta ni vincula sola. Se conserva además la
comprobación previa al POST.

**Consumidores de `/api/cliente/reautenticar`:** sólo `vinculacion-invitado-cliente.ts`. El callback de Google (G1-A,
apagado) ya ata su solicitud a la sesión y a la cuenta que la iniciaron, pero **su inicio no recibe la cuenta esperada**: es
condición agregarla antes de habilitar G1-A (H-C6-15).

**Pruebas** (CI 51277282703 SUCCESS, 202/202). Con el código anterior fallaban y ahora pasan:

| Archivo | Nuevas | Total |
|---|---|---|
| `t7-f19-c6-vinculacion.integration.test.ts` | E1–E5: cambio de cuenta entre consulta y POST, dos cuentas con autenticación reciente, identidad ausente, inválida o distinta, reintento del titular, solicitudes simultáneas de A y B, cierre y revocación concurrentes; stock, caja, tarifas, importes y estados sin cambios | 28 |
| `t7-f19-c6-autenticacion-reciente.integration.test.ts` | E11.1–E11.5: contraseña distinta e igual, cuenta sólo Google, identidad ausente o inválida, cambio durante la reautenticación | 50 |
| `t7-f19-c6-vincular.test.tsx` | 7: 409 en los dos pasos, contraseña borrada, sin reintento, regreso del login y guía G1-B sin vincular solos | 28 |

La prueba de contrato de C2 exige además que las dos solicitudes nombren la cuenta. En el navegador (móvil 375×812, PostgreSQL
efímero), cambiando la cuenta en el instante exacto del envío: 409 en los dos pasos, la cuenta nueva a la vista, nada
vinculado; al confirmar otra vez, una sola vinculación con un doble clic.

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

### 6.3 Certificación complementaria de la etapa 2 (2026-12-16)

Pedida por la revisión independiente de `e8b5ff8a`/`3992c653`.

**Cambio de código:** el borrado también bloquea, junto con los propios y en el mismo orden ascendente, los pedidos de
**otro titular** donde la cuenta tiene un mensaje (`chat_mensajes.clienteId`) o una subida en curso
(`adjuntos_chat` `admitido`/`pendiente`), por inconsistencia histórica. Los relee después de la barrera (un mensaje
nuevo en un pedido no bloqueado descarta el intento, como un pedido nuevo), y la regla de retención carga también las
retenciones de esos pedidos. Antes, un pedido así no se bloqueaba: sus mensajes se escribían sin el bloqueo del pedido y
el aumento de su `chatRevision` llegaba después de tocar mensajes.

**Pruebas nuevas** (mismo archivo, ahora 16):

| Prueba | Qué comprueba |
|---|---|
| Orden efectivo por fila | Con `FOR UPDATE NOWAIT` desde otra conexión: esperando el pedido menor, el borrado todavía no tomó el mayor (se obtiene sin esperar); esperando el mayor, ya tiene el menor (55P03). Complementa `pg_locks`, que sólo muestra tablas |
| Pedido de otro titular | Esperando ese pedido, el borrado no tiene la fila Cliente ni mensajes y ya tiene el propio; después sanea sólo el mensaje de la cuenta, deja intacto el del titular y los datos del pedido, y sube su `chatRevision` una vez |
| Cancelación, dos órdenes | Por la ruta real: cancelación primero → 200 y el borrado encuentra el pedido cancelado y borra la cuenta; borrado primero → se detiene por el pedido activo sin escribir y la cancelación da 200 |
| Confirmación, dos órdenes | Por la ruta real: 200 en los dos órdenes; el borrado se detiene (el pedido sigue activo) y la tarifa se acumula exactamente una vez por pedido |
| Envío de mensaje, dos órdenes | Por la ruta real: 200 en los dos órdenes, el mensaje queda intacto con su autoría y el borrado se detiene. El chat de un pedido terminado está cerrado, así que no hay un orden en el que el borrado y el envío terminen los dos con éxito |
| Borrado en curso | Con pedidos, Cliente y mensajes tomados: cancelar y confirmar esperan y terminan en 404, escribir no deja ningún mensaje, nada cambia en el pedido; el adjunto pasa a `eliminando` |
| Descarga de adjunto | No toma bloqueos: antes del commit del borrado sirve el adjunto (200, último estado confirmado); después, 404 al dueño y 401/404 al cliente |
| Interbloqueos ocultos | `pg_stat_database.deadlocks` sin cambios en todo el archivo (los reintentos del borrado y de la confirmación absorben P2034, así que se mide en el servidor); un control provoca un interbloqueo y comprueba que el contador sube |

- **Control:** con el borrado de `HEAD` (`3992c653`), la prueba del pedido de otro titular falla: esperando ese pedido,
  el borrado ya tenía `clientes`, `chat_mensajes`, `adjuntos_chat` y `resenas`. Las demás pruebas nuevas certifican
  propiedades que ya cumplía el código de `e8b5ff8a`.
- **Unitarias:** 47/47 (las secuencias incluyen la consulta de pedidos asociados; caso nuevo: mensaje en un pedido no
  bloqueado visto al releer). Ninguna aserción quitada.
- **Observación sobre la descarga:** una descarga que leyó el adjunto antes del commit del borrado puede terminar de
  enviarlo después; los bytes siguen en el almacén hasta que corre el job de borrado. Es la semántica de lectura de todo
  el sistema y no se agregan bloqueos a las descargas.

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
- I5 `vinculadoEn` no nulo ⇒ ningún acceso vigente, ninguna clave `ACTIVA`, ninguna reserva pendiente — verificación
  diferida de §2.4, con las referencias inmutables del trigger 3.
- I6 `borradoConClienteId` sólo en mensajes invitados con `clienteId` nulo — CHECK; y sólo en pedidos cuyo
  `vinculadoClienteId` es esa cuenta — verificador.
- I7 `sesionOrigenId` nunca cambia — trigger 1.
- I8 cada vinculación tiene su `AuditLog` — verificador.
- I9 ninguna ruta invitada responde por un pedido con `vinculadoEn` no nulo — §4.1 y pruebas.
- I10 la fila de `pedidos_invitado` no se borra ni se trunca mientras exista el pedido, y nace sin vincular — triggers
  de §2.4.2.
- I11 `vinculadoClienteId` y `borradoConClienteId` sólo vuelven a nulo por el borrado real de la cuenta — triggers
  de §2.4.2 y verificador.
- I12 el pedido de una clave o de un acceso, la clave de una reserva y el pedido de un mensaje no cambian — trigger 3 de
  §2.4 y `c3_mensaje_pedido_inmutable`.

### 9.2 Rollback y piso seguro (H-C6-08)

- **Piso de rollback:** el primer SHA que contiene el borrado de cuenta que conoce `borradoConClienteId` (etapa 6):
  `b98002b0c92af14c0b35a0be13195169f97ccef9`. Una
  vez desplegado en un entorno, **no se admite revertir ese entorno a un SHA anterior al piso**. Se registra como
  `ROLLBACK_FLOOR` en `GIT_DEPLOY_HISTORY.md` y en el handoff de cada promoción, y el procedimiento de Railway prohíbe
  usar «Rollback» hacia un despliegue anterior.
- **Garantía técnica, no sólo documental:** el trigger de §2.4.1 hace fallar cerrado cualquier borrado de cuenta que deje
  mensajes asociados sin enmascarar, y las capas de §2.4 impiden que una versión anterior cree accesos, claves o reservas
  en un pedido vinculado o lo reasigne. Una versión anterior al piso no puede perder la asociación ni dejar mensajes sin
  enmascarar: a lo sumo, no puede borrar esas cuentas.
- **Entre la etapa 3 (M84) y la etapa 6:** todavía no hay asociaciones; un rollback de código a cualquier SHA con M84
  aplicada es seguro. Comprobado en la etapa 3: el código de TESTING (`e8be76a9`) sólo difiere de la rama en el marcado
  de leídos y el borrado de cuenta, y sus suites invitadas pasan sobre la base con M84 (§2.6).
- **De código, con M84 aplicada (anterior al piso):** El código anterior no tiene la exclusión de §4.1,
  pero no puede crear accesos, claves ni reservas en un pedido vinculado (verificación diferida y trigger 3 de §2.4) ni reasignarlo (trigger 2). Un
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

### 10.1 Etapa 7 implementada (2026-12-23, `826cffb7`)

**Archivos.** `src/components/vinculacion/vincular-pedido-invitado.tsx` (botón y diálogo) y
`src/lib/vinculacion-invitado-cliente.ts` (transporte, pendiente y cachés). Es el único módulo de la interfaz que cruza
las dos familias; el resto del código invitado sigue sin rutas ni claves de la cuenta (contrato estático de C2 ajustado:
la regla «nada vincula» pasa a «un único camino, disparado sólo por el clic»).

| Paso | Qué hace |
|---|---|
| Botón | En el detalle invitado (sección y panel de la burbuja), sólo con una cuenta cliente abierta y no retenida; nunca en mesa |
| Confirmar | Cuenta que reconoce el SERVIDOR (`/api/auth/me`), correo parcialmente oculto, los avisos de §10 y «Es irreversible» |
| Identidad | Ante 401 `REAUTENTICACION_REQUERIDA`: contraseña. Si es correcta vuelve a «Confirmar»; **no vincula** |
| Sin contraseña | 409 `SIN_CONTRASENA` o «Entro con Google y no tengo contraseña»: guía de G1-B. G1-A no se ofrece ni se llama |
| Sin sesión | Enlace a `/login` con regreso a la pestaña Invitado |

- **Regreso.** `sessionStorage` guarda `{ pedidoId, vence }` (30 minutos). Al volver con cuenta abierta se consume una vez
  y reabre el diálogo; hay que confirmar. Es por pestaña: si el enlace del correo se abre en otra, ahí no se reabre solo y
  el usuario toca el botón (la guía lo dice).
- **Cuenta cambiada en otra pestaña.** Se vuelve a comprobar justo antes del POST. Si cambió, no vincula: muestra la nueva
  y pide confirmar otra vez. El instante que quedaba entre esa comprobación y el POST está cerrado en el servidor (§4.6).
- **Cachés tras el 200.** El pedido sale de las listas invitadas y una respuesta en vuelo no lo reinserta; se borran su
  chat y su detalle; las listas de la cuenta se piden de cero; las demás pestañas reciben la señal existente. Se espera el
  resumen invitado (máximo 4 s) antes de pasar a Cuenta, para montar una sola vez el panel con el pedido.
- **Simultaneidad y errores.** Un envío a la vez y el diálogo no se cierra mientras tanto. Sin respuesta, 5xx o 200
  inesperado: no afirma nada y ofrece reintentar (la rama A lo hace seguro). 404: el pedido deja de verse.
- **Chat.** «Enviado como invitado» sólo en la vista de la cuenta. El evento en vivo no trae esa marca: aparece con la
  lectura HTTP.
- **H-C6-12 (previo, corregido).** `/cliente/mis-pedidos` no validaba la sesión al montar. Quien entraba por `/login` con
  regreso directo a esa ruta y recargaba se veía sin cuenta, aunque la cookie seguía vigente. Ahora valida igual que
  `/cliente` (un `GET /api/auth/me` por montaje).

**Pruebas.** 21 en el DOM (`t7-f19-c6-vincular.test.tsx`, en el CI). Recorrido real en el navegador contra PostgreSQL
efímero con M84 y datos ficticios: móvil 375×812 (regreso de `/login`, contraseña incorrecta y correcta, guía de G1-B,
vinculación, pedido abierto en Cuenta, etiqueta del chat) y escritorio 1280×800 (desde la burbuja, doble clic, último
pedido invitado). La base quedó con un registro de auditoría por pedido e importes y estados iguales. **No probado:** el
correo real de G1-B y dos dispositivos; quedan para MC6 (etapa 8).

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
| MC6-11 | Cambiar la cuenta en otra pestaña con el diálogo abierto: no vincula, muestra la cuenta nueva y pide confirmar (§4.6) |
| MC6-12 | Dos dispositivos con la misma cuenta: el pedido vinculado en el celular aparece en Cuenta en el escritorio |

MC6-0 y la parte de `auth_time` de MC6-3 no se ejecutan mientras G1-A esté apagada. Pasos exactos, respaldo, despliegue y
rollback: `T7_F19_C6_ETAPA8_PROCEDIMIENTO.md`.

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
| 3 | M84 completa (§2), con las dos capas de §2.4, el piso de §2.4.1 y las reglas de §2.4.2–§2.4.4, verificador, ensayo en base efímera y las pruebas SQL de §2.4.5. Sin uso todavía — **implementada en la rama funcional (§2.6)** | 2 |
| 4 | Evidencia de autenticación: `auth/reautenticar`, evidencia en el login con contraseña y flujo de Google con validación del `id_token` — **implementada en la rama funcional (§3.6); G1-A apagada hasta MC6-0** | 0 y 3 |
| 5 | Predicado de exclusión y P6 en C1, C3, C4 y C5 — **implementada en la rama funcional (§4.2)** | 3 |
| 6 | Ruta de vinculación (ramas A y B), asociación de mensajes y borrado de cuenta con `borradoConClienteId` — **implementada en la rama funcional (§4.4, `b98002b0`)** | 4 y 5 |
| 7 | Interfaz: botón, diálogos, reautenticación, cachés y etiqueta — **implementada en la rama funcional (§10.1, `826cffb7`)** | 6 |
| 8 | Promoción a TESTING (respaldo y ensayo de M84) y certificación MC6-1 a MC6-12 — **procedimiento preparado, sin ejecutar (`T7_F19_C6_ETAPA8_PROCEDIMIENTO.md`)** | Autorización |

Las etapas 1 y 2 sirven aunque C6 se postergara, porque F-C3-12 y F-C3-17 son obligatorios antes de Production.

## 15. Cambios de las revisiones

**Revisión 6 (revisión independiente de la etapa 7):**
- **H-C6-13 y H-C6-14:** la cuenta esperada pasa a ser obligatoria en `vincular-invitado` y `reautenticar` (§4 y §4.6).
- **H-C6-15:** condición previa a habilitar G1-A (§4.6).
- MC6-11, MC6-12 y el procedimiento de la etapa 8 (§12).

**Revisión 5 (revisión independiente de `439ed69f`):**
- **Hallazgo confirmado y corregido:** una clave `REVOCADA` o `CONSUMIDA` con reserva podía moverse a un pedido vinculado
  sin disparar la verificación (I5). M84 agrega `fn_c6_referencia_inmutable` y tres triggers: el pedido de una clave o de
  un acceso y la clave de una reserva no cambian (§2.4, trigger 3; I12).
- Pruebas Y1–Y4 con control (§2.4.5 y §2.6).
- **Aclaración de los controles de concurrencia:** C1, C4 y C5 detectan que falta el bloqueo; la inconsistencia aparece
  sólo con commits simultáneos (§2.6).
- El checksum de M84 cambia: M84 todavía no está desplegada en ningún entorno.

**Revisión 4 (etapa 3):**
- **§2.4.4 y §4 unificados:** `pedidos` antes que `pedidos_invitado`; la fila invitada se bloquea `FOR NO KEY UPDATE`; la
  primera vinculación corre en READ COMMITTED.
- **Condición exacta del trigger de primera vinculación** (§2.4, trigger 1).
- **Verificación diferida:** bloqueo `FOR NO KEY UPDATE`; los triggers se disparan sólo en las escrituras que pueden
  crear inconsistencia; análisis de los bloqueos implícitos de las FK (C6 y C6b) (§2.4.3).
- **Cambios de clave y TRUNCATE** cubiertos (X1–X3); FK nuevas con `ON UPDATE RESTRICT`.
- **R12 resuelto:** dentro de las acciones de integridad referencial la fila padre borrada ya no es visible (L4, N4, B3).
- **Etapa 3 implementada** (§2.6).

**Revisión 3:**
- **Etapa 2 completada** (§6.3): pedidos de otro titular con mensajes de la cuenta, orden efectivo por fila, las acciones
  del comprador y la descarga contra el borrado en los dos órdenes, interbloqueos medidos en el servidor.
- **M84** (§2.4.2–§2.4.5): fila de `pedidos_invitado` permanente; anulaciones sólo por borrado real de la cuenta;
  `borradoConClienteId` protegido; verificación diferida serializada con el bloqueo del pedido; orden obligatorio de
  escrituras; pruebas SQL directas con concurrencia.
- **Etapa 0** registrada (§18.1).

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
| E0 | TESTING y Production comparten proyecto y cliente OAuth (§18.1). G1-A queda bloqueada hasta verificar la marca; cuando se habilite «Session age claims», autorizar (o no) ese cambio y las URIs de la etapa 0 y del callback nuevo, que alcanzan a Production | Seguir con G1-B como vía certificable; preparar la verificación de la marca aparte (páginas legales, §18.1) |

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
- **R11 — Rol propietario de la base:** puede desactivar triggers; las garantías de M84 cubren al rol de la aplicación y
  a cualquier escritura que no altere el esquema. Separar un rol no propietario para la aplicación queda fuera de F19.
- **R12 — Visibilidad dentro de las acciones referenciales:** las reglas de §2.4.2 suponen que el trigger ya no ve la
  fila padre dentro del `SET NULL`/`CASCADE`. **Resuelto en la etapa 3:** L4, N4 y B3 pasan sobre PostgreSQL 18.7 (§2.6).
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

### 18.1 Resultado de la etapa 0 (operador, 2026-12-16)

Relevado por el operador en Google Cloud, sin modificar clientes OAuth ni configuración de autenticación:
- TESTING y Production comparten el proyecto OAuth **412850005080** y el **único cliente** `DeliGO Web`, que también
  tiene las rutas de Operativo y SuperAdmin (caso «mismo cliente» de la tabla del punto 3).
- La app está publicada en producción y admite usuarios externos.
- La marca **no está verificada**. Google no exige verificar permisos sensibles porque la app no los pide.
- «Session age claims» (configuración avanzada) está **deshabilitada hasta verificar la marca**.
- El dominio `deligo.ar` quedó verificado en Google Search Console con un registro TXT nuevo en Cloudflare, sin tocar
  los registros existentes.
- **MC6-0 no se ejecutó**, por el bloqueo de la verificación de marca.

**Consecuencia:** G1-A no se puede certificar todavía; **G1-B** sigue como alternativa y es la vía certificable mientras
tanto (MC6-10). La verificación de la marca necesita páginas legales públicas: se prepara aparte, desde `main`, sin
mezclarla con F19 (propuesta presentada al operador). Cualquier cambio en el cliente compartido o en «Session age claims»
alcanza a Production y necesita autorización explícita.
