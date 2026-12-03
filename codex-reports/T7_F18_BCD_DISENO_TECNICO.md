# T7-F18-B/C/D — Cobertura comercial integrada · diseño técnico y plan (2026-12-03)

Autorización: operador, «T7-F18-B/C/D — Inicio de cobertura comercial integrada». En esta etapa sólo se autorizan el
análisis técnico y el diseño. **No hay código funcional, migraciones, despliegues ni acceso a datos de Production.**
Esta etapa no modifica `main`, no publica commits y no cambia configuraciones reales.

- **Baseline inspeccionado:** `4361ac679181a5c74cb3af46067a23bdc67f8f64` (= `main` = `testing-codex` = Production, tag
  `prod-2026-12-03-4361ac67`). Las referencias `archivo:línea` corresponden a esa versión.
- **Rama de trabajo:** `codex/t7-f18-bcd-cobertura-comercial`, local. Parte de `7e6a4bf7` y conserva los documentales
  `700b8fa3`, `8d430dfb` y `7e6a4bf7`.
- **Documento de base:** este diseño **complementa** a `T7_F18_DISENO_COBERTURA.md` (diseño consolidado y decisiones
  D2–D13 aprobadas). Donde ambos difieren, prevalece este documento sólo en lo que es técnico. Las decisiones
  comerciales aprobadas no se reabren.

Convención:
- **[APROBADO]** decisión del operador.
- **[DISEÑO]** regla técnica que se adopta salvo objeción, porque no cambia ninguna decisión comercial.
- **[PENDIENTE]** requiere autorización del operador; ver §22.

---

## 1. Análisis del estado actual del código

### Base geográfica (F18-A, certificada en Production)

| Pieza | Dónde | Estado |
|---|---|---|
| Punto en polígono | `src/lib/geo.ts:48` `pointInPolygon` | Ray-casting en el plano lat/lng. Borde semiabierto determinista, fijado por pruebas (un punto sobre el borde puede quedar dentro o fuera según la orientación del lado). |
| Distancia | `src/lib/geo.ts:65` `haversineDistanceMeters` | Esfera de 6 371 000 m. Única implementación; el contrato estático lo exige. |
| Coordenadas | `src/lib/geo.ts:21` `isFiniteCoordinate` | Valores finitos y en rango. |
| Validación de polígonos | `src/lib/geo.ts:153` `validarPoligono` | Entre 3 y el máximo de vértices. Coordenadas válidas. Tolera vértices repetidos consecutivos y el cierre repetido. Rechaza polígonos degenerados (área menor a 1 m²) y autointersecciones (O(n²)). Usa una proyección local equirectangular. |
| Autoridad de delivery | `src/lib/delivery-coverage.ts` `resolveDeliveryQuote` | Fija la regla que se cobra. Se usa en `POST /api/pedidos`, en la cotización pública y en el descubrimiento (precios). |
| Validación de delivery | `src/lib/delivery-config-validation.ts` | Valida antes de escribir. Compatibilidad histórica por ocurrencias (F-T7-24). 50 zonas como máximo, 100 vértices por zona. Las zonas de delivery no tienen límites de distancia. |
| Geocerca de mesa | `src/lib/mesa-geofence.ts` | Radio de 200 m y precisión máxima de 150 m. Modo `enforce` como constante de código. Es la plantilla de evaluación: entrada no confiable, la precisión nunca se suma y el log se sanitiza. |
| Lectura del dispositivo | `src/lib/client-geolocation.ts` `getFreshClientLocation` | Una lectura con `enableHighAccuracy`, `maximumAge: 0` y 12 s de espera. Nunca persiste. |

### Ubicación del negocio

- `Negocio.lat`, `Negocio.lng` (`Float?`) y `ubicacionCalibradaEn` (`DateTime?`, «confirmada» si no es nula).
- La **única** vía de escritura es `PATCH /api/negocio/config` con `calibrarUbicacion: true` (`route.ts:359–405`):
  - valida el rango;
  - lee el valor previo y actualiza en dos sentencias separadas, **sin transacción**;
  - registra una auditoría *best-effort* `negocio.ubicacion_calibrada|recalibrada` sin coordenadas;
  - **no** tiene límites, alertas ni distancia de cambio.
- Sólo la sesión del dueño escribe (`user.type === "negocio"`); los empleados tienen otra sesión.
- La interfaz es `config-tab.tsx:263` con `location-picker-inline.tsx`, que usa GPS o el mapa. La ubicación es
  **declarada**, no verificada.
- `GET /api/negocios/[slug]` ya expone `lat`/`lng` del negocio (`:499`) y un booleano `mesaGeofenceReady`. Nunca expone
  la fecha de calibración.

### Configuración de plataforma y modos

- `ConfigPlataforma` es una fila única con clave `platform` (`schema.prisma:2828`). Contiene `tarifaServicio`,
  `promocionadosActivos` y `stockReservaModo` (`ON|DRAINING|OFF`).
- **Patrón reutilizable:** `cambiarModoReservaStock` (`src/lib/stock-lifecycle.ts:1030`):
  - transiciones permitidas;
  - un `from` esperado;
  - CAS con `updateMany(... updatedAt)`;
  - auditoría transaccional con motivo y `operationRef`;
  - se invoca por script (`scripts/stock-reservation-mode.ts`).
- `superadmin/config/route.ts` edita `promocionadosActivos` y la tarifa con auditoría (`platform-settings.ts`).

### Auditoría y avisos

- `AuditLog` es polimórfico, con índices `(userId, fecha)`, `(recurso, recursoId)` y `(accion)`.
- `auditLog()` es *best-effort*; `auditLogWithClient(tx, …)` es transaccional.
- `notifySuperadmins(tx, …)` (`src/lib/superadmin-notifications.ts:48`) envía avisos a todos los SuperAdmin activos.
- `Notificacion` tiene `tipo` libre, por ejemplo `account_update`.

### Descubrimiento del cliente (sin filtro geográfico hoy)

- `GET /api/negocios` (`route.ts`, 108 líneas):
  - trae **todos** los aprobados no suspendidos, sin paginación;
  - filtra por deuda y ordena en memoria.
- `negocios/promocionados`, `cliente/promociones` (con `take: 100`) y `cliente/favoritos`.
- `negocios/[slug]` es el acceso directo (QR o enlace).
- **Patrón de privacidad y lotes ya certificado (T20-DK2):**
  - `POST /api/negocios/delivery-precios` recibe hasta 50 ids y lat/lng en el cuerpo;
  - `fetchDeliveryPreciosBatched` divide en lotes y falla abierto;
  - `useSoloDeliveryCoverage` filtra en el cliente según el estado que evalúa el servidor.
- **Hallazgo de diseño importante:** el inicio usa **una sola** ubicación, `useCartStore.deliveryAddress` (persistida en
  `deligo-cart-v2`). Sirve a la vez como «zona que miro» y como «dirección de entrega». Hoy no existe una ubicación de
  exploración separada. Separarla es imprescindible para cumplir A5/A10.

### Autoridad de pedidos

- `POST /api/pedidos` es la única ruta que crea pedidos de retiro y domicilio. El único llamador web es
  `cart-panel.tsx:432`.
- Los otros creadores de pedidos son Mozo (`operativo/mozo/panel/[slug]/pedidos`, sólo mesa) y `mesa-occupancy.ts`.
- Caja y Terminal usan ventas, no pedidos. Por eso la compuerta en esta ruta, **sólo para `retiro` y `domicilio`**,
  deja intactas todas las operaciones internas.
- Orden actual de las validaciones:
  1. idempotencia: cabecera y bloqueo por `(negocioId, key)` (`:1296`);
  2. límites `orderAccount`, `orderIp` y `orderBusiness`, que se consumen en cada intento (`:1335`);
  3. geocerca de mesa, antes de escribir (`:1447`);
  4. compuertas `ofreceRetiro` (`:1540`) y `ofreceDelivery` + `resolveDeliveryQuote` (`:1551–1587`);
  5. transacción con *replay* idempotente (`:1740`);
  6. tarifa de servicio leída dentro de la transacción (`:1874`).
- La huella de idempotencia (`:1595`) incluye método, dirección, coordenadas de destino e ítems.

### Editor geográfico

- `delivery-zones-section.tsx` (814 líneas) contiene un `ZoneMapDialog` interno con Leaflet:
  - agrega vértices con clic;
  - tiene las acciones «Cerrar zona» y «Limpiar» (borra la zona entera);
  - **no** permite arrastrar ni eliminar un vértice.
- Existen además `LocationMapPicker` y `LocationPickerInline` (marcador y GPS).
- `address-map-picker.tsx` y `location-map-picker.tsx` usan *reverse geocoding* de Nominatim desde el navegador.
- **No existe búsqueda de localidades por nombre.**

## 2. Arquitectura propuesta

Un solo módulo de **autoridad pura**, sin base de datos ni fetch, se usa desde cuatro superficies:

```
geo.ts (primitivas)  ──►  cobertura-comercial.ts (autoridad pura)
                                 │
     ┌───────────────┬───────────┼────────────────┬──────────────────────┐
     ▼               ▼           ▼                ▼                      ▼
POST /api/pedidos  POST /api/negocios/  GET/PUT /api/negocio/  PATCH /api/negocio/config  SuperAdmin
(compuerta)        cobertura (exploración) cobertura (dueño)    (ubicación: D8 + D13)      (parámetros y modo)
```

- **`geo.ts`** gana sólo primitivas sin política:
  - `generarPoligonoCircular(centro, radioM, n)`: punto de destino geodésico, vértices inscriptos y redondeados a 6
    decimales;
  - `distanciaAlBordeMetros(punto, poligono)`: con la misma proyección local que `validarPoligono`;
  - `distanciaMaximaAVertice(centro, poligono)`.
- **`cobertura-comercial.ts`** es la autoridad única de la política:
  - `resolverCobertura(negocio, parametros)` devuelve `{ tipo: "automatica" | "personalizada", poligono }` o
    `{ tipo: "sin_configurar" }`;
  - `evaluarPunto(cobertura, punto)` devuelve `dentro | fuera | sin_configurar`, para la exploración (sin precisión);
  - `evaluarUbicacionActual(cobertura, ubicacion, parametros)` devuelve `dentro | fuera | imprecisa | invalida |
    ausente | sin_configurar` más la distancia al borde y la precisión redondeadas, para pedidos;
  - `autorizarPedido({ negocio, metodo, ubicacionActual, destino, quote, parametros, ahora })` aplica las reglas de §7 y
    devuelve `{ permitido, codigo, estados, aplicaCompuerta }`, sin efectos;
  - `estadoAdaptacion(negocio, parametros, ahora)` devuelve `{ enPlazo, vence }`;
  - `validarCoberturaPersonalizada(poligono, centro, parametros)`, para D2 y D13.
- **Modo de plataforma `OFF | OBSERVE | ENFORCE`** (D9) en `ConfigPlataforma`. Se lee **en cada request** (sin caché):
  apagar el bloqueo tiene efecto inmediato y no requiere despliegue.
- **Tres conceptos separados en código, nombres y almacenamiento** (A10). Ningún tipo ni campo se comparte entre ellos:

| Concepto | Nombre en código | Dónde vive | Autoriza |
|---|---|---|---|
| Ubicación de exploración | `ubicacionExploracion` | localStorage `deligo-exploracion-v1`; viaja redondeada a 3 decimales en el cuerpo de `POST /api/negocios/cobertura` | **nunca** |
| Ubicación actual del dispositivo | `ubicacionActual {lat,lng,accuracy}` | lectura nueva al confirmar; sólo en el cuerpo de `POST /api/pedidos`; **nunca se guarda** | sí, con la compuerta |
| Dirección de entrega | `deliveryAddress` (existente) | carrito; se guarda en el pedido como hoy | sólo el destino |

## 3. Autoridades y responsabilidades

Hay siete autoridades. Ninguna sustituye a otra.

| # | Autoridad | Responsabilidad | Implementación |
|---|---|---|---|
| 1 | Ubicación de exploración | filtrar y etiquetar el descubrimiento | `evaluarPunto`; la elige el cliente (GPS, mapa o localidad) |
| 2 | Ubicación actual del dispositivo | autorizar retiro y delivery | `evaluarUbicacionActual` en la compuerta del servidor |
| 3 | Dirección de entrega | dónde se entrega y cuánto cuesta | `resolveDeliveryQuote` (sin cambios de regla) más la cobertura en los casos sin zonas |
| 4 | Ubicación confirmada del negocio | centro de la cobertura automática y referencia de D13 | `lat`/`lng` + `ubicacionCalibradaEn`; único escritor: calibración |
| 5 | Cobertura comercial | dónde puede estar el cliente para pedir | `resolverCobertura` (automática implícita o personalizada) |
| 6 | Zonas de delivery | adónde se entrega con precio | las existentes, **sin** límites de 10/20 km |
| 7 | Geocerca de mesa | pedidos de mesa | `mesa-geofence.ts` sin cambios |

**El GPS es una señal declarada por el dispositivo, no una prueba física.** La compuerta frena el error honesto y
encarece el abuso remoto, pero no hace imposible la manipulación. Los textos para el operador y los usuarios no deben
presentarla como infalible.

## 4. Modelo de datos

Sólo se agrega lo que no se puede calcular de forma confiable.

```prisma
model Negocio {
  // ... existente
  coberturaPoligono      String?    // JSON [{lat,lng}...] (mismo formato que una zona); null = cobertura automática (D12)
  coberturaActualizadaEn DateTime?  // versión para CAS del editor; null mientras sea automática y nunca editada
}

model ConfigPlataforma {
  // ... existente
  coberturaModo                 String    @default("OFF")  // OFF | OBSERVE | ENFORCE (CHECK)
  coberturaRadioInicialMetros   Int       @default(10000)  // D2 [APROBADO]
  coberturaDistanciaMaxMetros   Int       @default(20000)  // D2 [APROBADO]
  coberturaVerticesIniciales    Int       @default(32)     // D12 [APROBADO]
  coberturaPrecisionMaxMetros   Int       @default(200)    // D4 [APROBADO]
  coberturaAdaptacionInicio     DateTime?                  // D5 — se fija al iniciar el plazo [PENDIENTE P1]
  coberturaAdaptacionDias       Int?                       // D5 [PENDIENTE P1]; ENFORCE exige que no sea nulo
  ubicacionCambioLibreMetros    Int       @default(500)    // D8 [PENDIENTE P2] — valores iniciales propuestos
  ubicacionCambiosMax           Int       @default(3)      // D8 [PENDIENTE P2]
  ubicacionCambiosVentanaDias   Int       @default(30)     // D8 [PENDIENTE P2]
  ubicacionAlertaMetros         Int       @default(2000)   // D8 [PENDIENTE P2]
}

model CambioUbicacionNegocio {      // D8: registro estructurado y contable (append-only)
  id               String   @id @default(cuid())
  negocioId        String
  fecha            DateTime @default(now())
  tipo             String   // "calibracion_inicial" | "correccion" | "cambio" | "excepcion_superadmin" (CHECK)
  distanciaMetros  Int?     // redondeada; null en la calibración inicial y en la excepción
  contabiliza      Boolean  // true sólo en "cambio"
  coberturaAccion  String?  // "conservada" | "restablecida" | null
  superAdminId     String?  // sólo en "excepcion_superadmin"
  motivo           String?  // sólo en "excepcion_superadmin"
  negocio          Negocio  @relation(fields: [negocioId], references: [id], onDelete: Cascade)
  @@index([negocioId, fecha])
  @@map("cambios_ubicacion_negocio")
}

model Pedido {
  // ... existente
  coberturaEstado String?  // resultado de la evaluación (p. ej. "dentro", "fuera", "imprecisa", "ausente",
                           // "sin_configurar", "en_plazo"); null = modo OFF o pedido de mesa. Nunca coordenadas.
}
```

**Por qué cada estructura:**
- **`coberturaPoligono` nulo = automática [APROBADO D12].** No se escriben filas para los negocios existentes. La
  cobertura sigue sola a una recalibración y a un cambio de los parámetros.
- **`coberturaActualizadaEn`** evita que dos pestañas del dueño se pisen (CAS) y versiona la revalidación dentro de la
  transacción del pedido.
- **Parámetros tipados con CHECK** en lugar de JSON: misma disciplina que `stockReservaModo`; la base rechaza valores
  absurdos.
- **`CambioUbicacionNegocio`** existe porque `auditLog()` es *best-effort* y no sirve como contador de un límite; esta
  tabla se escribe **en la misma transacción** que la calibración. `AuditLog` sigue registrando el evento como hoy.
  - Sólo guarda la **distancia redondeada**, nunca las coordenadas anterior y nueva: un negocio puede funcionar en un
    domicilio particular.
- **`Pedido.coberturaEstado`** es la métrica durable de `OBSERVE` («¿cuántos pedidos reales se habrían bloqueado?»). Se
  agrega por SQL, sin datos personales y sin depender de la retención de logs de Railway.

**Sin índice geográfico nuevo.** Con el volumen actual, el prefiltro por distancia en memoria alcanza (§18). El
`@@index([lat])` del diseño anterior se descarta hasta que T7-F8 agregue paginación.

## 5. Migraciones necesarias

Una sola migración aditiva: `2026121?????_t7_f18_bcd_cobertura_comercial` (la fecha se fija al implementar).

- `ALTER TABLE negocios ADD COLUMN "coberturaPoligono" TEXT NULL, ADD COLUMN "coberturaActualizadaEn" TIMESTAMP(3)
  NULL`.
- `ALTER TABLE config_plataforma ADD COLUMN …` para las columnas de §4, con `DEFAULT` y `CHECK`:
  - `coberturaModo IN ('OFF','OBSERVE','ENFORCE')`;
  - `coberturaRadioInicialMetros BETWEEN 1000 AND coberturaDistanciaMaxMetros`;
  - `coberturaDistanciaMaxMetros BETWEEN 1000 AND 50000`;
  - `coberturaVerticesIniciales BETWEEN 8 AND 100`;
  - `coberturaPrecisionMaxMetros BETWEEN 10 AND 2000`;
  - `coberturaAdaptacionDias IS NULL OR BETWEEN 1 AND 365`;
  - umbrales de D8 positivos.
- `CREATE TABLE cambios_ubicacion_negocio`, con FK en cascada, índice y CHECK de `tipo`.
- `ALTER TABLE pedidos ADD COLUMN "coberturaEstado" TEXT NULL`, con CHECK de la lista cerrada o NULL.
- **Sin backfill ni reescritura de filas.** En PostgreSQL, las columnas nulas o con default constante son cambios de
  metadatos. La migración número 74 no toca datos históricos.
- **Ensayo previo:**
  1. respaldo de TESTING;
  2. restauración en un clúster aislado y efímero (patrón ya usado);
  3. `migrate deploy`;
  4. verificador de solo lectura: columnas, defaults, CHECK y ninguna fila alterada.
- **Riesgo alto** según la tabla de `DEVELOPMENT_WORKFLOW.md`. Antes de cada base persistente se hace un respaldo:
  TESTING antes del despliegue y Production antes de la publicación. Después se corre un verificador.
- **Rollback:** la migración es compatible hacia atrás, porque el código anterior ignora las columnas nuevas. Un rollback
  de Railway al despliegue anterior funciona sin tocar la base. `coberturaModo = OFF` deja el comportamiento igual al
  actual aunque el código nuevo esté desplegado.

## 6. Compatibilidad con datos existentes

**Situación real de Production [aclaración del operador, 2026-12-03]:**
- Hay 13 negocios registrados: 13 aprobados y 12 activos. Sólo uno activo tiene la ubicación confirmada; 8 tienen
  coordenadas válidas sin confirmar y 3 no tienen coordenadas.
- **Sólo dos son reales: Paola Vinal y Mody.** Los otros 11 son de demostración comercial.
- No se asume cuál de los dos reales tiene la ubicación confirmada.
- Fuente: los agregados ya obtenidos; **no se vuelve a consultar Production**.

Con `coberturaModo = OFF` (valor por defecto al publicar):
- cero cambios para clientes, negocios, pedidos, mesa, Caja, Terminal, Mozo y Salón;
- el dueño ya puede confirmar la ubicación y ver o editar su cobertura (preparación previa sin efecto comercial).

**Negocios con ubicación confirmada:** reciben la cobertura automática implícita de 10 km sin escritura.

**Negocios sin confirmar o sin coordenadas** quedan `sin_configurar`:
- nunca se infiere una cobertura de coordenadas sin confirmar ni de las zonas de delivery;
- su tratamiento depende del modo y del plazo de adaptación (§15).

**Delivery:**
- el significado de las configuraciones de delivery **no cambia**;
- `resolveDeliveryQuote` conserva reglas, precios, la prioridad de zonas superpuestas y las zonas históricas «en
  borrador» (zonas guardadas con menos de 3 vértices que siguen contando como zonas);
- la cobertura sólo **agrega** condiciones en `OBSERVE` (registro) y `ENFORCE` (bloqueo).

**Negocios de demostración:**
- no se crean excepciones ni un sistema de demos, y no se modifican automáticamente;
- su utilidad comercial depende de que alguien confirme su ubicación con el flujo normal del dueño antes de que venza el
  plazo (§15);
- si no se confirma, quedan como cualquier negocio sin adaptar.

## 7. Reglas de validación

### Cobertura personalizada (al guardar, en el servidor)

Se reutiliza `validarPoligono(puntos, { maxVertices: 100 })` y se agregan dos condiciones:
1. **D2 [APROBADO]:** todos los vértices a `≤ coberturaDistanciaMaxMetros` (20 km) del negocio, medidos con haversine.
   - Comprobar los vértices **alcanza y es exacto**: la distancia al centro es convexa y todo polígono está contenido en
     la envolvente convexa de sus vértices, así que el punto cubierto más lejano siempre es un vértice.
2. **D13 [APROBADO]:** la ubicación confirmada del negocio está **dentro** (`pointInPolygon`) **y no sobre el borde**
   (`distanciaAlBordeMetros > 0`).
   - Esto elimina la ambigüedad del borde semiabierto. Exigir un margen mayor queda descartado: no fue pedido.
- Sin ubicación confirmada no se puede personalizar (`COBERTURA_SIN_UBICACION`).
- Motivos de error estables, uno por caso, para la interfaz: `vertices_insuficientes | demasiados_vertices |
  coordenada_invalida | degenerado | autointersectado | vertice_fuera_de_limite (con índice) | negocio_fuera`.
- Los polígonos de delivery **no** reciben los límites de 10/20 km [APROBADO].

### Cobertura automática [APROBADO D2/D12]

- `generarPoligonoCircular(centro, radioInicial, vertices)`: 32 vértices sobre el círculo geodésico de 10 km, polígono
  inscripto (nunca excede el radio) y redondeado a 6 decimales.
- La pérdida máxima hacia adentro es de 48 m (§5 del diseño consolidado).
- El negocio queda dentro por construcción.

### Ubicación actual para pedir [APROBADO D4]

| Entrada | Estado | En ENFORCE |
|---|---|---|
| no llegó `ubicacionActual` (permiso denegado, timeout, sin soporte) | `ausente` | 403 `COBERTURA_UBICACION_REQUERIDA` |
| lat/lng/accuracy no numéricos, fuera de rango o `accuracy ≤ 0` | `invalida` | 403 `COBERTURA_UBICACION_INVALIDA` |
| `accuracy > coberturaPrecisionMaxMetros` (200 m) | `imprecisa` | 403 `COBERTURA_PRECISION_INSUFICIENTE` |
| punto dentro del polígono | `dentro` | permitido |
| punto fuera | `fuera` (+ `cercaDelBorde` si `distanciaAlBorde ≤ accuracy`, sólo para el mensaje) | 403 `COBERTURA_FUERA` |

- **Decide el punto informado y la precisión nunca amplía la cobertura** [APROBADO D4].
- `cercaDelBorde` sólo cambia el texto («estás en el límite; reintentá con mejor señal»). Nunca autoriza.

### Reglas por método [APROBADO D6]

| Método | Ubicación actual | Destino |
|---|---|---|
| Retiro (`ofreceRetiro`) | dentro de la cobertura | — |
| Delivery simple, o experto sin zonas activas | dentro de la cobertura | dentro de la **cobertura** + reglas existentes |
| Delivery con zonas activas | dentro de la cobertura | dentro de una **zona válida** (regla y prioridad actuales); la zona puede exceder la cobertura |
| Mesa | sin cambios (geocerca) | — |

- **Una sola definición de «zonas activas», sin duplicar reglas [DISEÑO]:** `resolveDeliveryQuote` agrega al resultado
  interno un discriminador `origen: "simple" | "zona" | "predeterminado_sin_zonas"`.
- La compuerta usa `origen === "zona"` como el caso de zonas activas. Así, «experto sin zonas activas» incluye:
  - `zonaDeliveryActiva = false`;
  - modo distinto de experto;
  - experto activo sin zonas guardadas.
- No hay una segunda lógica que pueda divergir.
- La cotización pública **no** expone `origen`: la ruta conserva la lista blanca de campos certificada en F18-A.
- Una cotización previa **nunca** autoriza: el servidor recalcula quote y cobertura al crear el pedido.

## 8. Endpoints

| Endpoint | Acceso | Cambio |
|---|---|---|
| `POST /api/pedidos` | público (sesión de cliente como hoy) | acepta `ubicacionActual?` y aplica la compuerta (§13 bis); `ubicacionActual` **no** entra en la huella de idempotencia |
| `POST /api/negocios/cobertura` **nuevo** | público (prefijo `/api/negocios` ya público; **sin cambios en el proxy**) | cuerpo `{ lat, lng, negocioIds ≤ 50 }` (exploración, 3 decimales) → `{ [id]: "dentro" \| "fuera" \| "sin_configurar" }` + `modo`; `Cache-Control: private, no-store`; no registra coordenadas; mismo patrón de lotes que `delivery-precios` |
| `GET /api/negocios/[slug]` | público | agrega `cobertura: { configurada: boolean, requiereUbicacionParaPedir: boolean }`; nunca expone el polígono, la fecha ni el plazo |
| `GET /api/negocio/cobertura` **nuevo** | sólo el dueño (`/api/negocio` protegido) | estado completo para el editor: ubicación confirmada, tipo, polígono efectivo, parámetros, modo, plazo y cambios usados |
| `PUT /api/negocio/cobertura` **nuevo** | sólo el dueño | `{ accion: "personalizar", poligono, version }` o `{ accion: "restablecer", version }`; validación §7; CAS con `coberturaActualizadaEn`; auditoría transaccional `negocio.cobertura_personalizada\|restablecida` sin coordenadas |
| `PATCH /api/negocio/config` (`calibrarUbicacion`) | sólo el dueño | pasa a ser transaccional; clasifica corrección o cambio y aplica D8 y D13 (§13); responde `409 COBERTURA_INVALIDA_CON_NUEVA_UBICACION` si la cobertura personalizada deja de ser válida, salvo que llegue `coberturaAccion: "restablecer"` |
| `GET/PATCH /api/superadmin/config` | SuperAdmin | parámetros de cobertura y D8 con auditoría; cambio de modo con `from` esperado, motivo y CAS (patrón de `cambiarModoReservaStock`) |
| `POST /api/superadmin/negocios/[id]/ubicacion-excepcion` **nuevo** | SuperAdmin | concede un cambio adicional con motivo (fila `excepcion_superadmin` + auditoría) |

## 9. Permisos

- **Escriben la cobertura y la ubicación del negocio:** sólo la sesión del dueño (`user.type === "negocio"`), como la
  calibración actual.
  - Empleados, Caja, Terminal, Mozo y Salón **no** tienen acceso: sus sesiones son de otro tipo y `/api/negocio` las
    rechaza.
- **SuperAdmin:** parámetros, modo y excepciones de D8. **No** edita polígonos de un negocio.
  - Sin autorización adicional no se agrega una edición de terceros.
- **Público:**
  - la evaluación de exploración sólo devuelve estados, nunca polígonos;
  - el acceso por slug sigue abierto aunque se rechace el permiso de ubicación (A8).
- **La compuerta sólo afecta `retiro` y `domicilio` en `POST /api/pedidos`.**
  - Las operaciones internas (Caja, Terminal, dueño, empleados, Mozo, Salón) no pasan por ella; el contrato estático lo
    fija.
  - La geocerca de mesa y el seguimiento de repartidores no se tocan.

## 10. Interfaz del dueño

Se ubica en Configuración, dentro de la tarjeta de ubicación existente de `config-tab.tsx`. No hay pantalla nueva.

1. **«Ubicación del local»** (existente) con mensajes nuevos:
   - estado «Confirmada el …» o «Sin confirmar»;
   - en `OBSERVE`/`ENFORCE`, el aviso de adaptación con la fecha límite;
   - al recalibrar, explicación de corrección menor contra cambio, cuántos cambios quedan en la ventana y el
     restablecimiento explícito si la cobertura personalizada deja de ser válida.
2. **«Cobertura comercial»** (sección nueva, debajo):
   - Texto fijo que la diferencia de las zonas: «Desde dónde pueden pedirte. Las zonas de delivery definen adónde
     entregás y cuánto cobrás.»
   - Mapa con el negocio, el polígono efectivo (automático en un color, personalizado en otro) y el círculo del límite
     de 20 km como referencia visual.
   - Acciones:
     - «Personalizar» (parte del polígono automático);
     - **arrastrar vértice**, **eliminar vértice**, agregar vértice con clic;
     - «Restablecer cobertura automática»;
     - «Guardar».
   - Errores en línea según el motivo del servidor, por ejemplo «El vértice 7 queda a 23 km: el máximo es 20 km» o «Tu
     local quedaría fuera de la cobertura».
3. **Editor compartido [APROBADO D11, reutilización A2]:**
   - se extrae el lienzo de `ZoneMapDialog` a `src/components/maps/polygon-map-editor.tsx`, con modo de varias zonas y
     modo de una sola zona sin precio;
   - arrastrar y eliminar vértices se implementan **una vez** y sirven también a las zonas de delivery, sin cambiar su
     semántica ni su guardado.
4. **Aviso de adaptación en el panel:** banner calculado del estado, sin tabla (§15).

## 11. Interfaz del cliente

**Inicio:**
- selector «Explorando en: *etiqueta*», separado de «Entregar en», que vive en el carrito;
- con `OFF`, el selector no se muestra (ningún cambio visible).

**Tarjetas y página del negocio:**
- **Fuera de tu zona:** «Este negocio no toma pedidos en la zona que estás explorando».
- **Acceso directo por slug desde fuera:** se ve el catálogo y aparece el aviso; el botón de pedir se mantiene y la
  compuerta decide al confirmar.
- **Favoritos fuera de cobertura [APROBADO D7]:** siempre visibles, con la etiqueta «Fuera de tu zona», sin eliminar ni
  ocultar nada.

**Mensajes al confirmar (ENFORCE), sin cerrar el carrito ni perder los ítems:**

| Código | Mensaje |
|---|---|
| `ausente` | «Para pedir necesitamos tu ubicación actual. Activá la ubicación del dispositivo y permití el acceso para DeliGO», con pasos para Android, iOS y escritorio |
| `imprecisa` | «Tu ubicación no es lo bastante precisa (±X m). Activá la ubicación precisa o probá cerca de una ventana o al aire libre» |
| `fuera` | «Este negocio no toma pedidos desde tu ubicación actual» (+ «si estás en el límite, reintentá») |
| destino fuera (simple) | «La dirección de entrega está fuera de la cobertura del negocio» |
| destino fuera de zona | mensaje actual |
| negocio sin adaptar vencido | «Este negocio no está tomando pedidos online por el momento» |

**Se conservan las correcciones de F18-A:** nunca «Gratis» sin una cotización válida y los estados Calculando, A
confirmar y No disponible.

## 12. Exploración por localidades [APROBADO D10]

- **Tres orígenes:**
  - **GPS:** una lectura puntual; si el permiso ya está concedido, también al abrir (A6, sólo orientativo);
  - **mapa:** se reutiliza `LocationMapPicker`;
  - **búsqueda por nombre de localidad.**
- **Almacenamiento:** store nuevo `deligo-exploracion-v1` con `{ lat, lng, etiqueta, origen }`, sólo en el dispositivo.
  - Si no hay exploración pero existe `deliveryAddress`, se propone como valor inicial con la etiqueta «Tu dirección
    guardada». Es una elección explícita del cliente y sigue sin autorizar nada.
- **Fuente de localidades [PENDIENTE P4]:**
  - **Recomendada:** una lista estática empaquetada de localidades de Argentina (nombre, provincia y centroide),
    obtenida de datos abiertos oficiales (Georef / BAHRA-INDEC).
    - Se carga sólo al abrir el buscador y la búsqueda es local (normaliza tildes).
    - No envía a terceros lo que el cliente escribe y no agrega dependencias en tiempo de ejecución.
    - **A verificar al implementar:** licencia y atribución, y el tamaño final (estimado en cientos de KB sin comprimir).
  - **Alternativas descartadas o menos convenientes:**
    - Nominatim (búsqueda directa): su política de uso no admite autocompletado y envía lo escrito a un tercero;
    - API de Georef en tiempo real: dependencia externa en cada búsqueda.
- **Acceso directo por slug:** siempre accesible, también sin ubicación (A8).
- **Sin rediseño de búsqueda:** el texto, el rubro y el orden de `GET /api/negocios` no cambian (T7-F8 queda aparte).

## 13. Auditoría y límites de ubicación (D8)

### Clasificación en la calibración

- Es una **corrección** si la distancia a la ubicación anterior es `≤ ubicacionCambioLibreMetros` y es un **cambio** si
  es mayor.
- La primera calibración es `calibracion_inicial` y no cuenta.

### Flujo transaccional

`PATCH calibrarUbicacion` se ejecuta en una sola transacción:
1. leer el negocio y la versión;
2. clasificar;
3. si es un **cambio**, contar las filas `contabiliza` de la ventana y restar las excepciones vigentes; si alcanza el
   máximo → `429 UBICACION_LIMITE_CAMBIOS`, con el mensaje «Comunicate con soporte»;
4. si la cobertura es personalizada, revalidar D2 y D13 contra el nuevo centro:
   - si sigue siendo válida → se **conserva** sin moverla y se avisa;
   - si no → `409 COBERTURA_INVALIDA_CON_NUEVA_UBICACION`, salvo que el dueño haya elegido explícitamente
     `coberturaAccion: "restablecer"`;
5. actualizar con CAS;
6. insertar en `CambioUbicacionNegocio`;
7. `auditLogWithClient` (sin coordenadas; distancia redondeada);
8. si `distancia ≥ ubicacionAlertaMetros` o se usó el último cambio permitido → `notifySuperadmins`.

### Regla de diseño ante el cambio de ubicación [DISEÑO, confirmable en P2]

- Nunca se traslada, elimina ni restablece en silencio una cobertura personalizada: o sigue siendo válida y se conserva,
  o el dueño elige restablecerla.
- La cobertura **automática** sigue al nuevo centro por definición (D12).

### Autoridad de SuperAdmin

- Recibe la alerta y revisa.
- Puede conceder una excepción (un cambio adicional, con motivo).
- Ante un abuso usa la suspensión existente.
- No hay bloqueo automático por alerta.

## 14. Activación gradual (D9)

| Modo | Exploración y descubrimiento | Pedidos de retiro y delivery | Pedidos de mesa e internos |
|---|---|---|---|
| `OFF` (al publicar) | igual que hoy; sin selector | igual que hoy; no se pide GPS | sin cambios |
| `OBSERVE` | selector visible; los negocios fuera de la zona explorada se **etiquetan** y van al final, **sin ocultarse** | se pide la ubicación actual al confirmar; **nunca bloquea**; se registra `coberturaEstado` y el log sanitizado | sin cambios |
| `ENFORCE` | los negocios configurados fuera de la zona explorada se **ocultan** del listado, promociones y promocionados; favoritos y acceso directo con aviso | compuerta activa (§7); negocios sin adaptar según el plazo (§15) | sin cambios |

- Los cambios de modo los hace el SuperAdmin:
  - con el patrón de modo de stock: `from` esperado, transiciones permitidas, motivo y CAS;
  - con auditoría transaccional `cobertura.modo_cambiado`;
  - con efecto en el request siguiente, sin despliegue.
- Transiciones permitidas: `OFF ↔ OBSERVE`, `OBSERVE ↔ ENFORCE` y `ENFORCE → OFF` (emergencia).
- `OBSERVE → ENFORCE` exige que `coberturaAdaptacionInicio` y `coberturaAdaptacionDias` estén definidos.
- Al pasar a `OBSERVE` por primera vez se fija `coberturaAdaptacionInicio`, si P1 lo aprueba así, y se notifica a los
  dueños sin ubicación confirmada.
- Las condiciones objetivas para cada transición están en §22 (P3).

## 15. Estrategia de adaptación (dos negocios reales)

- **Plazo de cada negocio:** `vence = max(coberturaAdaptacionInicio, fecha de aprobación del negocio) +
  coberturaAdaptacionDias`.
  - Se calcula, sin columnas por negocio, y cubre también a los negocios nuevos.
  - La fecha de aprobación: si no existe un campo explícito, se usa `createdAt` (se verifica al implementar).
- **Avisos:**
  1. banner permanente en el panel del dueño mientras no esté confirmado y el modo no sea `OFF`;
  2. una notificación (`Notificacion` + push existente) al iniciar el plazo;
  3. **coordinación directa del operador con Paola Vinal y Mody.** Al ser sólo dos negocios reales, no hace falta un
     sistema de recordatorios automáticos ni un cron.
- **Dentro del plazo (ENFORCE):** el negocio sin adaptar opera como hoy, sin compuerta (`coberturaEstado = "en_plazo"`).
- **Vencido sin adaptar [PENDIENTE P1, recomendación]:**
  - visible por enlace directo y favoritos, con el catálogo visible;
  - oculto del listado general;
  - sin pedidos públicos de retiro y delivery;
  - **mesa intacta**;
  - se rehabilita solo al confirmar la ubicación;
  - nunca se suspende, oculta del panel ni elimina.
- **Negocios de demostración:** mismo mecanismo, sin excepciones. Para conservar su utilidad, el operador puede confirmar
  su ubicación por el flujo normal antes del vencimiento. Esa decisión es del operador; el sistema no lo hace solo.

## 16. Observabilidad y privacidad

**Log sanitizado `[Cobertura] order_check`:**
- negocio con id corto, método, modo y `estadoUbicacion`, `estadoDestino`, `codigo`, `bloqueado`;
- distancia al borde redondeada a 50 m y precisión redondeada a 10 m.
- **Nunca** contiene coordenadas del cliente ni del negocio, dirección, IP, cookie ni sesión.

**Otros registros:**
- la exploración no se registra (tampoco la de errores con coordenadas);
- la auditoría del dueño y de SuperAdmin no contiene coordenadas;
- **métrica durable:** `Pedido.coberturaEstado`, agregado con un script de solo lectura (sólo conteos por estado, modo y
  negocio, sin datos personales);
- los rechazos de `ENFORCE` sólo quedan en logs: no crean filas.

**Diagnóstico:** el código de rechazo es estable (cliente ↔ log ↔ certificación). La `ubicacionActual` nunca se guarda.

## 17. Riesgos

| Riesgo | Mitigación por diseño (sin ampliar el alcance) |
|---|---|
| GPS falsificable (emuladores, extensiones) | aceptado y documentado; la compuerta encarece el abuso pero no lo impide; los límites de pedidos existentes se siguen consumiendo en cada intento |
| **Escritorio y notebooks con precisión baja** (ubicación por IP o Wi-Fi, a menudo > 200 m) → rechazos `imprecisa` honestos | se mide en `OBSERVE` (tasa de `imprecisa`) antes de `ENFORCE`; mensaje con pasos; el umbral es un parámetro (D4 aprobado; un ajuste requiere nueva decisión) |
| permiso denegado de forma persistente o iOS pidiendo permiso en cada sesión | instrucciones por plataforma; la exploración y el catálogo siguen funcionando |
| cambio concurrente de ubicación o cobertura mientras hay un carrito abierto | la autorización se evalúa con la configuración vigente al crear el pedido: evaluación temprana + reevaluación dentro de la transacción; la cotización no autoriza |
| replay idempotente rechazado por una lectura distinta | si ya existe un pedido para la clave, no se reevalúa la cobertura; `ubicacionActual` fuera de la huella |
| regresión de delivery | discriminador `origen` en lugar de una segunda regla; pruebas de equivalencia; la cotización pública sin cambios de campos |
| negocios de demostración invisibles tras el plazo | aviso al operador en el plan de activación; confirmación por el flujo normal |
| dueño que se excluye o configura una cobertura absurda | D13 + 20 km + validación de geometría en el servidor |
| abuso de cambios de ubicación | D8: contador transaccional, alerta y excepción de SuperAdmin |
| tamaño del dataset de localidades | carga diferida; se mide al implementar (P4) |
| límites de pedidos en memoria (se reinician en cada despliegue) | preexistente; no se agrava |

## 18. Rendimiento

- **Inicio y listado:** `GET /api/negocios` no cambia. La evaluación va por `POST /api/negocios/cobertura` en lotes de
  50 (helper de lotes generalizado desde `delivery-precios-batch.ts`):
  - una consulta por lote (`select id, lat, lng, ubicacionCalibradaEn, coberturaPoligono`) más una lectura de
    `ConfigPlataforma`;
  - prefiltro O(1) por haversine al centro (si la distancia es mayor que `coberturaDistanciaMaxMetros`, queda fuera sin
    polígono), y punto en polígono sólo para los cercanos;
  - cobertura automática: 32 vértices con trigonometría por negocio, con caché en memoria por `(lat, lng, radio, n)` del
    proceso.
- **Sin N+1:** los favoritos y los promocionados reutilizan el mismo lote.
- **Pedido:**
  - una lectura de `ConfigPlataforma` antes de la transacción (o en la misma consulta de la tarifa);
  - una relectura pequeña del negocio dentro de la transacción;
  - cálculo puro de microsegundos.
- **Dueño:** validación O(n²) con n ≤ 100, despreciable.
- **Railway:** sin servicios nuevos, sin dependencias nuevas de servidor y sin PostGIS. El dataset de localidades es un
  archivo estático.
- **Escala futura:** con miles de negocios, filtrado en el servidor con paginación (T7-F8) e índice en `lat`, sobre la
  misma autoridad.

## 19. Pruebas automatizadas y CI

Todas son pruebas nuevas, entran al CI obligatorio y se agregan al contrato estático.

- **`src/lib/geo.test.ts` (ampliado):**
  - generación circular (cantidad, inscripción, pérdida máxima y redondeo);
  - distancia al borde (dentro, fuera, sobre un vértice, hemisferio sur);
  - distancia máxima a un vértice.
- **`src/lib/cobertura-comercial.test.ts`:**
  - automática contra personalizada, y sin configurar;
  - cada estado de la ubicación actual, incluida la precisión justo en el umbral (200 contra 200,1);
  - matriz de §7 por método y origen de la cotización;
  - plazo de adaptación (dentro, vencido, negocio nuevo);
  - modos;
  - nunca autorizar por la precisión.
- **`src/lib/cobertura-config-validation.test.ts`:** cada motivo de §7 (vértice a 20 km ± 1 m, negocio sobre el borde,
  autointersección).
- **`src/app/api/negocio/cobertura/route.test.ts`:** permisos (sin sesión, empleado, dueño), CAS 409 y auditoría sin
  coordenadas.
- **`src/app/api/negocio/config/route.ubicacion-limites.test.ts`:**
  - corrección contra cambio;
  - límite 429 y excepción;
  - cobertura conservada o 409 o restablecida;
  - transaccionalidad (sin fila sin auditoría);
  - alerta a SuperAdmin.
- **`src/app/api/negocios/cobertura/route.test.ts`:** validación de entrada (400), máximo de ids, `no-store`, sólo
  estados y sin registro de coordenadas.
- **`src/app/api/pedidos/route.cobertura.test.ts`:**
  - retiro y delivery dentro, fuera, ausente, imprecisa e inválida en los tres modos;
  - **ningún pedido, reserva, movimiento ni consumo de la clave al rechazar**;
  - replay idempotente;
  - mesa sin cambios;
  - zonas superpuestas y zonas históricas en borrador sin cambios;
  - `coberturaEstado` correcto;
  - plazo vencido.
- **`src/app/api/superadmin/config/route.cobertura.test.ts`:** transiciones permitidas y prohibidas, `from` obsoleto,
  concurrencia y auditoría.
- **`src/lib/t7-f18-bcd-static-contract.test.ts`:**
  - inventario de los creadores de pedidos (la compuerta sólo en `POST /api/pedidos`, para retiro y domicilio);
  - la exploración nunca se envía como `ubicacionActual`;
  - sin coordenadas en los logs de cobertura;
  - el proxy sin cambios;
  - `resolveDeliveryQuote` sigue siendo la única autoridad de delivery;
  - `geo.ts` sigue siendo la única geometría;
  - pruebas en el workflow.
- **Regresión de F18-A:** se conservan todas las pruebas existentes (135 pasos del CI); ninguna se debilita.
- **Migración:** prueba de contrato del SQL (columnas, CHECK, sin `UPDATE` ni `DELETE`).
- **En local** sólo se corren las pruebas nuevas y las afectadas, `bunx tsc` y `bunx eslint` de lo tocado. La suite
  completa y el build corren en el CI de GitHub.

## 20. Certificación funcional manual consolidada (una sola, en TESTING)

Se hace con datos ficticios y un negocio de prueba propio. Los pedidos de evidencia se agrupan: un retiro y un delivery
permitidos, más pedidos de `OBSERVE` reutilizados. **No se repiten las 31 pruebas de F18-A**, salvo los puntos de
regresión que este cambio toca.

- **Bloque A, dueño (8):**
  1. confirmar la ubicación;
  2. ver la cobertura automática de 10 km;
  3. personalizar (arrastrar, eliminar y agregar vértices) y guardar;
  4. rechazos: autointersección, vértice a más de 20 km, local excluido;
  5. restablecer la automática;
  6. recalibrar: corrección menor, cambio con la personalizada válida (se conserva) y cambio con la personalizada
     inválida (409 → restablecimiento explícito);
  7. límite de cambios y alerta a SuperAdmin;
  8. un empleado no tiene acceso.
- **Bloque B, SuperAdmin (4):** parámetros; `OFF → OBSERVE → ENFORCE`; apagado rápido `ENFORCE → OBSERVE`; excepción de
  ubicación.
- **Bloque C, exploración (6):**
  1. selector por GPS, por mapa y por localidad;
  2. `OBSERVE`: etiqueta sin ocultar;
  3. `ENFORCE`: ocultación;
  4. favorito fuera de cobertura con aviso;
  5. acceso directo por slug desde fuera;
  6. promociones.
- **Bloque D, pedidos en `ENFORCE` (8):**
  1. retiro dentro → 201;
  2. retiro fuera → 403 sin pedido;
  3. delivery simple con el destino fuera de la cobertura → 403;
  4. delivery por zonas con el destino en una zona que excede la cobertura → 201;
  5. ubicación actual fuera → 403;
  6. permiso denegado → 403 con instrucciones;
  7. precisión baja → 403, si el navegador permite simularla; si no, cubierto por el CI;
  8. negocio sin adaptar en plazo → permitido; con el plazo vencido (fecha pasada en TESTING) → 403.
  - **En `OBSERVE`,** dos de estos intentos se crean con `coberturaEstado` registrado.
- **Bloque E, regresión (5):** pedido de mesa con geocerca; venta de Caja y Terminal; pedido de Mozo; seguimiento del
  repartidor; cotización pública con las etiquetas «Gratis», «Calculando…» y «No disponible».
- **Evidencia:**
  - HTTP y logs sanitizados;
  - un script de solo lectura que verifica que los rechazos no crearon pedidos, reservas, movimientos ni claves;
  - los valores de `coberturaEstado`, las filas de `CambioUbicacionNegocio` y la auditoría;
  - la integridad de los importes de los pedidos de evidencia.
- **Ubicación simulada:** la «ubicación actual» se simula con la herramienta de sensores del navegador (lat/lng
  configurables). Lo hace el operador; Claude revisa la evidencia.

## 21. Criterios de aceptación

1. Con `OFF`, el comportamiento es idéntico a `4361ac67` para clientes, pedidos e internos (pruebas de equivalencia +
   bloque E).
2. La autorización geográfica vive sólo en el servidor y una cotización previa nunca autoriza.
3. Los rechazos no crean pedido, reserva, movimiento ni cargo, y no consumen la clave de idempotencia.
4. La exploración nunca autoriza un pedido (contrato estático + bloque C/D).
5. Las reglas de §7 se cumplen exactamente, con `resolveDeliveryQuote` sin cambios de precio ni de zonas.
6. D2 (10/20 km), D4 (200 m, decide el punto), D12 (automática implícita de 32 vértices) y D13 (local dentro) están
   validados en el servidor.
7. Mesa, Caja, Terminal, Mozo, Salón y seguimiento quedan sin cambios.
8. El paso de `ENFORCE` a `OBSERVE` u `OFF` tiene efecto inmediato, sin despliegue y con auditoría.
9. No hay coordenadas del cliente en logs, base ni auditoría; la ubicación del negocio sólo aparece como distancia
   redondeada.
10. Una única migración aditiva, ensayada, con respaldo y verificador; el rollback de código es posible.
11. CI completo en verde, con las pruebas nuevas en el workflow obligatorio, y certificación consolidada aprobada.

## 22. Decisiones pendientes que necesitan autorización del operador

Sólo se plantea lo que sigue abierto. Las recomendaciones son proporcionales a la existencia de **dos negocios reales**.

**P1 — Adaptación (D5)**

| Punto | Alternativas | Recomendación |
|---|---|---|
| Duración | 7 / 14 / 30 días | **14 días** (suficiente para coordinar directamente con dos negocios; los nuevos tienen su propio plazo) |
| Inicio | al publicar · al pasar a `OBSERVE` · fecha manual | **al pasar a `OBSERVE` por primera vez** (lo fija el SuperAdmin, auditado); para los negocios nuevos, desde su aprobación |
| Avisos | banner · notificación · recordatorios automáticos | **banner permanente + una notificación al iniciar + coordinación directa del operador**; sin cron de recordatorios |
| Tratamiento al vencer | seguir operando · sólo enlace directo sin pedidos públicos · ocultar | **sólo enlace directo y favoritos, sin pedidos públicos de retiro y delivery; mesa intacta; se rehabilita al confirmar** |

**P2 — Cambios de ubicación (D8)**

| Punto | Recomendación |
|---|---|
| Corrección libre (no cuenta) | ≤ **500 m** |
| Cambios permitidos | **3 por cada 30 días** (ventana móvil) |
| Alerta a SuperAdmin | cambio ≥ **2 km**, o al usar el último cambio permitido |
| Revisión | la alerta no bloquea; el SuperAdmin revisa y decide |
| Autoridad de SuperAdmin | conceder un cambio adicional con motivo (auditado); suspensión existente ante abuso; **no** edita polígonos de terceros |
| Cobertura personalizada al cambiar la ubicación | se conserva si sigue siendo válida (D2/D13); si no, el dueño elige restablecerla (nunca en silencio) — confirmar |

**P3 — Activación gradual (D9)**

| Transición | Condiciones objetivas recomendadas |
|---|---|
| `OFF → OBSERVE` | publicación verificada en Production (CI, despliegue, migración, smokes) + operador informado a Paola Vinal y Mody |
| `OBSERVE → ENFORCE` | (1) los dos negocios reales con la ubicación confirmada y la cobertura revisada; (2) **≥ 7 días** en `OBSERVE`; (3) revisión de todos los `coberturaEstado` de los pedidos de los negocios reales en la ventana; (4) tasa de «se habría bloqueado» **≤ 5 %**, con cada caso explicado (permiso, precisión o realmente fuera); (5) plazo de adaptación definido; (6) autorización expresa del operador |
| Métricas | conteos por estado, modo y negocio de `Pedido.coberturaEstado` (script de solo lectura) + logs `[Cobertura]` |
| Incidencias | cualquier bloqueo de un cliente legítimo confirmado → `ENFORCE → OBSERVE` inmediato por el SuperAdmin, sin despliegue; análisis y nueva decisión |
| Desactivación rápida | sí: un cambio de modo auditado, con efecto en el request siguiente; `OFF` como emergencia |
| Descubrimiento | `OBSERVE` etiqueta sin ocultar y `ENFORCE` oculta (§14) — confirmar |

**P4 — Fuente de la búsqueda de localidades (D10, fuente «a definir en su etapa»)**
- **Recomendación:** una lista estática empaquetada desde datos abiertos oficiales, con la licencia y la atribución
  verificadas al implementar.
- **Alternativas:** Nominatim (política y privacidad) o la API de Georef en tiempo real (dependencia externa).

## 23. Archivos y componentes que previsiblemente cambian

**Reutilizados sin cambios:**
- `pointInPolygon`, `haversineDistanceMeters` y `validarPoligono` (`geo.ts`);
- `getFreshClientLocation`, `LocationMapPicker`, `notifySuperadmins` y `auditLogWithClient`;
- el patrón de modo de `stock-lifecycle.ts` y el patrón de lotes de T20-DK2;
- `mesa-geofence.ts` y el seguimiento de repartidores.

**Modificados:**
- `prisma/schema.prisma`;
- `src/lib/geo.ts`: primitivas nuevas;
- `src/lib/delivery-coverage.ts`: discriminador `origen`, sin cambio de regla;
- `src/lib/platform-settings.ts`: lectura de parámetros y cambio de modo con CAS;
- `src/lib/delivery-precios-batch.ts`: helper de lotes generalizado;
- `src/app/api/pedidos/route.ts`: compuerta, reevaluación en la transacción y `coberturaEstado`;
- `src/app/api/negocio/config/route.ts`: calibración transaccional con D8 y D13;
- `src/app/api/negocios/[slug]/route.ts`: estado público de cobertura;
- `src/app/api/superadmin/config/route.ts`;
- `src/components/business/delivery-zones-section.tsx`: usa el editor extraído;
- `src/components/business/config-tab.tsx`;
- panel del dueño: banner;
- `src/components/superadmin/configuracion-tab.tsx`;
- `src/app/cliente/page.tsx`, `src/components/home/promoted-businesses-section.tsx` y
  `src/components/client/client-favorites-panel.tsx`;
- `src/app/n/[slug]/page.tsx`;
- `src/components/cart/cart-panel.tsx`: `ubicacionActual` y mensajes;
- `.github/workflows/f10-b2-2-e-testing.yml`.

**Nuevos e imprescindibles:**
- `prisma/migrations/…_t7_f18_bcd_cobertura_comercial/`;
- `src/lib/cobertura-comercial.ts` y `src/lib/cobertura-config-validation.ts`;
- `src/app/api/negocio/cobertura/route.ts` y `src/app/api/negocios/cobertura/route.ts`;
- `src/app/api/superadmin/negocios/[id]/ubicacion-excepcion/route.ts`;
- `src/components/maps/polygon-map-editor.tsx` (extraído) y `src/components/business/cobertura-comercial-section.tsx`;
- `src/store/exploracion-store.ts`, `src/components/location/exploration-location-selector.tsx` y
  `src/hooks/use-cobertura-exploracion.ts`;
- `src/lib/localidades-busqueda.ts` + el dataset estático (según P4);
- las pruebas de §19 y un script de solo lectura para la evidencia y las métricas (`scripts/qa/…`, fuera del CI).

**Alternativas descartadas:**

| Alternativa | Motivo |
|---|---|
| PostGIS, turf u otro motor | A1; innecesario a esta escala |
| Persistir el polígono automático (backfill) | D12 aprobado: implícito, sin escribir filas ni respaldar datos |
| Filtrar el descubrimiento en el servidor con paginación ahora | `GET /api/negocios` no pagina y T7-F8 rediseña la búsqueda; el patrón de lotes certificado alcanza para el volumen actual |
| Contar los cambios de ubicación desde `AuditLog` | *best-effort*: no sirve como límite |
| Guardar las coordenadas anteriores y nuevas del negocio | innecesario y posiblemente personal (domicilio); basta la distancia |
| Una segunda regla para «zonas activas» | duplicaría `resolveDeliveryQuote`; se usa el discriminador |
| Un límite propio de rechazos por cobertura | los límites existentes ya se consumen en cada intento; se reconsiderará con los datos de `OBSERVE` |
| Recordatorios automáticos (cron) | desproporcionado con dos negocios reales |
| Editor de cobertura separado | A2/D11: reutilizar el lienzo existente |

## 24. Orden de implementación interna recomendado

Es un solo ciclo, con commits por subetapa y una única certificación y publicación.

1. **Primitivas y autoridad puras:** `geo.ts`, `cobertura-comercial.ts`, `cobertura-config-validation.ts`, discriminador
   `origen` + pruebas.
2. **Esquema:** migración, lectura de parámetros y modo en `platform-settings.ts` + pruebas de contrato.
3. **Backend del dueño:** `negocio/cobertura`, calibración transaccional con D8/D13, excepción de SuperAdmin, alertas +
   pruebas de rutas.
4. **Compuerta de pedidos:** `ubicacionActual`, evaluación temprana, reevaluación en la transacción, `coberturaEstado`,
   replay + pruebas.
5. **Superficies públicas:** `negocios/cobertura` (lotes), `negocios/[slug]` + pruebas.
6. **Editor compartido:** extracción + arrastrar y eliminar vértices (zonas de delivery sin cambio de semántica) +
   sección de cobertura del dueño + banner.
7. **SuperAdmin:** parámetros, modo y excepciones en `configuracion-tab`.
8. **Cliente:** store y selector de exploración (GPS, mapa y localidades), listado, promociones, favoritos, página del
   negocio y carrito.
9. **Contrato estático y workflow;** documentación.
10. **Validación y puesta en TESTING:**
    1. revisión independiente;
    2. CI;
    3. respaldo de TESTING;
    4. ensayo de la migración;
    5. despliegue en TESTING;
    6. certificación consolidada (§20) con TESTING en los tres modos;
    7. publicación en Production **en `OFF`**;
    8. activación por configuración según P3.

## Hallazgos y observaciones que siguen registrados (sin ampliar el alcance)

- F-T7-22 (IP), F-T7-23 (deuda de pruebas), F-T7-26 (mesas-public, diseño de BUG-003) y F-T7-27 (rechazos del proveedor
  de push, antes de T7-F6).
- Cotizaciones sin vigencia temporal.
- Precio informativo del encabezado sin dirección.
- Riesgo menor del timeout local del contrato estático.
- Comportamiento histórico de las zonas en borrador.
- **Observación de burger-tigre:** su ubicación guardada aparentemente no está cubierta por sus zonas de delivery. Es un
  dato del negocio; no es una regresión confirmada ni una regla de cobertura comercial.
- **Dependencias con F18-B/C/D: ninguna imprescindible.**
  - La compuerta no usa la IP: no depende de F-T7-22.
  - La cotización no autoriza: no depende de la vigencia de las cotizaciones.
  - F-T7-26 y F-T7-27 no intervienen.
