# T7-F2 — Caja en el modo Terminal de DeliGO Operaciones (PROPUESTA DE DISEÑO v2, pendiente de aprobación)

Segunda funcionalidad de T7. Rama: `codex/terminal-caja` (desde `e5955bad`; código base = Production `f0a04f9d`).
**Estado: sólo diseño — no hay código.** Riesgo **alto** (identidad del responsable de operaciones de dinero,
permisos, sesiones de terminal). v2 (2026-11-30) reemplaza la v1 (commit `140468ae`) según «T7-F2 — Terminal de Caja:
corrección y aprobación de arquitectura».

## 0. Cambios respecto de la v1

- **Se descarta por completo** el inicio de sesión personal en la terminal: no hay Google, ni correo y contraseña, ni
  sesión del dueño, ni sesiones personales ligadas a la terminal (`sesiones.terminalOperativaId` queda descartada), ni
  sesiones de 10 h, ni bloqueo obligatorio por inactividad.
- La terminal de Caja usa **la misma arquitectura que las terminales de Salón y PyR**: se activa sólo con el código de
  emparejamiento autorizado por el dueño, queda vinculada al negocio de forma persistente y se revoca de forma remota.
  Caja es un área más, como Salón y PyR. **No hay una tercera modalidad de autenticación.**
- Lo nuevo es cómo se **identifica al responsable** dentro de una terminal ya autorizada (sección 4). Ese mecanismo
  se presenta para aprobación.

## 1. Lo que ya existe y se reutiliza

| Pieza | Hoy | Uso en T7-F2 |
|---|---|---|
| `TerminalOperativa` (`terminales_salon`) + `SesionTerminalOperativa` | dispositivo compartido; `areas`/`scopes` JSON (`salon`, `pyr`); emparejamiento QR / código de 2 min; cookie httpOnly `deligo_operaciones_terminal` (90 días, sólo el hash en la base); permisos releídos en cada request (`resolveTerminalSession`); revocación remota | se agrega el área **`caja`**, el perfil **«Caja (punto de venta)»** y el scope base **`caja.ver`**. Columnas JSON → **sin migración** para esto |
| Reglas de área (`area-operativa.ts`) | `areaOperativaDisponibleEnNegocio`: Caja exige rubro genérico; Salón exige `salonActivo`; PyR no | la misma regla para terminales, para `unirse` y para la identificación |
| Rutas de Caja `/api/operativo/caja/[slug]/**` (29 archivos) | motor único de ventas, cobros, turnos, devoluciones, cambios, egresos, retiros, recepciones, etiquetas, catálogo; idempotencia, auditoría, autoridad de stock R3A, cierre ciego; actor `EMPLEADO` | **las mismas rutas y servicios**: la terminal no agrega ninguna ruta de dinero ni de stock (sección 5) |
| Turnos (`caja-turnos-service.ts`) | una caja física = un turno abierto; el responsable del turno es el actor; cierre ciego; recuperación del dueño (F10-B2.2-G) | sin cambios; nunca se abre, cierra ni transfiere un turno automáticamente |
| `VenderView` (`caja-tab.tsx`) | componente único de venta; dos columnas desde `lg` (catálogo + carrito de 440 px) | se reutiliza a ancho completo |
| Intentos pendientes (`caja-checkout-attempt.ts`, retiros) | `sessionStorage` por alcance; recuperación tras 401/403 o red caída | alcance nuevo `terminal:<terminalId>:<empleadoId>` |
| `resolveScannedBarcode` (`barcode.ts`) | resolución exacta del escáner de cámara (variantes, códigos repetidos) | la misma función para el lector USB |
| `LoginThrottle` (`login_throttle`) | limitador persistente de intentos | se reutiliza la tabla para el PIN (clave nueva; sin migración) |
| `hashPassword` / verificación (`auth.ts`) | PBKDF2 versionado | hash del PIN |
| Auditoría (`auditLogWithClient`) | dentro de la transacción de cada operación | se agrega el origen terminal al detalle |

## 2. Configuración del dueño

1. Panel → Configuración → **Terminales operativas** → Crear terminal → perfil **«Caja (punto de venta)»** y nombre
   («Caja principal»). El perfil sólo aparece en negocios genéricos y **no exige Salón**. Las terminales de Salón y
   PyR no cambian.
2. **Generar código de activación** (mecanismo existente: QR o código de 16 caracteres, válido 2 minutos, un solo
   uso).
3. Ve el estado (pendiente / activa / revocada), el último uso y **el responsable identificado en este momento** (nombre
   y desde cuándo). Puede editar nombre y áreas (una terminal puede combinar Caja con PyR) y **revocar**: la sesión de
   la terminal y la identificación activa terminan en el servidor en el acto.
4. En **Empleados**, por cada empleado: «PIN de Caja: configurado / sin configurar» y **Revocar PIN** (sección 4). El
   dueño nunca ve ni define el PIN.
5. Los permisos individuales (retiros personales, anticipos a proveedores, catálogo temporal, etc.) siguen
   configurándose por empleado como hoy. Activar una terminal **no otorga** ningún permiso administrativo ni
   financiero.

## 3. Activación de la PC

- En la PC: `/operaciones/activar` → código o QR → la PC queda vinculada al negocio (cookie de terminal, 90 días,
  renovación igual que hoy). No se pide ninguna cuenta.
- `activar` y la creación/edición de la terminal rechazan el área `caja` si el negocio no es genérico (igual que
  `salon` exige Salón). `hasTerminalArea("caja")` vuelve a exigirlo **en cada request**: si el rubro cambia, la Caja de
  la terminal deja de responder (403) sin tocar datos.
- Inicio de la terminal (`/operaciones/terminal`): suma la tarjeta **«Caja»** → `/operaciones/caja`.

## 4. Identificación del responsable (PROPUESTA PARA APROBACIÓN)

### 4.1 Opciones evaluadas

| Opción | Evaluación |
|---|---|
| Identidad de la terminal sola | **No alcanza**: la PC es compartida; no identifica a una persona y no puede ser responsable de un turno ni de dinero |
| Elegir el nombre del empleado | **No alcanza**: cualquiera puede elegir a otro (lo prohíbe la consigna) |
| Caja física | identifica un lugar, no a una persona |
| Responsable del turno | es una **consecuencia** de la identificación (quien abre el turno queda como responsable), no la verifica |
| Cuentas del dueño | prohibido: no se simula la sesión del dueño |
| Cuenta operativa personal (Google / contraseña) | descartada por el operador para la terminal |
| Confirmación desde el celular personal del empleado (QR que el empleado escanea con su sesión ya iniciada) | sin secreto nuevo, pero exige el celular en cada cambio de responsable; queda como complemento posible más adelante |
| **PIN de Caja personal** | **recomendado** (abajo) |

### 4.2 PIN de Caja (recomendado)

- **Quién es identificable:** un `Empleado` activo de ESTE negocio, con área efectiva `caja`, con cuenta operativa
  vinculada activa y con PIN configurado. El dueño no se identifica en la terminal (usa su panel).
- **Cómo se crea:** el propio empleado, desde **su** cuenta operativa (`/operaciones/cuenta` → «PIN de Caja», con su
  sesión personal habitual, en su celular). 6 dígitos; se pide dos veces; se rechazan secuencias triviales
  (`000000`, `123456`, `111111`…). El dueño no lo conoce ni lo define → un empleado no puede alegar que otro conocía su
  PIN por diseño, y el dueño no puede operar como un empleado.
- **Qué guarda el servidor:** sólo el hash (`hashPassword`, PBKDF2 versionado) y la fecha de actualización en la fila
  del empleado. Nunca el PIN en claro, ni en logs, ni en el navegador.
- **Uso en la terminal:** la pantalla «Identificar responsable» lista los nombres visibles de los empleados
  identificables (sólo nombre; nada de permisos, áreas ni datos personales); el empleado elige su nombre y escribe su
  PIN. Elegir el nombre sin el PIN no sirve de nada.
- **Intentos:** `LoginThrottle` con claves nuevas `caja_pin:<terminalId>:<empleadoId>` (5 fallos / 15 min → bloqueo
  temporal de ese empleado en esa terminal) y `caja_pin_terminal:<terminalId>` (20 fallos / 15 min → bloqueo de la
  terminal para identificar). Respuesta genérica («PIN incorrecto o bloqueado»), auditoría del bloqueo.
- **Revocación:** el dueño puede **Revocar PIN** (el empleado debe crear uno nuevo); el empleado puede cambiarlo. En
  ambos casos la identificación activa con el PIN anterior termina en el próximo request.
- **No es una modalidad de autenticación nueva:** el PIN no crea sesiones, cookies ni tokens, no sirve fuera de una
  terminal ya activada y no da acceso por sí solo. La única credencial del dispositivo sigue siendo la sesión de
  terminal; el PIN sólo **atribuye** las operaciones a una persona verificada.
- **Riesgo residual declarado:** un PIN de 6 dígitos es débil frente a un robo del hash; la protección real es el
  límite de intentos en línea y que el PIN sólo sirve en una PC activada por el dueño. Se documenta.

### 4.3 Identificación activa (estado en el servidor)

- Tabla nueva `identificaciones_caja_terminal`: `id`, `negocioId`, `terminalOperativaId`, `sesionTerminalId`,
  `empleadoId`, `iniciadaEn`, `ultimaActividadEn`, `confirmacionVigenteHasta` (NULL), `finalizadaEn` (NULL),
  `motivoFin` (NULL). Índice único parcial: **una sola identificación activa por sesión de terminal**.
- Vive **sólo en el servidor**, atada a la sesión de terminal existente: no hay cookie nueva, nada en `localStorage`.
  Sobrevive a una recarga, a un corte de red y al cierre del navegador (como la terminal).
- Termina (`finalizadaEn` + `motivoFin`) por: **Cambiar responsable** / **Salir** (botones siempre visibles), cierre
  del turno del propio responsable desde la terminal, revocación o fin de la sesión de terminal, PIN revocado o
  cambiado, empleado desactivado, sin área Caja o desvinculado (se verifica en cada request). Nunca por inactividad
  obligatoria.
- Es además el **historial**: quién estuvo identificado en qué terminal y cuándo (para el dueño y para auditoría).

### 4.4 Confirmación con PIN en operaciones sensibles (recomendado)

Para que nadie opere en nombre de otro si el responsable se aleja sin salir: las operaciones sensibles exigen
reingresar el PIN del responsable identificado, con una ventana de 2 minutos (`confirmacionVigenteHasta`):
**cierre de turno, egresos / salidas de dinero, retiros personales, devoluciones y cambios con reintegro de dinero,
anticipos en efectivo y pagos de recepciones**. Las ventas y cobros comunes no la piden (velocidad de mostrador). Si la
ventana venció en un reintento, el servidor responde 403 `CONFIRMACION_PIN_REQUERIDA`, el intento pendiente se
conserva (igual que T7-F1 con 401/403) y se reintenta con la misma `Idempotency-Key` tras confirmar. Sólo aplica al
origen terminal: la Caja personal no cambia.

## 5. Estrategia de autorización financiera

### 5.1 Un solo resolvedor, dos orígenes explícitos

- Nuevo `resolveCajaOperador(req, slug, { confirmacion? })` en `src/lib/operativo-caja.ts`, que reemplaza a
  `resolveOperativoAreaForSlug(req, slug, "caja")` en las 29 rutas de Caja. **Devuelve exactamente la misma forma**
  (`empleado`, `negocio`, `cuenta`, `areaOperativaEfectiva`) más `origen`.
- **Origen personal** (sin encabezado): delega en `resolveOperativoAreaForSlug(…, "caja")` **sin ningún cambio**. La
  cookie de terminal se ignora.
- **Origen terminal** (sólo si el request trae `X-DeliGO-Contexto: terminal`; la cookie personal se ignora):
  1. `resolveTerminalSession` → sesión y terminal activas, no revocadas, no vencidas;
  2. `hasTerminalArea(contexto, "caja")` (incluye rubro genérico) y el slug == negocio de la terminal; negocio
     aprobado, no suspendido, con empleados activos (las mismas condiciones que la ruta personal);
  3. identificación activa de **esa** sesión de terminal → empleado activo de ese negocio, área efectiva `caja`,
     cuenta vinculada activa, PIN vigente posterior a la identificación;
  4. si la ruta es sensible: `confirmacionVigenteHasta > now()`;
  5. actualiza `ultimaActividadEn`.
- El encabezado sólo **elige qué credencial se evalúa**; no es una credencial. Un encabezado personalizado además
  fuerza la verificación previa del navegador en peticiones de otro origen.
- Resultado: actor `{ tipo: "EMPLEADO", empleadoId }` del responsable verificado. **Nunca** actor `NEGOCIO`, nunca la
  cookie del dueño, nunca una cuenta simulada (`cuenta` es la cuenta real vinculada al empleado verificado). Todo lo
  demás (permisos individuales, idempotencia, cierre ciego, R3A, duplicados, turno del propio actor) lo siguen
  haciendo las rutas y servicios existentes, idénticos para ambos orígenes.

### 5.2 Por qué no un árbol paralelo `/api/operaciones/caja/**` de operaciones

Copiar o envolver las 29 rutas duplicaría la superficie de dinero y stock. Con un resolvedor único cada operación
tiene un solo código; un contrato estático verifica que las 29 rutas usan `resolveCajaOperador` y que ninguna otra
ruta acepta el origen terminal. Las rutas **nuevas** de la terminal son sólo de identificación (sección 7) y siguen el
patrón existente `/api/operaciones/<área>/*` con `requireOperacionesArea("caja")`.

### 5.3 Auditoría

- Las operaciones hechas desde la terminal agregan al detalle de su auditoría
  `origen: { tipo: "terminal", terminalOperativaId, identificacionId }` (helper `origenAuditoria(auth)`; el origen
  personal no cambia su detalle). Donde la auditoría está dentro de un servicio, el servicio recibe ese origen como
  parámetro opcional.
- Eventos nuevos: `caja_terminal.responsable_identificado`, `.responsable_finalizado` (con motivo),
  `.pin_bloqueado`, `.confirmacion_pin`, `empleado.pin_caja_configurado`, `empleado.pin_caja_revocado`.

### 5.4 Qué no ve la terminal

La exposición es **idéntica a la Caja personal del empleado** (las rutas son las mismas): nada del panel del dueño,
ganancias, costos confidenciales, saldos privados ni el esperado del cierre ciego. La terminal no tiene sesión de dueño
y ninguna ruta de `/api/negocio/**` la acepta.

## 6. Turnos: apertura, cierre y cambio de responsable

- **Abrir:** el responsable identificado abre **su** turno en una caja física libre con el flujo existente
  (`OperationalShiftPanel`): queda `responsableTipo = EMPLEADO`, `responsableId = empleado`. Si ya tenía un turno
  abierto (por ejemplo desde su celular), la terminal muestra ese mismo turno: la responsabilidad sigue a la persona.
- **Cerrar:** cierre ciego existente, con confirmación de PIN (4.4). Al cerrar, la identificación termina.
- **Cambio de responsable:** antes de cambiar, la terminal avisa si hay un cobro o retiro incierto y si el
  responsable tiene un turno abierto. **Nada se modifica, transfiere ni cierra automáticamente.** El turno de A sigue
  siendo de A: B no puede vender en esa caja física; B abre su turno en otra caja libre, o A vuelve a identificarse y
  cierra, o el dueño usa la recuperación existente.
- Vincular la terminal a una caja física predeterminada: **diferido** (necesitaría otra columna; hoy se elige la caja
  al abrir, como en el celular).

## 7. Rutas, componentes y archivos afectados (estimado)

**Terminal (sin migración):**
- `src/lib/operaciones-terminal-permissions.ts`: área `caja`, scope `caja.ver`, perfil `caja_completo` («Caja (punto
  de venta)»).
- `src/lib/operaciones-terminal-access.ts` + `operaciones-terminal-auth.ts`: `rubro` en el contexto y
  `hasTerminalArea("caja")` con `areaOperativaDisponibleEnNegocio`.
- `src/app/api/negocio/terminales-operativas/route.ts`, `[id]/route.ts`, `src/app/api/operaciones/terminal/activar/route.ts`:
  gate de rubro para `caja`; el gate de Salón sigue sólo para `salon`.
- `src/components/business/terminales-operativas-section.tsx`: perfil Caja y responsable actual.
- `src/app/operaciones/terminal/page.tsx`: tarjeta Caja.

**Identificación (migración aditiva, sección 8):**
- `src/lib/caja-terminal-identificacion.ts` (nuevo): validación de PIN, límites, alta / fin / confirmación.
- `GET /api/operaciones/caja/contexto` (terminal, negocio, responsable actual, empleados identificables),
  `POST /api/operaciones/caja/identificacion`, `DELETE /api/operaciones/caja/identificacion`,
  `POST /api/operaciones/caja/identificacion/confirmacion` — todas con `requireOperacionesArea("caja")`.
- `GET|PUT /api/operativo/pin-caja` (el empleado, con su sesión personal) y
  `DELETE /api/negocio/empleados/[id]/pin-caja` (el dueño revoca).
- `src/app/operaciones/cuenta/page.tsx` (PIN de Caja del empleado); sección Empleados del dueño (estado / revocar).

**Autorización:**
- `src/lib/operativo-caja.ts`: `resolveCajaOperador`, `origenAuditoria`; `cajaAuthFailure` borra la cookie personal
  sólo en el origen personal.
- Las 29 rutas `src/app/api/operativo/caja/[slug]/**`: cambio mecánico de resolvedor (+ `confirmacion: "requerida"`
  en las sensibles) y origen en la auditoría. **Sin cambios de lógica.**

**Interfaz:**
- `src/app/operaciones/caja/page.tsx` (nueva, modo terminal).
- Extracción sin cambio de comportamiento de `CajaOperativaEspacio` desde `src/app/operaciones/mi-panel/[slug]/caja/page.tsx`
  con marco personal (igual que hoy) y marco terminal.
- `CajaApiProvider` (contexto React): base de URL y encabezado de origen; por omisión = personal, así la Caja del
  celular no cambia. Lo usan `VenderView`, `OperationalShiftPanel`, historial, salidas, retiros y recepciones en vez de
  armar la URL a mano.
- `src/components/business/caja-tab.tsx`: lector USB y alcance de intentos.

**Defecto `unirse`:** `src/app/api/operativo/mozos/unirse/route.ts` (+ `route.test.ts`).

**Sin cambios:** motor de ventas, turnos, egresos, devoluciones, cambios, retiros, recepciones, stock, dinero, rutas del
dueño, terminales de Salón y PyR, login personal.

## 8. Migraciones

| Cambio | Migración |
|---|---|
| Área / perfil / scope `caja` en terminales | **no** (JSON) |
| Límite de intentos del PIN | **no** (`login_throttle` existente) |
| PIN de Caja: `empleados."pinCajaHash"` TEXT NULL, `empleados."pinCajaActualizadoEn"` TIMESTAMP NULL | **sí** |
| Identificación activa e historial: tabla `identificaciones_caja_terminal` + FK (negocio, terminal, empleado: RESTRICT; sesión de terminal: SET NULL) + índice único parcial `WHERE "finalizadaEn" IS NULL` | **sí** |

**Una sola migración aditiva** (`2026xxxx_t7_f2_caja_terminal`): sólo columnas NULL y una tabla nueva vacía, sin
backfill, sin tocar datos ni migraciones históricas; el código anterior no las usa (rollback compatible).
**Justificación:** el hash del PIN tiene que persistir en el servidor (no corresponde guardarlo en el JSON de
permisos) y la identificación activa tiene que estar en el servidor para poder revocarla, auditarla y garantizar una
sola por terminal; guardarla en el navegador sería un token nuevo (una tercera modalidad) y no se podría revocar.
Antes de TESTING y de Production: respaldo + ensayo aislado, como en T7-F1.

## 9. Intentos pendientes y recuperación

- Alcance `terminal:<terminalId>:<empleadoId>` en `sessionStorage` (sólo carrito, monto e `Idempotency-Key`; nunca
  credenciales, tokens, PIN ni datos financieros confidenciales; nada en `localStorage`).
- **Corte de red / recarga:** la identificación sigue en el servidor; el intento se recupera y se reintenta con la
  misma clave (servidor idempotente).
- **Cambio de responsable:** el intento de A queda guardado para A; B no lo ve; A lo recupera al volver a
  identificarse en esa PC. Se avisa antes de cambiar.
- **Cierre del navegador:** `sessionStorage` se pierde (igual que hoy en el celular); la operación quedó registrada o
  no en el servidor, y el responsable lo comprueba en «Ventas anteriores» / «Salidas» antes de repetir.
- **Revocación de la terminal durante una operación:** 401 del servidor, nada a medias; el intento incierto queda y se
  resuelve desde la Caja personal del mismo empleado consultando su historial.

## 10. Interfaz de escritorio

- Encabezado fijo: negocio · terminal · **responsable** · caja y estado del turno · **Cambiar responsable** · Salir.
- `VenderView` a ancho completo: catálogo y búsqueda a la izquierda, carrito siempre visible a la derecha, cambios
  rápidos de cantidad, total y **Cobrar** destacados (diseño `lg` existente, sin `max-w-5xl`).
- Accesos rápidos (pestañas, no secciones apiladas): Turno, Ventas anteriores (devoluciones y cambios), Salidas,
  Recepciones, Etiquetas, Productos; Retiros sólo con permiso.
- **Lector USB** (teclado): Enter en el buscador con un código exacto agrega el producto con `resolveScannedBarcode` y
  limpia el campo; además, una ráfaga rápida terminada en Enter (≥ 6 caracteres, < 35 ms entre teclas) se toma como
  lectura **sólo** si el foco no está en un campo editable. Nunca se intercepta nada en cantidad, notas, montos ni en
  el teclado del PIN.
- Claro / oscuro, adaptable; en pantallas chicas cae al diseño móvil existente. La Caja personal del celular no cambia.
- La terminal no registra notificaciones push personales.

## 11. Defecto en Production: `/api/operativo/mozos/unirse` exige `salonActivo`

- **Hoy:** el canje exige `salonActivo: true` para cualquier empleado → un negocio genérico sin Salón no puede vincular
  a nadie (tampoco cajeros, que necesitan la cuenta para crear su PIN).
- **Corrección:** dentro de la misma transacción, leer el área efectiva del empleado objetivo
  (`resolveAreaOperativaEfectiva`) y exigir `areaOperativaDisponibleEnNegocio(areaEfectiva, negocio)` en lugar de
  `salonActivo: true` fijo: Mozo y Salón siguen exigiendo Salón; PyR sigue su regla; Caja exige rubro genérico y no
  Salón; «sin asignar» mantiene la política actual (exige Salón).
- **Se conservan:** código válido, vigencia, un solo uso (canje atómico), revocación, empleado objetivo activo, negocio
  autorizado (`aprobado`, no `suspendido`, `empleadosActivos`), aislamiento entre negocios, prevención de vínculos
  duplicados, `rol: "mozo"`. Nada más se toca. Primer commit de la rama.

## 12. Riesgos y mitigaciones

| Riesgo | Mitigación |
|---|---|
| Un empleado opera en nombre de otro | PIN personal que el dueño no conoce; nombre del responsable siempre visible; confirmación con PIN en operaciones sensibles; «Cambiar responsable» / «Salir» siempre a mano; fin al cerrar el turno; historial de identificaciones |
| Fuerza bruta del PIN | límites por empleado y por terminal en `login_throttle`; respuesta genérica; auditoría; PIN sólo usable en una PC activada |
| Ampliar el resolvedor compartido de Caja | origen personal = función actual sin cambios; origen terminal sólo con el encabezado; contratos estáticos y pruebas de que el celular no cambia |
| Mezcla de cookies en la misma PC | el encabezado elige una sola credencial por request; la otra se ignora |
| Terminal de un rubro que cambia | gate de rubro en cada request |
| Turno abierto al cambiar de responsable | nunca se cierra ni transfiere solo; aviso; reglas y recuperación existentes |
| Intento incierto al cambiar / revocar | queda para ese empleado; idempotencia del servidor; verificación en el historial |
| Revocación de terminal | servidor: la sesión y la identificación dejan de valer en el siguiente request |
| Hash de PIN débil ante filtración de la base | declarado; límite en línea; posible endurecimiento posterior |
| `unirse` | regla única existente; pruebas de que Mozo/Salón siguen exigiendo Salón |

## 13. Pruebas automatizadas

- **Integración (PostgreSQL efímero, rutas reales):**
  - terminal Caja: crear / activar en negocio genérico sin Salón; rechazo en rubro no genérico y si el rubro cambia;
    Salón y PyR sin cambios;
  - PIN: alta por el empleado, rechazo de triviales, revocación del dueño, el dueño no puede leerlo ni definirlo;
    límites de intentos;
  - identificación: nombre sin PIN rechazado; PIN de otro empleado rechazado; empleado sin área Caja, inactivo, de
    otro negocio o sin cuenta → rechazo; una sola activa por sesión; fin por cambio, salida, cierre de turno,
    revocación de terminal, PIN cambiado / revocado, empleado desactivado;
  - autorización: sin identificación → 401 en las 29 rutas con origen terminal; slug de otro negocio → 403; venta,
    egreso, devolución y retiro desde la terminal con actor EMPLEADO, idempotencia y auditoría con origen; operaciones
    sensibles sin confirmación → 403 y con confirmación → OK; misma `Idempotency-Key` tras confirmar → sin duplicado;
  - la Caja personal del mismo empleado sigue funcionando igual, con y sin la cookie de terminal en el navegador;
  - turnos: B no puede usar el turno de A; nada se transfiere ni se cierra solo;
  - `unirse`: cajero en negocio genérico sin Salón OK; mozo sin Salón rechazado; vigencia, un solo uso, revocación y
    duplicados intactos.
- **Contratos estáticos:** las 29 rutas usan `resolveCajaOperador`; ninguna otra ruta acepta el origen terminal; la
  terminal no agrega escritores de dinero ni de stock; ninguna ruta nueva lee `deligo_session`; el PIN nunca se
  registra en logs ni respuestas; nada nuevo en `localStorage`. Los contratos que fijan `salon|pyr`
  (`f10-b1-cashier`, `f10-b1-static-contract`) se actualizan a propósito con `caja`, sin quitar aserciones.
- **Interfaz (happy-dom):** identificación, cambio de responsable con intento pendiente y con turno abierto,
  confirmación con PIN, lector USB (Enter y ráfaga; sin interferir con cantidad, notas, montos ni PIN), Caja personal
  sin cambios.
- Se conservan todas las pruebas actuales; CI en la rama `codex/terminal-caja`.

## 14. Certificación manual focalizada (TESTING, una sola pasada)

Negocio genérico de demostración **sin Salón**, dos empleados de Caja (A y B), PC con lector USB y celular:
1. Dueño: invitación → A vincula su cuenta en el celular (prueba `unirse`). A crea su PIN en «Mi cuenta». B igual.
2. Dueño: crea la terminal «Caja principal» (perfil Caja), genera el código; la PC se activa en `/operaciones/activar`.
3. PC → Caja: A con PIN incorrecto (rechazo) y correcto (identificado; nombre visible).
4. A abre turno en Caja 1; vende con el lector USB (producto con variante, cambio de cantidad) y cobra; otra venta con
   otro medio; un cobro con la red cortada (intento incierto → reconexión → resolución sin duplicado).
5. A registra un egreso (pide PIN) y una devolución desde Ventas anteriores (pide PIN).
6. «Cambiar responsable» → B: aviso del turno abierto de A; B no puede usar Caja 1.
7. A vuelve a identificarse y hace el cierre ciego (pide PIN); la identificación termina.
8. Dueño: ve el historial de identificaciones; revoca la terminal → la PC deja de operar en el acto; la Caja del
   celular de A sigue funcionando.
9. Sin regresiones: Caja del celular, terminal de Salón o PyR existente.

**Evidencia (consultas de solo lectura):** identificaciones y motivos de fin; ventas, egresos y devoluciones con actor
EMPLEADO correcto y auditoría con `origen.terminalOperativaId`; turno con `responsableId` = A; movimientos de stock y
financieros sin duplicados; ningún actor NEGOCIO desde la terminal; bloqueos de PIN auditados.

## 15. Decisiones para el operador (sólo las nuevas)

- **P1 — Mecanismo de identificación:** PIN de Caja personal de 6 dígitos, creado por el propio empleado desde su
  cuenta; el dueño puede revocarlo pero no verlo ni definirlo. **Recomendado: aprobar.** (La confirmación desde el
  celular queda como complemento posterior.)
- **P2 — Confirmación con PIN en operaciones sensibles** (lista de 4.4, ventana de 2 minutos). **Recomendado: sí.**
- **P3 — Una migración aditiva** (sección 8). **Recomendado: aprobar.**
- **P4 — Requisito de cuenta vinculada para tener PIN** (así el PIN lo crea sólo el empleado). **Recomendado: sí.**

## 16. Plan

Una funcionalidad, una rama (`codex/terminal-caja`), en este orden: (1) `unirse`; (2) área y perfil Caja; (3) PIN e
identificación (migración); (4) `resolveCajaOperador` + auditoría de origen; (5) interfaz de escritorio y lector USB;
(6) pruebas. Después: push sólo de la rama → CI → revisión de ChatGPT → autorización de TESTING (respaldo previo) →
una certificación manual → respaldo y ensayo de la migración sobre una copia de Production → el mismo SHA en
Production → verificación y cierre.
