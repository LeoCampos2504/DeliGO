# T7-F19-C5 · Diseño técnico actualizado: clave privada de recuperación

Estado: `F19_C5_DESIGN_PROPOSED` (2026-12-16). Sin implementar y sin autorizar. Actualiza §2 del
[diseño F19-C](T7_F19_C_DISENO_TECNICO.md) con lo construido en C1–C4 y con las condiciones de aceptación de C1 (§7.1).
Lo que no se cambia aquí sigue valiendo tal como está en §2 (formato de la clave, protocolo en dos pasos, escenarios de
§2.5 e invariante «la clave sólo se consume en una solicitud autenticada por la sesión que recibe el permiso»).

## 1. Qué cambió desde el diseño del 2026-12-09

| Tema | Diseño original | Ahora |
|---|---|---|
| Migración | «81» | **M83** (renumeración de C3-A1). Sigue siendo la única de C5. |
| Revocación en vivo | §4, por construir | Ya existe (C4): `enviarOrdenRevocacionInvitado({ accion: "revocar-acceso", sesionId, pedidoId })`, marcas G3, filtro G2 por destinatario vigente. **C5 no toca el servicio de chat**: una sola promoción, sin pasos A/B. |
| Un permiso activo por pedido | Supuesto | Garantizado por `accesos_pedido_invitado_un_activo` (F19-A). El canje revoca el anterior y concede el nuevo en la misma transacción. |
| Presupuestos | Contados sobre filas, con upsert | Contadores de operaciones reales (condición C1); ver §4. |
| Reservas | Renovables con cada paso 1 | Renovación con tope absoluto (condición C1); ver §3.2. |
| Sesión creada por el canje | `expiraSinPedidosEn` = ahora + 24 h | Igual. `crearSesionInvitado` hoy usa la ventana de 30 días: C5 le agrega el plazo como parámetro, sin cambiar las compras. |
| Lugar en la interfaz | Reservado en C2 | Pestaña Invitado de Mis pedidos (formulario) y detalle del pedido invitado (emisión). |
| «Pedido sin vincular» | Condición de emisión y canje | No existe todavía (C6). C5 deja el punto único de comprobación (`pedidoRecuperable`) para que C6 sólo agregue la condición. |

## 2. Modelo (M83, aditiva)

- **`claves_recuperacion_invitado`**: `id`, `pedidoId` (FK a `pedidos_invitado`, cascade), `digest` (único),
  `versionSecreto` (huella corta del secreto con que se emitió, para saber qué claves dejan de canjearse al retirar `_ANTERIOR`), `estado` (`ACTIVA` | `CONSUMIDA` |
  `REVOCADA`, CHECK), `emitidaPorSesionId`, `creadaEn`, `consumidaEn`, `consumidaPorSesionId`, `revocadaEn`,
  `motivoRevocacion` (`regenerada` | `vinculacion` | `retencion`, CHECK). Índice único parcial: una sola `ACTIVA` por
  pedido. CHECK de coherencia estado ↔ columnas.
- **`reservas_canje_invitado`**: PK `(claveId, sesionId)`, `creadaEn`, `venceEn`, `topeEn` (= creación + 30 min).
  CHECK `venceEn <= topeEn`.
- **`presupuesto_canje_invitado`**: PK `(ambito, clave, ventanaInicio)`, `usados`, `limite`. Una fila por contador y
  ventana fija.
- **`accesos_pedido_invitado.motivoRevocacion`** (nullable, CHECK `canje` | `vinculacion` | `retencion`).
  Las revocaciones existentes quedan en NULL.

Sin backfill ni datos históricos tocados. Promoción igual que M80–M82: conteo de solo lectura, respaldo, ensayo
aislado con verificador y Postdeploy.

## 3. Rutas

Todas: `Origin` estricto (mismo control que C1), `private, no-store`, nunca registran cuerpos, no consultan el
interruptor de compras ni su presupuesto, y funcionan con compras OFF. Responden 503 cerrado si falta el secreto o
mide menos de 32 caracteres.

### 3.1 Emisión y regeneración: `POST /api/invitado/pedidos/[id]/clave`

1. Resolver común de C1: sesión con permiso vigente sobre ese pedido, en ventana y de la familia invitado; si no, 404
   uniforme.
2. Presupuesto `emision` por pedido: 10 por 24 h (operaciones reales; un 429 nunca afecta el acceso existente).
3. Transacción en el orden de §5: revoca la `ACTIVA` anterior (`regenerada`), borra sus reservas, inserta la nueva.
4. Responde la clave una sola vez. Si la respuesta se pierde, se regenera.
5. `GET` del mismo recurso devuelve sólo `{ emitida: boolean, emitidaEn }`, nunca la clave.

### 3.2 Paso 1, reserva: `POST /api/invitado/recuperar` con `{ clave }`

Igual que §2.4 del diseño F19-C, con dos ajustes:

- **Renovación acotada:** repetir la reserva desde la misma sesión renueva `venceEn = min(ahora + 10 min, topeEn)`.
  Pasado `topeEn` la reserva se borra y se crea otra, que también consume presupuesto. No se puede mantener una
  reserva viva indefinidamente.
- **Cada paso 1 con clave válida carga una unidad** al presupuesto `reserva` de esa clave (10 por hora), también al
  renovar. El exceso responde 429 sólo a quien tiene esa clave; el titular original no pierde nada y puede regenerar.

### 3.3 Paso 2, confirmación: `POST /api/invitado/recuperar/confirmar` con `{ reserva }`

Igual que §2.4, con el ajuste de C1:

- **Reintento de una clave ya consumida por esta sesión:** responde `autorizado` sólo si el permiso de esta sesión
  sobre el pedido **sigue vigente** (sin revocar, sesión vigente, pedido en ventana). Si no, 404 uniforme.
- Después del commit: `revocar-acceso` para la sesión anterior y ese pedido (la sesión anterior conserva sus otros
  pedidos; nunca `revocar-sesion`), y señal entre pestañas para refrescar el resumen.

## 4. Presupuestos (condición C1: operaciones reales)

Un único incremento atómico por operación:

```sql
INSERT INTO presupuesto_canje_invitado (ambito, clave, "ventanaInicio", usados, limite)
VALUES ($1, $2, $3, 1, $4)
ON CONFLICT (ambito, clave, "ventanaInicio") DO UPDATE SET usados = presupuesto_canje_invitado.usados + 1
WHERE presupuesto_canje_invitado.usados < presupuesto_canje_invitado.limite
RETURNING usados
```

Sin fila devuelta = agotado → 429. Corre en su propia transacción corta, antes de la principal, para que una
transacción revertida no devuelva cupo a un atacante.

| Ámbito | Clave | Ventanas | Límite piloto |
|---|---|---|---|
| `invalidas` | `global` | 1 min y 1 día | 20 y 600 |
| `reserva` | id de la clave | 1 h | 10 |
| `emision` | id del pedido | 1 día | 10 |

- Las claves válidas nunca consumen `invalidas`: una inundación de claves falsas no bloquea a los titulares.
- La confirmación no consume presupuesto.
- Limpieza: filas con ventana vencida hace más de 2 días, en la purga existente de sesiones vacías.
- Limitador en memoria por IP como capa blanda adicional (no es identidad, F-T7-22).

## 5. Orden de bloqueo y compatibilidad

`pedidos` FOR UPDATE → `pedidos_invitado` FOR UPDATE → clave FOR UPDATE → sesiones FOR SHARE (anterior y nueva, en
orden de id) → `accesos_pedido_invitado` FOR UPDATE.

- Es compatible con lo que existe: cancelación y confirmación del comprador (C3-B), núcleo de mensajes (C3-C/D) y
  adjuntos (A1) toman primero `pedidos` FOR UPDATE y después sesión y permiso FOR SHARE. Todo lo que toca un pedido se
  serializa en esa primera fila, así que no aparece un ciclo nuevo.
- C5 no toca `chat_mensajes`: no se mezcla con F-C3-17.
- Escenarios de concurrencia que se prueban sobre PostgreSQL con dos conexiones: regeneración contra confirmación,
  confirmación contra cancelación del comprador, confirmación contra envío de mensaje del invitado anterior, dos
  dispositivos confirmando la misma clave y cierre de la sesión nueva entre pasos.

## 6. Secreto y rotación

- `INVITADO_RECUPERACION_HMAC_KEY` y, durante una rotación, `INVITADO_RECUPERACION_HMAC_KEY_ANTERIOR`. **El operador
  los provisiona en Railway TESTING** antes de certificar; nunca se leen ni se imprimen.
- El canje calcula siempre dos HMAC (vigente y anterior; si falta la anterior, la vigente dos veces) y busca
  `digest IN (…)`: el tiempo no depende de la versión y las claves válidas siguen canjeándose durante la rotación.

## 7. Interfaz

- **Emisión** (detalle del pedido invitado): botón «Guardar clave de recuperación». Diálogo que la muestra una vez, con
  «Copiar» y el aviso de que permite abrir el pedido en otro dispositivo. «Ya la guardé» cierra y borra la clave de la
  memoria. Después sólo se muestra «Clave emitida el …» y «Generar una nueva» (invalida la anterior).
- **Recuperación** (pestaña Invitado de Mis pedidos): «¿Compraste en otro dispositivo? Ingresá tu clave». Validación
  del carácter de control en el cliente, campo con `autocomplete=off`, `spellcheck=false`,
  `autocapitalize=characters`. Los dos pasos corren bajo el Web Lock `deligo:sesion-invitada`. Mensajes: pedido
  recuperado, clave no válida (uniforme), demasiados intentos, repetir.
- **Dispositivo original:** cuando el pedido pasa a otro dispositivo, su detalle muestra «Este pedido se abrió en otro
  dispositivo» y el chat se cierra (orden `revocar-acceso` y 404 en la siguiente lectura).
- La clave nunca va a `localStorage`, `sessionStorage`, IndexedDB, la URL ni la analítica.

## 8. Pruebas

- **Unitarias:** formato, normalización, carácter de control, HMAC con una y dos versiones, cuerpo y cabeceras
  uniformes del 404.
- **Integración sobre PostgreSQL (CI):** todos los escenarios de §2.5 del diseño F19-C; presupuestos que cuentan
  operaciones reales (incluida la renovación) y no devuelven cupo al revertir; tope absoluto de la reserva; rotación;
  reintento con permiso ya revocado → 404; los escenarios de concurrencia de §5; `revocar-acceso` enviado después del
  commit y la sesión anterior con sus otros pedidos intactos; compras OFF.
- **Contratos estáticos:** ninguna ruta registra cuerpos; la clave no aparece en URL, logs ni almacenamiento web; las
  rutas no consultan el interruptor de compras.
- **Interfaz (happy-dom):** diálogo de emisión, formulario, mensajes y borrado de la memoria.

## 9. Certificación manual prevista en TESTING (compras OFF; requiere el secreto provisionado)

| # | Prueba | Esperado |
|---|---|---|
| MC5-1 | Emitir la clave desde un pedido invitado | Se ve una sola vez; después sólo «emitida el …» |
| MC5-2 | Recuperar en otro navegador (incógnito o celular) | El pedido aparece; el original muestra «se abrió en otro dispositivo» y conserva sus otros pedidos |
| MC5-3 | Chat abierto en el original durante el canje | Se cierra solo (`internal_revoke revocar-acceso sockets=1`) |
| MC5-4 | Regenerar y usar la clave anterior | 404 uniforme |
| MC5-5 | Clave mal tipeada y clave inexistente | Aviso del carácter de control / 404 uniforme |
| MC5-6 | Misma clave en dos navegadores | Gana la primera confirmación; el segundo recibe 404 |
| MC5-7 | Evidencia SQL | Una clave consumida, un permiso revocado con `motivoRevocacion = canje`, ninguna otra sesión afectada |

Requiere un pedido invitado nuevo (ventana breve de compras) para no tocar sesiones que se usan en otras pruebas.

## 10. Decisiones que necesita el operador

1. **Ofrecer la clave en el recibo de la compra** además del detalle del pedido (recomendado: sí, como botón
   opcional, sin mostrarla automáticamente).
2. **Recuperar con una cuenta abierta en el mismo navegador** (hoy la compra invitada se rechaza en ese caso, F-C3-16).
   Recomendado: permitirlo, porque sólo concede acceso invitado; vincularlo a la cuenta sigue siendo C6.
3. **Límites piloto** de §4 (10 emisiones por día, 10 reservas por hora por clave, 20/600 inválidas).
4. **Provisión del secreto** en TESTING antes de la certificación.

## 11. Riesgos

- Secreto ausente o mal provisionado: 503 cerrado, sin emitir claves sin derivado.
- Presupuesto global de inválidas agotado por un atacante: quien tipea mal recibe 429 un rato; las claves válidas no
  se ven afectadas.
- Pérdida de la clave: el titular conserva el acceso original y puede regenerarla.
- Memoria del chat en vivo y réplicas en Production (diseño C4 §16.5): no cambian con C5, pero siguen pendientes.

## 12. Implementación en la rama funcional (2026-12-16) — F19_C5_IMPLEMENTED_PENDING_REVIEW

Autorización del operador sobre este diseño (`178aa3e8`) con D-C5-1..D-C5-4 aprobadas y las precisiones 1–8. Sin
promover, sin aplicar M83 en Railway y sin configurar secretos.

### 12.1 Archivos

| Pieza | Archivo |
|---|---|
| M83 (aditiva, sin backfill) | `prisma/migrations/20261216200000_t7_f19_c5_recuperacion_invitado/migration.sql`, `prisma/schema.prisma` |
| Formato y carácter de control (Luhn mod 32, navegador y servidor) | `src/lib/recuperacion-invitado-formato.ts` |
| Núcleo: secreto con rotación, presupuestos, emisión, reserva, confirmación | `src/lib/recuperacion-invitado.ts` |
| Rutas | `POST/GET /api/invitado/pedidos/[id]/clave`, `POST /api/invitado/recuperar`, `POST /api/invitado/recuperar/confirmar` (+ `src/lib/recuperacion-invitado-http.ts`) |
| Sesión | `crearSesionInvitado(db, ahora, expiraSinPedidosMs)` (24 h para la recuperación) y `pedidoRecuperableInvitado` (predicado único que C6 extenderá) en `src/lib/sesion-invitado.ts` |
| Recibo | `reciboCompraInvitada` agrega `pedidoId`; en el cliente es opcional (compatibilidad con un servidor anterior) |
| Interfaz | `clave-recuperacion.tsx` (detalle y recibo), `recuperar-pedido.tsx` (pestaña Invitado de «Mis pedidos»), página `/cliente/recuperar-pedido`, texto del detalle no disponible |
| Cliente | `src/lib/recuperacion-invitado-cliente.ts` (ambos pasos bajo el Web Lock `deligo:sesion-invitada`) |
| Límite blando por IP | `invitadoRecuperacion` (30/min) en `src/lib/rate-limit.ts` |

### 12.2 Decisiones de implementación

- **Presupuestos** (`presupuesto_canje_invitado`, UPSERT atómico en sentencia propia): `invalidas_min` 20/min y
  `invalidas_dia` 600/día globales; `reserva` 10/h por clave (también las renovaciones); `emision` 10/día por pedido;
  `confirmacion_invalida` 10/h por sesión (precisión 2). Limpieza oportunista de contadores de más de 2 días y de
  reservas pasadas de su tope cada vez que se abre una ventana nueva.
- **Qué cobra:** una clave bien formada inexistente, revocada o consumida por otra sesión cobra inválidas; una clave mal
  formada (control incorrecto) responde 404 sin consultar ni cobrar; una clave válida sólo cobra su reserva. En la
  confirmación cobran sólo las reservas inexistentes, revocadas o consumidas por otra sesión: los reintentos de la sesión
  que consumió la clave y las reservas vencidas (REPETIR_RESERVA) no cobran.
- **Respuestas:** 404 `CLAVE_NO_VERIFICABLE` uniforme · 409 `REPETIR_RESERVA` (sin cookie de la reserva, o reserva
  vencida) · 429 `RECUPERACION_LIMITADA` con `Retry-After: 60` · 503 `RECUPERACION_NO_DISPONIBLE` sin secreto válido.
  El paso 1 devuelve el código corto del pedido y el nombre del negocio para la advertencia; `ya_autorizado` si la
  sesión ya tiene el permiso.
- **Confirmación:** revoca el permiso activo del pedido (`motivoRevocacion = canje`) aunque su sesión esté cerrada
  (precisión 3), concede o reactiva el de la sesión nueva, consume la clave y borra sus reservas; los demás pedidos de
  ambas sesiones no se tocan (precisión 6). Después del commit, `revocar-acceso` de C4 (precisión 7); el destinatario G2
  pasa a ser la sesión nueva. Sin cambios en el servicio de chat.
- **Interfaz:** la advertencia aparece entre el paso 1 y el paso 2 (precisión 1). El detalle no disponible mantiene el
  404 uniforme y agrega «Si lo abriste en otro dispositivo con tu clave de recuperación, seguí desde allí»: distinguir
  el caso en el servidor rompería la uniformidad del 404 de C1.
- **Con cuenta y sin pedidos invitados** la pestaña Invitado no aparece (contrato de C2), así que la recuperación queda
  en `/cliente/recuperar-pedido`, enlazada desde el panel de la cuenta (H-C5-03, §12.5).

### 12.3 Pruebas

| Prueba | Resultado local |
|---|---|
| `src/lib/recuperacion-invitado.test.ts` (formato, control, rotación, contratos de privacidad y de compras OFF) | 11/11 |
| `src/components/pedidos-invitado/t7-f19-c5-recuperacion.test.tsx` (happy-dom) | 7/7 |
| `src/lib/t7-f19-c5-recuperacion.integration.test.ts` (PostgreSQL 18.7 local desechable con las 83 migraciones) | 17/17, dos corridas |
| Afectadas: `t7-f19-b-compra` y `t7-f19-c1-acceso` (integración), C2 comportamiento y acceso unificado, carrito, compra invitada, contratos A0, C2 y proxy | en verde |
| TypeScript, ESLint de lo tocado, `git diff --check` | limpios |

La integración cubre: emisión con permiso (403 de otro origen, 404 ajeno, sólo el derivado en la base); canje completo
con compras OFF y orden `revocar-acceso` con seudónimo; sesión nueva de 24 h con Set-Cookie y cuenta abierta sin
vinculación; sesión original cerrada; respuestas perdidas en ambos pasos con y sin cookie; presupuestos de inválidas,
reserva, emisión y confirmaciones inválidas; regeneración y nueva clave tras el canje (también de vuelta al primer
navegador); vencimiento y tope de la reserva; secreto ausente y rotación; pedido fuera de la ventana; concurrencia con
dos conexiones (dos canjes simultáneos, canje contra regeneración, sesión cerrada mientras la confirmación espera el
bloqueo); CHECK de M83. Los tres archivos se agregaron al workflow del CI.

### 12.4 Pendiente para la promoción (no autorizado todavía)

Conteo de sólo lectura, respaldo, ensayo aislado de M83 con verificador y Postdeploy, como M80–M82; provisión de
`INVITADO_RECUPERACION_HMAC_KEY` en Railway TESTING por el operador; certificación MC5-1..MC5-7 (§9).

### 12.5 Correcciones de la revisión independiente de `d9e657bd` (H-C5-01..04)

| Hallazgo | Corrección |
|---|---|
| H-C5-01 secreto en la confirmación | La confirmación lee los secretos primero: sin secreto vigente válido, 503 `RECUPERACION_NO_DISPONIBLE` sin efectos. Una reserva de una clave cuyo `versionSecreto` ya no es vigente ni anterior (ANTERIOR retirado) responde 404 sin cobrar y sin tocar permisos; la clave deja de verificarse también en el paso 1 y el titular puede regenerarla. Una confirmación ya hecha (CONSUMIDA por la misma sesión, con el permiso) sigue respondiendo `autorizado` aunque el secreto se haya retirado: no concede nada nuevo |
| H-C5-02 presupuestos | Los caminos inválidos detectados bajo bloqueo devuelven un resultado interno y se cobran después de la transacción, en sentencia propia. Paso 1: clave revocada o consumida por otra sesión mientras esperaba (si la consumió la misma sesión con permiso, `ya_autorizado`) y pedido fuera de la ventana cobran el presupuesto global de inválidas. Paso 2: cobran por sesión la clave inexistente, revocada o consumida por otra sesión, el pedido fuera de la ventana y la clave ACTIVA **sin reserva de esta sesión** (antes respondía 409 y revelaba que la clave existía; la comprobación previa ahora exige la reserva propia, así que no toma bloqueos). No cobran: la reserva propia vencida (409), los reintentos idempotentes, la sesión cerrada mientras esperaba ni el secreto retirado. Clasificación: la clave de un pedido fuera de su ventana es una clave inválida (presupuesto global, no el de reserva) |
| H-C5-03 acceso visible | `ClientOrdersPanel` muestra «¿Compraste sin cuenta en otro dispositivo? Recuperar un pedido», un enlace a `/cliente/recuperar-pedido`: sólo navega, sin consultas invitadas ni vinculación. La sección «Mis pedidos» y su contrato de C2 no cambian |
| H-C5-04 concurrencia | Dos pruebas nuevas, cada una en ambos órdenes, con el orden forzado por la cola de bloqueo de la fila del pedido (otra conexión la retiene y se espera en `pg_stat_activity` a que cada operación quede en la cola). Canje primero: la cancelación y el mensaje del invitado anterior responden 404, el pedido no cambia y no se guarda ningún mensaje. Cancelación o mensaje primero: se ejecutan con el permiso vigente y el canje recupera el pedido (cancelado, o con el mensaje del anterior visible); después, el anterior ya no puede escribir |

**Defecto encontrado por H-C5-04 y corregido:** la emisión, la reserva y la confirmación revalidaban bajo bloqueo con la
hora tomada al empezar la solicitud. Si el invitado anterior cancelaba el pedido mientras el canje esperaba el bloqueo,
`canceladoFecha` quedaba posterior a esa hora, el pedido parecía fuera de la ventana y el canje legítimo respondía 404
(y ahora habría cobrado). Ahora se revalida con `max(ahora, hora actual)`; las marcas que se escriben siguen usando
`ahora`. El mismo patrón existe en las revalidaciones de C1 que usan otras rutas invitadas; no se tocaron (fuera del
alcance) y sólo afectaría a una acción sobre un pedido que otra transacción cerró mientras esperaba, que igual falla.

**M83 sin cambios:** ninguna corrección necesita columnas ni restricciones nuevas (`versionSecreto` ya existía).

**Pruebas locales** (PostgreSQL 18.7 desechable, 83 migraciones): integración C5 26/26 en dos corridas (9 nuevas: 3 de
H-C5-01, 2 de H-C5-02, 4 de H-C5-04, más aserciones de cobro en dos existentes) · `recuperacion-invitado.test.ts`
13/13 · interfaz C5 7/7 · contratos C2 (sección, acceso unificado), navegación del catálogo, cabeceras y línea de
tiempo del panel de la cuenta: en verde · TypeScript, ESLint de lo tocado y `git diff --check`: limpios.

### 12.6 Preparación de M83 para TESTING (2026-12-16, sin promover)

- **Herramienta:** `deligo-testing-backups/respaldar-y-verificar-m83-f19-c5-testing.ps1` (fuera del repositorio),
  adaptada de la de M82 certificada: fases Conteo (sólo lectura: identidad, 82 migraciones, OFF/OFF, M83 ausente,
  conteos e invariantes del acceso invitado), Respaldo (pg_dump en sólo lectura + ensayo en PostgreSQL 18.7 local
  efímero aplicando sólo M83), Ensayo (reutiliza un respaldo cuyo ensayo falló en la restauración) y Postdeploy (83
  migraciones con el checksum de Git, catálogo histórico idéntico al respaldo, objetos nuevos idénticos al ensayo,
  verificador y conciliación de huellas). Baseline `6e28257c`, candidata `3bb1f7d8`, M83 SHA-256
  `a4590690…6fa3a`.
- **Verificador de M83:** 3 tablas nuevas vacías; `motivoRevocacion` nula y sin valores; 14 restricciones validadas y
  0 sin validar; 3 claves foráneas en cascada; 8 índices válidos; índice único parcial `estado = ACTIVA`; un solo
  acceso activo por pedido. Huellas de todas las tablas excluyendo la columna nueva y la fila de M83 en
  `_prisma_migrations`; 61 objetos nuevos esperados (22 columnas, 14 restricciones, 17 NOT NULL con nombre, 8
  índices).
- **Validación local** (sin TESTING): sobre una base de 82 migraciones con datos ficticios, M83 dejó idénticos las
  huellas, el catálogo histórico (3 676 elementos), los conteos y los interruptores, y el verificador dio PASS; la fase
  Ensayo completa (pg_dump, restauración en un clúster con scram, `prisma migrate deploy` de la candidata, 2,4 s)
  dio PASS y retiró la copia local. Defecto del propio script hallado y corregido en esa prueba (comillas de la lista
  de tablas excluidas de las huellas).
- **Evidencia MC5:** `consultar-mc5-recuperacion-testing.ps1` + `F19-C5-MC5-RECUPERACION.sql` (sólo lectura; nunca
  el digest ni la huella del secreto), validada sobre datos ficticios. Matriz: `F19-C5-MATRIZ-CERTIFICACION-TESTING.txt`.
- **Secreto:** `F19-C5-SECRETO-RECUPERACION-TESTING.txt`. Lo carga el operador en DeliGO Copy de TESTING después del
  Postdeploy, con un único redeploy (Railway aplica las variables como cambios pendientes que hay que desplegar); se
  genera localmente directo al portapapeles, sin mostrarse ni guardarse.
- **Hallazgos:** F-C5-01 (defecto de hora vieja, corregido; patrón residual en C1) y F-C5-02 (mensaje del dispositivo
  anterior) en FINDINGS.

### 12.7 Promoción a TESTING, certificación MC5 y corrección F-C5-03 (2026-12-16)

- **Promoción:** Conteo y Respaldo PASS (`m83-f19-c5-conteo-20261216T201313Z`, `m83-f19-c5-respaldo-20261216T201340Z`,
  dump SHA-256 `e22d354f…fe59`, ensayo con sólo M83 PASS). `testing-codex` `6e28257c` → `3bb1f7d8` por fast-forward
  (20:17:59Z). DeliGO Copy `ec194e9b` aplicó M83 al arrancar (83 migraciones). Postdeploy PASS
  (`m83-f19-c5-postdeploy-20261216T203722Z`): checksum igual a Git, 118/118 huellas y catálogo histórico idénticos,
  61 objetos nuevos idénticos al ensayo, verificador PASS. Sin secreto, la recuperación respondía 503.
- **Secreto:** el operador cargó `INVITADO_RECUPERACION_HMAC_KEY` sólo en DeliGO Copy de TESTING (un redeploy,
  `e4fc500b` SUCCESS 20:45:17Z con `3bb1f7d8`). Una clave mal formada pasó a responder 404 `CLAVE_NO_VERIFICABLE`
  sin tocar la base. Nunca se leyó ni se registró el valor.
- **CI de `testing-codex`:** la corrida 49895128814 falló dos veces en «Initialize containers» por el límite de
  descargas anónimas de Docker Hub (`postgres:16`, 429), sin correr pruebas; el reintento posterior terminó en
  SUCCESS 192/192 (confirmado por la revisión independiente). Sin cambios en el workflow.
- **MC5-1 a MC5-7 aprobadas** (operador, verificación de Claude en Railway; evidencia sin claves en
  `deligo-testing-backups/F19-C5-EVIDENCIA-CERTIFICACION.txt`). Pedidos P1 `owrqrj` y P2 `zn3m4r` de una sesión
  nueva; perfiles de navegador independientes.
  - MC5-1: emisión 201; la clave se ve una sola vez.
  - MC5-2: canje en dos pasos 200/200; el dispositivo anterior queda con 404 sobre P1 y conserva P2.
  - MC5-3: probada dentro de MC5-6 con el chat visible: `internal_revoke result=applied accion=revocar-acceso
    sockets=1` y desconexión del socket por el servidor. (En MC5-2 la orden llegó con `sockets=0` porque la ventana
    anterior estaba tapada y el chat sólo mantiene la sala con la pestaña visible.)
  - MC5-4: regenerar responde 201 y la clave anterior 404.
  - MC5-5: clave mal escrita rechazada en el navegador sin solicitud; inexistente 404 uniforme.
  - MC5-6: misma clave en dos navegadores: ambas reservas 200, gana la primera confirmación (200) y la otra 404.
  - MC5-7: dos claves consumidas, cero reservas, dos accesos revocados por canje, un acceso vigente a P1, P2 intacto
    en la sesión original, cinco invariantes en 0, 83 migraciones, OFF/OFF.
  - Sin 5xx, sin rechazos de esquema del chat en vivo y sin claves en los logs.
- **F-C5-03 (corrección candidata, sin promover):** `EnlaceRecuperarPedidoVisitante` en el inicio de `/cliente`,
  rama del visitante: «¿Compraste sin cuenta en otro dispositivo? Recuperar un pedido» → `/cliente/recuperar-pedido`.
  Lee el resumen invitado de forma pasiva (`useResumenInvitadoPasivo`, misma clave con `enabled: false`; H-FC5-03-01):
  la burbuja sigue siendo la única autoridad de la consulta y el enlace nunca consulta, ni al remontar con la caché
  vencida, y reacciona a los cambios del resumen; se oculta con sesión de cuenta, con
  pedidos invitados y mientras el resumen carga; se muestra si el resumen falla. Sin backend, migración ni chat.
  Prueba `t7-f19-c5-enlace-recuperar.test.tsx` (7/7, incorporada al CI): los tres escenarios, el fallo del resumen,
  una sola consulta compartida, el montaje en la rama del visitante y, por H-FC5-03-01, el remontaje con la caché
  vencida sin consulta (y reaccionando a los cambios) y el enlace solo sin consulta. Con el lector activo anterior,
  las dos pruebas de H-FC5-03-01 fallan. Comprobado en local en escritorio y en móvil
  (375×812), con navegación a la página de recuperación.
- **Pendiente:** comprobación complementaria de regeneración sobre P2 (operador), cancelar los cuatro pedidos de
  prueba (P1, P2 y los dos del primer intento de preparación, 21:12:01 y 21:12:48Z), revisión final y promoción de
  F-C5-03.

### 12.8 Cierre — F19_C5_CERTIFIED_IN_TESTING_OFF (2026-12-16)

- **Comprobación complementaria sobre P2 `zn3m4r` aprobada:** emisión 201 (22:42:06) y regeneración 201 (22:42:15)
  desde la sesión original, sin orden de revocación en el chat en vivo. SQL (22:42:32): primera clave `REVOCADA` con
  motivo `regenerada` y sin consumo, segunda `ACTIVA`, cero reservas, acceso original vigente, invariantes en 0.
- **Limpieza confirmada:** los cuatro pedidos de prueba (`owrqrj`, `zn3m4r`, `wyiqrn`, `if50xi`) cancelados por el
  negocio (cambios de estado 200), sin confirmar, sin cuenta y sin tarifa; cero reservas de stock, movimientos de
  inventario y operaciones financieras desde 21:05Z. P1 fue a domicilio en efectivo (la matriz pedía retiro), sin
  efecto en las pruebas. Deuda de Burger King 1350: MC5 no aportó nada; los +100 respecto del cierre de C3-B (1250)
  son de una confirmación anterior a MC5, no atribuible sin otra consulta. Verificación con
  `deligo-testing-backups/consultar-limpieza-c5-testing.ps1` (sólo lectura).
- **F-C5-03 certificada:** `testing-codex` `3bb1f7d8` → `e8be76a9` (23:06:02Z; DeliGO Copy `5f70eb1b` SUCCESS,
  83 migraciones sin pendientes, secreto operativo, OFF/OFF, sin 5xx; CI 49927884382 SUCCESS 193/193). El operador
  aprobó el enlace en escritorio y móvil desde un perfil limpio con compras OFF; los logs muestran una consulta del
  resumen por carga de `/cliente` y `/cliente/recuperar-pedido` 200.
- **Estado:** C5 certificada en TESTING con compras invitadas y cobertura OFF. Sin Production.
- **Hallazgos residuales:** F-C5-01 (residual en C1), F-C5-02 (mensaje del dispositivo anterior), F-C5-04 (denuncia
  de compradores invitados, obligatoria en F19-D antes de Production). Se conservan F-C3-12 y F-C3-17 (obligatorios
  antes de Production), F-C3-13, F-C3-15, F-C3-16, F-C3-18 y F-C4-01..03.
