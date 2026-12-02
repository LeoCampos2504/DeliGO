# T7-F18 — Cobertura geográfica comercial · informe de inspección y diseño (2026-12-02)

Autorización: operador, «T7-F18 — Inspección técnica y diseño de cobertura geográfica». Sólo inspección de código y
este informe: **no se modificó código, esquema, datos, infraestructura ni configuraciones; no hubo builds, suites, push,
despliegue ni acceso a datos de Production.** Base inspeccionada: `51a14e80` (= `main` = `testing-codex` = Production)
más los documentales locales de `codex/terminal-caja`. Las referencias `archivo:línea` son de esa versión.

Convención: **[APROBADO]** decisión ya tomada por el operador · **[PROPUESTA]** propuesta técnica de Claude ·
**[PENDIENTE]** decisión que corresponde al operador.

---

## 1. Resumen del sistema geográfico existente

DeliGO ya tiene **tres piezas geográficas probadas**, todas en TypeScript puro, sin PostGIS ni servicios pagos:

| Pieza | Dónde | Geometría | Uso actual |
|---|---|---|---|
| Zonas de delivery | `src/lib/delivery-coverage.ts` (`pointInPolygon`, `resolveDeliveryCoverage`) | **sólo polígonos** (`{lat,lng}[]`, ≥3 vértices, ray-casting), guardados como JSON en `Negocio.zonasDelivery` (String) | precio/disponibilidad de delivery por dirección de entrega |
| Geocerca de mesa | `src/lib/mesa-geofence.ts` (`haversineDistanceMeters`, `evaluateMesaGeofence`) | **radio** fijo de 200 m alrededor de la ubicación calibrada; precisión máxima 150 m | autoriza pedidos públicos de mesa (modo `enforce`) |
| Lectura de ubicación del dispositivo | `src/lib/client-geolocation.ts` (`getFreshClientLocation`) | una lectura `getCurrentPosition`, `enableHighAccuracy`, `maximumAge: 0`, 12 s; nunca persiste ni registra coordenadas | QR de mesa y lectura fresca antes de cada pedido de mesa |

No existen círculos/radios configurables por negocio, ni multipolígonos, ni índices geográficos: `Negocio.lat`/`lng`
son `Float?` sin índice (`prisma/schema.prisma`, modelo `Negocio`, sin `@@index` geográfico).

**Modos de delivery (importante para T7-F18):** `deliveryMode` `"simple"` (o vacío) = precio único **sin límite
geográfico**; `"expert"` + `zonaDeliveryActiva` + zonas = sólo dentro de los polígonos. Hoy un negocio en modo simple
acepta delivery a cualquier dirección del país, y nada limita el retiro por ubicación.

## 2. Archivos y autoridades relevantes

**Geometría y delivery**
- `src/lib/delivery-coverage.ts:63` `pointInPolygon` · `:80` `resolveDeliveryCoverage` · `:120` validación de rango
  (`isFiniteCoordinate`, `parseDiscoveryCoordinates`, `isValidCoordinatePair`).
- **Tres copias** de `pointInPolygon`: `delivery-coverage.ts:63`, `src/app/api/negocio/delivery-zonas/route.ts:6`,
  `src/app/api/pedidos/route.ts:600`.
- `src/app/api/negocio/delivery-zonas/route.ts` — GET público de un negocio (vista previa del checkout).
- `src/app/api/negocios/delivery-precios/route.ts` — POST por lote (≤50 ids), usa `resolveDeliveryCoverage`.
- `src/components/business/delivery-zones-section.tsx` — editor Leaflet de polígonos (clic por vértice, sin círculo).
- `src/app/api/negocio/config/route.ts:219` y `:417` — `zonasDelivery`, `deliveryMode`, precios y
  `zonaDeliveryActiva` se guardan **sin validación de servidor** (`JSON.stringify(body.zonasDelivery)`).

**Ubicación del negocio**
- `src/app/api/negocio/config/route.ts:315–345` — única vía que escribe `lat`/`lng`/`ubicacionCalibradaEn`
  (`calibrarUbicacion: true`; valida rango; auditoría `negocio.ubicacion_calibrada|recalibrada` sin coordenadas).
- `src/components/business/config-tab.tsx:256` + `location-picker-inline.tsx` — el dueño la fija con GPS **o** clic /
  arrastre en el mapa: es una ubicación **declarada** por el dueño, no verificada.
- Registro (`src/app/api/auth/register/route.ts`): no captura ubicación. `Negocio` no tiene localidad ni provincia.

**Descubrimiento (todas sin filtro geográfico)**
- `src/app/api/negocios/route.ts` — inicio, buscador (`nombre contains`), rubro y orden: trae **todos** los negocios
  aprobados con productos en promo y conteo de entregados, filtra deuda en JS, **sin paginación**.
- `src/app/api/negocios/promocionados/route.ts` — destacados.
- `src/app/api/cliente/promociones/route.ts` — panel de promociones de productos (`take: 100`).
- `src/app/api/cliente/favoritos/route.ts` — favoritos propios.
- `src/app/api/negocios/[slug]/route.ts` — enlace directo / QR (`/n/{slug}`); expone `lat`/`lng` del negocio.
- `src/lib/business-discovery-visibility.ts` + `src/hooks/use-solo-delivery-coverage.ts` — política **del cliente**
  (T20-DK2): oculta negocios «solo delivery» si la dirección de entrega elegida queda fuera de su zona.

**Creación de pedidos**
- `src/app/api/pedidos/route.ts` — única autoridad de pedidos de retiro y delivery (y de mesa pública/personal):
  `:917` aprobado/suspendido · `:1213` exige sesión de cliente para todo pedido que no sea de mesa ·
  `:1326–1349` límites `orderAccount`/`orderIp`/`orderBusiness` · `:1445–1500` geocerca de mesa **antes de cualquier
  escritura** · `:1552` retiro · `:1562–1606` zona de delivery evaluada con `pedidoInput.lat/lng` = **dirección de
  entrega** · `:1762` replay idempotente dentro de la transacción.
- `src/components/cart/cart-panel.tsx:407–458` — único llamador web de `POST /api/pedidos`; envía `lat/lng` de la
  dirección de entrega y, para mesa, `mesaGeolocation` fresca.
- `src/app/api/operativo/mozo/panel/[slug]/pedidos/route.ts` — pedidos de mesa del Mozo (sólo `mesa`).
- Caja (`/api/negocio/caja/ventas`, `/api/operativo/caja/[slug]/ventas`) — ventas presenciales, modelo propio; no son
  pedidos.

**Antifraude**
- `src/lib/rate-limit.ts:146` — límites **en memoria del proceso** (válido con 1 réplica).
- `src/lib/device-identity.ts` — cookie de dispositivo `deligo_device` administrada por el servidor.
- `src/lib/client-block-security.ts` — bloqueo por dispositivo **sólo para cuentas de cliente**
  (`findForeignDeviceBlockMatch(deviceId, clienteId)`). `ClienteBloqueado.ip` se registra (denuncias) pero **ningún
  flujo de pedidos lo consulta**.

**Pruebas existentes**: `src/lib/delivery-coverage.test.ts`, `business-discovery-visibility.test.ts`,
`discovery-solo-delivery-coverage.integration.test.ts`, `dark-kitchen-solo-delivery.integration.test.ts`,
`src/hooks/use-solo-delivery-coverage.test.ts`, `src/app/api/pedidos/route*.test.ts`. **Ninguna está en el workflow
obligatorio de CI** (sólo `mesa-geofence/route.slug.test.ts`). `evaluateMesaGeofence`/`haversineDistanceMeters` no tienen
prueba unitaria propia.

## 3. Componentes reutilizables

| Componente | Reutilización |
|---|---|
| `pointInPolygon`, validación de coordenadas, parseo de zonas (`delivery-coverage.ts`) | **directa**, previa **extracción compartida** a un módulo `src/lib/geo.ts` (y eliminar las dos copias internas, sin cambiar comportamiento) |
| `haversineDistanceMeters` (`mesa-geofence.ts`) | **directa**, movida al mismo `geo.ts` y re-exportada desde `mesa-geofence.ts` (sin tocar su política) |
| Patrón `evaluateMesaGeofence` (estados `inside/outside/inaccurate/invalid/missing/business_unconfigured`, entrada no confiable, precisión nunca sumada al radio, log sanitizado) | **plantilla** de la nueva autoridad; la función de mesa queda **exclusiva** de mesa (200 m fijos) |
| `getFreshClientLocation` | **directa** para la ubicación actual de pedidos de retiro/delivery |
| Patrón `mesaGeolocation` del carrito y del servidor | **directo**: mismo flujo para un campo nuevo de ubicación actual |
| `LocationPickerInline` / `LocationMapPicker` (Leaflet + OSM) | **directa** para la ubicación de exploración (selección manual) y para mostrar la cobertura |
| `delivery-zones-section.tsx` (editor de polígonos) | **exclusivo de delivery** en la primera entrega; sólo se extraería si el operador elige coberturas poligonales (§11, D1) |
| `resolveDeliveryCoverage`, precios, `deliveryMode`, `zonasDelivery` | **exclusivos de delivery**: no se tocan semánticamente |
| `business-discovery-visibility.ts` | se conserva; la cobertura comercial se aplica **antes**, en el servidor |
| Límites `orderIp`/`orderAccount`/`orderBusiness`, identidad de dispositivo | **directos**; se consumen igual que hoy para pedidos rechazados por cobertura |

No hace falta ninguna dependencia nueva (ni PostGIS, ni turf, ni geocodificación paga).

## 4. Arquitectura propuesta [PROPUESTA]

Tres conceptos **separados en código, en nombres de campos y en almacenamiento** [APROBADO]:

1. **Ubicación de exploración** — elegida por el cliente (GPS puntual o mapa); sólo filtra el descubrimiento; vive
   sólo en el dispositivo; **nunca** autoriza pedidos.
2. **Ubicación actual de autorización** — lectura fresca del dispositivo al confirmar el pedido; viaja en el body del
   pedido (`ubicacionActual: {lat,lng,accuracy}`), se evalúa en el servidor y **no se guarda**.
3. **Dirección de entrega** — la existente (`Direccion`/`deliveryAddress`, `Pedido.direccion/lat/lng`); sólo delivery
   y precio de delivery, como hoy.

Piezas:
- `src/lib/geo.ts` — primitivas compartidas (haversine, point-in-polygon, validación de coordenadas). Sin política.
- `src/lib/cobertura-comercial.ts` — **autoridad única** de cobertura: `resolveCoberturaNegocio(negocio, plataforma)`
  (centro + radio efectivo, o «sin configurar») y `evaluarUbicacionEnCobertura(cobertura, ubicacionNoConfiable)` →
  `inside | outside | inaccurate | invalid | missing | business_unconfigured`. Función pura y testeable, como la de mesa.
  La usan el descubrimiento (punto de exploración, sin precisión) y la autorización de pedidos (punto actual, con
  precisión).
- Descubrimiento filtrado **en el servidor** (§6).
- Compuerta en `POST /api/pedidos` para `retiro` y `domicilio` (§7), antes de cualquier escritura.
- Modo de plataforma `observe → enforce` (mismo patrón que la geocerca de mesa) para la activación gradual.

## 5. Modelo de datos propuesto [PROPUESTA]

Mínimo, aditivo, sin tocar migraciones históricas:

```
Negocio
  coberturaRadioMetros   Int?        // null = radio predeterminado de la plataforma
  coberturaActualizadaEn DateTime?   // auditoría/UX
  @@index([lat])                     // prefiltro por caja (bounding box) del descubrimiento
ConfigPlataforma
  coberturaRadioDefaultMetros Int    // valores: decisión del operador (§11, D2)
  coberturaRadioMaxMetros     Int
  coberturaRadioMinMetros     Int
  coberturaModo               String @default("OFF")   // OFF | OBSERVE | ENFORCE
```

- **Centro de la cobertura = `lat`/`lng` con `ubicacionCalibradaEn` no nulo** (la misma calibración de P0-B). Sin
  calibración → `business_unconfigured`. No se crea un segundo centro.
- La forma «radio» reutiliza la haversine certificada. Si el operador elige polígonos (D1), se agregaría
  `coberturaPoligono String?` en el **mismo formato** de vértices que `zonasDelivery`, validado en el servidor.
- Migración: sólo columnas nulas/con default + un índice → sin reescritura de filas, sin backfill obligatorio, ningún
  negocio cambia de comportamiento mientras `coberturaModo = OFF`.
- Auditoría: `negocio.cobertura_actualizada` en `AuditLog` (sin coordenadas, como la calibración).

## 6. Estrategia de descubrimiento [PROPUESTA]

- **Ubicación de exploración**: por defecto, una lectura puntual del GPS si el usuario la concede; si no, selección
  manual en el mapa (componente existente); se recuerda **sólo en el dispositivo** (localStorage). Se puede cambiar en
  cualquier momento [APROBADO]. Sin ubicación → se pide elegir una; el catálogo y los enlaces directos siguen accesibles
  [APROBADO].
- **Envío al servidor**: coordenadas redondeadas (3 decimales ≈ 110 m) en el **body de un POST** (no en la URL, mismo
  criterio que T20-DK2A), `Cache-Control: no-store`, sin registrar coordenadas.
- **Consulta**: prefiltro SQL por caja `lat BETWEEN … AND lng BETWEEN …` calculada con el **radio máximo** de la
  plataforma (índice en `lat`) → negocios aprobados, no suspendidos, calibrados → filtro exacto con
  `evaluarUbicacionEnCobertura` en el servidor → orden y **paginación** (cursor/limit) en el servidor. Nunca se descarga
  el país al navegador.
- **Superficies alcanzadas** (todas por la misma autoridad): `GET /api/negocios` (inicio, rubro, orden, buscador),
  `/api/negocios/promocionados`, `/api/cliente/promociones`. **Sin filtro**: `/api/negocios/[slug]` (enlace directo/QR,
  [APROBADO]) y favoritos (decisión D7).
- **Escala**: con cientos/pocos miles de negocios la caja + índice B-tree es suficiente; si se llegara a decenas de
  miles se evalúa una celda geográfica precomputada (columna indexada) antes que PostGIS. No hace falta ahora.
- **Coordinación con T7-F8** (buscadores): el filtro geográfico vive en la autoridad compartida; T7-F8 sólo cambia el
  criterio de texto (hoy `contains`, sensible a mayúsculas). Implementaciones separables.

## 7. Autoridad de validación geográfica de pedidos [PROPUESTA]

Compuerta en `POST /api/pedidos` para `metodoEntrega` `retiro` y `domicilio`, **inmediatamente después** de los gates
`ofreceRetiro`/`ofreceDelivery` y **antes** de stock, reservas, transacción, pedido, caja, notificaciones y
actualización del cliente — el mismo punto lógico que la geocerca de mesa. Un pedido rechazado no crea pedido, reservas,
movimientos, cargos ni consume la clave de idempotencia; sí consume `orderIp`/`orderAccount` como cualquier intento.

| Caso | Resultado propuesto |
|---|---|
| Permiso denegado / GPS apagado / sin soporte / timeout | el cliente no envía el pedido; el servidor sin `ubicacionActual` → 403 `missing` (carrito intacto, mensaje claro) |
| Coordenadas no numéricas o fuera de rango, `accuracy ≤ 0` | 403 `invalid` |
| Precisión peor que el umbral (D4) | 403 `inaccurate` («activá la ubicación precisa») |
| Fuera de cobertura | 403 `outside` («este negocio no toma pedidos desde tu ubicación actual») |
| Negocio sin calibrar | según D5 (transición) |
| Cobertura cambiada entre la comprobación previa y el pedido | **no hay estado intermedio**: se evalúa siempre contra la configuración vigente al crear el pedido |
| Replay idempotente exacto de un pedido ya creado | se devuelve el pedido existente sin reevaluar cobertura (ya fue autorizado; mismo criterio que stock) |

- **Sin credencial persistente**: la ubicación se lee fresca (`maximumAge: 0`) en cada confirmación y se evalúa en esa
  misma request; no hay «vigencia» que robar ni cookie nueva. Un endpoint opcional de **comprobación previa** (sólo
  lectura, sin cookie, con límite propio) puede avisar en el carrito antes de confirmar; nunca reemplaza la compuerta.
- **Antigüedad**: el navegador no da una prueba de frescura confiable; se fuerza `maximumAge: 0` del lado del cliente
  y se acepta que es una garantía de **mejor esfuerzo**.
- **Límites reales de confianza**: la geolocalización web es declarada por el dispositivo; se puede falsificar
  (emuladores, extensiones, GPS simulado, scripts). La compuerta **eleva el costo** del pedido remoto malintencionado y
  frena el error honesto; **no prueba** la ubicación física. Se complementa con los límites por IP/cuenta/negocio, la
  identidad de dispositivo y los bloqueos existentes, y con la cancelación/denuncia del negocio.
- **Privacidad**: nunca se guardan coordenadas del cliente para autorizar; el log sólo registra estado, distancia y
  precisión redondeadas e id corto del negocio (como `logMesaGeofenceObservation`).
- **Clientes registrados e invitados** usan la misma función (D-invitados: §14).

## 8. Compatibilidad

- **Delivery**: zonas, precios y modos intactos [APROBADO]. Un pedido delivery exige **ambas** condiciones:
  ubicación actual dentro de la cobertura **y** dirección de entrega dentro de la zona de delivery (si el negocio usa
  zonas). Caso modo «simple» (sin zonas): ver D6.
- **Retiro**: exige ubicación actual dentro de la cobertura [APROBADO].
- **Mesa**: sin cambios; sigue su geocerca de 200 m y su credencial de ocupación [APROBADO]. La cobertura comercial no
  se aplica a `metodoEntrega: "mesa"`.
- **Operaciones internas**: Mozo (sólo mesa), Terminal/Salón (mesa) y Caja (ventas presenciales, otro modelo) no pasan
  por la compuerta. Si en el futuro el personal cargara pedidos de retiro/delivery por teléfono, esa ruta necesitaría
  una decisión explícita (hoy no existe).
- **Enlaces directos y QR**: accesibles desde cualquier lugar para ver el catálogo [APROBADO]; el pedido sigue sujeto a
  la compuerta.
- **Caja, stock (R3A), idempotencia, permisos y auditoría**: sin cambios; la compuerta va antes de todos ellos.

## 9. Negocios existentes y nuevos

- **Datos actuales**: el único centro confiable es `lat`/`lng` con `ubicacionCalibradaEn`. Puede haber negocios con
  coordenadas sin calibrar (comentario P0-B en el esquema) y negocios sin coordenadas. La cantidad real de cada grupo en
  Production **no se consultó** (sin autorización): se propone un verificador agregado de solo lectura del operador
  (aprobados / calibrados / con coordenadas sin calibrar / sin coordenadas), sólo cantidades.
- **Cobertura inicial automática**: todo negocio **calibrado** obtiene el radio predeterminado sin intervención
  (`coberturaRadioMetros = null`). No se infiere cobertura de coordenadas sin calibrar ni de zonas de delivery.
- **Sin calibración**: durante `OBSERVE` todo sigue igual y se registra; antes de `ENFORCE`, aviso al dueño («Confirmá
  la ubicación del local») con plazo (D5). Nunca se ocultan negocios existentes sin aviso [requisito del operador].
- **Recalibración**: mueve la cobertura con ella; queda auditada; el radio personalizado se conserva dentro de los
  límites vigentes. Riesgo: la ubicación es declarada por el dueño (puede «mudar» su cobertura); se mitiga con
  auditoría y supervisión del SuperAdmin (D8).
- **Negocios nuevos**: sin cobertura hasta calibrar; el asistente/configuración debería llevar a «Confirmar ubicación»
  antes de aparecer en el descubrimiento.
- **Controles de migración y certificación**: migración aditiva probada en CI sobre PostgreSQL efímero; respaldo de
  TESTING previo; ensayo aislado + respaldo de Production (cambio de esquema); verificador agregado antes de pasar a
  `ENFORCE`.

## 10. Riesgos

- **Seguridad**: falsificación de ubicación (mitigada, no eliminada); omisión de una superficie de descubrimiento o
  de un punto de entrada de pedidos (mitigado con autoridad única + prueba de contrato que inventaríe las rutas);
  dueño que declara otra ubicación (auditoría). Zonas de delivery guardadas sin validación de servidor (F-T7-20).
- **Divergencia ya existente** entre la vista previa del checkout y la autoridad de delivery (F-T7-19): debe
  corregirse o al menos no reproducirse en la cobertura.
- **Privacidad**: no persistir la ubicación actual; exploración sólo en el dispositivo; nada en URLs ni logs. Ya hoy el
  selector de direcciones hace geocodificación inversa desde el navegador a Nominatim (OSM) — conocido, no cambia.
- **Rendimiento**: hoy `/api/negocios` trae todo sin paginar; la cobertura lo **reduce** (caja + paginación). Los
  límites en memoria siguen válidos con una sola réplica.
- **Operación**: el uso masivo de teselas públicas de OpenStreetMap tiene política de uso propia; a escala nacional
  conviene revisarlo (fuera de alcance; sin costo hoy).
- **Negocio**: clientes con GPS impreciso (interiores) no podrán pedir; se informa con claridad y se calibra el umbral
  en `OBSERVE` con datos reales antes de bloquear.

## 11. Decisiones pendientes del operador [PENDIENTE]

| # | Decisión | Alternativas | Recomendación |
|---|---|---|---|
| D1 | Forma de la cobertura | (a) radio desde la ubicación calibrada; (b) polígono con el editor de zonas; (c) radio ahora y polígono opcional después | **(c)**: radio en la primera entrega (automático, simple, reutiliza la haversine); polígono sólo si aparece un caso real |
| D2 | Radio predeterminado / mínimo / máximo | valores únicos nacionales; por rubro; definidos por SuperAdmin | valores de plataforma editables por el **SuperAdmin**, medidos en `OBSERVE` antes de fijarlos (no se fija 10 km) |
| D3 | Quién personaliza el radio | sólo SuperAdmin; dueño dentro de mín./máx.; nadie | **dueño dentro de mín./máx.**, auditado; SuperAdmin cambia límites |
| D4 | Umbral de precisión del GPS | 150 m (como mesa); más laxo (p. ej. 500 m–1 km, porque la cobertura mide km) | más laxo que mesa, fijado tras `OBSERVE` |
| D5 | Negocios sin calibrar al activar `ENFORCE` | (a) siguen pidiendo hasta un plazo; (b) quedan visibles sólo por enlace directo y sin pedidos; (c) ocultos | **(a)** con aviso y plazo; luego (b) |
| D6 | Delivery en modo «simple» (sin zonas) | (a) sólo exige la ubicación actual en cobertura; (b) además exige dirección de entrega dentro de la cobertura | **(b)**: hoy no hay ningún límite geográfico para esa dirección |
| D7 | Favoritos fuera de la ubicación de exploración | mostrarlos con aviso; ocultarlos | **mostrarlos** con aviso «fuera de tu zona» (son del cliente) |
| D8 | Supervisión de recalibraciones | sólo auditoría; alerta al SuperAdmin si el centro se mueve > X km | auditoría + alerta |
| D9 | Activación | directa a `ENFORCE`; `OBSERVE` primero | **`OBSERVE` primero** (algunos días con registros), luego `ENFORCE` |
| D10 | Búsqueda por localidad (texto) | sólo mapa/GPS; buscador con servicio externo (Nominatim/Georef); lista estática | **sólo mapa/GPS** en T7-F18; buscador de localidades como mejora posterior |

## 12. Plan de implementación mínimo y ordenado [PROPUESTA]

Entregas pequeñas, publicables por separado (regla 9 de la metodología):

1. **T7-F18-A — Base geográfica compartida (sin cambio de comportamiento)**: `src/lib/geo.ts`; las tres copias de
   `pointInPolygon` y la haversine pasan a usarlo; pruebas existentes de delivery/descubrimiento/geocerca **agregadas al
   CI obligatorio**; prueba unitaria de la haversine/`evaluateMesaGeofence`. (Corregir F-T7-19/F-T7-20 aquí sólo si el
   operador lo autoriza: cambian comportamiento.)
2. **T7-F18-B — Esquema + autoridad + modo `OBSERVE`**: migración aditiva; `cobertura-comercial.ts`; el carrito envía
   `ubicacionActual` en retiro/delivery; el servidor **evalúa y registra** sin bloquear; verificador agregado del
   operador.
3. **T7-F18-C — Descubrimiento**: ubicación de exploración, filtro de servidor con paginación en las tres superficies,
   estados vacíos; configuración del radio (dueño/SuperAdmin) y círculo en el mapa.
4. **T7-F18-D — `ENFORCE`**: activación tras revisar los registros de `OBSERVE` y resolver los negocios sin calibrar.

## 13. Pruebas automatizadas y certificación funcional

**Automatizadas (nuevas, sólo de lo tocado)**: unitarias de `geo.ts` y `cobertura-comercial.ts` (bordes del radio,
coordenadas inválidas, precisión, negocio sin calibrar, antimeridiano/hemisferio sur); ruta de pedidos: retiro/delivery
dentro/fuera/sin ubicación/inexacta, **sin pedido, reservas ni movimientos** al rechazar, replay idempotente, mesa sin
cambios; descubrimiento: filtro del servidor, paginación, enlace directo sin filtro; contrato estático que inventaríe
todas las rutas de descubrimiento y de creación de pedidos. Todas en el workflow obligatorio.

**Certificación manual focalizada (TESTING, datos ficticios)**: negocio calibrado con radio pequeño; cliente con
ubicación de exploración dentro/fuera; enlace directo desde fuera (ve catálogo, no puede pedir); retiro y delivery desde
dentro (201) y desde fuera (403, sin pedido); permiso denegado; negocio sin calibrar en `OBSERVE`/`ENFORCE`; mesa
intacta; Caja intacta. Evidencia: HTTP, logs sanitizados y verificador de solo lectura (sin pedidos/reservas/movimientos
creados por los rechazos).

## 14. Pedidos sin cuenta (invitados) — estado real y propuesta

**Estado real**: no existe checkout sin cuenta para retiro/delivery — `src/app/api/pedidos/route.ts:1213` responde
«Debés iniciar sesión para hacer un pedido». Sólo los pedidos de mesa funcionan sin cuenta (QR + geocerca + credencial
de ocupación), y no tienen chat (`src/app/api/chat/mensajes/[pedidoId]/route.ts:83`). `Pedido.clienteId` ya es
opcional y `clienteNombre` obligatorio. No hay seguimiento de pedido para invitados. Los límites `orderIp` y
`orderBusiness` ya aplican sin cuenta; el bloqueo por dispositivo **sólo** existe para cuentas (`client-block-security.ts`)
y el bloqueo por IP se registra pero no se aplica a pedidos.

**Ya está en el roadmap**: **CLIENTE-1 «Checkout sin cuenta obligatoria» — PLANNED_NOT_STARTED** (`ROADMAP.md`,
«FUTURE BACKLOG — Plataforma de clientes», decisiones del operador del 2026-11-04; `T7_ROADMAP_CONSOLIDADO.md` §2.1
fila C23). No hay implementación parcial.

**Propuesta**: no crear una tarea duplicada; incorporar CLIENTE-1 a la serie T7 como **T7-F19 «Pedidos como invitado»
(= CLIENTE-1)**, **después de T7-F18**, sumando los requisitos nuevos del operador (iniciar sesión o continuar como
invitado; ubicación actual explicada y **no movible a mano**; misma compuerta de cobertura; restaurantes y comercios;
misma autoridad de pedidos; seguimiento, chat, preparación y entrega actuales; reutilizar los bloqueos por IP y
dispositivo) y conservando sus preguntas abiertas (seguimiento seguro del invitado, verificación de contacto,
retención de datos, pagos/Mercado Pago, reseñas).

**Dependencias**: T7-F19 depende de T7-F18-B (autoridad de cobertura en la ruta de pedidos). Además necesita, como
trabajo propio: (1) un mecanismo de seguimiento/chat para pedidos sin cliente (hoy el chat excluye pedidos sin cuenta);
(2) extender el bloqueo por dispositivo a pedidos sin cuenta y decidir si se aplica el bloqueo por IP registrado (hoy
nunca se consulta); (3) reemplazo del límite por cuenta. Ningún impedimento técnico la bloquea más allá de eso.

---

## Hallazgos laterales registrados (sin corregir)

- **F-T7-19** — divergencia entre la vista previa de delivery del checkout (`/api/negocio/delivery-zonas`) y la
  autoridad (`POST /api/pedidos`) + tres copias de `pointInPolygon`.
- **F-T7-20** — `zonasDelivery`/`deliveryMode`/precios de delivery se guardan sin validación de servidor.
- **F-T7-21** — las pruebas existentes de delivery, descubrimiento y geocerca no están en el CI obligatorio;
  `evaluateMesaGeofence` sin prueba unitaria.

Detalle en `FINDINGS.md`.
