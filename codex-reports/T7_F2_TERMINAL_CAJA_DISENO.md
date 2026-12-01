# T7-F2 — Caja en el modo Terminal de DeliGO Operaciones (DISEÑO DEFINITIVO e IMPLEMENTACIÓN)

Segunda funcionalidad de T7. Rama: `codex/terminal-caja` (código base = Production `f0a04f9d`; documentos de T7-F1
conservados). Diseño v2 (commit `9ef3b3b3`) **aprobado por el operador el 2026-11-30 con correcciones**
(«T7-F2 — Aprobación definitiva e implementación de Terminal de Caja»); este documento refleja las decisiones
definitivas y lo implementado. Riesgo **alto** (atribución de operaciones de dinero, sesiones, permisos).

## 1. Arquitectura definitiva

| Modalidad | Cómo |
|---|---|
| Cuenta operativa personal | Google o correo y contraseña; identidad individual; acceso por área; **sin cambios** |
| Terminal operativa | activación SÓLO con el código de vinculación existente; vínculo persistente al negocio; revocación remota; sin sesión del dueño; sin login personal obligatorio |

- Caja es una **nueva área de terminal** (`caja`, perfil `caja_completo` «Caja (punto de venta)», scope `caja.ver`),
  sólo para negocios **genéricos** y **sin exigir Salón**. Sin migración (áreas y scopes son JSON). Crear, editar y
  activar la exigen; `hasTerminalArea` / `hasTerminalScope` la re-exigen en cada request.
- **No hay un segundo motor de Caja**: la terminal usa las mismas 29 rutas `/api/operativo/caja/[slug]/**` y los
  mismos servicios. No hay tercera modalidad de autenticación: el PIN no crea sesiones, cookies ni tokens.

## 2. PIN personal de Caja (P1, aprobado con correcciones)

- **Lo genera DeliGO** en el servidor: 6 dígitos con `crypto.randomInt`, descartando triviales (repetidos,
  escaleras, pares/tríos repetidos). Permanente hasta regenerarlo o revocarlo. Independiente de la contraseña y del
  método de acceso. **No permite entrar a la cuenta operativa.**
- **Estrategia criptográfica (corrección de la revisión independiente):**
  - **Secreto de servidor:** `CAJA_PIN_ENCRYPTION_KEY` = 32 bytes aleatorios en base64, sólo en las variables del
    entorno (nunca en el repositorio ni en la base). No existía infraestructura de cifrado reversible en DeliGO;
    reutilizar un secreto de otro propósito mezclaría dominios. Es la ÚNICA variable nueva.
  - **Dos claves separadas por propósito**, derivadas con **HKDF-SHA256** (sal fija de dominio + rótulos distintos):
    `deligo:caja-pin:aes-256-gcm:v1` y `deligo:caja-pin:verificador-hmac:v1`. La clave maestra nunca se usa
    directamente; conocer una derivada no da la otra.
  - **Verificador** (`pinHash`): `PBKDF2( HMAC-SHA256(clave_verificador, rótulo:pinId:empleadoId:PIN) )` con
    `hashPassword`. Quien obtenga sólo la base **no puede** probar los 10⁶ PIN fuera de línea: necesita el secreto
    del servidor. El HMAC ata el hash a su registro y empleado (copiarlo a otra fila no sirve).
  - **Consulta privada** (`pinCifrado`): **AES-256-GCM** con la clave de cifrado derivada; AAD = registro + empleado +
    cuenta (un cifrado copiado a otra fila no abre).
  - Nunca en texto plano; nunca en logs, auditorías, respuestas del dueño, listados ni almacenamiento del navegador.
  - Al regenerar o revocar: la fila queda revocada **y se borran hash y cifrado** (CHECK en la base), y terminan las
    identificaciones de terminal hechas con ese PIN.
  - **Sin una clave válida** (ausente o mal formada), todo lo que necesita el PIN — obtener, mostrar, regenerar,
    **identificar y confirmar** — falla cerrado (503 `PIN_NO_DISPONIBLE`) **sin consumir intentos**.
- **Pérdida o cambio de la clave:** con otra clave (o sin ella) ningún PIN guardado verifica ni se puede mostrar
  (comprobado en las pruebas). No se pierde ningún otro dato: ventas, turnos, auditorías e identificaciones pasadas
  quedan intactas. **Recuperación:** cada empleado entra a «Mi cuenta» y **regenera** su PIN (el dueño puede revocar
  los anteriores). **Rotación futura planificada:** `claveVersion` ya está en cada fila; una rotación sin cortes se
  haría agregando la clave nueva junto a la anterior (p. ej. `CAJA_PIN_ENCRYPTION_KEY_V2`), verificando con la versión
  de cada fila y re-emitiendo hash y cifrado con la nueva en el siguiente uso correcto, y retirando la anterior
  cuando no queden filas vigentes con ella. Hoy no está implementada: cambiar la clave equivale a pedir a todos que
  regeneren su PIN.
- **Titular** («Mi cuenta» → sección privada «PIN de Caja», `/api/operativo/pin-caja`): obtener, **Mostrar PIN**,
  **Ocultar** (además se oculta solo al minuto) y **Regenerar**. Requiere cuenta operativa **vinculada** (P4) y área
  efectiva Caja, y una **identidad confirmada en los últimos 10 minutos**: inicio de sesión reciente o
  reverificación con **contraseña** (`/api/operativo/pin-caja/reverificar`, mismo limitador persistente del login) o
  con **Google** (`/api/operativo/auth/google?mode=reverificar`: mismo `googleId` de la cuenta, nunca vincula ni
  cambia de cuenta). Ambas **rotan la sesión**. A una cuenta de Google nunca se le pide crear contraseña.
- **PIN y cuenta:** el PIN queda atado a la cuenta vinculada al generarlo (`cuentaOperativaId`); si el puesto se
  vincula a otra cuenta, el PIN anterior no vale ni se muestra.
- **Dueño** (`/api/negocio/empleados/pin-caja`): ve sólo «configurado / sin PIN» y la fecha, y puede **revocar**.
  Nunca consulta, define ni regenera.
- **Fuerza bruta — autoridad ATÓMICA (corrección de la revisión independiente):** tabla existente
  `login_throttle`, claves propias: **5 fallos / 15 min por empleado en todas las terminales** (cambiar de PC no lo
  reinicia) y **20 / 15 min por terminal**. Cada verificación primero **reserva** un intento en las dos dimensiones
  dentro de UNA transacción: el incremento y la comprobación del límite son la MISMA sentencia
  (`INSERT … ON CONFLICT DO UPDATE … WHERE count < límite`, que bloquea la fila), con orden fijo de bloqueo
  (empleado → terminal); si la segunda dimensión está agotada, se revierte la primera. Así, peticiones simultáneas
  — en una o varias instancias — nunca superan el límite. PIN incorrecto: la reserva queda como fallo; correcto: se
  libera. Error del almacenamiento ⇒ no se verifica (fail-closed). Tiempo calculado en SQL en UTC. Bloqueo auditado.
  El límite adicional en memoria por terminal/IP no reemplaza esta autoridad.

## 3. Identificación en la terminal

1. `/operaciones/caja` → `GET /api/operaciones/caja/contexto`: negocio, terminal, responsable actual y **nombres** de
   los empleados activos del negocio con área Caja, cuenta vinculada y PIN vigente.
2. El empleado elige su nombre y escribe **su PIN** → `POST /api/operaciones/caja/identificacion`.
3. El servidor valida (el id elegido nunca prueba identidad: sólo el PIN verificado) y guarda la **identificación
   activa** en `identificaciones_caja_terminal`, atada a la **sesión de terminal** (una sola activa por sesión: índice
   único parcial). Sin cookie ni token nuevos.
4. Caja queda habilitada bajo su responsabilidad: abre su turno o continúa uno propio, con las autoridades actuales.

- **Cambiar responsable** = identificar a otra persona con **su** PIN (siempre se pide). La identificación anterior
  termina (`cambio_responsable`). Si el mismo empleado se identifica en otra PC, la primera termina (`otra_terminal`).
- **Termina además** por: «Salir», cierre de su turno desde la terminal, revocación o reactivación de la terminal, PIN
  regenerado o revocado, empleado desactivado, sin área Caja o desvinculado (re-chequeado en **cada** request).
- **Sin bloqueo obligatorio por inactividad** en esta entrega.

## 4. Confirmaciones con PIN (P2)

- Sin PIN repetido para ventas, cobros comunes, búsquedas ni consultas.
- Piden confirmación: **cierre de turno**, **egresos**, **retiros personales**, **devoluciones / cambios / reintegros**
  (todas las devoluciones y cambios: cualquiera puede devolver dinero), **anticipos en efectivo** y **pagos a
  proveedores** (salidas de efectivo).
- `POST /api/operaciones/caja/identificacion/confirmacion` con el PIN del **mismo** responsable: ventana de **2
  minutos** atada a la identificación (empleado + terminal + sesión) y al **contexto** de la operación. Una confirmación
  de otro contexto, de otro empleado o de una identificación anterior no sirve (validado en el servidor). Al cambiar de
  responsable no se hereda. **No reemplaza permisos individuales** (cada ruta los sigue exigiendo).
- Sin confirmación vigente: 403 `CONFIRMACION_PIN_REQUERIDA`; la pantalla pide el PIN y reintenta **una vez la misma
  petición** (mismo cuerpo, misma `Idempotency-Key`).

## 5. Autoridad compartida de Caja (`resolveCajaOperador`)

- Reemplaza a `resolveOperativoAreaForSlug(…, "caja")` en las 29 rutas; devuelve **la misma forma**. Ninguna lógica
  financiera cambió.
- Sin `X-DeliGO-Contexto: terminal` → **sólo** la sesión personal, exactamente como antes (la cookie de terminal se
  ignora).
- Con el encabezado → **sólo** el camino de terminal, **sin fallback** a la sesión personal ni del dueño:
  sesión y terminal vigentes, área y scope `caja` (rubro genérico), slug del MISMO negocio, negocio aprobado / no
  suspendido / con empleados, identificación activa de ESA sesión (empleado activo, mismo negocio, área Caja, cuenta
  vinculada, PIN vigente) y `X-DeliGO-Identificacion` igual a la identificación activa (una pestaña vieja nunca opera
  como el responsable nuevo). El encabezado **selecciona**; nunca autoriza.
- Actor siempre `{ tipo: "EMPLEADO", empleadoId }` del responsable verificado con **sus** permisos individuales. Se
  preservan motor de ventas, autoridades financieras, autoridad de inventario R3A, idempotencia, cierre ciego,
  auditoría, permisos de retiros, devoluciones y cambios, egresos, recepciones y aislamiento entre negocios.
- **Trazabilidad:** cada handler de Caja corre dentro de `conContextoCaja` (AsyncLocalStorage); con origen terminal,
  **toda** auditoría escrita en ese request (en la ruta o en cualquier servicio) agrega
  `origen: { tipo: "terminal", terminalOperativaId, identificacionId }`; el origen personal deja el detalle igual que
  antes. Fail-closed: una ruta sin envolver no puede operar desde la terminal. La tabla de identificaciones es además el
  historial de quién atendió cada terminal y cuándo.
- La terminal ve **exactamente lo mismo que la Caja personal** del empleado: nada del dueño, ganancias, costos
  confidenciales, saldos privados ni el esperado del cierre ciego.

## 6. Turnos

Cada turno conserva su responsable individual. Al cambiar de responsable **no** se transfiere, cierra ni modifica
nada: B no puede usar la caja física del turno abierto de A ni cerrarlo; A vuelve a identificarse y hace su cierre
ciego (con PIN), o el dueño usa la recuperación existente.

## 7. Interfaz de escritorio

- `/operaciones/caja` (layout con el proveedor de terminal): «¿Quién atiende?» → encabezado fijo con negocio,
  terminal, **responsable**, turno y caja física, **Cambiar responsable** y **Salir** (avisan si hay una operación sin
  confirmar o un turno abierto, que nunca se cierra ni transfiere).
- `VenderView` en su diseño de escritorio: catálogo y búsqueda a la izquierda, carrito siempre visible a la derecha,
  cantidades rápidas, total y **Cobrar** destacados. Pestañas: Vender, Turno, Ventas anteriores (devoluciones y
  cambios), Salidas de Caja; accesos a Recibir mercadería, Etiquetas y Productos (con permiso vigente). Recepciones y
  Productos se extrajeron **sin cambios** a componentes compartidos con el celular.
- **Lector USB:** Enter en el buscador con un código exacto (también en el celular) y, sólo en la terminal, un
  detector de ráfagas de teclado que **ignora campos editables** (PIN, cantidades, notas, montos, formularios) y
  diálogos abiertos. Ambos usan `resolveScannedBarcode`.
- Claro / oscuro y adaptable; en pantallas chicas cae al diseño móvil existente. La Caja del celular no cambia.
- **Aislamiento entre responsables (corrección de la revisión independiente):**
  - **Identidad fija por carga de página.** El transporte de terminal recibe la identificación **por valor** al
    cargar la página y nunca la vuelve a leer. Toda operación — también las demoradas, los callbacks y los
    reintentos tras confirmar con PIN — sale con la identificación con la que se originó.
  - **Cualquier cambio de identidad recarga el documento:** identificar a alguien, «Salir», o descubrir que en el
    servidor ya es otra (otra pestaña, revocación, cierre de turno). Ninguna promesa del responsable anterior sigue
    viva con el transporte del nuevo; nunca se adopta una identidad nueva «en caliente».
  - **Pestañas viejas / peticiones demoradas:** llegan con la identificación anterior y el servidor las rechaza
    (`responsable_cambiado`); nunca se atribuyen al responsable nuevo.
  - **Sin identificación, falla cerrado:** las rutas de Caja originadas en la terminal no salen del navegador (401
    local), así nunca viajan sin encabezados aunque el navegador tenga una sesión personal válida.
  - **Al salir de la Caja de la terminal** el transporte queda instalado pero CERRADO hasta recargar: bloquea toda
    petición de Caja posterior y fuerza la recarga.
  - **Confirmaciones con PIN en cola:** una por vez; las simultáneas del mismo contexto comparten un diálogo.
  - **«Salir» sin conexión** informa el error: el servidor sigue con el mismo responsable y no se finge la salida.
  - Cada identificación tiene además su **propia caché** de datos y alcance de intentos `terminal:<terminal>:<empleado>`.
  - Lo ya confirmado por el servidor no se deshace: si una operación de A llegó antes del cambio, es de A; si
    llegó después, se rechaza. Nunca queda a nombre de B.
- Dueño: perfil «Caja (punto de venta)» (sólo genéricos), responsable identificado por terminal y panel «PIN de Caja
  de los empleados» (estado + revocar).

- **Caja personal del celular (mejora visual, operador 2026-11-30, antes de Production):** mismo criterio que la
  terminal sin sus acciones propias (sin PIN ni cambio de responsable): encabezado compacto (negocio, «Vendiendo
  como», estado del turno que lleva a Turno) y pestañas Vender · Turno · Ventas · Salidas · Más (Recibir mercadería,
  Etiquetas, Productos según permiso). Sin turno, Vender muestra un aviso con «Abrir turno» (la venta sigue disponible
  como antes). Todas las secciones quedan montadas y sólo se ocultan: carrito, inicio de venta e intentos no se
  pierden. Componente nuevo `caja-navegacion.tsx`; se retiró `caja-cajero-secciones.tsx` (orden apilado de T1-01).
  La terminal certificada no cambió. Comprobación manual en TESTING sólo de esta pantalla.

## 8. Intentos pendientes (revisión)

- Ventas y retiros con respuesta incierta siguen en `sessionStorage` con su clave de idempotencia y su contenido
  original, ahora con alcance **terminal + empleado**.
- **Cambio de responsable:** el intento de A queda guardado sólo para A (B no lo ve) y A lo recupera al volver a
  identificarse en esa PC; el servidor además rechaza cualquier operación cuya `X-DeliGO-Identificacion` no sea la
  activa, así nunca se atribuye a otra persona.
- **Recarga o corte de red:** la identificación sigue en el servidor; el intento se recupera y se reintenta con la
  misma clave (servidor idempotente).
- **Nada sensible en el navegador:** ni credenciales, ni PIN, ni tokens, ni costos (sólo carrito, monto y clave).
- **Limitación real al cerrar el navegador:** `sessionStorage` se pierde, como en el celular. La operación quedó
  registrada o no en el servidor; el responsable lo verifica en «Ventas anteriores» / «Salidas» antes de repetir. La
  identificación activa **sobrevive** al cierre del navegador (vive en el servidor, atada a la sesión de terminal de 90
  días): sin bloqueo por inactividad, al reabrir sigue el mismo responsable hasta que alguien toque «Salir» o
  «Cambiar responsable»; las operaciones sensibles igual piden su PIN.

## 9. Incorporación de empleados (`/api/operativo/mozos/unirse`)

Primer commit funcional: la exigencia general de `salonActivo: true` se reemplazó por
`areaOperativaDisponibleEnNegocio(áreaEfectivaDelEmpleadoObjetivo, negocio)`. Mozo, Salón y «sin asignar» siguen
exigiendo Salón; PyR no; Caja exige rubro genérico (sin Salón). Se preservan vigencia, uso único, revocación,
aislamiento, prevención de vínculos duplicados y el rechazo de negocios no aprobados o suspendidos (el código no se
consume ante un rechazo). El PIN no reemplaza esta vinculación inicial.

## 10. Migración `20261130120000_t7_f2_terminal_caja` (P3)

Aditiva: **dos tablas nuevas vacías** (`pines_caja_empleado`, `identificaciones_caja_terminal`), sus FK, índices
(incluidos dos únicos parciales: un PIN vigente por empleado y una identificación activa por sesión de terminal) y
CHECKs. Sin columnas nuevas en tablas existentes, sin backfill, sin `DROP`/`UPDATE`/`DELETE`/`INSERT`, sin PIN para
nadie y sin permisos nuevos. Compatible con el código anterior (no la usa). Historial de migraciones intacto
(71 → 72).

## 11. Archivos

- **Nuevos:** `src/lib/caja-pin.ts`, `caja-pin-service.ts`, `caja-terminal-identificacion.ts`, `caja-terminal-fetch.ts`,
  `lector-usb.ts`; rutas `src/app/api/operativo/pin-caja/{,reverificar/}route.ts`,
  `src/app/api/negocio/empleados/pin-caja/route.ts`, `src/app/api/operaciones/caja/{contexto,identificacion,
  identificacion/confirmacion}/route.ts`; páginas `src/app/operaciones/caja/{layout,page}.tsx` y
  `{recepciones,productos,productos/importar,etiquetas}/page.tsx`; componentes
  `src/components/operaciones/caja-terminal-provider.tsx`, `operativo/pin-caja-cuenta.tsx`,
  `business/pines-caja-dueno.tsx`, `business/caja-recepciones-cajero.tsx`, `business/caja-catalogo-empleado.tsx`;
  migración; pruebas.
- **Modificados:** `prisma/schema.prisma`; `src/lib/{operativo-caja,audit,rate-limit,operaciones-terminal-*}.ts`; las 29
  rutas de Caja (resolver + envoltura; las 8 sensibles con confirmación; turno termina la identificación al cerrar);
  rutas de terminales (crear/editar/activar/revocar/listar); Google operativo (modo `reverificar`); `unirse`;
  `caja-tab.tsx` (lector USB); `cuenta`, `terminal` y `terminales-operativas-section`; páginas personales de
  Recepciones y Productos (ahora delegan, mismo comportamiento); contratos estáticos que fijaban el resolver anterior
  (actualizados a propósito, sin quitar aserciones; el camino personal sigue verificado); workflow de CI.

## 12. Pruebas

- `t7-f2-terminal-caja.integration.test.ts` (22, PostgreSQL efímero, rutas reales; incluye **concurrencia real**:
  20 PIN incorrectos simultáneos de un empleado desde dos PCs → exactamente 5 verificaciones; 24 simultáneos de 6
  empleados en una PC → exactamente 20; 10 confirmaciones simultáneas → 5; y **aislamiento**: dos empleados con
  ambas sesiones en el navegador y cambios de responsable durante ventas en curso, confirmación pendiente y
  revocación en curso), `t7-f2-terminal-caja.test.ts` (PIN, verificador con secreto, HKDF, cifrado, lector USB,
  transporte por valor), `t7-f2-terminal-caja-static-contract.test.ts`, `caja-terminal-provider.test.tsx` (happy-dom:
  recarga ante cambio de identidad, bloqueo sin identificación, transporte cerrado, confirmaciones simultáneas,
  salida sin conexión), `unirse/route.test.ts` (+6 casos por área). Se conservan todas las pruebas anteriores.

## 13. Limitaciones y riesgos residuales

| Tema | Detalle |
|---|---|
| PIN de 6 dígitos | con sólo la base NO se puede forzar fuera de línea (el verificador usa el secreto del servidor). Con la base **y** la clave del entorno, los PIN serían recuperables: la clave debe tratarse como secreto de Production |
| Clave del servidor | **prerrequisito de despliegue**: el operador debe crear `CAJA_PIN_ENCRYPTION_KEY` (32 bytes aleatorios, base64) en TESTING y, más adelante, en Production, antes de publicar. Sin ella el PIN no se puede obtener, mostrar ni verificar (falla cerrado). Perderla o cambiarla obliga a regenerar todos los PIN (sección 2) |
| Recarga al cambiar de responsable | es deliberada (aislamiento): al identificar, cambiar o salir se recarga la página |
| Bloqueo de un empleado | cualquiera en una PC activada puede bloquear temporalmente (15 min) a un empleado escribiendo PINs incorrectos; queda auditado |
| Sin inactividad obligatoria | si el responsable se va sin «Salir», otra persona podría vender a su nombre (no hacer operaciones sensibles); el nombre está siempre visible |
| Cierre total del navegador | se pierden los intentos inciertos guardados en `sessionStorage` (sección 8) |
| Transporte de terminal | se instala sobre `fetch` sólo mientras la pantalla de la terminal está montada y sólo para las rutas de Caja del mismo negocio y origen |

**Hallazgos laterales (no corregidos, fuera de alcance):** `src/lib/f10-b2-0-money.integration.test.ts` falla un caso
del resumen del dueño (el resumen devuelve además `totalDevuelto` y `totalNeto`, que la prueba no espera) y no está en
el CI. **Evidencia (2026-11-30):** ejecutado sobre la versión base `f0a04f9d` en un worktree aislado, con una base
nueva con sus 71 migraciones: el mismo caso falla igual (10 aprobadas, 1 fallida, mismo diff), así que no es una
regresión de T7-F2; no se tocó el motor financiero; ESLint marca un
`setState` en efecto preexistente en `terminales-operativas-section.tsx` (línea ~191, código no tocado); el limitador del
login (`recordLoginFailure`) escribe `reset_at` con una fecha del proceso, correcto sólo con la base en UTC (Railway lo
está).

## 14. Certificación manual focalizada (TESTING, una sola pasada)

Sólo T7-F2; no se repiten certificaciones de funcionalidades anteriores. URL de TESTING:
`https://deligo-copy-production.up.railway.app`.

**Antes de empezar (operador):** `CAJA_PIN_ENCRYPTION_KEY` creada en el servicio DeliGO Copy de TESTING (Claude no la
ve, no la pide ni la registra). Datos: un negocio genérico de demostración **sin Salón**, dos empleados de Caja (A y B)
con cuenta operativa propia, una PC con lector USB de códigos de barras y un celular.

| # | Qué hace el operador | Resultado esperado |
|---|---|---|
| 1 | Panel del dueño → Empleados: crear A y B con área **Caja** y generar sus códigos de invitación. En el celular, cada uno entra a `/operaciones/ingresar`, inicia sesión (Google o correo) y canjea su código. | Ambos quedan vinculados aunque el negocio no tenga Salón. |
| 2 | En el celular de A: «Mi cuenta» → «PIN de Caja» → **Obtener mi PIN** (si la sesión no es reciente, confirmar con contraseña o con Google) → **Mostrar PIN** → **Ocultar PIN**. Repetir con B. | Aparece un PIN de 6 dígitos sólo para su titular; se oculta al tocar «Ocultar» (y sola, al minuto). |
| 3 | Panel del dueño → Configuración → Terminales operativas → **Nueva terminal** → perfil «Caja (punto de venta)», nombre «Caja principal» → generar código. En la PC: `/operaciones/activar` → ingresar el código. | La PC queda activada sin pedir ninguna cuenta; el inicio de la terminal muestra la tarjeta «Caja». |
| 4 | PC → «Abrir Caja» → elegir A → escribir un PIN **incorrecto**; después el correcto. | Primero «PIN incorrecto»; después el encabezado dice «Atiende: A». |
| 5 | A abre su turno en una caja física. Con el lector USB escanea un producto con variante, cambia la cantidad y cobra en efectivo; hace otra venta con otro medio. Para la tercera, desconecta la red justo al tocar «Confirmar», reconecta y confirma de nuevo con el mismo medio. | Ventas registradas; el lector agrega directo al carrito; la tercera queda **una sola vez** (sin duplicado). |
| 6 | A registra un egreso en «Salidas de Caja» y una devolución desde «Ventas anteriores». | Ambas operaciones piden el PIN de A antes de registrarse. |
| 7 | **Cambiar responsable** → elegir B → su PIN. Intentar usar la caja física donde A tiene el turno abierto. | Antes del cambio, aviso de que el turno de A sigue siendo de A. La pantalla se recarga con «Atiende: B» y el carrito vacío; B no puede usar esa caja. |
| 8 | **Cambiar responsable** → A con su PIN → Turno → cierre ciego. | El cierre pide el PIN de A; al terminar, la pantalla vuelve a «¿Quién atiende la Caja?». |
| 9 | Panel del dueño: ver en Terminales el responsable de «Caja principal» y en «PIN de Caja de los empleados» el estado. Revocar el PIN de B; en la PC, intentar identificar a B. Luego **revocar la terminal**. | El dueño ve sólo «configurado» (nunca el PIN). B ya no puede identificarse. Tras revocar, la PC deja de operar y vuelve a pedir activación. |
| 10 | En el celular de A: abrir su Caja personal y hacer una venta. Abrir una terminal de Salón o PyR existente. | La Caja personal y las otras terminales funcionan igual que antes. |

**Después (Claude, sólo lectura con el verificador detallado / consultas):** identificaciones y sus motivos de fin;
PIN guardados sin texto plano y revocados sin hash ni cifrado; ventas, egresos y devoluciones con actor EMPLEADO
correcto y `origen.terminalOperativaId` en la auditoría; turno con su responsable; stock y movimientos financieros
sin duplicados; ningún actor NEGOCIO desde la terminal; bloqueos de PIN auditados si los hubo.

**Resultado (operador, 2026-12-01):** M1–M4 y M6–M10 aprobadas; M5: ventas aprobadas, **prueba física del lector USB
pendiente** (no realizada; queda para un comercio con el dispositivo). Comprobación visual complementaria de la Caja
personal V1–V6 aprobada sobre `ac39101f`. Total: 15 aprobadas, 0 fallidas, 1 parcial. Evidencia de base:
`testing-verificacion-t7-f2-evidencia.ps1` (distingue lo acreditado por la base de lo manual / automatizado).

**Comprobación manual adicional (operador, 2026-12-01): APROBADA** — una venta hecha desde la Terminal de Caja
descuenta correctamente el stock del producto. Es evidencia MANUAL del operador: la ejecución anterior del verificador
de evidencia no contenía movimientos de inventario asociados a ventas de Terminal, así que la base no la acreditó
todavía. La prueba física del lector USB sigue pendiente; podrá hacerse en Production escaneando sin concretar la venta.

## 15. Plan

Implementación local en commits ordenados → pruebas locales → push **sólo** de `codex/terminal-caja` → CI →
revisión independiente de ChatGPT → (operador: clave en TESTING + respaldo) → autorización de TESTING → una
certificación manual → respaldo y ensayo de la migración sobre una copia de Production → el mismo SHA en Production.
