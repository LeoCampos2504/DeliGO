# T7 — Roadmap consolidado e inventario de pendientes (auditoría 2026-12-02)

Autoridad: operador (2026-12-02). Documento de **planificación**: no autoriza implementar nada. Las etapas T7-F9 a
T7-F13 quedan **PENDIENTES DE DISEÑO E IMPLEMENTACIÓN**. Los identificadores existentes se conservan (no se renumera).
Estados verificados contra el **código actual** (`codex/terminal-caja` = `ac0b04de`, sobre `7205b178` publicado) y los
documentos de autoridad; un estado documental antiguo no se toma como prueba por sí solo.

**Aviso de nombres:** la serie histórica de negocios comunes usa `F1`…`F11` (p. ej. «F11 tickets») y T7 usa `T7-F1`…
`T7-F13`. Son series distintas: «T7-F11 Fiados» ≠ «F11 Tickets». Usar siempre el prefijo `T7-` para las etapas de T7.

## 1. Etapas de T7

| Etapa | Estado (F18 actualizado el 2026-12-04; F19 el 2026-12-09) |
|---|---|
| T7-F1 Retiros personales | Publicada (`f0a04f9d`); verificador de Production diferido por el operador |
| T7-F2 Terminal de Caja | Cerrada y publicada (`ac39101f`); físico diferido: lector USB sin concretar venta (M5) |
| T7-F3 Imágenes en Caja | Publicada (`6a4215fe`) |
| T7-F4 Catálogo de empleados | Cerrada y publicada (`7205b178`); D4 (lector USB/Bluetooth HID) físico diferido |
| Nunito local (deuda prioritaria) | **Cerrada y publicada en Production** (`ac0b04de`, 2026-12-02) |
| T7-F5 Enlaces y QR de mesas en Terminal y Salón personal | **CERRADA — PUBLICADA EN PRODUCTION (`51a14e80`, 2026-12-02; CI main 46989751448 124/124; DeliGO fb49f457; etiqueta `prod-2026-12-02-51a14e80`)** · certificación focalizada R1–R6 aprobada (acumulado 14/0) · F-T7-12/15/16/17 cerrados · **Q4 pendiente, no bloqueante** (antes: `33b60800`, CI 46947722023, DeliGO Copy 61b43553): helper único `src/lib/mesa-enlace.ts`, enlace armado en el servidor con el negocio del contexto seguro, diálogo compartido; P0-B unificada para dueño, Terminal y Salón personal (F-T7-12; control de interfaz, no impide una URL escrita a mano). `salon-config.tsx` sin uso, no eliminado |
| T7-F6 Correcciones de notificaciones | Pendiente (alcance a definir; ver F-T6-01) |
| T7-F7 Seguimiento GPS | Pendiente (P2-T23/T24 excluidos de Production en T5/P0-08; historial conservado) |
| T7-F8 Normalización de buscadores | Pendiente (alcance definido en ROADMAP) |
| **T7-F9 Empleados multifunción** | **NUEVA — pendiente de diseño** |
| **T7-F10 Venta por unidad y pack** | **NUEVA — pendiente de diseño** |
| **T7-F11 Fiados y cuentas corrientes de clientes** | **NUEVA — pendiente de diseño** (recupera la F2 histórica) |
| **T7-F12 Consulta privada de cuenta corriente** | **NUEVA — pendiente de diseño** (recupera la F3 histórica; depende de T7-F11) |
| **T7-F13 Promociones, combos y descuentos** | **NUEVA — pendiente de diseño** (recupera y amplía la F8 histórica; después de T7-F10) |
| **T7-F14 Venta por peso** | **PROPUESTA — pendiente de priorización** (= C1; conviene diseñarla junto con el modelo de unidades de T7-F10) |
| **T7-F15 Tickets, comprobantes e impresión** | **PROPUESTA — pendiente de priorización** (= C2/C3; gana valor con T7-F11) |
| **T7-F16 Alertas de reposición** | **PROPUESTA — pendiente de priorización** (= C4) |
| **T7-F17 Delivery propio simplificado desde el negocio** | **NUEVA — pendiente de diseño**; prioridad: después de las principales funcionalidades comerciales y ANTES de T7-F6 y T7-F7 |
| **T7-F18 Cobertura geográfica y visibilidad de negocios** | **CERRADA Y CERTIFICADA EN PRODUCTION EN OFF** (2026-12-04, SHA 35c3b2d8, tag prod-2026-12-04-35c3b2d8). B/C/D + P5: TESTING 46/46, CI main 138/138, SQL posdespliegue PASS, 75 migraciones. T7-F18-A cerró previamente en 4361ac67 con 31/31. GPS-01 pendiente antes de ENFORCE. Limpieza de TESTING diferida. Detalle en [COMPLETED_TASKS.md](COMPLETED_TASKS.md) y [diseño técnico](T7_F18_BCD_DISENO_TECNICO.md). |
| **T7-F19 Pedidos como invitado (= CLIENTE-1)** | **F19-A certificada en TESTING OFF (`d058f253`); F19-B certificada en TESTING OFF con evidencia mixta (`cd3dc50a`, 2026-12-09); F19-C1 y F19-C2 certificadas en TESTING OFF (2026-12-09 y 2026-12-10; TESTING en `100a1e63`); F19-C3-A0 y A1 certificadas en TESTING OFF (`d387ff75`, M80/M81, 2026-12-14, [certificación](T7_F19_C3_A1_CERTIFICACION_TESTING.md), [diseño C3](T7_F19_C3_DISENO_TECNICO.md) §12–§14.9); F19-C3-B certificada en TESTING OFF (`f8fee4e8`, 6/6, 2026-12-14, [certificación](T7_F19_C3_B_CERTIFICACION_TESTING.md)); F19-C3-C (chat invitado, M82) certificada en TESTING OFF (`15acee70`, 2026-12-15, [certificación](T7_F19_C3_C_CERTIFICACION_TESTING.md)).** El checkout reutiliza la autoridad de pedidos y de cobertura F18. Sin Production. C3-D (adopción del núcleo de mensajes por cuenta y PyR) certificada en TESTING OFF (`23a09780`, 2026-12-15); F19-C4 certificada en TESTING OFF el 2026-12-16 (`6e28257c`); C5 con diseño actualizado sin autorizar; C6, C7 y F19-D pendientes; F-C3-17 antes de Production; F-C3-12 antes de Production; F-T7-22 sigue abierto. Ver [diseño y fases](T7_F19_DISENO_PEDIDOS_INVITADO.md) y [certificación F19-B](T7_F19_B_CERTIFICACION_TESTING.md). |

### Alcance registrado de las etapas nuevas (requisitos del operador, sin diseño todavía)

**T7-F9 — Empleados multifunción.** Varias funciones autorizadas por el dueño para un mismo empleado (caso principal:
Caja + Mozo) con una única identidad, cuenta y empleado; selector de función sin cerrar sesión, oculto si hay una sola
función; reutilizar los paneles existentes (sin un tercer panel combinado); conservar turno de Caja, carrito y trabajo
pendiente al cambiar; permisos independientes por función y revocación efectiva desde el servidor; auditoría con la
identidad real; no ampliar automáticamente las autorizaciones de terminales compartidas; revisar las notificaciones de
las funciones habilitadas. Base actual: `Empleado.areaOperativa` es un único valor (`empleados WHERE "areaOperativa" =
'caja'`), así que hoy un empleado tiene una sola área.

**T7-F10 — Venta por unidad y pack.** Un producto con inventario compartido en unidades base; venta por unidad, por pack
o ambas; unidades por pack configurables; precios independientes; vender un pack descuenta N unidades y se bloquea si
el stock disponible no alcanza; códigos de barras independientes y SIEMPRE opcionales (ninguno obligatorio; duplicados
validados sólo si se informan; reasignar el código existente a su presentación); búsqueda y selección manual;
integración con compras, proveedores, costos, Caja, pedidos, reservas, devoluciones y anulaciones; conservar en la
venta la presentación, su precio y el factor; no multiplicar existencias al habilitar presentaciones en productos
existentes; diseño ampliable a más presentaciones.

**T7-F11 — Fiados y cuentas corrientes de clientes.** Clientes propios de cada comercio (independientes de la cuenta
pública de DeliGO); venta totalmente fiada y parcialmente pagada/fiada; historial de compras y pagos; cobros parciales
y totales; panel de deudores, saldos y movimientos; permisos individuales de empleados; evaluar límites de crédito y
bloqueo individual; la venta fiada descuenta stock al entregar; lo fiado no es dinero ingresado en Caja; el cobro
posterior reduce la deuda y registra el ingreso, sin otra venta ni otro descuento de stock; integración con turnos,
medios de pago, Resumen financiero, devoluciones, anulaciones y correcciones; auditoría e historial no manipulable; no
confundir cuentas por cobrar con las cuentas por pagar a proveedores (F5A); evaluar saldos iniciales de sistemas
anteriores.

**T7-F12 — Consulta privada de cuenta corriente.** Enlace o QR privado generado por el comercio; saldo, compras, pagos e
historial; sin registro ni contraseña; sólo lectura; tokens secretos de alta entropía guardados de forma segura (hash);
revocación y regeneración; aislamiento estricto entre negocios y clientes; privacidad, rate limiting y control de caché.
Depende de T7-F11.

**T7-F13 — Promociones, combos y descuentos.** Precio por cantidad (2 × $6.000), descuento fijo o porcentual desde una
cantidad, 2×1 y 3×2, combos de productos distintos y con cantidades distintas, promociones individuales, aplicación
automática según el carrito, repetibles o limitadas, vigencia y canales; inventario compartido con productos y
presentaciones (sin inventarios de combo), disponibilidad con stock real y reservas, bloqueo si falta un componente,
recálculo al cambiar el carrito, prioridad y compatibilidad entre promociones sin acumulaciones involuntarias, cálculo
monetario en el servidor, historial de condiciones y precios aplicados, integración con costos, devoluciones,
anulaciones y auditoría; reutilizar y ampliar el modelo actual. Después de T7-F10.

**T7-F17 — Delivery propio simplificado desde el negocio (operador, 2026-12-02).** Que el dueño gestione y entregue sus
propios pedidos sin crear una cuenta de repartidor, conservando íntegros la aplicación y el sistema actual de
repartidores asociados; abrir Google Maps directamente desde el pedido con las coordenadas de entrega o, si no hay, la
dirección; inicio y confirmación de la entrega desde el panel del negocio; sin navegación integrada ni seguimiento GPS en
tiempo real en esta modalidad, informando al cliente que la entrega propia no tiene seguimiento GPS; conservar estados del
pedido, costos de envío, medios de pago y auditoría; sin repartidores ficticios; nunca asignado a la vez a un repartidor y a
una entrega propia. **Pendiente de diseño:** configuración de reparto propio, asociado o ambos; elección de modalidad por
pedido; transiciones, permisos y posibles implicaciones financieras.

**T7-F18 — Planteo inicial de cobertura geográfica y visibilidad (2026-12-02, referencia histórica).** El alcance certificado figura en la tabla de etapas y en el diseño técnico. Contexto: expansión de DeliGO a distintas ciudades y provincias de Argentina; un cliente en Jujuy no debe ver
por defecto negocios de San Luis, Buenos Aires u otras localidades distantes. Cada negocio tendrá un **área de visibilidad
comercial** configurable. *Requisitos del operador:* centro = ubicación del local; radio predeterminado razonable para una
ciudad promedio asignado automáticamente; el dueño puede personalizarlo después. *Propuesta a evaluar (NO definitiva):*
radio inicial de **10 km**; configuración con mapa y selector de distancia; límites mínimo y máximo a diseñar; círculo que
muestre el área; el cliente usa su ubicación actual o elige otra localidad/ubicación y puede cambiarla; sin seguimiento GPS
permanente para navegar; estado vacío comprensible cuando no hay negocios en la cobertura. *Independencia:* la visibilidad
NO es una zona de delivery (ej.: visibilidad 10 km, delivery 3 km, cliente a 7 km → descubre el comercio, no puede pedir
delivery a esa ubicación y puede retirar si el negocio lo permite). Se mantienen independientes: radio de visibilidad,
zonas y precios de delivery, disponibilidad de retiro, geocerca de pedidos de mesa y acceso por enlaces directos. Los
enlaces directos de los comercios siguen accesibles desde otras localidades (catálogos compartidos en redes) sin habilitar
pedidos que incumplan las restricciones actuales de entrega o proximidad. *Evidencia técnica (revisada por ChatGPT y
verificada por Claude en código, sólo lectura, 2026-12-02):* `Negocio` ya tiene `lat`, `lng`, `ubicacionCalibradaEn`,
`zonasDelivery`, `zonaDeliveryActiva`, `ofreceDelivery` y `ofreceRetiro` (`prisma/schema.prisma`); `src/app/api/negocios/route.ts`
y `src/app/api/negocios/promocionados/route.ts` filtran por estado, rubro, nombre y promoción, sin ningún filtro
geográfico. *Requisitos técnicos para el diseño:* filtro desde el SERVIDOR; alcanzar inicio del cliente, buscadores,
categorías, destacados y promociones; inventariar TODAS las superficies públicas de descubrimiento; una autoridad
compartida de visibilidad; consultas geográficas eficientes, índices y paginación (nunca descargar todos los negocios del
país para filtrar en el navegador); localidades pequeñas, rurales, grandes ciudades y localidades vecinas; transición de
negocios existentes sin ubicación confirmada, sin visibilidad nacional por defecto para negocios sin coordenadas y sin
ocultar comercios existentes de forma inesperada; privacidad de la ubicación del cliente sin almacenar datos innecesarios;
compatibilidad con clientes sin cuenta; evaluar cambios de esquema, estrategia de migración y activación gradual ANTES de
implementar. Coordinar su diseño con T7-F8 cuando convenga, sin convertirlas obligatoriamente en una sola implementación.

**T7-F14 / T7-F15 / T7-F16** formalizan como etapas los hallazgos C1 (venta por peso), C2/C3 (tickets, comprobantes e
impresión) y C4 (alertas de reposición) de la §2.1; su evidencia y estado actual están allí. Pendientes de priorización.

## 2. Inventario auditado de funcionalidades y pendientes

Clasificación: **1** implementado y publicado · **2** implementado parcialmente · **3** implementado pero no certificado
(o certificación incompleta/diferida) · **4** pendiente de implementación · **5** idea futura o decisión pendiente ·
**6** absorbido por otra etapa.

### 2.1 Comerciales

| # | Funcionalidad | Clase | Evidencia (código / documentos) |
|---|---|---|---|
| C1 | Venta por peso y cantidades decimales (F1 histórica) → **T7-F14** | **2** (sólo base) | `Producto.unidadMedida` existe (`prisma/schema.prisma:359`, editable por dueño y empleado, mostrado como rótulo en Inventario `inventario-tab.tsx:407`); `stockCantidad`/`VentaItem.cantidad` son Float; pero no hay precio por kg, conversiones g↔kg, redondeo, ni validación/UI decimal, y `PedidoItem.cantidad` es Int (`schema.prisma` modelo PedidoItem). Para vender por peso falta todo el modelo de producto (ROADMAP «F1 VENTA_POR_PESO», aclaración 2026-10-08) |
| C2 | Tickets y comprobantes (F11 histórica) → **T7-F15** | **2** | Sólo la cuenta de mesa se imprime con `window.print()` (`mesa-cuenta-dialog.tsx:449`) y el detalle de cuenta del historial (P2-T46-R2). Caja no emite ticket ni comprobante; no hay comprobantes de pagos parciales/fiados ni opción digital. Ticket interno ≠ factura electrónica |
| C3 | Impresión de tickets (impresora térmica, Caja) → **T7-F15** | **4** | Sin código de impresión fuera de la cuenta de mesa (búsqueda de `window.print`/`imprimir`) |
| C4 | Alertas de reposición (F6) → **T7-F16** | **2** | Estado `STOCK_BAJO` por `stockMinimo` (`src/lib/inventario.ts:53`), insignias en Inventario (`inventario-tab.tsx:166,387,539`) y en Caja (`caja-tab.tsx:1026`). Faltan avisos/notificaciones, listado y prioridades de reposición y vínculo con compras |
| C5 | Promociones existentes (F8) | **2 → 6** (T7-F13) | Descuento por producto (`Producto.descuentoActivo`/valor, modelo `Promocion` 1:1 con producto, `schema.prisma:2490`) aplicado en pedidos online (`api/pedidos/route.ts:495`) y del mozo; **no se aplica en Caja** (`caja-venta-service.ts` usa precio de catálogo / activaciones de precio). Sin combos ni descuentos por cantidad |
| C6 | Proveedores y compras (F5 + F10-C2) | **1** | Modelos `Proveedor`, `ObligacionProveedor`, `CreditoProveedor`, `Compra`, `Recepcion`, `RecepcionLinea` (`schema.prisma:1171–1534`); migraciones `f5a_suppliers_ledger`, `f10_c2a_purchases_receptions`, `c2b_*`; certificación manual Bloques 1–3 (`COMPLETED_TASKS.md` M11240504, M11250631, M11251859); en Production desde T6 (`697dfd7e`) |
| C7 | Precios de venta y etiquetas de góndola (F10-C2c) | **1** | `EtiquetaPrecio`, `ActivacionPrecioVenta`; migraciones `c2c_*`; Bloque 4 M11260155; Production T6 |
| C8 | Correcciones de ventas: anulaciones/devoluciones (F4-A) y correcciones del dueño (F4-B) | **1** | CLOSED_TESTING_CERTIFIED (F4-A 2026-10-15, F4-B 2026-11-04) + recertificación de fase A; en Production desde T6 |
| C9 | Cambios y ventas adicionales vinculadas (F4-C1…C5) | **3** | Desplegado (TESTING y Production vía T6); F4-C6 incompleta: modo OBLIGATORIO e interfaz del cajero sin certificar (ROADMAP «F4 y F10-B — estado vigente»; CODEX_REPORT línea ~1009) |
| C10 | Importación masiva de productos Excel/CSV | **1** + **3** | Servicio e interfaz (`src/lib/importacion-productos-service.ts`, `api/negocio/productos/importar`), Bloque 6 M11262102, Production T6; la prueba con un XLSX guardado por Excel real quedó **diferida** (T5, no aprobada) |
| C11 | Importación de existencias (stock) | **5** (decisión) | Por diseño R3A la importación nunca carga stock (`importacion-productos-service.ts:11,403`). Hoy el stock inicial sólo entra por T7-F4 (alta con «Cargar stock inicial») o por movimientos/recepciones. Decidir si se necesita una carga masiva de existencias auditada |
| C12 | Egresos de Caja (F10-C1) y conciliación/recupero (F10-D1) | **1** | F10-C1 CLOSED_TESTING_CERTIFIED (`COMPLETED_TASKS.md:120`), F10-D1 en T4 (14/14), migración `f10_d1_*`; Production T6 |
| C13 | Cuentas del negocio y conciliación (resto de F10-D) | **4** | ROADMAP «F10-D — Cuentas y conciliación» (Mercado Pago manual, transferencias faltantes, saldos por cuenta); sólo D1 existe |
| C14 | Cambios de efectivo y transferencias (F10-E) | **4** | ROADMAP «F10-E»; sin código |
| C15 | Pagos mixtos en una venta de Caja | **4** | `Venta.metodoPago` único (`caja-venta-service.ts:104`); `CobroVenta` ya permite varios cobros. **Prerrequisito de la venta parcialmente fiada (T7-F11)** |
| C16 | Modo de Caja OBLIGATORIO (turno obligatorio) | **3** | Implementado; certificación en TESTING pendiente (requiere UPDATE autorizado); ligado a F4-C6 |
| C17 | Cierre de caja (F7 histórica) | **6** | Absorbido por F10-B (confirmado 2026-10-09) |
| C18 | Fiados (F2), consulta privada (F3), promociones (F8) | **6** | Absorbidos por T7-F11, T7-F12 y T7-F13 |
| C19 | Calculadora de vuelto; push al dueño por devoluciones | **4** | Registradas como etapas propias en F4-A (ROADMAP F4) |
| C20 | DF-1 «complemento de egreso» informativo | **5** | ROADMAP «FUTURO (DF-1)» |
| C21 | Mercado Pago (cobros online / split) | **5** | Diseño `PAYMENTS_MERCADOPAGO_DESIGN.md` (carpeta canónica `deligo-main-limpio/codex-reports`); sin integración en el código |
| C22 | COMERCIAL-1 (modelo DeliGO Negocios) | **5** | PLANNED_NOT_STARTED; se conservan sus decisiones (ROADMAP «COMERCIAL-1», «Decisiones pendientes») |
| C23 | CLIENTE-1 (checkout sin cuenta obligatoria) | **5** | **T7-F19** · F19-A y F19-B certificadas en TESTING OFF (2026-12-09); F19-C/D pendientes |
| C24 | CLIENTE-2 Puntos · CLIENTE-3 Sorteos · DeliGO Proveedores · DeliGO Inteligencia | **5** | ROADMAP (FUTURE BACKLOG / IDEA_FUTURE); no autorizados |
| C25 | Variantes con imagen propia | **5** | Idea futura registrada en T7-F4 |
| C26 | Paridad de enlaces/QR de mesa | **resuelto** (publicado en Production con T7-F5, `51a14e80`, 2026-12-02) — antes 3 | = T7-F5 |
| C27 | Normalización de buscadores | **4** | = T7-F8 |

### 2.2 Seguridad, infraestructura y operación

| # | Pendiente | Clase | Evidencia |
|---|---|---|---|
| S1 | Adjuntos de PyR guardados en el disco local del contenedor (F-T7-01) | **1** (CERRADO — publicado en Production en `a3000e92`, 2026-12-02) — antes 4 | `api/operaciones/pyr/mensajes/[pedidoId]/adjunto/route.ts:117` (`writeFile` a `/uploads/chat/...`): en Railway el disco no es persistente y se pierde en cada despliegue. T7-F4 sólo protegió `/api/upload` y el catálogo (`subida-imagen.ts:105`) |
| S2 | Adjuntos del chat sin familia de sesión (`?actorFamily=`) (F-T7-02) | **1** (CERRADO — publicado en Production en `a3000e92`, 2026-12-02) — antes 4 | `chat-view.tsx:505`, `share-target-flow.tsx:108` → con varias sesiones en el navegador la subida responde 401 (incidencia 2026-12-01) |
| S3 | Ruleset de GitHub, «Wait for CI» de Railway y watch paths (F-T6-02/03) | **4** | `DEVELOPMENT_WORKFLOW.md:87–90` (PENDIENTE). El CI ya corre en `main` (run 46774067727) |
| S4 | Depuración de suscripciones push vencidas (F-T6-01) | **4** | `FINDINGS.md` «T6 findings» |
| S5 | CSP que sigue permitiendo Google Fonts | **4** (menor) | `src/proxy.ts:260,262`; ya no hace falta para Nunito (no se toca en esta etapa) |
| S6 | Sondeo de `/api/public/mesa-cuenta` sin freno ante 400 | **4** (menor) | ROADMAP «Certificación T1–T3 — hallazgos» |
| S7 | Registrador de solicitudes con estado prematuro («→ 200») y aviso DEP0169 | **5** (cosmético) | F-T6-04, F-T6-05 |
| S8 | Backups de superadmin escritos en disco local (F-T7-03) | **5** (revisar) | `api/superadmin/backup/route.ts:89`; mismo problema de persistencia que S1 si se usa en Railway |
| S10 | Adjuntos de PyR sin idempotencia: si se pierde la respuesta de un envío exitoso y el operador reintenta, puede quedar un segundo mensaje (F-T7-05) | **4** (deuda) | preexistente; documentado al revisar F-T7-01 |
| S11 | Archivos huérfanos en Cloudinary: el archivo se sube antes del lock del pedido; si el pedido deja de estar activo, el mensaje no se crea y el archivo queda en la nube (F-T7-06) | **4** (deuda) | preexistente; documentado al revisar F-T7-01 |
| S12 | Privacidad efectiva de los adjuntos en Cloudinary (F-T7-07): las rutas de lectura de Operaciones validan sesión y alcance y entregan bytes sin la URL, pero los archivos se suben con `type: "upload"` (entrega pública; `src/lib/cloudinary.ts`) y el chat cliente↔negocio devuelve esa URL al navegador (`api/chat/mensajes`): quien tenga la URL puede abrir el archivo; la protección es la URL no adivinable. Los adjuntos locales históricos se servían desde `public/uploads` | **4 — DEUDA DE PRIVACIDAD DE PRIORIDAD ALTA, pendiente de diseño** (operador, 2026-12-02) | preexistente; no se implementa en la candidata de F-T7-01/02 |
| S13 | La cuenta operativa personal PyR no podía adjuntar imágenes ni PDF (sólo la Terminal); certificación manual A1/A2 de `fa425d7f` fallida (F-T7-09) | **1** (CERRADO — publicado en Production en `a3000e92`, 2026-12-02) | ruta `api/operativo/pyr/pedidos/[id]/mensajes/adjunto` con autoridad personal propia y revalidación; lógica compartida `src/lib/pyr-adjunto.ts`; F-T7-05/06/07 aplican también a esta ruta |
| S14 | Los mensajes del negocio en el chat (texto y adjuntos; Terminal, cuenta personal o dueño) no identifican al empleado ni a la terminal que los envió: `ChatMensaje` sólo guarda `remitente` "vendedor" (F-T7-10) | **4** (deuda técnica, operador 2026-12-02) | resolverlo requiere migración; no autorizada |
| S15 | Revocación no estrictamente atómica en el adjunto PyR personal (F-T7-11): la autorización se revalida después de la subida pero fuera de la transacción de escritura; una revocación en los milisegundos previos al commit no se detecta (misma ventana que el texto personal; la Terminal no revalida tras la subida) | **4** (limitación conocida, operador 2026-12-02) | **considerar su resolución antes de T7-F9** (empleados multifunción) |
| S9 | Hallazgos históricos P2 abiertos (Android push, safe-area, módulos, hidratación) | **3** | `FINDINGS.md` (F-P2-T31-*, DIV-02…05, F-P2-T02-*): certificaciones físicas pendientes; no reauditados uno por uno en esta revisión |

### 2.3 Experiencia operativa

| # | Pendiente | Clase | Evidencia |
|---|---|---|---|
| U1 | E4–E13 (contraste, horas sin a. m./p. m., «Close» en inglés, chat que tapa controles, nombres accesibles, insignia técnica «CERRADO_DECLARADO», recortes a 375 px, «Registrar rectificación» ofrecida tras traspaso) | **4** | ROADMAP «Mejoras de UX y accesibilidad pendientes» |
| U2 | E5: con OBLIGATORIO sin turno, «Vender» deja armar el carrito | **4** | ídem |
| U3 | Ver los movimientos del turno desde la revisión del dueño | **4** | ídem |

### 2.4 Certificaciones diferidas (no aprobadas)

| # | Pendiente | Clase | Evidencia |
|---|---|---|---|
| D1 | Pruebas manuales de T5 (segundo cajero, GPS, Salón/Mozo/Terminal/PyR, sesiones, push, carrito público, XLSX real, Caja física, D-6) | **3** | ROADMAP «PRUEBAS MANUALES DE T5 DIFERIDAS» |
| D2 | Lector USB/Bluetooth HID: T7-F2 M5 y T7-F4 D4 | **3** | ROADMAP T7 |
| D3 | Verificador de base de Production de T7-F1 | **3** | ROADMAP T7 |
| D4 | P2-T54-R1 (pendiente de decisión del operador) | **5** | ROADMAP «Pendiente de decisión — P2-T54-R1» |

### 2.5 Estados contradictorios detectados (sólo documentación; corregidos con nota en ROADMAP)

- Tabla «Funcionalidades pendientes de negocios comunes (F1–F11)»: **F5 figura NOT_STARTED** y **F10 «siguiente: F10-C»**,
  pero F5A, F10-C1, F10-C2 y F10-D1 están certificados y en Production (C6, C7, C12).
- Tabla «F4 y F10-B — estado vigente»: **«F10-C, F10-D, F10-E NOT_STARTED»** — obsoleto para F10-C y F10-D1.
- Sección F10 (`F10_D_STATUS=NOT_STARTED`) y handoffs antiguos de CODEX_REPORT (`F10_C/D/E_STATUS=NOT_STARTED`): históricos.
- «Próximo bloque: F10-C» en ROADMAP: superado (T7 está en curso).
- «Deuda técnica para T7-F4: Cloudinary» figura «No implementado todavía», pero `/api/upload` y el catálogo ya
  rechazan el disco local en Railway (`subida-imagen.ts:57,105`, T7-F4). Queda pendiente sólo PyR (S1).

## 3. Dependencias

- **T7-F11 Fiados** ← pagos mixtos en Caja (C15) para la venta parcialmente fiada; identidad de clientes locales;
  turnos F10-B y libro; Resumen financiero; F4 (devoluciones/anulaciones de ventas fiadas). Comprobantes de pagos y
  deudas se apoyan en C2 (tickets).
- **T7-F12 Consulta privada** ← T7-F11.
- **T7-F10 Unidad y pack** ← autoridad de stock R3A en unidades base; conviene diseñarlo **junto con el modelo de
  unidades de C1 (venta por peso)** para no crear dos sistemas de unidades incompatibles; integra compras (C6) y
  precios (C7).
- **T7-F13 Promociones** ← T7-F10 (presentaciones) + precios (C7); hoy las promociones no se aplican en Caja (C5).
- **T7-F9 Multifunción** ← modelo de áreas del empleado (hoy un único `areaOperativa`), terminales (T7-F2) y
  notificaciones (T7-F6); conviene antes de que T7-F11 agregue permisos individuales de fiado.
- **T7-F8 Buscadores** → mejora directa de la selección manual de presentaciones (T7-F10) y de clientes (T7-F11).
- **T7-F18 Cobertura geográfica** ← ubicación confirmada del local (`lat`/`lng`/`ubicacionCalibradaEn`, la misma de P0-B)
  y transición de negocios sin coordenadas; **↔ T7-F8** (los buscadores son una superficie de descubrimiento: diseño
  coordinado, implementaciones separables); independiente de las zonas de delivery, del retiro, de la geocerca de mesa
  (`src/lib/mesa-geofence.ts`) y de los enlaces directos (`/n/{slug}`).
- **T7-F5 QR** independiente.
- **C4 Alertas de reposición** ← compras (C6) y, para packs, T7-F10.

## 4. Orden propuesto por el operador (provisional) y recomendación

**Prioridad comercial vigente (operador, 2026-12-14) — reemplaza las priorizaciones de abajo, que quedan como
antecedente.** Objetivo inmediato: ofrecer DeliGO a restaurantes, emprendimientos gastronómicos y comercios pequeños
que gestionan pedidos y entregas desde su propio teléfono. Se conservan todos los demás pendientes y decisiones
comerciales (S1/S2, GPS-01, C4, propuestas de §2). Esta actualización no autoriza implementar otras etapas.

1. Finalizar **T7-F19** (C3-B certificada en TESTING OFF el 2026-12-14; C3-C certificada en TESTING OFF el 2026-12-15
   sobre `15acee70`, con M82; siguen C3-D y F19-D). **C3-D obligatorio:** el texto de la cuenta y de PyR
   adopta el núcleo compartido de mensajes, conservando sus contratos, antes de certificar F19 integralmente. **C3-D
   certificada en TESTING OFF el 2026-12-15** (`23a09780`, MD-1..MD-5; realtime de PyR y seis estados canónicos de PyR;
   diseño C3 §17). **F19-C4 certificada en TESTING OFF el 2026-12-16** (`6e28257c`, MC4-1..MC4-7 y MC4-5b; diseño C4 §16). Siguen **F19-C5** (recuperación con clave privada; implementada el 2026-12-16 en la rama funcional con M83, pendiente de revisión independiente; diseño C5 §12), C6, C7 y F19-D. **Antes
   de Production:** resolver F-C3-12 y F-C3-17 (orden de bloqueo, resolución conjunta). **F-C3-14** (eventos de mensaje rechazados por el servicio de chat en vivo)
   corregido y certificado (`15acee70`). Pendientes menores: F-C3-15 (no leídos) y F-C3-16 (mensaje de compra invitada
   con cookie de cuenta). **F-C4-03** (paso del CI trabado 6 h, ahora con límite de tiempo; abierto). Antes de Production
   también: contar las réplicas del chat en vivo y revisar su memoria (diseño C4 §16.5).
2. **T7-F17** delivery propio simplificado desde la aplicación del negocio, sin cuenta de repartidor independiente.
   - **Inmediatamente después: EXP-IOS-ATAJOS (operador, 2026-12-14).** Experimento para compartir comprobantes desde
     iPhone mediante Atajos de iOS (el compartir de C3-C usa Web Share Target, que sólo existe en Android). Esfuerzo
     inicial máximo: una hora; no bloquea Production ni el roadmap comercial; sin autorización de implementación.
3. **T7-F6** correcciones de notificaciones, incluido **F-C3-11** (avisos 403 de push).
4. Hallazgos **UI-01 a UI-05**, más **F-C3-18** (historial de la Terminal PyR en orden descendente por la fecha mostrada,
   en todos los filtros; registrado 2026-12-15).
   - **UX-F18-01 (operador, 2026-12-16):** en retiro por local la ubicación sigue siendo obligatoria, pero se agrega una
     leyenda que explique que se pide para verificar que el cliente está dentro de la zona de cobertura del negocio y
     que no se usará como dirección de entrega. Sin autorizar.
5. **T7-F8** normalización de buscadores.
6. **T7-F9** empleados multifunción.
7. **C15** pagos mixtos.
8. **T7-F11** fiados.
9. **T7-F12** consulta privada de cuentas corrientes.
10. **T7-F10** y **T7-F14**: unidad, pack y venta por peso.
11. **T7-F13** promociones y combos.
12. **T7-F15** tickets e impresión.
13. **T7-F16** alertas de reposición.
14. **T7-F7** seguimiento GPS avanzado.

**Priorización vigente (operador, 2026-12-09):** F5 y F18 completadas en Production. **T7-F19-B** quedó certificada en
TESTING OFF; siguen la implementación y certificación de F19-C y F19-D según autorización, los hallazgos UI-01–UI-05 y **T7-F8**. El roadmap continúa
con T7-F9 y las demás etapas, incluido **T7-F17** antes de **T7-F6** y **T7-F7**. GPS-01 sigue pendiente antes de
ENFORCE y la limpieza de negocios antiguos de TESTING queda diferida.

Orden provisional del operador (anterior): Nunito → T7-F5 → T7-F9 → T7-F11 → T7-F12 → T7-F10 → T7-F13 → T7-F8 → T7-F6 → T7-F7.

**Recomendación de prioridad comercial (para aprobación del operador):**

1. **Finalizar Nunito** (CI → revisión → TESTING → Production).
2. **Correcciones técnicas cortas antes de nuevas funciones**: S1 (adjuntos de PyR en disco no persistente: pérdida
   de datos en cada despliegue) y S2 (adjuntos del chat con varias sesiones). Bajo costo, riesgo real.
3. **T7-F5** (QR de mesas; ya era prioridad máxima tras Production).
4. **T7-F8 buscadores** — subir antes de lo propuesto: impacto diario en todas las pantallas, costo acotado y
   prerrequisito práctico de la selección manual de presentaciones y clientes.
5. **T7-F9 multifunción** (antes de que T7-F11 agregue permisos individuales).
6. **T7-F11 fiados** con **pagos mixtos (C15)** como primera subetapa, y **T7-F12** a continuación.
7. **T7-F10 unidad y pack**, diseñado junto con el modelo de unidades de **venta por peso (C1)**.
8. **T7-F13 promociones** (incluye aplicar promociones en Caja).
9. **Tickets y comprobantes (C2/C3)** y **alertas de reposición (C4)** — a priorizar por el operador; los comprobantes
   ganan valor con T7-F11.
10. **T7-F17 delivery propio simplificado** (después de las funcionalidades comerciales principales).
11. **T7-F6** notificaciones y **T7-F7** GPS.

Propuestas formalizadas como etapas y pendientes de priorización: **T7-F14** venta por peso, **T7-F15** tickets,
comprobantes e impresión, **T7-F16** alertas de reposición (equivalen a los puntos 7 y 9 de arriba).

Pendientes que requieren decisión del operador antes de planificarse: C11 (importación de existencias), C13/C14 (resto
de F10-D y F10-E), C21 (Mercado Pago), certificación del modo OBLIGATORIO/F4-C6 (C9, C16), S3 (ruleset y watch paths),
las certificaciones diferidas (§2.4) y las ideas futuras (C20–C25).
