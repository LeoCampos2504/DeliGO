# T7-F18-B/C/D — Cobertura comercial integrada · diseño técnico consolidado (2026-12-03)

## Historial del documento

1. **Versión inicial:** «T7-F18-B/C/D — Inicio de cobertura comercial integrada» (commit `d6a2bf69`).
2. **Versión consolidada (esta):** «T7-F18-B/C/D — Aprobación comercial y revisión técnica definitiva».
   - Incorpora P1–P4 **aprobadas** con las modificaciones del operador.
   - Resuelve las precisiones técnicas obligatorias: §7 GPS, §8 geometría, §13 desplazamientos acumulativos, §14
     concurrencia e idempotencia, §16 observabilidad y privacidad, §5 migración y §12 localidades.
3. **Implementación integrada (2026-12-03):** «T7-F18-B/C/D — Implementación integrada autorizada tras revisión
   independiente» (revisión del diseño `bf51c8bf`: APPROVED_WITH_TECHNICAL_CORRECTIONS).
   - Las correcciones §2.1–§2.9 de la revisión y la implementación efectiva están en **§25**; prevalecen sobre las
     secciones anteriores donde difieran (p. ej., §4: los parámetros son constantes, no columnas; §14: sin rechazo
     temprano).
   - La matriz §20 se actualizó con los casos que agregan esas correcciones.

## Alcance y punto de partida

- **Sólo diseño:** sin código funcional, sin migraciones, sin despliegues y sin acceso a datos de Production. No se
  modifica `main` ni `testing-codex`.
- **Baseline inspeccionado:** `4361ac679181a5c74cb3af46067a23bdc67f8f64` (= `main` = `testing-codex` = Production, tag
  `prod-2026-12-03-4361ac67`). Las referencias `archivo:línea` corresponden a esa versión.
- **Rama:** `codex/t7-f18-bcd-cobertura-comercial`.
- **Diseño de base:** complementa a `T7_F18_DISENO_COBERTURA.md` (diseño consolidado y D2–D13 aprobadas). No reabre
  ninguna decisión comercial.

## Convención

- **[APROBADO]** decisión del operador.
- **[DISEÑO]** regla técnica que se adopta porque no altera ninguna decisión comercial.
- **[POLÍTICA]** constante de código que materializa un valor aprobado; se cambia sólo con una nueva decisión y una
  publicación.

---

## 0. Decisiones comerciales

**Aprobadas previamente:** A1–A11 y D2, D4–D13 (`T7_F18_DISENO_COBERTURA.md` §0 y §11). Se conservan íntegras.

### Aprobadas en esta ronda (2026-12-03)

**P1 — Adaptación [APROBADO]**
- **Plazo de 14 días** desde la **primera activación de `OBSERVE`**.
- El plazo **no se reinicia** al alternar entre modos.
- Banner de advertencia al dueño y notificación.
- Coordinación directa con **Paola Vinal y Mody**, los únicos negocios reales de Production.
- **Durante el plazo:** los negocios sin ubicación confirmada conservan su operativa pública histórica.
- **Vencido el plazo, y sólo en `ENFORCE`,** los negocios sin ubicación confirmada:
  - no aparecen en el listado comercial general;
  - siguen accesibles por enlace directo y favoritos, con aviso;
  - no aceptan nuevos pedidos públicos de retiro ni de delivery;
  - conservan las operaciones internas y los pedidos de mesa, sujetos a sus reglas y geocercas.
- **En `OFF` y `OBSERVE`, el vencimiento nunca bloquea.**
- Nunca se modifican las coordenadas existentes ni se las considera confirmadas.

**P2 — Cambios de ubicación [APROBADO con control acumulativo]**
- Correcciones de **hasta 500 m** exentas del límite ordinario, siempre auditadas.
- **3 cambios ordinarios en una ventana móvil de 30 días.**
- **Alerta a SuperAdmin desde 2 km.**
- Excepción autorizada por SuperAdmin.
- Auditoría transaccional.
- Protección contra desplazamientos acumulativos (§13).
- **Cobertura personalizada:** se conserva si sigue siendo válida; si no, se exige corregirla o restablecerla. Nunca se
  restablece, traslada ni elimina en silencio. Nunca queda guardado un estado inconsistente, y la ubicación y la
  cobertura se resuelven de forma atómica.

**P3 — Activación gradual [APROBADO con modificaciones]**
- Tres modos: `OFF`, `OBSERVE` y `ENFORCE`. Production recibe la implementación en `OFF`.
- **`ENFORCE` exige:**
  - Paola Vinal y Mody con su ubicación confirmada;
  - **≥ 7 días efectivos** de `OBSERVE`;
  - análisis de los motivos de rechazo y revisión específica de los posibles rechazos injustificados;
  - ninguna incidencia relevante sin resolver;
  - **autorización manual y expresa del operador.**
- **El 5 % no es un umbral:** sólo un indicador informativo, junto con las cantidades absolutas y los motivos.
- Nunca hay activación automática por plazo o por métrica.
- Se puede volver de inmediato a `OBSERVE`.
- **GPS:** se mantiene el límite de 200 m, sin excepciones automáticas para computadoras de escritorio.
- Las métricas cubren los **intentos** además de los pedidos creados (§16).
- **En `OBSERVE`,** un problema exclusivamente del GPS nunca impide un pedido válido según las reglas históricas.

**P4 — Localidades [APROBADO]**
- Lista estática de localidades argentinas basada en datos abiertos oficiales, con la fuente, la licencia, el tamaño, la
  atribución, la versión y la actualización documentadas (§12).
- La búsqueda es parcial, admite tildes y mayúsculas indistintamente, desambigua nombres similares y muestra la
  provincia.
- Cada localidad tiene una coordenada de referencia, que **sólo sirve para explorar**.
- No hay una API externa por cada búsqueda.
- Se mantienen el mapa y el GPS.
- No se implementa la búsqueda avanzada de T7-F8.

### Aclaración del operador sobre Production [APROBADO, registro definitivo]

- **Paola Vinal y Mody son los únicos negocios reales.** Los otros 11 registrados son de demostración.
- **Agregados históricos:** 13 negocios (13 aprobados, 12 activos). De los activos, 1 tiene la ubicación confirmada, 8
  tienen coordenadas válidas sin confirmar y 3 no tienen coordenadas.
  - **No** representan clientes comerciales afectados.
  - No se asume cuál de los dos reales tiene la ubicación confirmada.
- **Negocios de demostración:**
  - no se eliminan, desactivan ni modifican;
  - no reciben excepciones permanentes;
  - no hay un sistema de demostraciones en esta etapa.
- No se consulta la base de Production.

**Decisiones pendientes:** ninguna indispensable. Todas las precisiones se resolvieron técnicamente (§22).

## 1. Análisis del estado actual del código (baseline `4361ac67`)

### Base geográfica certificada en F18-A

- **`src/lib/geo.ts`:**
  - `pointInPolygon` (`:48`): ray-casting en el plano lat/lng, con borde semiabierto determinista fijado por pruebas;
  - `haversineDistanceMeters` (`:65`): esfera de 6 371 000 m, implementación única;
  - `isFiniteCoordinate` (`:21`);
  - `validarPoligono` (`:153`): 3 vértices como mínimo y un máximo configurable; tolera duplicados consecutivos y el
    cierre repetido; rechaza polígonos degenerados (menos de 1 m²) y autointersecciones; usa una proyección local
    equirectangular.
- **`src/lib/delivery-coverage.ts` `resolveDeliveryQuote`:** autoridad única de delivery para pedidos, la cotización
  pública y el descubrimiento.
- **`src/lib/delivery-config-validation.ts`:** validación antes de escribir, con 50 zonas y 100 vértices como máximo y
  sin límites de distancia para las zonas de delivery.
- **`src/lib/mesa-geofence.ts`:** 200 m de radio y 150 m de precisión, con `enforce` como constante. Plantilla de
  evaluación: entrada no confiable, la precisión nunca se suma y el log se sanitiza.
- **`src/lib/client-geolocation.ts` `getFreshClientLocation`:** `enableHighAccuracy`, `maximumAge: 0`, 12 s de espera;
  nunca persiste.

### Ubicación del negocio

- `lat`/`lng` y `ubicacionCalibradaEn` (confirmada si no es nula).
- El único escritor es `PATCH /api/negocio/config` con `calibrarUbicacion: true` (`route.ts:359–405`):
  - **no** es transaccional: lee y actualiza en dos sentencias;
  - la auditoría es *best-effort* y no registra coordenadas;
  - no tiene límites.
- Sólo la sesión del dueño escribe (`user.type === "negocio"`).
- `GET /api/negocios/[slug]` ya expone `lat`/`lng` (`:499`).
- `Negocio` tiene `createdAt` pero **no** una fecha de aprobación.

### Configuración y modos

- `ConfigPlataforma` es una fila única con clave `platform`.
- **Patrón reutilizable:** `cambiarModoReservaStock` (`stock-lifecycle.ts:1030`):
  - transiciones permitidas y un `from` esperado;
  - CAS con `updateMany(... updatedAt)`;
  - auditoría transaccional con motivo.
- `SELECT … FOR UPDATE` en SQL crudo ya se usa en servicios transaccionales (por ejemplo,
  `caja-devoluciones-service.ts:293`).

### Auditoría y avisos

- `auditLog()` es *best-effort* y `auditLogWithClient(tx, …)` es transaccional.
- `notifySuperadmins(tx, …)` y `Notificacion` con push.

### Descubrimiento

- `GET /api/negocios` trae todos los aprobados, sin geografía ni paginación.
- **Patrón de privacidad y lotes T20-DK2:** `POST /api/negocios/delivery-precios` (coordenadas en el cuerpo, 50 ids
  como máximo) con `fetchDeliveryPreciosBatched`.
- El prefijo `/api/negocios` ya es público en el proxy.
- **El inicio usa una sola ubicación** (`useCartStore.deliveryAddress`) como zona explorada y como destino. Hay que
  separarlas.

### Pedidos

- `POST /api/pedidos` es el único creador de pedidos de retiro y domicilio; Mozo y la ocupación de mesa sólo crean
  pedidos de mesa, y Caja y Terminal usan ventas.
- Orden de validación:
  1. idempotencia: bloqueo `(negocioId, key)` y búsqueda previa (`:1296–1316`);
  2. límites `orderAccount`/`orderIp`/`orderBusiness`, consumidos en cada intento (`:1335`);
  3. geocerca de mesa (`:1447`);
  4. `ofreceRetiro` (`:1540`);
  5. `ofreceDelivery` + `resolveDeliveryQuote` (`:1551–1587`);
  6. transacción con *replay* idempotente y comprobación de huella (`:1740`).

### Editor

- `delivery-zones-section.tsx` con un `ZoneMapDialog` interno de Leaflet que sólo agrega vértices o limpia la zona.
- `LocationMapPicker` y `LocationPickerInline`.
- Nominatim sólo para geocodificación inversa desde el navegador.
- No existe búsqueda de localidades.

## 2. Arquitectura

```
geo.ts (primitivas)  ──►  cobertura-comercial.ts (autoridad y política puras: sin BD, sin fetch)
                                 │
     ┌──────────────────┬────────┼─────────────────┬────────────────────────┐
     ▼                  ▼        ▼                 ▼                        ▼
POST /api/pedidos  POST /api/negocios/  GET/PUT /api/negocio/  PATCH /api/negocio/config   SuperAdmin
(compuerta)        cobertura (lotes)    cobertura (dueño)      (calibración D8 + D13)      (modo, parámetros, excepción, resumen)
```

**`geo.ts` agrega primitivas sin política:**
- `generarPoligonoCircular(centro, radioM, n)`;
- `distanciaAlBordeMetros(punto, poligono)`, con la misma proyección local que `validarPoligono`;
- `distanciaMaximaAVertice(centro, poligono)`.

**`cobertura-comercial.ts` es la autoridad única:**
- `resolverCobertura(negocio, parametros)` y `evaluarPunto(cobertura, punto)` para la exploración;
- `evaluarLecturaGps(lectura, parametros)` (§7);
- `autorizarPedido(...)` (§9 bis): decisión pura;
- `estadoAdaptacion(...)` (§15);
- `validarCoberturaPersonalizada(...)` (§8);
- `clasificarCambioUbicacion(...)` (§13);
- las constantes **[POLÍTICA]** de D8, P1 y GPS.

**Modo:** `ConfigPlataforma.coberturaModo` (`OFF | OBSERVE | ENFORCE`) se lee **en cada request**, sin caché.

## 3. Autoridades y responsabilidades

| # | Autoridad | Responsabilidad | Nunca |
|---|---|---|---|
| 1 | Ubicación de exploración (`ubicacionExploracion`, en el dispositivo) | filtrar y etiquetar el descubrimiento | autoriza pedidos ni cambia direcciones |
| 2 | Lectura GPS al confirmar (`ubicacionActual`) | autorizar retiro y delivery en el servidor | se guarda ni se registra en claro |
| 3 | Dirección de entrega (`deliveryAddress`) | destino y precio (`resolveDeliveryQuote`) | cambia la exploración sin una acción explícita |
| 4 | Ubicación confirmada del negocio | centro de la cobertura automática, referencia de D13 y de D8 | se confirma sola |
| 5 | Cobertura comercial | desde dónde se puede pedir | limita zonas de delivery ni geocercas de mesa |
| 6 | Zonas de delivery | adónde se entrega y precio | reciben límites de 10/20 km o cambian su convención de borde |
| 7 | Geocerca de mesa | pedidos de mesa | se ve afectada por la cobertura |

**El GPS del navegador es manipulable** (emuladores, extensiones, GPS simulado) y no prueba la presencia física. La
compuerta frena el error honesto y encarece el abuso remoto, sin controles antifraude desproporcionados.

## 4. Modelo de datos definitivo

```prisma
model Negocio {
  // ... existente (lat, lng, ubicacionCalibradaEn sin cambios)
  coberturaPoligono      String?    // JSON [{lat,lng}...] normalizado a 6 decimales; null = automática (D12)
  coberturaActualizadaEn DateTime?  // token de versión del editor (CAS) y de la calibración que la revalida
  cambiosUbicacion       CambioUbicacionNegocio[]
}

model ConfigPlataforma {
  // ... existente
  coberturaModo               String    @default("OFF")  // OFF | OBSERVE | ENFORCE (CHECK)
  coberturaRadioInicialMetros Int       @default(10000)  // D2 [APROBADO]  (CHECK 1000..20000)
  coberturaDistanciaMaxMetros Int       @default(20000)  // D2 [APROBADO]  (CHECK 1000..50000, ≥ radio)
  coberturaVerticesIniciales  Int       @default(32)     // D12 [APROBADO] (CHECK 8..100)
  coberturaPrecisionMaxMetros Int       @default(200)    // D4 [APROBADO]  (CHECK 10..2000)
  coberturaAdaptacionInicio   DateTime?                  // P1: se fija UNA vez en la primera activación de OBSERVE; nunca se reinicia
}

model CambioUbicacionNegocio {      // D8/P2 — registro estructurado append-only, escrito en la misma transacción
  id              String   @id @default(cuid())
  negocioId       String
  fecha           DateTime @default(now())
  tipo            String   // calibracion_inicial | correccion | cambio | excepcion_superadmin (CHECK)
  distanciaMetros Int?     // paso desde la ubicación anterior, redondeado al metro; null en inicial/excepción
  coberturaAccion String?  // conservada | restablecida | personalizada_nueva | null (CHECK)
  alerta          Boolean  @default(false)  // se envió una alerta a SuperAdmin con este registro
  superAdminId    String?  // sólo excepcion_superadmin
  motivo          String?  // sólo excepcion_superadmin (10..500 caracteres)
  negocio         Negocio  @relation(fields: [negocioId], references: [id], onDelete: Cascade)
  @@index([negocioId, fecha])
  @@map("cambios_ubicacion_negocio")
}

model EvaluacionCobertura {         // P3 — métrica de INTENTOS (no sólo de pedidos); sin datos personales
  id                   String   @id @default(cuid())
  fecha                DateTime @default(now())
  negocioId            String
  modo                 String   // OBSERVE | ENFORCE (en OFF no se registra)
  metodo               String   // retiro | domicilio
  resultado            String   // permitido | habria_rechazado | rechazado | replay
  motivo               String   // código estable (§7, §9 bis), p. ej. ok, gps_denegado, gps_impreciso, cliente_fuera, destino_fuera_cobertura, destino_fuera_zona, negocio_sin_adaptar, en_plazo
  lectura              String   // valida | denegado | timeout | no_disponible | no_soportado | invalida | imprecisa | vencida | ausente
  precisionMetros      Int?     // redondeada a 10 m; null si no hubo lectura válida
  distanciaBordeMetros Int?     // sin dirección, redondeada a 50 m, sólo si está fuera
  negocioConfigurado   Boolean
  pedidoId             String?  // pedido creado por este intento (o devuelto en el replay)
  grupoIntento         String?  // sha256(negocioId + idempotencyKey) truncado a 16 hex: agrupa reintentos del mismo checkout
  pedido               Pedido?  @relation(fields: [pedidoId], references: [id], onDelete: SetNull)
  @@index([fecha])
  @@index([negocioId, fecha])
  @@map("evaluaciones_cobertura")
}
```

**Constantes [POLÍTICA] en `cobertura-comercial.ts`** (valores aprobados; no se configuran por negocio ni desde el
cliente):

| Constante | Valor | Origen |
|---|---|---|
| `ADAPTACION_DIAS` | 14 | P1 |
| `CORRECCION_MAX_METROS` | 500 (por paso y en total en la ventana) | P2 |
| `CAMBIOS_MAX` | 3 | P2 |
| `VENTANA_DIAS` | 30 | P2 |
| `ALERTA_METROS` | 2000 (por paso y en total en la ventana) | P2 |
| `GPS_ANTIGUEDAD_MAX_MS` | 120 000 | §7 |
| `BORDE_TOLERANCIA_METROS` | 1 | §8 |
| `RETENCION_EVALUACIONES_DIAS` | 180 | §16 |

**Por qué cada estructura:**
- **Automática implícita:** `coberturaPoligono` nulo, sin escribir filas (D12).
- **`coberturaActualizadaEn`:** evita que se pisen dos sesiones del dueño.
- **Parámetros de cobertura en `ConfigPlataforma`:** D2 los aprobó como configuración de plataforma.
- **D8, P1 y GPS como constantes [POLÍTICA]:** una regla de seguridad no debe poder relajarse con un clic. Se cambian
  por decisión y publicación.
- **`CambioUbicacionNegocio`:** la auditoría actual es *best-effort* y no sirve como contador. Guarda la distancia del
  paso, **nunca las coordenadas** anterior y nueva, porque el negocio puede funcionar en un domicilio.
- **`EvaluacionCobertura`:** mide intentos y motivos, incluidos los que no crean pedido. Reemplaza la columna
  `Pedido.coberturaEstado` de la versión inicial (se descarta por redundante).
- **Sin índice geográfico** con el volumen actual (§18).
- **Sin fecha de aprobación nueva:** el plazo de los negocios nuevos usa `createdAt` (§15).

## 5. Migración propuesta

Una sola migración aditiva: `2026121?????_t7_f18_bcd_cobertura_comercial` (número 74; la fecha se fija al implementar).

- **`negocios`:** `ADD COLUMN "coberturaPoligono" TEXT NULL`, `"coberturaActualizadaEn" TIMESTAMP(3) NULL`.
- **`config_plataforma`:** `ADD COLUMN` con defaults constantes y los CHECK de §4.
  - `coberturaModo` tiene `DEFAULT 'OFF'` y `CHECK IN ('OFF','OBSERVE','ENFORCE')`.
- **`CREATE TABLE cambios_ubicacion_negocio`:** FK en cascada a `negocios`, índice `(negocioId, fecha)` y CHECK de
  `tipo` y `coberturaAccion`.
- **`CREATE TABLE evaluaciones_cobertura`:** FK `SET NULL` a `pedidos`, índices y CHECK de las listas cerradas.
- **Sin `UPDATE`, `DELETE` ni backfill.** Agregar columnas nulas o con default constante en PostgreSQL sólo cambia
  metadatos. La fila `platform` existente toma los defaults, `OFF` incluido. Ningún dato histórico cambia y ninguna
  coordenada se marca como confirmada.
- **Compatibilidad hacia atrás:** el código de `4361ac67` ignora las columnas y tablas nuevas, así que un rollback de
  Railway al despliegue anterior funciona sin tocar la base.
- **Recuperación:** `OFF` es el estado seguro.
  - Si la migración fallara a mitad de camino, Prisma la marca como fallida y el despliegue no arranca: se restaura el
    respaldo.
  - No se escribe una migración destructiva de vuelta.
- **Orden obligatorio** (no se ejecuta en esta etapa):
  1. respaldo de TESTING;
  2. ensayo en un clúster PostgreSQL aislado y efímero restaurado desde ese respaldo (patrón ya usado);
  3. verificador de solo lectura: columnas, defaults, CHECK, conteo de filas antes y después y modo `OFF`;
  4. despliegue en TESTING;
  5. al publicar: respaldo de Production, migración en el despliegue y el mismo verificador.
- **Prueba de contrato del SQL en el CI:** sólo `ADD COLUMN` y `CREATE TABLE/INDEX`, sin `UPDATE`, `DELETE`, `DROP` ni
  `ALTER … TYPE`.

## 6. Compatibilidad con datos existentes

- **Con `OFF`:** el comportamiento es idéntico a `4361ac67` para clientes, pedidos, mesa, Caja, Terminal, Mozo y Salón.
  El dueño puede confirmar su ubicación y preparar la cobertura (P3) sin efecto comercial.
- **Negocios confirmados:** cobertura automática implícita de 10 km.
- **Negocios sin confirmar o sin coordenadas:** quedan `sin_configurar`.
  - Nunca se infiere una cobertura de coordenadas sin confirmar ni de las zonas de delivery.
  - Se tratan según P1 (§15).
- **Delivery:** `resolveDeliveryQuote` no cambia reglas, precios, prioridad de zonas superpuestas, zonas históricas en
  borrador ni la convención de borde semiabierto.
- **Negocios de demostración:** el mismo mecanismo, sin excepciones. Si se quiere conservar su utilidad comercial
  después del plazo, se confirma su ubicación por el flujo normal del dueño. Es una acción del operador; el sistema no
  la hace solo.

## 7. Autoridad GPS (lectura al confirmar) [DISEÑO]

### Cliente (`cart-panel.tsx`)

- **Cuándo se lee:** sólo si `GET /api/negocios/[slug]` informó `cobertura.requiereUbicacionParaPedir` (modo distinto
  de `OFF`) y el método es retiro o domicilio.
- **Cómo:** con `getFreshClientLocation()` **al presionar Confirmar**, con `enableHighAccuracy: true`,
  `maximumAge: 0` (nunca una lectura en caché) y **12 s** de espera. Es la misma utilidad que usa la mesa.
- **Qué envía:**
  - con lectura: `ubicacionActual: { lat, lng, accuracy, capturadaEn: position.timestamp, enviadaEn: Date.now() }`;
  - si falla: `ubicacionActualError: "denegado" | "timeout" | "no_disponible" | "no_soportado"`.
- **El cliente siempre envía el intento,** aun si el GPS falló, así el servidor decide y registra (P3, métricas de
  intentos). En `OBSERVE` el pedido sigue su curso normal.

### Servidor (`evaluarLecturaGps`, autoridad definitiva; nunca confía en validaciones del frontend)

| Condición (en orden) | `lectura` |
|---|---|
| no llegó `ubicacionActual` y sí llegó `ubicacionActualError` válido | `denegado` / `timeout` / `no_disponible` / `no_soportado` |
| no llegó ninguno de los dos, o el error no es un valor conocido | `ausente` |
| `lat`/`lng` no numéricos, no finitos, fuera de rango o exactamente (0,0) | `invalida` |
| `accuracy` ausente, no numérica, no finita o `≤ 0` | `invalida` |
| `capturadaEn` o `enviadaEn` ausentes o no numéricos | `invalida` |
| `enviadaEn − capturadaEn < 0` o `> 120 000 ms` | `vencida` (lectura vieja o marcas de tiempo inconsistentes) |
| `accuracy > coberturaPrecisionMaxMetros` (200) | `imprecisa` (200 exactos se acepta) |
| todo lo anterior correcto | `valida` → se evalúa el punto (§8) |

- **Antigüedad máxima: 120 s,** medida como `enviadaEn − capturadaEn`. Las dos marcas salen del **mismo reloj del
  dispositivo**, así que la comprobación no depende de que el reloj del dispositivo coincida con el del servidor.
  - Es una comprobación de coherencia contra lecturas viejas o en caché, **no** una medida antifraude: un cliente
    manipulado puede falsificar ambas marcas.
- **Precisión:** nunca amplía la cobertura; decide el punto informado [APROBADO D4].
- **Por modo:**
  - **`ENFORCE`:** cualquier `lectura` distinta de `valida` → 403 con un código específico (§11) y el carrito intacto.
  - **`OBSERVE`:** nunca bloquea; se registra `habria_rechazado` con el motivo, y las validaciones históricas siguen
    exactamente iguales.
  - **`OFF`:** se ignoran `ubicacionActual` y `ubicacionActualError` si llegaran, sin evaluarlos ni registrarlos.

## 8. Geometría comercial [DISEÑO]

- **Convención de borde de la cobertura comercial: «el límite está incluido» (polígono cerrado).**
  - Un punto está dentro si `pointInPolygon` lo da dentro **o** si `distanciaAlBordeMetros(punto) ≤ 1 m`. Eso incluye
    un punto sobre un lado o sobre un vértice.
  - Es comprensible para el cliente («si estás justo en el límite, podés pedir»).
  - Es determinista e independiente de la orientación de los lados: elimina la asimetría del borde semiabierto.
  - La tolerancia de 1 m es despreciable frente a la precisión de cualquier GPS.
- **Zonas de delivery:** conservan **sin cambios** la convención histórica semiabierta certificada en F18-A, porque
  usan otra función de la autoridad de delivery. No reciben límites de 10/20 km.
- **Precisión numérica:**
  - el servidor normaliza a **6 decimales** (≈ 0,11 m) todo polígono que guarda, tanto el personalizado como el
    automático generado, **antes** de validarlo, y guarda exactamente lo validado;
  - la ubicación del negocio y la lectura GPS se evalúan con la precisión recibida (`Float`/double);
  - la proyección local equirectangular (la de `validarPoligono`) tiene un error despreciable a escala de 20 km;
  - el antimeridiano no aplica a Argentina.
- **Cobertura automática [APROBADO D2/D12]:** `generarPoligonoCircular(centro, 10 000, 32)`:
  - los vértices están sobre el círculo geodésico (fórmula del punto de destino), en orden y con el polígono inscripto;
  - nunca supera el radio y la pérdida máxima hacia adentro es de 48 m;
  - **las pruebas fijan las propiedades** para centros en todo el rango de Argentina (de −21,8° a −55,1° de latitud y
    de −73,6° a −53,6° de longitud): 32 vértices, `validarPoligono` correcto, todos los vértices a ≤ 10 km + 1 m del
    centro (≤ 20 km) y el centro dentro con margen.
- **Cobertura personalizada:** anillo abierto (se tolera y descarta el vértice de cierre repetido), entre 3 y 100
  vértices, en sentido horario o antihorario, polígono simple sin autointersecciones ni contactos, área ≥ 1 m², sin
  huecos y un único polígono. Valida con `validarPoligono` más:
  - **20 km [APROBADO D2]:** cada vértice a `≤ coberturaDistanciaMaxMetros` de la ubicación confirmada (haversine,
    inclusivo).
    - Basta con comprobar los vértices: la distancia es convexa y el punto cubierto más lejano siempre es un vértice.
  - **D13 [APROBADO]:** el negocio está **en el interior estricto**: `pointInPolygon` verdadero **y**
    `distanciaAlBordeMetros ≥ 1 m`.
    - Es más exigente que la regla del cliente a propósito: el local nunca queda en el límite ambiguo.
- **Motivos estables:** `vertices_insuficientes | demasiados_vertices | coordenada_invalida | degenerado |
  autointersectado | vertice_fuera_de_limite(indice, distanciaMetros) | negocio_fuera | sin_ubicacion_confirmada`.

## 9. Reglas por método [APROBADO D6]

| Método | Lectura GPS (§7) + punto (§8) | Destino |
|---|---|---|
| Retiro (`ofreceRetiro`) | `valida` y dentro de la cobertura | — |
| Delivery simple, o experto sin zonas activas | `valida` y dentro de la cobertura | dentro de la **cobertura** (§8, borde incluido) + reglas existentes |
| Delivery con zonas activas | `valida` y dentro de la cobertura | dentro de una **zona válida**, con la regla, la prioridad y el borde históricos de `resolveDeliveryQuote` |
| Mesa | sin cambios (geocerca) | — |

- **«Zonas activas»** se determina con un discriminador interno que agrega `resolveDeliveryQuote`:
  `origen: "simple" | "zona" | "predeterminado_sin_zonas"`. Activas ⇔ `origen === "zona"`.
  - No hay una segunda regla que pueda divergir.
  - La cotización pública no expone `origen`: se mantiene la lista blanca de F18-A.
- **Una cotización previa del carrito nunca autoriza:** el servidor recalcula la cotización y la cobertura al crear el
  pedido.

## 9 bis. Decisión de autorización (`autorizarPedido`, función pura)

Entradas:
- modo y parámetros;
- el negocio: ubicación confirmada, cobertura, `createdAt`, `ofreceRetiro`/`ofreceDelivery`;
- `coberturaAdaptacionInicio` y el momento actual;
- el método, la evaluación de la lectura (§7) y el destino;
- el `quote` con su `origen`.

Salida: `{ aplica, permitido, resultado, motivo, lectura, … }`.

1. Si el modo es `OFF` o el método es `mesa`: `aplica = false` y rige el comportamiento histórico.
2. **Negocio sin ubicación confirmada:**
   - con `adaptación` en plazo, o sin plazo iniciado → `permitido`, motivo `en_plazo`;
   - vencido → motivo `negocio_sin_adaptar`: **rechazado sólo en `ENFORCE`**; en `OBSERVE`, `habria_rechazado`.
3. **Negocio configurado:**
   - la lectura no es `valida` → motivo `gps_<lectura>`;
   - el punto está fuera → motivo `cliente_fuera` (+ `cerca_del_borde` informativo si `distancia ≤ accuracy`);
   - con delivery sin zonas activas y el destino fuera de la cobertura → `destino_fuera_cobertura`;
   - con delivery con zonas y el destino fuera de toda zona → `destino_fuera_zona`. Esta regla es histórica y ya se
     aplica en todos los modos con el mensaje actual;
   - si no hay ningún motivo → `ok`.
4. **Resultado:**
   - en `ENFORCE`, todo motivo distinto de `ok` y `en_plazo` → `rechazado` (403);
   - en `OBSERVE` → `habria_rechazado` (el pedido continúa);
   - si no → `permitido`.

## 10. Endpoints

| Endpoint | Acceso | Contrato |
|---|---|---|
| `POST /api/pedidos` | público, con sesión de cliente como hoy | acepta `ubicacionActual?` y `ubicacionActualError?`; compuerta §9 bis; **ninguno de los dos entra en la huella de idempotencia**; los códigos de rechazo están en §11 |
| `POST /api/negocios/cobertura` (nuevo) | público (el prefijo ya es público; **sin cambios en el proxy**) | cuerpo `{ lat, lng, negocioIds (1..50) }` de exploración, redondeado por el cliente a 3 decimales → `{ modo, estados: { [id]: "dentro" \| "fuera" \| "sin_configurar" \| "sin_adaptar" } }`; `Cache-Control: private, no-store`; no registra coordenadas; nunca devuelve polígonos |
| `GET /api/negocios/[slug]` | público | agrega `cobertura: { requiereUbicacionParaPedir, configurada }`; no expone el polígono, el plazo ni fechas |
| `GET /api/negocio/cobertura` (nuevo) | dueño | ubicación confirmada, tipo, polígono efectivo, parámetros, modo, plazo propio, cambios usados, corrección acumulada y versión |
| `PUT /api/negocio/cobertura` (nuevo) | dueño | `{ accion: "personalizar", poligono, version }` o `{ accion: "restablecer", version }`; validación §8; transacción con `FOR UPDATE` y comprobación de `version` (409 si cambió); auditoría transaccional sin coordenadas |
| `PATCH /api/negocio/config` (`calibrarUbicacion`) | dueño | transaccional (§13); acepta `version` y `cobertura?: { accion: "conservar" \| "restablecer" \| "personalizar", poligono? }` para resolver atómicamente la cobertura asociada |
| `GET/PATCH /api/superadmin/config` | SuperAdmin | parámetros de cobertura con auditoría; cambio de modo `{ from, to, motivo }` con transiciones permitidas, CAS y auditoría transaccional; fija `coberturaAdaptacionInicio` en la primera activación de `OBSERVE` |
| `POST /api/superadmin/negocios/[id]/ubicacion-excepcion` (nuevo) | SuperAdmin | concede una excepción de D8 (§13) |
| `GET /api/superadmin/cobertura/resumen` (nuevo) | SuperAdmin | **sólo agregados** de `EvaluacionCobertura` por modo, motivo, lectura, resultado y negocio en una ventana (por defecto 7 días), más los días efectivos en `OBSERVE` calculados de la auditoría de modos; sin datos personales |

## 11. Interfaz del cliente

**Inicio:**
- selector «Explorando en: *etiqueta*», separado de «Entregar en», que vive en el carrito;
- en `OFF` no se muestra.

**Descubrimiento por modo:**
- **`OBSERVE`:** los negocios fuera de la zona explorada se etiquetan «Fuera de tu zona» y van al final, sin ocultarse.
- **`ENFORCE`:** se ocultan del listado general, de las promociones y de los promocionados:
  - los negocios configurados fuera de la zona;
  - los negocios sin adaptar con el plazo vencido (P1).

**Favoritos [APROBADO D7] y acceso directo por slug:**
- siempre visibles y con el catálogo accesible;
- aviso «Fuera de tu zona» o «Este negocio no está tomando pedidos online por el momento» (sin adaptar, plazo vencido,
  `ENFORCE`).

**Mensajes de rechazo (`ENFORCE`):** el carrito se conserva y la tabla incluye el botón «Reintentar».

| Código | Mensaje |
|---|---|
| `COBERTURA_GPS_DENEGADO` | «Para pedir necesitamos tu ubicación actual. Permití el acceso a la ubicación para DeliGO», con pasos para Android, iOS y escritorio |
| `COBERTURA_GPS_NO_DISPONIBLE` / `_TIMEOUT` / `_NO_SOPORTADO` | «No pudimos obtener tu ubicación. Activá la ubicación del dispositivo y reintentá» |
| `COBERTURA_GPS_IMPRECISO` | «Tu ubicación no es lo bastante precisa (±X m; máximo 200 m). Activá la ubicación precisa o reintentá cerca de una ventana o al aire libre» |
| `COBERTURA_GPS_INVALIDO` / `_VENCIDO` | «La lectura de ubicación no es válida. Reintentá» |
| `COBERTURA_CLIENTE_FUERA` | «Este negocio no toma pedidos desde tu ubicación actual» (+ «si estás en el límite, reintentá con mejor señal») |
| `COBERTURA_DESTINO_FUERA` | «La dirección de entrega está fuera de la cobertura del negocio» |
| destino fuera de zona | mensaje histórico sin cambios |
| `COBERTURA_NEGOCIO_SIN_ADAPTAR` | «Este negocio no está tomando pedidos online por el momento» |

**Conservado de F18-A:** nunca «Gratis» sin una cotización válida y los estados Calculando, A confirmar y No
disponible.

## 12. Exploración por localidades (P4) [APROBADO]

**Separación (§5.5 del pedido):**
- elegir una localidad, un punto del mapa o el GPS de exploración **nunca** modifica `deliveryAddress` ni las
  direcciones guardadas;
- cambiar la dirección de entrega **nunca** cambia la exploración. Sólo existe la acción explícita «Explorar alrededor
  de mi dirección de entrega».

**Almacenamiento:** store `deligo-exploracion-v1` con `{ lat, lng, etiqueta, origen: "gps" | "mapa" | "localidad" }`,
sólo en el dispositivo.

### Fuente

- **Recurso:** `localidades` del **Servicio Georef** de Argentina (gobierno nacional, datos.gob.ar).
  - Desde agosto de 2025 Georef toma las localidades directamente del IGN; antes las tomaba de BAHRA.
  - Las fuentes oficiales declaradas son INDEC, IGN y BAHRA.
- **Licencia:** Creative Commons Atribución 4.0 Internacional (CC BY 4.0).
  - La atribución exigida es citar «Servicio Georef – argentina.gob.ar/georef» o enlazar al sitio oficial.
  - En la interfaz del buscador se mostrará «Fuente: Servicio Georef – argentina.gob.ar/georef».
- **Versión observada** (sólo encabezados HTTP, sin descarga, 2026-12-03):

| Archivo | Tamaño | Last-Modified |
|---|---|---|
| `https://apis.datos.gob.ar/georef/api/v2.0/localidades.csv` | 687 110 bytes | 2026-04-09 |
| `localidades.json` | 1 448 637 bytes | 2026-04-09 |

  - Alternativa: `localidades-censales.csv` (576 860 bytes, INDEC). Se elige al implementar tras comparar las dos
    coberturas; por defecto, `localidades` por ser la más actual.

### Tamaño y rendimiento

- El archivo derivado se reduce a `{ nombre, departamento, provincia, lat, lon }` y se publica como
  `public/data/localidades-ar.json` junto con un `localidades-ar.meta.json` con la fuente, la URL, la fecha de la
  versión, la cantidad de registros, el SHA-256 y la licencia.
- El tamaño reducido se mide al incorporarlo; el objetivo es menos de 300 KB sin comprimir.
- **Se carga sólo al abrir el buscador** (fetch estático cacheable): no entra en el bundle inicial ni consume
  servidor.

### Búsqueda (`src/lib/localidades-busqueda.ts`, pura y local)

- **Normalización:** NFD sin diacríticos, minúsculas y espacios colapsados.
- **Coincidencia parcial** por inicio de palabra y por subcadena.
- **Orden:** coincidencia exacta, luego prefijo, luego subcadena; dentro de cada grupo, alfabético por nombre y
  provincia.
- Hasta 20 resultados.
- **Cada resultado muestra «Localidad, Departamento, Provincia»** para distinguir nombres repetidos.
- La coordenada de referencia sólo centra la exploración: **no es una ubicación verificada ni una dirección**.
- No hay ranking avanzado, sinónimos ni corrección ortográfica (eso es T7-F8).

### Actualización

- `scripts/localidades/actualizar-localidades.ts` reduce un CSV oficial descargado y regenera ambos archivos y la
  metadata. Lo ejecuta una persona, en una revisión anual o cuando el operador lo pida, y se revisa como un cambio
  normal.
- **La descarga inicial del archivo** (`localidades.csv`, ≈ 687 KB, desde apis.datos.gob.ar) **se pedirá
  explícitamente al operador** en la implementación.

## 13. Cambios de ubicación y desplazamientos acumulativos (P2) [APROBADO + DISEÑO]

### Medidas

- **Paso:** `d = haversine(ubicación confirmada vigente, nueva)`, redondeado al metro.
- **Recorrido acumulado en la ventana:** `R = Σ distanciaMetros` de los registros `correccion` y `cambio` con
  `fecha > ahora − 30 días`.
- **Desplazamiento neto:** la distancia en línea recta entre la ubicación de inicio de la ventana y la actual.
  - **Se usa el recorrido acumulado,** que es siempre `≥` al desplazamiento neto por la desigualdad triangular.
  - Toda regla aplicada sobre `R` es al menos tan estricta como sobre el neto, y **no exige guardar ninguna coordenada
    histórica** del negocio.
  - Su único costo es que un ida y vuelta también suma, lo cual es raro y como mucho consume un cambio ordinario.
- **Punto de referencia:** la ubicación confirmada vigente para cada paso. Para la ventana, el conjunto de pasos
  registrados en ella (no hay un «ancla» con coordenadas).
- **Ventana:** móvil de 30 días, la misma de los cambios ordinarios.

### Clasificación de una recalibración

1. **Sin ubicación confirmada previa** → `calibracion_inicial`: no cuenta y no registra distancia.
2. `d ≤ 500` **y** `Σ correcciones en la ventana + d ≤ 500` → `correccion`: exenta del límite y auditada.
3. En otro caso → `cambio`: consume un cambio ordinario.
   - **Momento en que las correcciones consumen un cambio:** cuando el total de correcciones de la ventana superaría
     500 m, ese paso, aunque mida 500 m o menos, se clasifica como `cambio`.
4. **Límite:** si es un `cambio` y `cambios en la ventana ≥ 3 + excepciones vigentes` → `429 UBICACION_LIMITE_CAMBIOS`
   («Comunicate con soporte»), sin escribir nada.

### Alertas a SuperAdmin

Se envía una alerta (`notifySuperadmins` dentro de la transacción y `alerta = true` en el registro) cuando:
- el paso cumple `d ≥ 2000`; o
- **el recorrido acumulado cruza 2000 m:** `R_antes < 2000 ≤ R_antes + d` (una sola vez por cruce); o
- se usó el último cambio ordinario permitido.

La alerta no bloquea.

### Ejemplo del operador: diez pasos de 400 m en la misma dirección

| Paso | Clasificación |
|---|---|
| 1 | `correccion` (total de correcciones 400) |
| 2 | `cambio` 1 (400 + 400 > 500) |
| 3 | `cambio` 2 |
| 4 | `cambio` 3 → alerta por último cambio |
| 5 | `cambio` (cruza 2000 m) |
| 5 en adelante | **429** hasta que salgan registros de la ventana o haya una excepción |

- **Desplazamiento máximo posible en 30 días sin intervención de SuperAdmin:** 500 m de correcciones más 3 cambios.
- Todo paso de 2 km o más alerta, y todo recorrido de 2 km o más alerta: **ninguna secuencia de pasos chicos elude los
  límites ni las alertas.**

### Concurrencia

La calibración ocurre en una transacción:
1. `SELECT … FROM negocios WHERE id = $1 FOR UPDATE` (patrón existente), que serializa las calibraciones y las
   ediciones de cobertura del mismo negocio;
2. comprobación de `version` (el `coberturaActualizadaEn` y el `ubicacionCalibradaEn` que vio la interfaz; si
   cambiaron → `409 CONFIGURACION_DESACTUALIZADA`);
3. conteo de la ventana, clasificación y límite;
4. validación de la cobertura (abajo);
5. `UPDATE` de `negocios`;
6. `INSERT` en `cambios_ubicacion_negocio`;
7. `auditLogWithClient`;
8. alertas.

Todo o nada: dos solicitudes simultáneas nunca superan el límite porque el bloqueo de fila las ordena.

### Cobertura asociada, resuelta de forma atómica

- **Automática:** sigue al nuevo centro por definición (D12) y se registra `coberturaAccion: null`.
- **Personalizada y todavía válida** contra el nuevo centro (20 km por vértice y local en el interior estricto) →
  `conservar` por defecto, sin moverla, y se registra `conservada`.
- **Personalizada que deja de ser válida** → **`409 COBERTURA_INVALIDA_CON_NUEVA_UBICACION`** con el motivo, salvo que
  la misma solicitud traiga:
  - `cobertura.accion = "restablecer"`: vuelve a la automática; o
  - `cobertura.accion = "personalizar"` con un polígono nuevo que valide contra el nuevo centro.

  En los dos casos la ubicación y la cobertura se guardan en la **misma transacción**. Nunca queda la ubicación nueva
  con una cobertura inválida, y nunca se restablece, traslada ni elimina el polígono en silencio.

### Excepción de SuperAdmin

- Requiere sesión de SuperAdmin activo, un negocio existente y un motivo de 10 a 500 caracteres.
- Inserta un registro `excepcion_superadmin`, que **suma un cambio ordinario** mientras siga dentro de la ventana, con
  auditoría transaccional y aviso al dueño.
- **Nunca** omite D2 ni D13 ni las alertas, y nunca edita la ubicación ni el polígono del negocio.
- Ante un abuso se usa la suspensión existente.

### Auditoría

- Todas las calibraciones, las correcciones incluidas, quedan en `cambios_ubicacion_negocio` y en `AuditLog`
  (`negocio.ubicacion_calibrada|corregida|cambiada`), con la distancia redondeada y sin coordenadas.

## 14. Concurrencia e idempotencia [DISEÑO]

### Pedido

1. **Búsqueda previa idempotente** (existente):
   - si ya existe un pedido para `(negocioId, key)`, siguen las validaciones históricas de la ruta. Si el replay
     llega a la transacción, ésta aplica la comprobación de huella, cliente y negocio y devuelve ese pedido;
   - la cobertura y el GPS no condicionan la resolución idempotente dentro de la transacción.
   - Se registra `resultado: replay` (en `OBSERVE`/`ENFORCE`).
2. **Preparación del pedido.** Las reglas históricas se aplican en su orden. La decisión de cobertura se toma
   dentro de la transacción y antes de stock y reservas.
3. **Dentro de la transacción, en la rama de creación** (siempre, aun si la búsqueda previa había encontrado un pedido
   que ya no está):
   - si el modo vigente no es `OFF`, se releen el modo, los parámetros, el negocio (ubicación, cobertura, versión,
     `ofrece*`, configuración de delivery) y la cotización con `resolveDeliveryQuote`, y se vuelve a ejecutar
     `autorizarPedido`.
   - **La decisión de la transacción es la que cuenta:**
     - si ahora rechaza (`ENFORCE`) → se aborta la transacción y responde 403 con el código, sin pedido, reservas,
       movimientos ni consumo de la clave;
     - si la cotización recalculada difiere de la previa en disponibilidad o precio → se aborta con
       `409 CONFIGURACION_NEGOCIO_CAMBIO` («revisá tu pedido»), para que la decisión comercial y el importe cobrado
       sean coherentes.
   - **Un pedido nuevo nunca se crea sin pasar por las validaciones vigentes.**
4. **Linealización.** Se lee la plataforma con `FOR SHARE` y luego, fuera de OFF, la fila del negocio con el mismo
   bloqueo compartido. Los pedidos concurrentes pueden seguir compartiendo la fila. Los cambios de configuración que
   escriban las filas esperan al commit, o se leen antes de decidir. El flujo de stock conserva su runner Serializable.
5. **Confirmaciones simultáneas:**
   - con la misma clave: se mantienen el bloqueo existente `order-idempotency:negocioId:key` y el único
     `(negocioId, idempotencyKey)`;
   - con claves distintas: pedidos distintos, cada uno evaluado por separado, como hoy.

### Configuración

- **Dueño desde dos sesiones:** `FOR UPDATE` + `version` → 409 a la segunda; la interfaz recarga.
- **Modo:** el SuperAdmin envía el `from` esperado y se aplica CAS sobre `updatedAt` (patrón del modo de stock). Dos
  administradores simultáneos → 409 al segundo.
- **Huella:** `ubicacionActual` y `ubicacionActualError` **no** forman parte de la huella de idempotencia. La huella
  conserva la vinculación con el cliente, el negocio y el contenido (dirección de entrega, coordenadas del destino e
  ítems), sin cambios.
- **La cotización previa del carrito nunca es autorización.**

## 15. Adaptación (P1) [APROBADO]

- **Inicio global:** `coberturaAdaptacionInicio` se fija dentro de la misma transacción del primer cambio de modo a
  `OBSERVE`, si todavía es nulo. **Nunca** se reinicia ni se borra al alternar entre modos (prueba obligatoria).
- **Vencimiento de cada negocio:** `vence = max(coberturaAdaptacionInicio, negocio.createdAt) + 14 días`.
  - No existe una fecha de aprobación; `createdAt` da a los negocios nuevos su propio plazo.
  - Un negocio registrado mucho antes y aprobado más tarde ya queda cubierto por el inicio global.
- **Avisos:**
  - banner permanente en el panel del dueño mientras no esté confirmado y el modo no sea `OFF`, con la fecha de
    vencimiento;
  - una `Notificacion` + push al iniciar el plazo para los negocios aprobados sin confirmar;
  - coordinación directa del operador con Paola Vinal y Mody;
  - sin cron de recordatorios.
- **Comportamiento:** el de §0 P1. En plazo, la operativa pública histórica. Vencido y en `ENFORCE`, sin listado
  general, con enlace directo y favoritos con aviso, sin pedidos públicos de retiro y delivery, con operaciones
  internas y mesa intactas. En `OFF`/`OBSERVE`, sin bloqueo. Se rehabilita en cuanto confirma la ubicación.

## 16. Observabilidad y privacidad

### Métricas de intentos y de pedidos (`EvaluacionCobertura`, sólo en `OBSERVE`/`ENFORCE`)

El registro best-effort cubre los resultados instrumentados de retiro y delivery que se detallan en §25.7:
- `permitido` y `habria_rechazado` con `pedidoId` cuando se creó el pedido;
- `rechazado` y `rechazado_historico` sin pedido;
- `replay` con el identificador del pedido original.

Motivos medidos:

| Motivo | Código |
|---|---|
| lectura válida | `ok` |
| precisión insuficiente | `gps_imprecisa` |
| permiso denegado | `gps_denegado` |
| ubicación no disponible | `gps_no_disponible` |
| tiempo agotado | `gps_timeout` |
| navegador sin soporte | `gps_no_soportado` |
| lectura inválida | `gps_invalida` |
| lectura vencida | `gps_vencida` |
| cliente fuera de cobertura | `cliente_fuera` |
| destino fuera de cobertura | `destino_fuera_cobertura` |
| destino fuera de zonas | `destino_fuera_zona` |
| negocio sin ubicación confirmada | `en_plazo` / `negocio_sin_adaptar` |

- **Los pedidos efectivos registrados** tienen `pedidoId` y resultado `permitido` o `habria_rechazado`.
  Los replays se contabilizan por separado.
- **Abandonos:**
  - `grupoIntento` permite estimar los checkouts que terminaron sin pedido después de un rechazo; es sólo una
    estimación;
  - **no se pueden medir de forma confiable** los abandonos previos al envío: cerrar la app ante el pedido de permiso o
    perder la conexión durante la lectura;
  - no se agregan *beacons* de navegación.
- **Escritura *best-effort*** fuera de la transacción del pedido: una falla de la métrica nunca impide ni revierte un
  pedido (P3). El log `[Cobertura]` queda como respaldo.

### Logs sanitizados (`[Cobertura] order_check`)

- id corto del negocio, método, modo, lectura, motivo, resultado, precisión redondeada a 10 m y distancia al borde
  redondeada a 50 m;
- **nunca** coordenadas del cliente ni del negocio, dirección, IP, cookie, sesión ni clave de idempotencia;
- la exploración no se registra.

### Qué se conserva, cuánto tiempo y quién accede

| Dato | Contenido | Retención | Acceso |
|---|---|---|---|
| Lectura GPS del cliente | **no se guarda**: sólo existe durante el request | 0 | nadie |
| `EvaluacionCobertura` | estados y códigos, precisión y distancia redondeadas, negocio y pedido; sin cliente, IP ni coordenadas | **180 días** (purga acotada: con probabilidad 1/200, una inserción borra hasta 1000 filas vencidas; sin cron nuevo) | SuperAdmin, sólo agregados (`/api/superadmin/cobertura/resumen`) y el script de solo lectura del operador |
| `CambioUbicacionNegocio` + `AuditLog` | tipo, distancia del paso, acción sobre la cobertura, alerta y excepción (SuperAdmin y motivo) | sin vencimiento (auditoría del negocio, sin datos personales del cliente) | SuperAdmin; el dueño ve sus contadores |
| Logs `[Cobertura]` | como arriba | retención del plan de Railway | operador |
| Ubicación de exploración | sólo en el dispositivo | hasta que el cliente la cambie | nadie en el servidor |

- **Separación:** la auditoría de ubicación del negocio va por `CambioUbicacionNegocio`/`AuditLog`; las lecturas del
  cliente nunca pasan por la auditoría.
- Las notificaciones (al dueño y a SuperAdmin) nunca contienen coordenadas.
- Las respuestas públicas sólo devuelven estados.

## 17. Riesgos pendientes

| Riesgo | Mitigación |
|---|---|
| GPS del navegador manipulable | aceptado y documentado; los límites de pedidos existentes se siguen consumiendo en cada intento; sin antifraude desproporcionado |
| precisión baja en escritorio y notebooks (ubicación por IP o Wi-Fi) → `gps_imprecisa` en `ENFORCE` | **sin excepción automática** (P3); se mide en `OBSERVE` por motivo; mensaje con pasos; cualquier cambio requiere una nueva decisión |
| iOS o permisos denegados de forma persistente | instrucciones por plataforma; el catálogo y la exploración siguen funcionando |
| reloj del dispositivo incorrecto | la antigüedad se mide con dos marcas del mismo reloj (§7) |
| carrera entre la configuración y el pedido | reevaluación en la transacción + 409 coherente (§14) |
| replay bloqueado | se omite la compuerta cuando el pedido ya existe; la creación siempre se evalúa (§14) |
| regresión de delivery | discriminador `origen`; pruebas de equivalencia; la cotización pública sin cambios de campos |
| negocios de demostración invisibles tras el plazo en `ENFORCE` | decisión del operador de confirmar su ubicación por el flujo normal antes de activar |
| métricas *best-effort* con pérdidas raras | log de respaldo; las decisiones no dependen de la métrica |
| tamaño del dataset de localidades | carga diferida; medición al incorporarlo |
| pocos pedidos en `OBSERVE` (dos negocios reales) | se evalúan cantidades absolutas y motivos, no porcentajes (P3) |
| límites de pedidos en memoria (se reinician en cada despliegue) | preexistente; no se agrava |

## 18. Rendimiento

- **`GET /api/negocios` no cambia.** `POST /api/negocios/cobertura` trabaja en lotes de 50 (helper de lotes
  generalizado desde `delivery-precios-batch.ts`):
  - una consulta por lote más una lectura de `ConfigPlataforma`;
  - prefiltro por haversine al centro (si supera `coberturaDistanciaMaxMetros`, queda fuera sin calcular el polígono);
  - caché en memoria del polígono automático por `(lat, lng, radio, n)`.
- **Sin N+1:** los favoritos y los promocionados reutilizan los lotes.
- **Pedido** (sólo con modo distinto de `OFF`):
  - una lectura de la configuración antes de la transacción y otra dentro;
  - una relectura pequeña del negocio;
  - cálculo puro;
  - una inserción *best-effort* de la métrica.
  - En `OFF`, una sola lectura de la configuración.
- **Dueño:** validación O(n²) con n ≤ 100; la calibración agrega un conteo indexado `(negocioId, fecha)`.
- **Railway:** sin servicios, dependencias de servidor ni crons nuevos. El dataset es estático y se carga bajo demanda.
- **Escala futura:** filtrado en el servidor con paginación (T7-F8) e índice en `lat`, sobre la misma autoridad.

## 19. Pruebas automatizadas y CI

Todas son nuevas, entran al workflow obligatorio y al contrato estático. Ninguna prueba existente se debilita.

- **`geo.test.ts` (ampliado):**
  - generación circular en todo el rango de Argentina (32 vértices, validez, radio, centro dentro);
  - pérdida máxima;
  - redondeo;
  - distancia al borde (dentro, fuera, sobre un lado, sobre un vértice);
  - distancia máxima a un vértice.
- **`cobertura-comercial.test.ts`:**
  - convención de borde cerrado con tolerancia de 1 m (sobre el lado y sobre el vértice = dentro; 1,5 m fuera =
    fuera);
  - D13 en el interior estricto;
  - `evaluarLecturaGps`: cada fila de §7, precisión de 200 m frente a 200,1 m, antigüedad de 120 000 ms frente a
    120 001 ms, marca negativa, (0,0), valores no numéricos;
  - `autorizarPedido`: matriz completa de modo × método × lectura × punto × destino × origen × plazo;
  - en `OBSERVE` nunca hay rechazo;
  - en `OFF` no aplica.
- **`cobertura-ubicacion-cambios.test.ts`:**
  - clasificación §13: inicial, corrección, total de correcciones de 500 m, ejemplo de 10 × 400 m, cruce de 2 km,
    límite, excepción vigente y vencida.
- **`cobertura-config-validation.test.ts`:** cada motivo de §8; vértice a 20 000 m frente a 20 001 m; normalización a 6
  decimales.
- **Rutas:**
  - `negocio/cobertura`: permisos (sin sesión, empleado, dueño), versión 409, auditoría sin coordenadas;
  - `negocio/config` (calibración):
    - transacción;
    - **concurrencia:** dos calibraciones simultáneas y el límite no se supera;
    - 409 y 429;
    - restablecer o personalizar de forma atómica;
    - alerta;
  - `negocios/cobertura`: 400, máximo de ids, `no-store`, sólo estados, sin coordenadas en el log;
  - `superadmin/config`: transiciones, `from` obsoleto, CAS, auditoría;
    - **`coberturaAdaptacionInicio` se fija una vez y no se reinicia** con `OBSERVE → OFF → OBSERVE`;
  - `superadmin/.../ubicacion-excepcion`;
  - `superadmin/cobertura/resumen`: sólo agregados.
- **`pedidos/route.cobertura.test.ts`:**
  - retiro y delivery en los tres modos con cada motivo;
  - **un rechazo no deja pedido, reservas, movimientos ni clave consumida**;
  - **replay con otra ubicación, sin GPS, con la cobertura cambiada y con el modo cambiado → devuelve el pedido
    original**;
  - huella sin la lectura GPS;
  - reevaluación en la transacción (configuración cambiada entre la evaluación previa y la transacción → 403 o 409);
  - en `OBSERVE`, falla de GPS → pedido creado y métrica `habria_rechazado`;
  - falla de la métrica → pedido creado;
  - mesa sin cambios;
  - zonas superpuestas y en borrador sin cambios;
  - plazo vencido sólo bloquea en `ENFORCE`.
- **Migración:** contrato del SQL (sólo aditivo).
- **`t7-f18-bcd-static-contract.test.ts`:**
  - la compuerta sólo está en `POST /api/pedidos` para retiro y domicilio;
  - la exploración nunca se envía como `ubicacionActual`;
  - el selector de localidad no escribe `deliveryAddress`;
  - sin coordenadas en los logs ni en `EvaluacionCobertura`;
  - el proxy sin cambios;
  - `resolveDeliveryQuote` y `geo.ts` siguen siendo autoridades únicas;
  - las constantes de política existen una sola vez;
  - las pruebas están en el workflow.
- **`localidades-busqueda.test.ts`:** tildes, mayúsculas, parcial, nombres repetidos con provincia distinta, límite de
  resultados.
- **En local** sólo se corren las pruebas nuevas y las afectadas, `bunx tsc` y `bunx eslint`. La suite completa y el
  build corren en el CI.

## 20. Matriz consolidada de certificación (TESTING, una sola certificación)

**Preparación:**
- datos ficticios y un negocio de prueba;
- ubicación del dispositivo simulada con la herramienta de sensores del navegador (lo hace el operador; Claude revisa
  la evidencia);
- **tres pedidos reales en total:** M1 retiro permitido, M2 delivery por zonas permitido y M3 pedido en `OBSERVE` con
  `habria_rechazado`;
- los demás casos son rechazos, que no crean pedidos, o pruebas de interfaz.
- **No se repiten las 31 pruebas de F18-A;** sólo la regresión focalizada R1–R5.

| ID | Área | Modo | Caso | Resultado esperado / evidencia |
|---|---|---|---|---|
| A1 | Confirmación de ubicación | OFF | el dueño confirma la ubicación | `calibracion_inicial`, auditoría sin coordenadas |
| A2 | Cobertura automática | OFF | ver el polígono de 10 km y el círculo de 20 km | 32 vértices; el local dentro |
| A3 | Cobertura personalizada | OFF | arrastrar, eliminar y agregar vértices; guardar | 200; versión nueva; auditoría |
| A4 | Validez geométrica y 20 km | OFF | autointersección; vértice a más de 20 km; local fuera; local sobre el borde | 400 con el motivo exacto; nada guardado |
| A5 | Restablecer | OFF | volver a la automática | `coberturaPoligono` nulo |
| A6 | Cambio con la personalizada | OFF | conservar la válida. Si queda inválida, cancelar y comprobar que ambos datos siguen iguales. Repetir y corregir el polígono o restablecer explícitamente | ubicación y cobertura se confirman en una solicitud atómica, con `coberturaAccion` |
| A7 | Cambios acumulativos | OFF | corrección de 300 m; otra de 300 m (consume un cambio); cambio de 2,5 km (alerta); alcanzar el límite → 429; excepción de SuperAdmin → permitido | `cambios_ubicacion_negocio`, alertas y auditoría |
| A8 | Permisos | OFF | un empleado intenta acceder a cobertura y calibración | 401/403 |
| A9 | Re-confirmación sin cambio (§2.6) | OFF | volver a confirmar la misma ubicación (< 1 m) | 200 sin escritura: ningún cambio consumido ni fila nueva |
| A10 | Dos sesiones del dueño | OFF | dejar el selector abierto en dos sesiones, guardar en la primera y confirmar en la segunda | 409, recarga de la versión y conservación del punto. Sólo hay escritura si el dueño vuelve a confirmar explícitamente |
| B1 | Modos | — | `OFF → OBSERVE` (fija el inicio del plazo); `OBSERVE → ENFORCE`; `ENFORCE → OBSERVE` inmediato; `OBSERVE → OFF → OBSERVE` (el inicio **no** cambia) | auditoría de modos; inicio sin cambios |
| B2 | Precondiciones de ENFORCE (§2.5) | OBSERVE | intentar ENFORCE con < 7 días efectivos; sin la casilla; motivo corto; `OFF → ENFORCE` | 409 `OBSERVE_INSUFICIENTE` / 400 `PRECONDICIONES_NO_CONFIRMADAS` / 400 `MOTIVO_INVALIDO` / 400 `TRANSICION_NO_PERMITIDA`; modo sin cambios |
| C1 | Localidades | OBSERVE | buscar «cordoba», «Córdoba», «san martin» (varias provincias) | coincidencias parciales, provincia visible, atribución a Georef |
| C2 | Separación de ubicaciones | OBSERVE | elegir una localidad → la dirección de entrega no cambia; cambiar la dirección → la exploración no cambia; acción explícita «Explorar alrededor de mi dirección» | stores independientes |
| C3 | Descubrimiento en OBSERVE | OBSERVE | negocio fuera de la zona explorada | etiquetado, no oculto |
| C4 | Descubrimiento en ENFORCE | ENFORCE | negocio fuera de la zona explorada | oculto del listado, promociones y promocionados |
| C5 | Favoritos fuera de cobertura | ENFORCE | favorito fuera de la zona | visible con aviso |
| C6 | Acceso directo por slug | ENFORCE | abrir el slug desde fuera de la zona | catálogo con aviso; al confirmar decide el servidor |
| C7 | Estado inicial sin exploración (§2.4) | OBSERVE/ENFORCE | cliente sin ubicación de exploración | listado completo, sin etiquetas, acción «Elegí dónde explorar»; sin pedido de GPS; direcciones sin cambios |
| C8 | Error del lote (§2.4) | OBSERVE | lote de exploración fallido (red cortada desde las herramientas del navegador) | negocios como «desconocido»: nunca ocultos ni marcados fuera; al cambiar rápido de localidad sólo vale la última respuesta |
| C9 | Mapa de exploración (D10) | OBSERVE/ENFORCE | en móvil y escritorio con GPS denegado, mover el mapa a otra localidad y marcar un punto. Cancelar, volver a elegir y confirmar. Recargar la página | al cancelar se mantiene la exploración anterior. Al confirmar se guarda el origen `mapa`. La dirección de entrega y las guardadas siguen iguales. El punto del mapa jamás llega como GPS de autorización |
| D1 | GPS: permiso | ENFORCE | permiso denegado | 403 `COBERTURA_GPS_DENEGADO`, carrito intacto, intento `rechazado` |
| D2 | GPS: precisión | ENFORCE | precisión > 200 m (si el navegador permite simularla; si no, cubierto por el CI) | 403 `COBERTURA_GPS_IMPRECISO` |
| D3 | Retiro | ENFORCE | dentro → **M1** 201; fuera → 403 sin pedido | intento `permitido` con pedido / `rechazado` |
| D4 | Delivery simple | ENFORCE | cliente dentro y destino fuera de la cobertura | 403 `COBERTURA_DESTINO_FUERA` |
| D5 | Delivery con zonas | ENFORCE | destino en una zona que excede la cobertura → **M2** 201; cliente fuera → 403 | zona y cobertura independientes |
| D6 | Borde | ENFORCE | punto sobre el límite de la cobertura (si la simulación lo permite) | permitido (borde incluido); si no, cubierto por el CI |
| E1 | OBSERVE | OBSERVE | GPS denegado o cliente fuera → **M3** creado | `habria_rechazado` con motivo; validaciones históricas intactas |
| E2 | Adaptación | OBSERVE → ENFORCE | negocio sin confirmar: en plazo → pedidos normales; plazo vencido (inicio con fecha pasada **sólo en TESTING**) en `OBSERVE` → sin bloqueo; en `ENFORCE` → sin listado, slug con aviso y retiro/delivery 403 | motivos `en_plazo` / `negocio_sin_adaptar` |
| E3 | Idempotencia | ENFORCE | reintentar M1 con la misma clave sin GPS tras cambiar el modo o la cobertura, manteniendo método y disponibilidad | devuelve M1 si pasan las validaciones históricas; ningún pedido nuevo; intento `replay` |
| E4 | Concurrencia | ENFORCE | comprobación de CI con PostgreSQL: cambiar cobertura o deshabilitar retiro antes del bloqueo del pedido | decide con la configuración vigente. El retiro que dejó de estar disponible devuelve 409 sin pedidos, reservas ni movimientos |
| E5 | Privacidad | — | revisar logs, `evaluaciones_cobertura` y la auditoría | sin coordenadas del cliente ni del negocio |
| E6 | Métricas (§2.8) | OBSERVE/ENFORCE | revisar los registros de D1–D5, E1, E3 y un destino fuera de zonas | replays, rechazos comerciales e históricos por separado. Sólo pedidos nuevos de OBSERVE en el denominador informativo. Motivos y cantidades absolutas |
| E7 | Carrito abierto en OFF | OFF → OBSERVE → ENFORCE | abrir el carrito antes del cambio de modo y enviar sin GPS. Reintentar con lectura válida como parte de M1 | 403 con carrito y clave conservados. El reintento manual obtiene GPS nuevo pese a la ficha atrasada |
| R1 | Regresión: mesa | ENFORCE | pedido por mesa con geocerca | sin cambios |
| R2 | Regresión: internos | ENFORCE | venta de Caja y Terminal; pedido de Mozo | sin cambios ni pedido de GPS |
| R3 | Regresión: seguimiento | — | seguimiento del repartidor de M2 | sin cambios |
| R4 | Regresión: cotización pública | ENFORCE | «Gratis», «Calculando…», «No disponible» | igual que F18-A |
| R5 | Regresión: OFF | OFF | retiro y delivery sin pedido de GPS | comportamiento histórico (sin crear pedidos adicionales: se reutiliza el flujo hasta la confirmación o un pedido de evidencia existente) |

**Transiciones y vencimientos en TESTING (§2.5):** el servidor calcula los días efectivos de `OBSERVE` desde la
auditoría de modos y el vencimiento desde `coberturaAdaptacionInicio`; el código no tiene bypass. Para certificar B1
(`OBSERVE → ENFORCE`), E2 (vencido) y los casos en `ENFORCE` hay dos caminos: esperar 7 días reales de `OBSERVE` en
TESTING, o el script QA de §25.11 con autorización expresa. Agrega dos entradas identificadas de auditoría de QA y
ajusta el inicio de adaptación y, si hace falta, el alta de un negocio ficticio. Las transiciones se hacen desde el
panel de SuperAdmin. Nunca se modifican fechas de Production.

**Evidencia:**
- HTTP y logs `[Cobertura]` sanitizados;
- un **script de solo lectura** que comprueba:
  - que los rechazos no crearon pedidos, reservas ni movimientos y no consumieron claves;
  - los intentos por motivo;
  - las filas de `cambios_ubicacion_negocio`;
  - la auditoría de modos y el inicio del plazo;
  - la integridad de importes de M1–M3.

## 21. Criterios de aceptación

1. Con `OFF`, el comportamiento es idéntico a `4361ac67` (pruebas de equivalencia + R5).
2. La autorización vive sólo en el servidor y se decide dentro de la transacción; la cotización previa nunca autoriza.
3. Un rechazo no crea pedido, reserva, movimiento ni cargo, y no consume la clave.
4. Un replay legítimo siempre devuelve su pedido; la creación siempre se evalúa.
5. La exploración nunca autoriza ni modifica direcciones, y la dirección de entrega nunca modifica la exploración.
6. Se cumplen exactamente las reglas de §7, §8, §9 y §9 bis; `resolveDeliveryQuote` sin cambios de regla, precio ni
   convención.
7. D2, D4, D12 y D13 y P1–P4 tal como fueron aprobadas.
8. §13: ninguna secuencia de correcciones elude los límites o las alertas; dos calibraciones concurrentes no superan el
   límite.
9. El paso a `OBSERVE`/`OFF` tiene efecto inmediato y auditado; el inicio del plazo nunca se reinicia.
10. No hay coordenadas personales en la base, los logs, las notificaciones ni las respuestas públicas.
11. Una migración aditiva, ensayada, con respaldo y verificador; el rollback de código es posible.
12. CI completo en verde con las pruebas nuevas y certificación consolidada aprobada.

## 22. Decisiones pendientes

**Ninguna indispensable.** Las precisiones del operador se resolvieron técnicamente:

| Precisión | Resolución |
|---|---|
| GPS | §7 |
| Geometría | §8 |
| Acumulativos | §13 |
| Concurrencia e idempotencia | §14 |
| Privacidad | §16 |
| Migración | §5 |
| Localidades | §12 |

**Confirmaciones operativas previstas en la implementación** (no son decisiones nuevas):
- autorizar la descarga del archivo oficial de localidades (≈ 687 KB);
- en la activación, la decisión de confirmar o no la ubicación de los negocios de demostración.

## 23. Archivos y componentes

**Reutilizados sin cambios:**
- `pointInPolygon`, `haversineDistanceMeters`, `validarPoligono`, `isFiniteCoordinate`;
- `getFreshClientLocation`, `LocationMapPicker`, `notifySuperadmins`, `auditLogWithClient`;
- el patrón del modo de stock, el patrón de lotes T20-DK2 y el patrón `FOR UPDATE`;
- `mesa-geofence.ts` y el seguimiento de repartidores.

**Modificados:**
- `prisma/schema.prisma`;
- `src/lib/geo.ts`;
- `src/lib/delivery-coverage.ts`: `origen`;
- `src/lib/platform-settings.ts`;
- `src/lib/delivery-precios-batch.ts`: lotes genéricos;
- `src/app/api/pedidos/route.ts`;
- `src/app/api/negocio/config/route.ts`;
- `src/app/api/negocios/[slug]/route.ts`;
- `src/app/api/superadmin/config/route.ts`;
- `src/components/business/delivery-zones-section.tsx`, `src/components/business/config-tab.tsx` y el banner del panel
  del dueño;
- `src/components/superadmin/configuracion-tab.tsx`;
- `src/app/cliente/page.tsx`, `src/components/home/promoted-businesses-section.tsx`,
  `src/components/client/client-favorites-panel.tsx`, `src/app/n/[slug]/page.tsx` y
  `src/components/cart/cart-panel.tsx`;
- `.github/workflows/f10-b2-2-e-testing.yml`.

**Nuevos e imprescindibles:**
- la migración;
- `src/lib/cobertura-comercial.ts`, `src/lib/cobertura-config-validation.ts` y `src/lib/localidades-busqueda.ts`;
- `src/app/api/negocio/cobertura/route.ts` y `src/app/api/negocios/cobertura/route.ts`;
- `src/app/api/superadmin/negocios/[id]/ubicacion-excepcion/route.ts` y `src/app/api/superadmin/cobertura/resumen/route.ts`;
- `src/components/maps/polygon-map-editor.tsx` (extraído; arrastrar y eliminar vértices) y
  `src/components/business/cobertura-comercial-section.tsx`;
- `src/store/exploracion-store.ts`, `src/components/location/exploration-location-selector.tsx` y
  `src/hooks/use-cobertura-exploracion.ts`;
- `public/data/localidades-ar.json` + `localidades-ar.meta.json` y `scripts/localidades/actualizar-localidades.ts`;
- las pruebas de §19 y los scripts de solo lectura de evidencia y métricas (fuera del CI).

**Alternativas descartadas:**

| Alternativa | Motivo |
|---|---|
| PostGIS o turf | A1; innecesario |
| Persistir la cobertura automática | D12 |
| Filtrar en el servidor con paginación ahora | corresponde a T7-F8; el patrón de lotes alcanza |
| Contar los cambios desde `AuditLog` | *best-effort* |
| Guardar las coordenadas históricas del negocio o un «ancla» para el neto | innecesario: el recorrido acumulado acota al neto sin guardar coordenadas |
| `Pedido.coberturaEstado` | redundante con `EvaluacionCobertura` y sin medir intentos |
| Edad del GPS contra el reloj del servidor | frágil ante el desfase del reloj del dispositivo |
| Borde semiabierto en la cobertura comercial | ambiguo para el cliente; se mantiene sólo en las zonas de delivery, que no se tocan |
| Límite propio de rechazos por cobertura | los límites existentes ya se consumen en cada intento |
| Cron de recordatorios o de purga | desproporcionado; se usa purga acotada al insertar |
| Nominatim o Georef en tiempo real para localidades | P4 |
| Editor separado | A2/D11 |
| Excepción de GPS para escritorio | P3 |

## 24. Orden de implementación interna

Es un solo ciclo, con commits por subetapa.

1. Primitivas y autoridad puras (`geo.ts`, `cobertura-comercial.ts`, validación y clasificación de cambios),
   `origen` + pruebas.
2. Migración, `platform-settings` (modo, parámetros e inicio del plazo) + contrato del SQL.
3. Backend del dueño: `negocio/cobertura` y calibración transaccional con D8/P2/D13 y cobertura atómica; excepción de
   SuperAdmin + pruebas.
4. Compuerta de pedidos: lectura GPS, evaluación previa, reevaluación en la transacción, replay y métrica
   *best-effort* + pruebas.
5. Superficies públicas (`negocios/cobertura`, `[slug]`) y resumen de SuperAdmin + pruebas.
6. Editor compartido + sección de cobertura del dueño + banner de adaptación.
7. SuperAdmin: modo, parámetros, excepciones y resumen.
8. Cliente:
   1. dataset de localidades (con la descarga autorizada);
   2. store y selector de exploración;
   3. listado, promociones y favoritos;
   4. página del negocio;
   5. carrito.
9. Contrato estático, workflow y documentación.
10. Validación y activación:
    1. revisión independiente;
    2. CI;
    3. respaldo de TESTING y ensayo de la migración;
    4. TESTING;
    5. certificación §20;
    6. Production en `OFF` (respaldo, migración y verificador);
    7. activación por modos según P3, con autorización expresa para `ENFORCE`.

## 25. Implementación integrada (2026-12-03)

**Alcance:** implementación conjunta de B/C/D en `codex/t7-f18-bcd-cobertura-comercial` sobre el diseño `bf51c8bf`.
Commits: 115988ce (núcleo, migración, compuerta, endpoints) · 93239965 (localidades y exploración) · 0826adf3 (editor del dueño, SuperAdmin, purga) · c19b1a68 (contrato estático, pruebas, pasos del CI) · 6761c60f (verificador de migración) · este documental. Sin migraciones en Railway, sin despliegues, `main` y `testing-codex` en `4361ac67`.

### 25.1 Correcciones de la revisión independiente (§2.1–§2.9)

| Corrección | Resolución implementada |
|---|---|
| §2.1 Límites | Constantes `COBERTURA_RADIO_METROS = 10000`, `COBERTURA_DISTANCIA_MAX_METROS = 20000`, `COBERTURA_VERTICES_AUTOMATICOS = 32`, `COBERTURA_PRECISION_MAX_METROS = 200` en `src/lib/cobertura-comercial.ts`. **No son columnas** (§4 queda reemplazado en ese punto) y `PATCH /api/superadmin/cobertura` sólo acepta `desde`, `hasta`, `motivo` y `confirmaPrecondiciones`. Contrato estático lo fija. |
| §2.2 Concurrencia | Sin rechazo temprano. `evaluarCoberturaEnTransaccion` corre en la rama de creación (después del replay, antes de `reservarStockPedido`). `leerCoberturaParaPedido` toma `FOR SHARE` sobre la fila `platform` **siempre** (también en OFF) y, fuera de OFF, `FOR SHARE` sobre la fila del negocio; los escritores (modo, calibración, cobertura, excepción) toman `FOR UPDATE`. Fuera de OFF la cotización se recalcula con `resolveDeliveryQuoteConOrigen`; si difiere de la usada para armar el pedido → 409 `CONFIGURACION_NEGOCIO_CAMBIO`. Pruebas reales en PostgreSQL: OFF → OBSERVE espera al pedido en curso y ningún pedido posterior lee OFF; pedidos concurrentes del mismo negocio no se serializan; dos calibraciones simultáneas no superan el límite. |
| §2.3 Geolocalización | `getClientGeolocation` agrega `timestamp: position.timestamp` (compatible con la geocerca de mesa). `camposUbicacionPedido` envía `capturadaEn` = marca de la lectura y `enviadaEn` = `Date.now()` al enviar. `evaluarLecturaGps` valida coordenadas finitas y en rango (rechaza 0,0), precisión finita > 0 y ≤ 200 inclusive, marcas finitas y 0 ≤ Δ ≤ 120 000 ms; mapea los motivos del helper (`denied`, `timeout`, `unavailable`, `unsupported`) a `denegado`, `timeout`, `no_disponible` y `no_soportado`. El carrito sólo espera GPS fuera de OFF y nunca en mesa; en OBSERVE un fallo sólo geográfico no impide el pedido. |
| §2.4 Exploración | Sin ubicación de exploración: no se oculta ni etiqueta nada y se muestra «Elegí dónde explorar»; sin GPS obligatorio; el store `deligo-exploracion-v1` nunca toca direcciones; la dirección de entrega sólo se usa con la acción explícita «Explorar alrededor de mi dirección de entrega» y nunca autoriza. Lote fallido → «desconocido». Claves de React Query (punto redondeado a 3 decimales, ids) descartan respuestas viejas. Los filtros T20-DK2 (zonas de delivery) siguen independientes. |
| §2.5 Activación | Ver §25.9. Sin nombres ni slugs de negocios en el código. Reloj inyectable sólo en pruebas. |
| §2.6 Acumulativo | Re-confirmación < 1 m: `sinCambios`, sin escritura. Distancias redondeadas hacia arriba (`Math.ceil`). La excepción de SuperAdmin concede **exactamente un** cambio adicional (prueba: 3 cambios → 429; excepción → 1 más; el siguiente → 429). `FOR UPDATE` + versión. Personalizada inválida con la nueva ubicación → 409 `COBERTURA_INVALIDA_CON_NUEVA_UBICACION` sin escribir; el dueño puede restablecer la automática en la misma solicitud (atómico). |
| §2.7 Geometría | Borde incluido con tolerancia fija de 1 m (no depende del GPS); negocio estrictamente dentro (D13); 6 decimales; 32 vértices inscriptos (pérdida ≤ 48,2 m, probada en todo el rango argentino); prefiltro de 20 km coherente (ningún punto a ≤ 20 km se descarta sin evaluar el polígono). Zonas de delivery con su convención histórica. |
| §2.8 Observabilidad | Hasta una evaluación por solicitud que llega a un resultado instrumentado, escrita fuera de la transacción (best-effort). Ver §25.7 para el detalle de resultados y exclusiones. Purga aproximada de 180 días, oportunista (1/200 inserciones, hasta 1000 filas) y al invocar `/api/chat/cleanup` (aislada con try/catch). |
| §2.9 Cotización | `resolveDeliveryQuoteConOrigen` devuelve la misma cotización más un origen interno; `resolveDeliveryQuote` delega y no cambia. `outside_zones` y `no_delivery` nunca cuentan como «sin zonas»: un negocio con zonas activas y destino fuera de ellas no pasa a la regla de delivery simple. Pruebas de equivalencia con F18-A. |

### 25.2 Arquitectura y archivos

- **Núcleo puro:** `src/lib/cobertura-comercial.ts` (política, geometría, lectura GPS, `autorizarPedido`, acumulativos,
  adaptación, estado público, exploración) y primitivas nuevas en `src/lib/geo.ts`.
- **Servicio transaccional:** `src/lib/cobertura-servicio.ts`; **compuerta de pedidos:** `src/lib/cobertura-pedido.ts`;
  respuestas `no-store`: `src/lib/cobertura-http.ts`.
- **Endpoints:**
  - dueño `GET/PUT /api/negocio/cobertura` (protección de Origin agregada en `src/proxy.ts`);
  - calibración extendida en `PATCH /api/negocio/config`;
  - público `GET/POST /api/negocios/cobertura` (modo; lote de exploración de 1..50 negocios, sólo aprobados y no
    suspendidos, sin polígonos ni logs);
  - SuperAdmin `GET/PATCH /api/superadmin/cobertura` y `POST /api/superadmin/negocios/[id]/ubicacion-excepcion`.
- **Descubrimiento:** listado, promocionados y promociones ocultan en ENFORCE a los negocios sin adaptar con plazo
  vencido; favoritos y ficha por slug siempre visibles con aviso; las respuestas sólo exponen booleanos (lat/lng,
  `ubicacionCalibradaEn` y `createdAt` se quitan antes de responder).
- **Cliente:** `src/lib/client-geolocation.ts`, `src/lib/cobertura-cliente.ts`, `src/lib/cobertura-exploracion.ts`,
  `src/store/exploracion-store.ts`, `src/hooks/use-cobertura-exploracion.ts`,
  `src/components/location/exploration-location-selector.tsx`, carrito, `cliente/page.tsx`, `n/[slug]/page.tsx`,
  favoritos, promociones y promocionados.
- **Dueño y SuperAdmin:** `src/components/maps/polygon-map-editor.tsx` (nuevo),
  `src/components/business/cobertura-comercial-section.tsx`, `config-tab.tsx`, `business-panel.tsx`,
  `src/components/superadmin/cobertura-superadmin.tsx`, `configuracion-tab.tsx`, `activos-tab.tsx`.
- **Datos:** `public/data/localidades-ar.json`, `public/data/localidades-ar.meta.json`,
  `scripts/localidades/actualizar-localidades.ts`, `src/lib/localidades-busqueda.ts`.

### 25.3 Autoridad transaccional e idempotencia

1. La ruta valida la entrada y arma el pedido como en F18-A (la cotización histórica no cambia).
2. Dentro de la transacción: replay idempotente → devuelve el pedido original **sin compuerta** (intento `replay` si el
   modo no es OFF).
3. Rama de creación: `FOR SHARE` sobre `platform`; en OFF termina ahí (comportamiento histórico, sin evaluación).
4. Fuera de OFF: `FOR SHARE` sobre el negocio, relectura de ubicación, cobertura y delivery, recálculo de la cotización
   (409 si cambió) y `autorizarPedido`.
5. ENFORCE con rechazo → la transacción aborta: sin pedido, reserva, movimiento ni clave consumida; 403 `COBERTURA_*`.
   OBSERVE → el pedido se crea y el intento queda `habria_rechazado`.
6. Después del resultado final se registra un único intento (best-effort).

El cliente conserva la clave de idempotencia ante un 403 `COBERTURA_*` (un reintento con GPS válido crea el pedido y un
replay posterior lo devuelve) y ante un 409 refresca la ficha y avisa.

### 25.4 Migración y ensayo

- `prisma/migrations/20261203120000_t7_f18_bcd_cobertura_comercial/migration.sql`: única, aditiva, `BEGIN`/`COMMIT`.
  - `negocios`: `coberturaPoligono TEXT NULL`, `coberturaActualizadaEn TIMESTAMP(3) NULL`.
  - `config_plataforma`: `coberturaModo TEXT NOT NULL DEFAULT 'OFF'` (CHECK de los 3 modos) y
    `coberturaAdaptacionInicio TIMESTAMP(3) NULL` (CHECK: fuera de OFF siempre tiene inicio).
  - `cambios_ubicacion_negocio` (FK en cascada a `negocios`; CHECK de tipo, acción, distancia ≥ 1 m, corrección
    ≤ 500 m por paso, excepción con SuperAdmin y motivo 10..500).
  - `evaluaciones_cobertura` (CHECK de listas cerradas de modo, método, resultado, motivo y lectura; `pedidoId` sólo en
    permitido / habria_rechazado / replay; valores redondeados no negativos; grupo de 16 caracteres).
  - 3 índices. Sin `UPDATE`, `DELETE`, `DROP`, `INSERT` ni backfill.
- **Verificador de solo lectura:** `scripts/qa/t7-f18-bcd-verificar-migracion.sql` (`BEGIN READ ONLY … ROLLBACK`).
  - Sección 0: huella md5 de id/lat/lng/`ubicacionCalibradaEn` de los negocios, sin imprimir coordenadas. Es la única
    sección aplicable **antes** de la migración (las demás consultan objetos que todavía no existen).
  - Secciones 1–6: columnas, default OFF, tablas, 14 restricciones nombradas + redondeo, 3 índices, plataforma en OFF
    sin inicio, sin backfill y registro en `_prisma_migrations`.
- **Ensayo local (clúster PostgreSQL efímero, datos ficticios):** 73 migraciones base + 40 negocios ficticios.
  - Huella antes `cbf2362ef46c572dea8f083db705786b`, idéntica después.
  - Atomicidad: con una tabla de conflicto creada a propósito la migración falló en la línea 99 y no dejó columnas ni
    tablas parciales.
  - `prisma migrate deploy` la aplicó después; el verificador dio `ok = true` en todos los controles.
  - La base de ensayo se eliminó. **No se ejecutó en Railway.**
- **Rollback:** el código de `4361ac67` ignora todo lo agregado; volver a OFF es inmediato y auditado.

### 25.5 Dataset de localidades

- Fuente: Servicio de Normalización de Datos Geográficos (Georef), datos.gob.ar, paquete
  «servicio-de-normalizacion-de-direcciones-y-unidades-territoriales-de-argentina1» (JGM / IGN), licencia
  **CC BY 4.0** confirmada en el catálogo.
- Archivo fuente `localidades.json`: 4028 registros, 24 provincias, 527 departamentos, SHA-256 `1513bfea…`; versión
  «catálogo 2023-12-05; archivo servido 2026-08-19».
- Validación: 0 ids duplicados, 0 coordenadas inválidas; 105 nombres duplicados (Entidad frente a otro registro a
  ≤ 2,3 km) → se conserva el registro que no es Entidad.
- Resultado `public/data/localidades-ar.json`: 3923 localidades, 214 939 bytes, SHA-256 `813a5976…`, 5 decimales,
  carga diferida sólo al abrir el selector. Metadata, atribución visible en el selector y script de actualización
  offline. Sin consultas externas en tiempo de ejecución.

### 25.6 Pruebas

- **Correcciones de revisión de `269dd257`**: 25/25 contra PostgreSQL 12 efímero (migraciones 1–74),
  incluyendo READ COMMITTED, stock Serializable, colisión de versión, métricas, replays y el ciclo de fechas
  de QA. La prueba de DOM verifica confirmación, cancelación, marcador, persistencia y la dirección intacta.
  El contrato geográfico de F18-A pasó 32/32 al repetirlo de forma aislada tras un timeout local.
  El typecheck local reproduce sólo los dos TS2307 conocidos. La verificación integral corresponde al CI.
- **Implementación integrada original** (historial):
- **Nuevas (todas en el workflow obligatorio):** `cobertura-comercial.test.ts` (49), `cobertura-exploracion.test.ts`
  (10), `localidades-busqueda.test.ts` (9), `t7-f18-bcd-static-contract.test.ts` (17) y
  `t7-f18-bcd-cobertura.integration.test.ts` (15, PostgreSQL real, incluye las 3 de concurrencia).
- **Locales en verde:** las nuevas; las afectadas (geo/delivery/F18-A, proxy 88, ruta de pedidos 5, descubrimiento 18,
  dark-kitchen 16, cotización del cliente 28, contratos estáticos de config-tab, business-panel y caja); tsc con sólo
  los 2 TS2307 conocidos; ESLint focalizado limpio; `git diff --check` limpio.
- **Preexistentes ajenas:** F-T7-23 (`route.stock-mode.test.ts`) y `chat-historical-cleanup.integration.test.ts`, que
  sin `CLEANUP_SECRET` local responde 404 por diseño (fail-closed; con un valor ficticio local pasa 10/10; no está en
  el CI).
- **Contratos de la lista de migraciones:** el primer CI de la candidata (`fb7ff865`) falló en el paso de
  `t7-f1-retiros-personales-static-contract.test.ts`, que enumera exactamente las migraciones posteriores a la 71.
  Se registró la migración 74 en las tres listas exactas (T7-F1, T7-F2 y T7-F4), igual que hizo T7-F4 (`adc14420`) con
  la 73: las listas siguen siendo exactas y ninguna aserción se relajó. Locales en verde: esos contratos (77), los
  contratos y pruebas puras que leen archivos tocados (447), `negocio-salon` con PostgreSQL (56) y las integraciones
  `empleado-identidad` (5), `f10-b2-1-turnos` (44), `mesa-ocupacion-familia` (4), `t3-sesiones-simultaneas` (12).
- Suite completa y build: en el CI de GitHub.

### 25.7 Hallazgos

La revisión de `269dd257` confirmó cuatro hallazgos registrados en FINDINGS. La candidata corregida se revisa como un
solo ciclo antes de solicitar integración en TESTING.

- **D10.** El selector muestra «Elegir ubicación en el mapa». Usa Leaflet y las teselas de OpenStreetMap ya usadas
  en DeliGO. La confirmación explícita persiste `mapa` en el store de exploración. Cancelar conserva su estado anterior.
- **Calibración.** La interfaz congela la versión al abrir el selector. Un 409 de versión recarga la configuración,
  conserva el marcador y requiere confirmación del dueño. Si el polígono queda inválido, se puede cancelar, dibujar
  un reemplazo o volver explícitamente a automática. La ubicación y la acción de cobertura viajan en el mismo PATCH.
  La versión sigue opcional en el endpoint para sesiones con el cliente anterior. Las escrituras que modifican la
  ubicación o cobertura hacen avanzar su versión aun si el reloj conserva el mismo milisegundo.
- **Métricas.** El numerador cuenta pedidos creados con `habria_rechazado` en OBSERVE. El denominador cuenta los
  pedidos nuevos registrados en OBSERVE (`permitido` + `habria_rechazado` con `pedidoId`). Se excluyen replays,
  rechazos y ENFORCE. El porcentaje es informativo, junto con cantidades y motivos. Un negocio eliminado sólo
  aporta a los agregados generales, sin identificarlo en el desglose.
- **Retiro.** Fuera de OFF se relee `ofreceRetiro` bajo el bloqueo del negocio, después de resolver el replay.
  Si la lectura histórica permitió retiro y la transaccional observa que se deshabilitó, devuelve el 409 de cambio
  de configuración. Un retiro ya deshabilitado en la lectura inicial conserva el 400 histórico. La compuerta bloquea
  primero plataforma y luego negocio. El escritor de modo bloquea plataforma y sólo lee los negocios. Los escritores
  de ubicación, cobertura, excepción y disponibilidad operan sobre el negocio sin tomar después el bloqueo de plataforma.

**Observabilidad efectiva.** En OBSERVE/ENFORCE se registran las creaciones evaluadas que se confirman, los rechazos
de la compuerta, los replays resueltos y el rechazo histórico por destino fuera de zonas. Las validaciones que
terminan antes (p. ej. sesión, entrada, rate limit, método deshabilitado), conflictos de configuración o stock y
envíos que no llegan al servidor pueden quedar fuera. El registro best-effort puede fallar sin revertir pedidos.
No se almacenan coordenadas personales, direcciones, IP, cookies ni claves. `grupoIntento` usa un hash truncado.

**Idempotencia.** Los replays que llegan a la resolución transaccional se resuelven antes de la compuerta, aun sin GPS
y tras cambiar el modo o la cobertura. Validaciones históricas anteriores como retiro/delivery deshabilitado,
cotización, datos de producto y límites de solicitud conservan su precedencia. Un carrito abierto con una ficha OFF
puede recibir un 403 por GPS al activarse ENFORCE. Ese 403 conserva la clave y exige una lectura nueva al próximo
envío manual del mismo intento, incluso si la recarga de la ficha no prospera.

Siguen registrados F-T7-22, F-T7-23, F-T7-26 y F-T7-27.

### 25.8 Desvíos respecto del diseño y limitaciones

- SuperAdmin usa `/api/superadmin/cobertura` (GET resumen, PATCH modo) en lugar de extender `/api/superadmin/config` y
  un `/resumen` separado.
- Los parámetros son constantes, no columnas (§2.1).
- `evaluaciones_cobertura` carece de FK a `pedidos` y `negocios` para que el registro best-effort no bloquee sus
  borrados. El total representa creaciones registradas en su momento. El desglose omite negocios eliminados.
- El editor de zonas de delivery no se extrajo: se creó un editor de polígono nuevo y el de zonas quedó intacto.
- Exploración: orígenes «dirección» y «mapa», ambos elegidos explícitamente.
- El dataset se generó desde `localidades.json` (el diseño mencionaba el CSV; mismo contenido oficial).
- Retención de 180 días **aproximada**. La purga se ejecuta de forma oportunista y también al invocar
  `/api/chat/cleanup`. En Railway se vieron activos los crons de moderación y ocupación en los dos entornos.
  No se pudo confirmar programación o tráfico periódico del cleanup de chat. Las consultas fueron de infraestructura,
  sin conexiones a bases.
- La notificación de adaptación se envía una sola vez, al fijarse el inicio; no hay recordatorios periódicos.
- `src/proxy.ts` sólo cambió para la protección de Origin de la ruta del dueño.

### 25.9 Precondiciones de activación

- **Comprueba el servidor:**
  - transición permitida (`OFF → ENFORCE` prohibida; volver a OBSERVE u OFF siempre se permite);
  - motivo de 10 a 500 caracteres;
  - modo actual igual al leído (409 `MODO_DESACTUALIZADO`);
  - para ENFORCE: ≥ 7 días efectivos de OBSERVE desde la auditoría de modos y la casilla de precondiciones.
- **Procedimiento del operador (no codificado):**
  - revisión de las métricas y de los rechazos injustificados;
  - ninguna incidencia abierta;
  - Paola Vinal y Mody con la ubicación confirmada (verificación operativa, nunca por nombre o slug en el código);
  - decisión sobre las demostraciones;
  - autorización expresa.
- El 5 % es informativo. Production comienza y permanece en OFF hasta esa autorización.

### 25.10 Plan de despliegue y recuperación (no ejecutado)

1. Revisión independiente de la candidata y su CI.
2. Con autorización: respaldo de TESTING → restauración en un clúster efímero → sección 0 del verificador → migración
   → verificador completo (huella idéntica).
3. Integración en `testing-codex` por fast-forward y despliegue en TESTING (la migración corre en el despliegue) →
   verificador sobre TESTING.
4. Certificación §20 en TESTING (un solo ciclo; script QA de fechas sólo si el operador lo autoriza).
5. Production por fast-forward del SHA certificado: respaldo, sección 0, despliegue, verificador; queda en OFF.
6. Activación por modos según P3 y §25.9.

**Recuperación:** OFF inmediato desde SuperAdmin; redeploy de `4361ac67` sin tocar la base; si la migración fallara, la
transacción no deja cambios parciales y el despliegue no arranca → se corrige y se reintenta (el respaldo queda como
última instancia).

### 25.11 Simular fechas para la certificación de TESTING

Procedimiento para el operador, tras autorización expresa, migración 74 verificada y con un negocio ficticio,
aprobado y sin ubicación confirmada cuyo slug empiece en `qa-t7-f18-`. Activar OBSERVE normalmente y certificar
primero el comportamiento con menos de siete días. Revisar en Railway que el proxy TCP exacto de Postgres TESTING
siga siendo el fijado en el script. Si cambió, detenerse para volver a verificar la identidad.

```powershell
$proyecto = '49d4d9c7-d095-4002-834e-247198c6b6b9'
$testing = 'f37d0c49-b737-49e8-be89-a00c13734fae'
$postgres = '4271f29d-b1e9-4f9c-9896-39e82ac3f494'
$respaldo = 'C:/ruta-fuera-del-repo/fechas-t7-f18-testing.json'
railway run -p $proyecto -e $testing -s $postgres --no-local -- bun --no-env-file scripts/qa/t7-f18-bcd-fechas-testing.ts plan $respaldo qa-t7-f18-certificacion
railway run -p $proyecto -e $testing -s $postgres --no-local -- bun --no-env-file scripts/qa/t7-f18-bcd-fechas-testing.ts aplicar $respaldo $sha256DelPlan
# Al terminar la certificación temporal, volver a OBSERVE desde SuperAdmin.
railway run -p $proyecto -e $testing -s $postgres --no-local -- bun --no-env-file scripts/qa/t7-f18-bcd-fechas-testing.ts restaurar $respaldo $sha256DelPlan
```

`plan` es de solo lectura en PostgreSQL, deja un respaldo local nuevo y muestra las fechas y filas previstas,
sin secretos. Revisar el plan y asignar el SHA-256 impreso a `$sha256DelPlan` antes de aplicar. Se comprueban
proyecto, entorno, servicio, proxy exacto, base efectiva, puerto interno, esquema, migración y la identidad del
clúster y base contra el respaldo. Se crea un intervalo cerrado de siete días de OBSERVE anterior a la primera
transición real. Sólo se cambian las fechas imprescindibles para vencer P1. El inicio es global, por lo que durante
la prueba puede afectar la adaptación de otros negocios de TESTING. El slug limita cualquier cambio de alta a un
único negocio ficticio.

Si hay diferencias respecto del respaldo, ambas escrituras abortan. Restaurar verifica las fechas exactas y retira
sólo las dos filas de QA. Las transiciones certificadas por el operador se conservan en la auditoría real. Guardar
el JSON y su bitácora `.log` fuera de Git y confirmar que las dos operaciones quedaron verificadas.

## 26. P5 — altas sin plazo de adaptación

### 26.1 Base certificada en TESTING

`f3b8b5f04b026fd39cd3316641630e5c491b6daa`, CI 138/138, `PASS_EN_ALCANCE` y 39/39 casos cubiertos.
La evidencia de cierre y sus límites se registran en `COMPLETED_TASKS.md`. En TESTING se restauraron las fechas
de QA y se volvió a OFF. Esta certificación corresponde a B/C/D antes de P5.

### 26.2 Decisión comercial definitiva

El operador aprobó P5 y el comportamiento durante pausas. Una alta registrada en ENFORCE carece de plazo.
Mientras esté en ENFORCE y sin ubicación confirmada, queda fuera del descubrimiento y de nuevos pedidos online
de retiro y delivery. El catálogo sigue disponible por enlace directo y favoritos con aviso. Puede preparar
productos, precios, stock y métodos de entrega, y usar Caja, Terminal, Mozo y mesa según sus reglas.
Confirmar habilita la cobertura automática de 10 km conforme a las reglas existentes. La aprobación, los horarios,
los métodos y las demás condiciones comerciales conservan su autoridad.

| Modo | Alta nueva | Cohorte marcada que sigue sin confirmar |
|---|---|---|
| OFF | P1 | Sin bloqueo por P5 |
| OBSERVE | P1 | Evaluación con `habria_rechazado`, sin bloqueo |
| ENFORCE | P5, sin plazo | Sin descubrimiento ni pedidos online nuevos de retiro y delivery |

Alternar el modo conserva la cohorte de cada negocio y el inicio original de P1. P1 se mantiene para las altas de
las pausas y los negocios anteriores a P5.

### 26.3 Persistencia y concurrencia

La migración 75 `20261203130000_t7_f18_p5_alta_en_enforce` agrega `negocios.coberturaAltaEnEnforce` como
`BOOLEAN NOT NULL DEFAULT false` y un trigger que impide cambiar la marca en un UPDATE. El esquema es aditivo.
Las filas anteriores retienen P1 y la migración 74 queda intacta. No se recalculan cohortes desde la auditoría
ni se reescriben ubicaciones, fechas o confirmaciones.

El alta lee la fila de plataforma con `FOR SHARE` en la misma transacción que el negocio y su aceptación legal.
La transición toma `FOR UPDATE`. La operación que adquiere primero el bloqueo define el orden y el modo que observa
el alta. Si la fila o el modo faltan o son inválidos, el alta se revierte. La compuerta de pedidos conserva sus
bloqueos, el replay anterior a la decisión y la validación antes de stock y reservas.

`estadoAdaptacion` distingue la cohorte sin fecha de vencimiento. Exploración, visibilidad y creación reutilizan
esa decisión. Ficha y favoritos exponen los booleanos existentes y el aviso de suspensión. El listado, las
promociones y los destacados aplican la misma suspensión. Si falla la lectura pública del modo, mantienen el
fallback histórico de P1 y conservan suspendido el negocio marcado y sin confirmar hasta conocer el modo.
El panel del dueño reutiliza el aviso de configuración y omite una fecha de gracia para esta cohorte.

### 26.4 Certificación complementaria

| Caso | Comprobación | Evidencia |
|---|---|---|
| P5-01 | Alta en ENFORCE sin confirmar. Ver catálogo y favoritos con aviso. Verificar ausencia del descubrimiento y rechazos de retiro y delivery. | Manual y CI. Los rechazos se prueban sin pedidos ni efectos persistidos. |
| P5-02 | Preparar productos, stock y métodos antes de confirmar. Confirmar y comprobar la cobertura automática y la disponibilidad según las reglas vigentes. | Manual y CI. Confirmar no abre el negocio ni cambia otras configuraciones. |
| P5-03 | Conservar Caja, Terminal, Mozo y mesa en negocio marcado sin confirmar. | Regresión manual focalizada y CI. Mesa usa su geocerca. |
| P5-04 | Pausar en OBSERVE/OFF y reactivar ENFORCE. Registrar durante la pausa y verificar P1. | Manual y CI. Sin reinicio de plazos ni pérdida de la marca. |
| P5-05 | Orden de los bloqueos, fallo de configuración, rollback legal, marca inmutable y replay bajo reactivación. | PostgreSQL efímero y contratos del CI obligatorio. |

Los hallazgos visuales UI-01–UI-05 siguen diferidos hasta después de F19. GPS-01 requiere comprobación física antes
de activar ENFORCE en Production. Se mantiene la restricción intencional de edición de dirección en el carrito.

## Hallazgos y observaciones que siguen registrados (sin ampliar el alcance)

- F-T7-22 (IP), F-T7-23 (deuda de pruebas), F-T7-26 (mesas-public, diseño de BUG-003) y F-T7-27 (rechazos del proveedor
  de push, antes de T7-F6).
- Cotizaciones sin vigencia temporal.
- Precio informativo del encabezado sin dirección.
- Riesgo menor del timeout local del contrato estático.
- Comportamiento histórico de las zonas en borrador.
- **Observación de burger-tigre:** su ubicación guardada aparentemente no está cubierta por sus zonas de delivery. Es un
  dato del negocio; no es una regresión ni una regla de cobertura.
- **Dependencias con F18-B/C/D: ninguna imprescindible.**
  - La compuerta no usa la IP.
  - La cotización no autoriza.
  - F-T7-23/26/27 no intervienen.

Fuentes de §12, consultadas el 2026-12-03: argentina.gob.ar/georef (descarga de la base completa y condiciones de uso)
y datos.gob.ar (dataset «Servicio de normalización de direcciones y unidades territoriales de Argentina»).
