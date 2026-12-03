# T7-F18 — Cobertura geográfica comercial · informe de inspección y diseño (2026-12-02, consolidado)

Autorizaciones del operador:
1. «T7-F18 — Inspección técnica y diseño de cobertura geográfica» → versión inicial de este informe.
2. «T7-F18 — Consolidación del diseño y decisiones comerciales» (revisión del operador y ChatGPT) → esta versión
   consolidada, que **reemplaza** a la anterior (la anterior queda en el historial de Git, commit `f1ed842a`).
3. «T7-F18-A — Autorización de implementación de la base geográfica» → aprobación de D2–D13 (§11), evidencia agregada
   de Production (§9) e implementación local del ciclo 1 (§0, «Estado de la implementación»).

En ambas: sólo inspección de código, diseño y un mecanismo de consulta agregada de solo lectura para que lo ejecute el
operador. **No se modificó código de la aplicación, esquema, datos, infraestructura ni configuraciones; no hubo
migraciones, builds, suites, push, despliegue ni acceso a datos de Production. No se autoriza todavía implementar.**
Base inspeccionada: `51a14e80` (= `main` = `testing-codex` = Production). Referencias `archivo:línea` de esa versión.

Convención: **[APROBADO]** decisión tomada por el operador · **[PROPUESTA]** propuesta técnica de Claude pendiente de
aprobación definitiva · **[PENDIENTE]** decisión que todavía corresponde al operador. Ningún valor numérico de este
informe es una constante definitiva: todos se diseñan como configuración.

---

## 0. Estado de las decisiones (resumen)

**Aprobadas por el operador** (2026-12-02, dos rondas):
- A1. Reutilizar el sistema geográfico existente y certificado; sin motor geográfico nuevo, sin PostGIS, sin servicios
  pagos ni infraestructura adicional.
- A2. **Misma geometría de polígonos que las zonas de delivery** para la cobertura comercial, y **reutilizar el editor
  geográfico existente**.
- A3. El **dueño** configura y modifica la cobertura comercial de su negocio.
- A4. **Cobertura inicial generada automáticamente** para los negocios existentes con ubicación confirmada;
  personalizable después.
- A5. Explorar libremente cualquier localidad; la ubicación de exploración se cambia a mano y **nunca autoriza
  pedidos**.
- A6. Verificar automáticamente la ubicación actual **al ingresar, cuando exista permiso**, y obtener **una lectura nueva
  al confirmar** cada pedido.
- A7. Bloquear los pedidos públicos de **retiro y delivery** fuera de cobertura, para restaurantes y comercios, sin
  excepciones por cuenta, historial ni antigüedad; validación en el servidor; prioridad a la protección de los
  negocios.
- A8. Catálogos y enlaces directos visibles aunque se rechace el permiso de ubicación.
- A9. Zonas y precios de delivery independientes; **geocerca de mesa independiente**.
- A10. Tres conceptos separados: ubicación de exploración, ubicación actual de autorización, dirección de entrega.
- A11. CLIENTE-1 se formaliza como **T7-F19**, después de T7-F18, sin duplicar tareas; los pedidos de invitados reciben
  **exactamente el mismo tratamiento comercial** que los de clientes registrados.

**Propuestas en evaluación técnica (no son constantes definitivas)** — §5, §7 y §8: polígono automático equivalente a
un radio de 10 km; máximo de 20 km desde el negocio a cualquier vértice; error máximo de GPS de 200 m con tratamiento del
borde; reglas de delivery simple y por zonas; resolución focalizada de F-T7-19/20/21 en la base geográfica; integración
de los bloqueos por IP y dispositivo.

**Aprobadas por el operador en la tercera ronda (2026-12-02)**: D2 y D4–D13 según la recomendación de §11, con una
modificación: **D10 incluye la búsqueda por nombre de localidad** además de mapa y GPS. **Sin definir (no inventar
valores)**: el plazo exacto de adaptación (D5), los umbrales de las alertas y los límites de cambios de ubicación (D8).
Los 10 km / 20 km / 32 vértices / 200 m se implementarán como configuración de plataforma, no como constantes.

**Evidencia de Production (consulta agregada ejecutada por el operador, `cobertura-agregados-t7-f18-20261203T014535Z.json`)**:
13 negocios (13 aprobados, 12 activos); confirmada válida 1/1/1; válida sin confirmar 8/8/8; sin coordenadas 4/4/3;
inválida o inconsistente 0/0/0. **Once de los doce activos no tienen ubicación confirmada**: la transición gradual
(D5, D9) es indispensable y no se activan bloqueos geográficos en Production de forma prematura.

**Estado de la implementación** — ciclo 1 **T7-F18-A** implementado localmente en `codex/t7-f18-a-base-geografica`
(commit `567fca71`, sin push; pendiente revisión de ChatGPT, CI, TESTING y certificación): `src/lib/geo.ts` única
geometría (punto en polígono con borde semiabierto fijado por prueba, haversine, validación de polígonos);
`resolveDeliveryQuote` única autoridad de delivery para pedidos, vista previa y home sin cambiar el precio cobrado
(F-T7-19); validación de zonas/modo/precios antes de escribir con compatibilidad para lo ya guardado y sin límites de
distancia en zonas de delivery (F-T7-20); pruebas geográficas en el CI obligatorio (F-T7-21). F-T7-22 sigue sin
verificar. Sin esquema, sin migraciones y sin bloqueo comercial. T7-F18-B/C/D: no implementados.

**Continuación (2026-12-03)**: T7-F18-A publicada en Production (`4361ac67`). El diseño técnico integrado de
T7-F18-B/C/D está en `T7_F18_BCD_DISENO_TECNICO.md` (complementa este documento; no reabre D2–D13).

## 1. Resumen del sistema geográfico existente

DeliGO ya tiene **tres piezas geográficas probadas**, todas en TypeScript puro:

| Pieza | Dónde | Geometría | Uso actual |
|---|---|---|---|
| Zonas de delivery | `src/lib/delivery-coverage.ts` (`pointInPolygon`, `resolveDeliveryCoverage`) | **polígonos** `{lat,lng}[]` (≥3 vértices, ray-casting en el plano lat/lng), JSON en `Negocio.zonasDelivery` (String) | precio/disponibilidad de delivery según la dirección de entrega |
| Geocerca de mesa | `src/lib/mesa-geofence.ts` (`haversineDistanceMeters`, `evaluateMesaGeofence`) | **radio** fijo de 200 m alrededor de la ubicación calibrada; precisión máxima 150 m | autoriza pedidos públicos de mesa (modo `enforce`) |
| Lectura de ubicación del dispositivo | `src/lib/client-geolocation.ts` (`getFreshClientLocation`) | una lectura `getCurrentPosition`, `enableHighAccuracy`, `maximumAge: 0`, 12 s; nunca persiste ni registra coordenadas | QR de mesa y lectura fresca antes de cada pedido de mesa |

No hay índices geográficos: `Negocio.lat`/`lng` son `Float?` sin índice. **Modos de delivery:** `deliveryMode`
`"simple"` (o vacío) = precio único **sin límite geográfico**; `"expert"` + `zonaDeliveryActiva` = sólo dentro de los
polígonos (si no hay zonas, el servidor acepta al precio predeterminado). Todo pedido delivery ya exige dirección y
coordenadas de destino (`src/app/api/pedidos/route.ts:1570`, 400 si faltan). Hoy nada limita el retiro por ubicación.

## 2. Archivos y autoridades relevantes

**Geometría y delivery**
- `src/lib/delivery-coverage.ts:63` `pointInPolygon` · `:80` `resolveDeliveryCoverage` · `:120` `isFiniteCoordinate`
  (y `parseDiscoveryCoordinates`, `isValidCoordinatePair`).
- **Tres copias** de `pointInPolygon` — `delivery-coverage.ts:63`, `src/app/api/negocio/delivery-zonas/route.ts:6`,
  `src/app/api/pedidos/route.ts:600` — **algorítmicamente idénticas** (verificado en esta revisión): unificarlas no cambia
  ningún resultado.
- `src/app/api/negocio/delivery-zonas/route.ts` — GET público (vista previa del checkout); reglas distintas de la
  autoridad (F-T7-19).
- `src/app/api/negocios/delivery-precios/route.ts` — POST por lote (≤50 ids), usa `resolveDeliveryCoverage`.
- `src/components/business/delivery-zones-section.tsx` (808 líneas) — editor Leaflet: **sólo agrega vértices con clic**,
  «Cerrar zona» y «Limpiar» (borra la zona entera); **no** permite arrastrar ni borrar un vértice, no limita la cantidad
  de vértices y no detecta polígonos que se cruzan.
- `src/app/api/negocio/config/route.ts:219` y `:417` — zonas, modo, precios y `zonaDeliveryActiva` se guardan **sin
  validación de servidor** (F-T7-20).

**Ubicación del negocio**
- `src/app/api/negocio/config/route.ts:315–345` — única vía que escribe `lat`/`lng`/`ubicacionCalibradaEn`
  (`calibrarUbicacion: true`; valida rango; auditoría `negocio.ubicacion_calibrada|recalibrada` sin coordenadas).
- `config-tab.tsx:256` + `location-picker-inline.tsx` — el dueño la fija con GPS **o** clic/arrastre en el mapa: es
  **declarada**, no verificada. El registro no captura ubicación; `Negocio` no tiene localidad ni provincia.

**Descubrimiento (todas sin filtro geográfico)**: `src/app/api/negocios/route.ts` (inicio, buscador, rubro, orden; trae
todos los aprobados, sin paginación) · `negocios/promocionados` · `cliente/promociones` (`take: 100`) ·
`cliente/favoritos` · `negocios/[slug]` (enlace directo/QR) · `business-discovery-visibility.ts` +
`use-solo-delivery-coverage.ts` (política del cliente para «solo delivery», T20-DK2).

**Creación de pedidos** — `src/app/api/pedidos/route.ts`, única autoridad de retiro, delivery y mesa:
`:917` aprobado/suspendido · `:1126` identidad de dispositivo · `:1149–1195` bloqueo de cuenta y evasión por dispositivo
· `:1213` exige sesión de cliente salvo mesa · `:1326–1349` límites `orderAccount`/`orderIp`/`orderBusiness` ·
`:1445–1500` geocerca de mesa antes de cualquier escritura · `:1552` retiro · `:1562–1606` delivery (zona evaluada con la
**dirección de entrega**) · `:1762` replay idempotente. Único llamador web: `cart-panel.tsx:407–458`. Mozo
(`operativo/mozo/.../pedidos`) sólo mesa; Caja usa otro modelo (ventas, no pedidos).

**Antifraude**: §10 (funcionamiento real). **Pruebas**: F-T7-21 (fuera del CI obligatorio).

## 3. Componentes reutilizables

| Componente | Reutilización |
|---|---|
| `pointInPolygon`, `isFiniteCoordinate`, parseo de zonas | **directa**, extraídos a `src/lib/geo.ts`; las tres copias pasan a usarlo (sin cambio de resultados) |
| `haversineDistanceMeters` | **directa** desde `geo.ts`, re-exportada por `mesa-geofence.ts` (política de mesa intacta) |
| Patrón `evaluateMesaGeofence` (estados, entrada no confiable, precisión nunca sumada, log sanitizado) | **plantilla** de la autoridad de cobertura |
| `getFreshClientLocation` + patrón `mesaGeolocation` | **directos** para la ubicación actual de retiro/delivery |
| Editor `delivery-zones-section.tsx` | **reutilizado** para la cobertura [APROBADO A2]: se extrae el lienzo del mapa a un componente compartido; propuesta de dos mejoras pequeñas que sirven a ambos usos (arrastrar vértice, borrar el último vértice) — §5 y D11 |
| `LocationPickerInline` / `LocationMapPicker` | **directos** para la ubicación de exploración |
| `resolveDeliveryCoverage`, precios, modos | exclusivos de delivery; semántica del servidor intacta |
| Límites de pedidos, identidad de dispositivo, bloqueos | **directos**; §10 |

Sin dependencias nuevas (ni PostGIS, ni turf, ni geocodificación paga).

## 4. Arquitectura propuesta [PROPUESTA]

Tres conceptos **separados en código, nombres y almacenamiento** [APROBADO A10]:
1. **Ubicación de exploración** — GPS puntual o mapa; sólo filtra el descubrimiento; vive en el dispositivo; nunca
   autoriza.
2. **Ubicación actual de autorización** — lectura fresca al confirmar; viaja en el body (`ubicacionActual:
   {lat,lng,accuracy}`), se evalúa en el servidor y **no se guarda**.
3. **Dirección de entrega** — la existente; sólo delivery.

Piezas:
- `src/lib/geo.ts` — primitivas sin política: haversine, point-in-polygon, distancia de un punto al borde de un polígono
  (proyección local equirectangular; error despreciable a escala de decenas de km), validación de polígono, generación
  del polígono inicial.
- `src/lib/cobertura-comercial.ts` — **autoridad única**: `resolverCoberturaNegocio(negocio, plataforma)` → polígono
  efectivo o `business_unconfigured`; `evaluarUbicacionEnCobertura(cobertura, ubicacion)` →
  `inside | outside | border_uncertain | inaccurate | invalid | missing | business_unconfigured` (+ distancia al borde y
  precisión redondeadas para el log). La usan descubrimiento (punto sin precisión) y pedidos (punto con precisión).
- Descubrimiento filtrado en el servidor (§6) y compuerta en `POST /api/pedidos` (§7).
- Modo de plataforma `OFF → OBSERVE → ENFORCE` (configuración, no despliegue) — §12.

**Verificación al ingresar [APROBADO A6]**: si el permiso ya está concedido (Permissions API; en navegadores sin ella,
sólo tras una acción del usuario), la app toma una lectura al abrir para proponer la ubicación de exploración y avisar
de antemano si el carrito quedará fuera de cobertura. Esa lectura es **orientativa**: no autoriza. La autorización es
siempre la lectura nueva al confirmar.

## 5. Modelo de datos y geometría de la cobertura [PROPUESTA]

```
Negocio
  coberturaPoligono      String?    // mismo formato de vértices que zonasDelivery ([{lat,lng}...]); null = cobertura inicial automática
  coberturaActualizadaEn DateTime?
  @@index([lat])                    // prefiltro por caja del descubrimiento
ConfigPlataforma
  coberturaRadioInicialMetros  Int     // propuesta 10000 (D2)
  coberturaDistanciaMaxMetros  Int     // propuesta 20000 (D2)
  coberturaVerticesIniciales   Int     // propuesta 32 (D11)
  coberturaPrecisionMaxMetros  Int     // propuesta 200 (D4)
  coberturaModo                String @default("OFF")   // OFF | OBSERVE | ENFORCE (CHECK en SQL)
```

Migración sólo aditiva (columnas nulas / con default + índice): sin reescritura de filas, sin backfill obligatorio y
ningún comportamiento cambia con `coberturaModo = OFF`. Centro = `lat`/`lng` con `ubicacionCalibradaEn` no nulo (la
calibración P0-B); sin calibrar → `business_unconfigured`. Auditoría `negocio.cobertura_actualizada` sin coordenadas.

**Polígono inicial equivalente a un radio [evaluación técnica de la propuesta de 10 km]**
- Se generan N vértices sobre el círculo geodésico de radio r alrededor del centro (fórmula de punto de destino sobre
  la esfera, determinista, vértices redondeados a 6 decimales ≈ 0,1 m).
- Vértices **sobre** el círculo (polígono inscripto): la cobertura nunca excede r (prioridad a proteger al negocio). La
  pérdida máxima hacia adentro, en el punto medio de cada lado, es r·(1 − cos(π/N)). Para r = 10 km:

  | N | 16 | 24 | **32** | 48 | 64 |
  |---|---|---|---|---|---|
  | pérdida máx. | 192 m | 86 m | **48 m** | 21 m | 12 m |

  **Propuesta: N = 32** (pérdida < 50 m, por debajo del margen del GPS; editable a mano). Con más vértices la edición
  en el editor actual se vuelve impráctica.
- **Cobertura inicial implícita [PROPUESTA, D12]**: con `coberturaPoligono = null`, la autoridad calcula el polígono
  inicial al vuelo desde la ubicación confirmada y los parámetros de plataforma. Cumple A4 para todos los negocios
  confirmados **sin escribir filas en Production**, sigue automáticamente a una recalibración y a un cambio del radio de
  plataforma. Se persiste sólo cuando el dueño lo personaliza (el editor parte del polígono implícito). Alternativa:
  backfill que escriba el polígono de cada negocio (más pesado, requiere respaldo y verificación de datos).

**Límite de 20 km a cualquier vértice [evaluación técnica]**: suficiente y exacto. La distancia al centro es una
función convexa y todo polígono está contenido en la envolvente convexa de sus vértices, así que **el punto más lejano
de cualquier polígono es siempre un vértice**: comprobar los vértices con haversine garantiza que ningún punto cubierto
supere el límite. Validación en el servidor al guardar (la misma que corrige F-T7-20), además de: 3 ≤ vértices ≤ límite
(propuesta 100), coordenadas finitas y en rango, **polígono simple** (sin lados que se crucen; O(n²), trivial para
n ≤ 100) y, propuesto (D13), **que la ubicación del negocio quede dentro**. La geometría en el plano lat/lng (como hoy)
es adecuada a esta escala; el antimeridiano no aplica a Argentina.

**Editor [APROBADO A2 + PROPUESTA D11]**: se reutiliza el lienzo de `delivery-zones-section.tsx` en modo «una sola
zona, sin precio», mostrando el polígono implícito y un aviso cuando un vértice supera el máximo. Para que editar un
polígono de 32 vértices sea razonable se propone agregar al editor compartido **arrastrar vértice** y **borrar último
vértice** (hoy sólo «Limpiar» todo); ambas mejoras también benefician las zonas de delivery sin cambiar su semántica.
Acción «Restablecer cobertura inicial» (vuelve a `null`).

## 6. Estrategia de descubrimiento [PROPUESTA]

- **Ubicación de exploración**: la lectura de ingreso (A6) o selección manual en el mapa; se recuerda sólo en el
  dispositivo (localStorage); se cambia en cualquier momento [A5]. Sin ubicación → se pide elegir; catálogos y enlaces
  directos siguen accesibles [A8].
- **Envío**: coordenadas redondeadas a 3 decimales (≈ 110 m) en el **body de un POST**, `no-store`, sin registrar
  coordenadas (criterio T20-DK2A).
- **Consulta**: prefiltro SQL por caja calculada con `coberturaDistanciaMaxMetros` (ningún negocio puede cubrir más
  lejos; índice en `lat`) → aprobados, no suspendidos, configurados → point-in-polygon exacto con la autoridad →
  orden y **paginación** en el servidor. Nunca se descarga el país al navegador.
- **Superficies**: `GET /api/negocios` (inicio, rubro, orden, buscador), promocionados y `cliente/promociones` — todas
  por la misma autoridad. **Sin filtro**: `negocios/[slug]` (enlace directo/QR) y favoritos (D7).
- **Escala**: caja + índice B-tree + paginación alcanzan para miles de negocios; una celda geográfica precomputada
  antes que PostGIS si algún día hiciera falta.
- **T7-F8** (buscadores) cambia sólo el criterio de texto sobre la misma autoridad; son separables.

## 7. Autoridad de validación geográfica de pedidos [PROPUESTA]

Compuerta en `POST /api/pedidos` para `retiro` y `domicilio`, después de los gates `ofreceRetiro`/`ofreceDelivery` y
**antes** de stock, reservas, transacción, pedido, caja y notificaciones. Un rechazo no crea pedido, reservas,
movimientos ni cargos, ni consume la clave de idempotencia; sí consume los límites de pedidos como cualquier intento.

**Precisión y borde [evaluación técnica de la propuesta de 200 m]**. Sea `a` la precisión informada (el navegador la
reporta como radio de confianza; la especificación W3C la define al 95 %, y los dispositivos la estiman de forma
heterogénea) y `d` la distancia del punto medido al borde del polígono:

| Situación | Estado | Resultado (ENFORCE) |
|---|---|---|
| Sin `ubicacionActual` (permiso denegado, GPS apagado, timeout, sin soporte) | `missing` | 403; carrito intacto; instrucciones para activar la ubicación |
| Coordenadas no numéricas/fuera de rango, `a ≤ 0` o ausente | `invalid` | 403 |
| `a` > umbral (propuesta 200 m) | `inaccurate` | 403 «activá la ubicación precisa y reintentá» |
| Punto dentro | `inside` | **permitido** (aunque `d < a`: se registra como cercano al borde) |
| Punto fuera y `d ≤ a` | `border_uncertain` | 403 con mensaje específico («estás en el límite de la zona; reintentá al aire libre») |
| Punto fuera y `d > a` | `outside` | 403 «este negocio no toma pedidos desde tu ubicación actual» |
| Negocio sin configurar | `business_unconfigured` | según D5 |

Regla propuesta: **decide el punto medido; la precisión nunca agranda la cobertura** (mismo criterio que la geocerca de
mesa). La incertidumbre se contempla así: (1) el umbral limita cuánto puede equivocarse la lectura aceptada; (2) cerca
del borde exterior el rechazo se explica y se puede reintentar con una lectura nueva; (3) en `OBSERVE` se registran
`d` y `a` redondeados para calibrar el umbral con datos reales. Alternativas para el operador (D4): exigir `d ≥ a` dentro
(más protector, pero recorta hasta 200 m de cobertura a clientes honestos) o tolerar `border_uncertain` (más permisivo).

**Otros casos**: la cobertura se evalúa siempre contra la configuración vigente al crear el pedido (no hay estado
intermedio); el replay idempotente exacto devuelve el pedido ya autorizado sin reevaluar; no hay credencial persistente
(lectura nueva por confirmación); un endpoint opcional de comprobación previa sólo informa. **Límites de confianza**: la
geolocalización web es declarada por el dispositivo y falsificable (emuladores, extensiones, GPS simulado, scripts);
la compuerta **eleva el costo** del pedido remoto malintencionado y frena el error honesto, **no prueba** la ubicación
física; se complementa con §10. **Privacidad**: nunca se guardan coordenadas del cliente; el log sólo registra estado,
distancias/precisión redondeadas e id corto del negocio. **Registrados e invitados** usan la misma función [A11].

## 8. Compatibilidad y reglas de delivery [PROPUESTA en evaluación]

| Método | Condición propuesta |
|---|---|
| Retiro | ubicación actual dentro de la cobertura comercial [A7] |
| Delivery, modo simple (o experto sin zonas válidas) | ubicación actual dentro de la cobertura **y** destino dentro de la cobertura comercial |
| Delivery por zonas (experto con zonas) | ubicación actual dentro de la cobertura **y** destino dentro de una zona de delivery válida (regla y precio actuales, sin cambios) |
| Mesa | sin cambios: geocerca de 200 m y credencial de ocupación [A9] |

- El destino ya llega siempre con coordenadas (400 si faltan), así que la regla de modo simple no requiere datos nuevos.
- Las zonas de delivery siguen independientes [A9]: el destino puede estar en una zona aunque esa zona exceda la
  cobertura comercial; la cobertura limita **dónde está el cliente**, la zona **adónde se entrega**.
- «Experto sin zonas válidas» hoy cobra el precio predeterminado sin límite; se propone tratarlo como modo simple
  (destino dentro de la cobertura), lo que cierra el único caso sin límite geográfico.
- Mozo, Terminal y Caja no pasan por la compuerta (no crean pedidos de retiro/delivery). Enlaces directos y QR
  accesibles [A8]. Caja, stock (R3A), idempotencia, permisos y auditoría sin cambios.

## 9. Negocios existentes y nuevos

- **Cuántos hay de cada tipo**: Claude no consultó Production; el operador ejecutó el mecanismo de solo lectura (abajo)
  — resultado en §0 (13 negocios; sólo 1 activo con ubicación confirmada).
- **Cobertura inicial automática [A4]**: todo negocio con ubicación confirmada obtiene el polígono inicial implícito
  (§5) sin intervención. No se infiere cobertura de coordenadas sin confirmar ni de las zonas de delivery.
- **Sin confirmar o sin coordenadas**: siguen igual en `OFF`/`OBSERVE`; aviso al dueño «Confirmá la ubicación del
  local» con plazo antes de `ENFORCE` (D5). Nunca se ocultan negocios existentes sin aviso.
- **Recalibración**: cobertura implícita → se mueve con el centro. Cobertura personalizada → se revalida contra el nuevo
  centro (vértices ≤ máximo y, si se aprueba D13, centro dentro); si no cumple, se restablece la inicial y se avisa al
  dueño. Auditoría siempre; supervisión según D8.
- **Negocios nuevos**: sin cobertura hasta confirmar la ubicación; el asistente lleva a «Confirmar ubicación» antes de
  aparecer en el descubrimiento.

**Consulta agregada para el operador (preparada y validada localmente; NO ejecutada contra Production)**
- Script: `C:\Leo Campos\Trabajo\deligo-qa-t7-f18\production-cobertura-agregados-t7-f18.ps1` (fuera del repositorio,
  como los verificadores de T7-F5). Mismas guardas que `production-slugs-agregados-t7-f5.ps1`: URL sólo en memoria
  del proceso, entorno `production` y proxy de Production verificados antes de conectar (aborta ante TESTING), sesión
  `default_transaction_read_only=on` comprobada, base verificada (73 migraciones, última `t7_f4_stock_inicial`,
  ninguna fallida), lectura en una única transacción `REPEATABLE READ READ ONLY`.
- Informa **sólo cantidades**: total de negocios y, para cada grupo, total / aprobados / activos (aprobado y no
  suspendido). Grupos mutuamente excluyentes (el script comprueba que suman el total): ubicación confirmada con
  coordenadas válidas · coordenadas válidas sin confirmar · sin coordenadas · coordenadas inválidas o inconsistentes
  (una sola coordenada, fuera de rango, NaN/Infinity, (0,0) exacto, o confirmada sin coordenadas válidas). Nunca
  nombres, slugs, ids, coordenadas ni fechas. Salida: `deligo-production-backups\cobertura-agregados-t7-f18-<fecha>.json`.
- **Ensayo local (2026-12-02)**: clúster PostgreSQL 18 aislado y efímero con el esquema real de TESTING (respaldo
  `deligo-testing-pre-t7-f4-20261201T223545Z.dump`, sólo esquema) y 12 negocios sintéticos que recorren todas las ramas:
  los 15 conteos coincidieron exactamente con lo esperado (total 12/8/6; confirmada 2/2/1; sin confirmar 2/1/1; sin
  coordenadas 2/1/1; inválida 6/4/3); salida sin ids/slugs/coordenadas; caso negativo «falta la última migración» →
  aborta sin consultar negocios; caso negativo «escritura en la sesión del script» → `cannot execute UPDATE in a
  read-only transaction`; clúster borrado y respaldo intacto (SHA-256). **No ejercitado** en el ensayo: el tramo de
  Railway (idéntico al del verificador de slugs de T7-F5).

## 10. Bloqueos por IP y dispositivo — funcionamiento real y propuesta

**Funcionamiento real (verificado en el código, `51a14e80`)**
- **Cuenta bloqueada** (`Cliente.bloqueado`): la marca el SuperAdmin o el bloqueo automático al acumular 3 denuncias
  (`src/app/api/denuncias/route.ts:209–256`). `POST /api/pedidos` rechaza con 403 **cualquier** pedido hecho con la sesión
  de esa cuenta (también mesa) — `route.ts:1149`. El inicio de sesión sigue permitido (`auth/login/route.ts:225–231`).
- **Dispositivo**: cookie `deligo_device` HttpOnly administrada por el servidor (`src/lib/device-identity.ts`); su hash
  se guarda en `ClienteBloqueado.fingerprint`. Al pedir con una cuenta **no** bloqueada, si el dispositivo coincide
  exactamente con un bloqueo de otra cuenta (o huérfano), la cuenta se bloquea automáticamente y el pedido se rechaza
  (`client-block-security.ts`, `route.ts:1173–1195`). **No se comprueba** en pedidos sin sesión (mesa), en el registro,
  en el inicio de sesión ni en el descubrimiento. Se evade borrando cookies, en modo incógnito o con otro navegador
  (documentado en `device-identity.ts`).
- **IP**: `ClienteBloqueado.ip` se guarda como contexto (denuncias), pero **ninguna función la usa para bloquear**
  («la IP jamás participa en el matching», `client-block-security.ts`). El único uso de la IP en pedidos es el límite
  `orderIp` (15 / 5 min, **en memoria del proceso**: se reinicia en cada despliegue y no se comparte entre réplicas).
- **Cómo se obtiene la IP**: `getClientIp` (`src/lib/rate-limit.ts:232`) toma el **primer** valor de
  `X-Forwarded-For` (o `x-real-ip`, o `"unknown"`). Si el proxy de Railway conserva un `X-Forwarded-For` enviado por el
  cliente y agrega el real al final, el primer valor lo controla el cliente y `orderIp` se evade falsificando la
  cabecera. **No verificado** → F-T7-22.
- **Conclusión**: hoy los pedidos públicos de retiro/delivery están protegidos por la cuenta obligatoria, el bloqueo de
  cuenta, la detección de evasión por dispositivo (sólo con sesión) y los límites en memoria. **El bloqueo por IP no
  protege ningún pedido**, y el bloqueo por dispositivo no cubre pedidos sin cuenta.

**Integración propuesta, proporcional al riesgo [PROPUESTA]**
1. **T7-F18-A**: verificar F-T7-22 en TESTING con una prueba inocua (documentación de Railway + una request con
   cabecera falsificada a un endpoint que no escribe, comparando el valor derivado en un log sanitizado). Si se confirma,
   tomar la IP del salto que agrega el proxy (corrección de seguridad pequeña, con prueba).
2. **T7-F18-B/D**: los rechazos por cobertura cuentan en los límites existentes; se propone un límite propio de
   rechazos por cobertura por cuenta/dispositivo (frena el sondeo de bordes). Registro sanitizado y agregado (sin IP ni
   coordenadas en claro). **Sin bloqueo por IP**: en Argentina el CGNAT de las operadoras móviles y las redes
   compartidas harían caer a clientes inocentes; la IP queda como señal de límite y de contexto.
3. **T7-F19 (invitados)**: con el mismo tratamiento comercial [A11], el pedido sin cuenta debe pasar por (a) la misma
   compuerta de cobertura; (b) una comprobación de dispositivo **sin cuenta** (cualquier fila `ClienteBloqueado` con ese
   `fingerprint` → rechazo; dispositivo nuevo → sin historial, por lo que no alcanza solo); (c) límites por
   dispositivo + IP + negocio y la verificación de contacto que decida CLIENTE-1; (d) si una IP coincide con un bloqueo
   registrado, **fricción adicional** (p. ej. verificación de contacto) en lugar de bloqueo duro — decisión de T7-F19.
   Si se usa más de una réplica, los límites en memoria deben pasar a un almacenamiento compartido (decisión aparte).

## 11. Decisiones del operador — alternativas y recomendaciones [APROBADO 2026-12-02, salvo parámetros sin definir]

**Aprobadas (tercera ronda)**: D2 y D4–D13 tal como la columna «Recomendación», excepto **D10**, que incluye además la
**búsqueda por nombre de localidad** (la fuente de localidades se definirá en su etapa). **Sin definir**: plazo de
adaptación (D5), umbrales de alerta y límites de recalibración (D8).

Resueltas en la segunda ronda: **D1** (forma) → polígonos con el editor existente [A2]; **D3** (quién personaliza) →
el dueño [A3].

| # | Decisión | Alternativas | Recomendación |
|---|---|---|---|
| D2 | Valores de cobertura | constantes; configuración de plataforma | **configuración de plataforma editable por el SuperAdmin**, con valores iniciales propuestos: radio inicial 10 km, máximo 20 km a cualquier vértice, 32 vértices; confirmarlos tras `OBSERVE` |
| D4 | Precisión del GPS y borde | umbral 150 / 200 / 500 m; borde: decide el punto medido · exigir `d ≥ a` · tolerar `border_uncertain` | **200 m, decide el punto medido, la precisión nunca agranda la cobertura**, rechazo explicado en el borde exterior; ajustar con datos de `OBSERVE` |
| D5 | Negocios sin ubicación confirmada al pasar a `ENFORCE` | (a) siguen operando hasta un plazo; (b) sólo enlace directo y sin pedidos públicos; (c) ocultos | **(a) con aviso y plazo, luego (b)**; dimensionar con el resultado del script agregado |
| D6 | Reglas de delivery | §8 | **aprobar §8** (simple y «experto sin zonas»: destino dentro de la cobertura; por zonas: destino en una zona válida) |
| D7 | Favoritos fuera de la zona de exploración | mostrarlos con aviso; ocultarlos | **mostrarlos** con aviso «fuera de tu zona»; el catálogo se ve y el pedido sigue sujeto a la compuerta |
| D8 | Cambios de ubicación del negocio | sólo auditoría; auditoría + alerta al SuperAdmin; límite de frecuencia | **auditoría (ya existe) + alerta al SuperAdmin si el centro se mueve más que un umbral configurable + límite de recalibraciones por día**; revalidación automática de la cobertura personalizada (§9) |
| D9 | Estrategia de activación | directo a `ENFORCE`; `OBSERVE` primero | **`OFF → OBSERVE → ENFORCE` por configuración**, `OBSERVE` hasta reunir suficientes pedidos evaluados (p. ej. 7 días), revisando rechazos potenciales por estado y por negocio |
| D10 | Búsqueda por localidad (texto) | sólo mapa/GPS; servicio externo (Nominatim, Georef); lista estática de localidades | **sólo mapa/GPS en T7-F18**; buscador de localidades como mejora posterior (preferentemente lista estática empaquetada, sin servicio externo en tiempo real) |
| D11 | Editor | tal cual; con «arrastrar vértice» y «borrar último vértice» | **agregar las dos mejoras** al editor compartido |
| D12 | Cobertura inicial | implícita (calculada, sin escribir filas); backfill persistido | **implícita** (§5) |
| D13 | ¿La ubicación del negocio debe quedar dentro de su cobertura? | sí; no | **sí** (evita coberturas que excluyen al propio local) |

## 12. Implementación en cuatro subetapas minimizando despliegues y certificaciones [PROPUESTA]

Una sola rama funcional por ciclo, según la metodología T7. Se proponen **dos ciclos de publicación** (no cuatro) y la
activación **por configuración**, sin despliegues adicionales:

**Ciclo 1 — T7-F18-A «Base geográfica compartida»** (riesgo bajo, sin cambio comercial):
- `src/lib/geo.ts`; las tres copias de `pointInPolygon` y la haversine lo usan (resultados idénticos).
- **F-T7-21**: pruebas existentes de delivery, descubrimiento, solo-delivery y pedidos al CI obligatorio (nunca
  debilitadas) + unitarias de `geo.ts` y de `evaluateMesaGeofence`.
- **F-T7-19**: la vista previa de delivery pasa a usar `resolveDeliveryCoverage` (la regla del servidor certificado); el
  servidor no cambia, sólo deja de divergir la vista previa.
- **F-T7-20**: validación de servidor al guardar zonas/modo/precios (forma, rango, cantidad de vértices, enum de modo,
  precios ≥ 0); los datos ya guardados no se tocan y los lectores mantienen su tolerancia. Es el mismo validador que
  usará la cobertura.
- **F-T7-22**: verificación y, si corresponde, corrección de la IP derivada.
- Certificación manual corta: vista previa de delivery dentro/fuera de zona y guardado de zonas válido/inválido.

**Ciclo 2 — T7-F18-B + C + D en una sola rama, un solo CI, una sola certificación en TESTING, una publicación**:
- B: migración aditiva (única del ciclo; respaldo y ensayo previos), `cobertura-comercial.ts`, `ubicacionActual` en el
  carrito para retiro/delivery, compuerta con modo `OFF/OBSERVE/ENFORCE`, registro sanitizado.
- C: ubicación de exploración, descubrimiento filtrado y paginado (activo desde `OBSERVE`; los negocios sin configurar
  siguen visibles hasta el plazo de D5), editor de cobertura del dueño, parámetros del SuperAdmin.
- D: `ENFORCE` es **el mismo código** con otro valor de configuración.
- Certificación focalizada en TESTING recorriendo **los tres modos** (incluido `ENFORCE` completo), de modo que
  Production reciba el mismo SHA **en `OFF`** y no haga falta recertificar.
- Activación en Production por el operador, sin despliegue: `OFF → OBSERVE` (verificación técnica: logs y conteos
  agregados) → revisión de los rechazos potenciales → `OBSERVE → ENFORCE` (verificación técnica focalizada). Cada cambio
  es una acción de configuración auditada y reversible.

Resultado: 2 despliegues a Production, 2 certificaciones manuales focalizadas y 2 cambios de configuración, en lugar de
4 + 4. Alternativa más conservadora (si el operador la prefiere): separar C en un tercer ciclo.

## 13. Pruebas automatizadas y certificación funcional

**Automatizadas (nuevas, sólo de lo tocado, todas en el CI obligatorio)**: `geo.ts` (point-in-polygon en bordes y
vértices, polígono simple/cruzado, generación del polígono inicial y su pérdida máxima, límite por vértice, distancia al
borde, coordenadas inválidas, hemisferio sur); `cobertura-comercial.ts` (cada estado de §7, precisión en el umbral,
`border_uncertain`, negocio sin configurar, cobertura implícita vs personalizada); ruta de pedidos (retiro/delivery
dentro/fuera/sin ubicación/inexacta en los tres modos, **sin pedido, reservas ni movimientos** al rechazar, replay
idempotente, mesa sin cambios, reglas de delivery de §8); descubrimiento (filtro, paginación, enlace directo sin
filtro); validador de zonas/cobertura; contrato estático que inventaríe todas las rutas de descubrimiento y de creación
de pedidos.

**Certificación manual focalizada (TESTING, datos ficticios)**: negocio confirmado con cobertura implícita y otro
personalizado; exploración dentro/fuera; enlace directo desde fuera (ve catálogo, no puede pedir); retiro y delivery
dentro (201) y fuera (403, sin pedido); borde; permiso denegado; delivery simple con destino fuera; negocio sin
confirmar en cada modo; mesa y Caja intactas. Evidencia: HTTP, logs sanitizados y verificador de solo lectura (ningún
pedido/reserva/movimiento creado por los rechazos).

## 14. Pedidos sin cuenta (invitados) — estado real y propuesta

**Estado real**: no existe checkout sin cuenta para retiro/delivery (`route.ts:1213`, «Debés iniciar sesión para hacer
un pedido»). Sólo mesa funciona sin cuenta (QR + geocerca + credencial de ocupación) y sin chat
(`src/app/api/chat/mensajes/[pedidoId]/route.ts:83`). `Pedido.clienteId` ya es opcional. No hay seguimiento para
invitados. El bloqueo por dispositivo sólo cubre cuentas y el bloqueo por IP no se aplica a pedidos (§10).

**Roadmap**: CLIENTE-1 «Checkout sin cuenta obligatoria» (PLANNED_NOT_STARTED, sin implementación parcial) se formaliza
como **T7-F19 «Pedidos como invitado»**, después de T7-F18 [A11]; no se crea otra tarea.

**Requisitos de T7-F19**: iniciar sesión o continuar como invitado; ubicación actual explicada y no movible a mano;
**misma compuerta de cobertura y mismo tratamiento comercial** que los registrados [A11]; restaurantes y comercios;
misma autoridad de pedidos; seguimiento, chat, preparación y entrega; bloqueos según §10.3. Preguntas abiertas
conservadas de CLIENTE-1: seguimiento seguro del invitado, verificación de contacto, retención de datos, pagos, reseñas.

**Dependencias**: T7-F18 ciclo 2 (autoridad en la ruta de pedidos); seguimiento/chat sin cliente; comprobación de
dispositivo sin cuenta; reemplazo del límite por cuenta.

---

## Hallazgos laterales (registrados en `FINDINGS.md`)

- **F-T7-19** — vista previa de delivery vs autoridad; tres copias (idénticas) de `pointInPolygon`. Propuesto: ciclo 1.
- **F-T7-20** — zonas/modo/precios de delivery sin validación de servidor. Propuesto: ciclo 1.
- **F-T7-21** — pruebas de delivery/descubrimiento/geocerca fuera del CI obligatorio. Propuesto: ciclo 1.
- **F-T7-22** — `getClientIp` toma el primer valor de `X-Forwarded-For`; posible evasión de `orderIp` si el proxy
  conserva la cabecera del cliente. No verificado. Propuesto: verificación en el ciclo 1. En T7-F18-A la sonda
  controlada en TESTING quedó bloqueada por el clasificador de permisos de la sesión: sigue NO verificado.
- Estado de F-T7-19/20/21: resueltos localmente en T7-F18-A (`567fca71`), pendientes de CI y TESTING.
- **F-T7-24** — la compatibilidad histórica del validador de zonas contaba existencia y no ocurrencias (zonas guardadas
  repetibles sin límite, máximo de 50 eludible). Corregido en `5c18bc52` contando ocurrencias.
