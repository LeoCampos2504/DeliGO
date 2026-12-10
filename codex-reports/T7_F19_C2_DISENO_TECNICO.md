# T7-F19-C2 · Mis pedidos y burbuja persistente — diseño técnico

**Estado:** `F19_C2_CORRECTED — READY_FOR_FINAL_INDEPENDENT_REVIEW` (2026-12-09). Diseño aprobado por ChatGPT (`F19_C2_INDEPENDENT_DESIGN_REVIEW_PASS`), implementado (§11) y corregido tras la revisión de código `F19_C2_INDEPENDENT_REVIEW — FIXES_REQUIRED_BEFORE_TESTING` sobre `46cdf1d2` (§12). Sin despliegue ni M79 en Railway.
**Base:** C1 certificada en TESTING OFF (`6496a2eb`, [certificación](T7_F19_C1_CERTIFICACION_TESTING.md)).
**Marco:** [diseño F19-C](T7_F19_C_DISENO_TECNICO.md) y [diseño F19](T7_F19_DISENO_PEDIDOS_INVITADO.md) §6 (D8, modificado por D-C2-6).

**Fuera de C2:**
- Chat, no leídos de chat y adjuntos (C3). Acciones de cancelar y confirmar (C3).
- Realtime (C4). Recuperación y su formulario (C5). Vinculación (C6). Retención (C7). Push.

## 0. Decisiones del operador (aprobadas el 2026-12-09)

| ID | Decisión |
|---|---|
| D-C2-1 | Burbuja flotante inferior derecha, adaptada dinámicamente al carrito, la navegación inferior, el teclado, los diálogos y las safe areas. |
| D-C2-2 | Sección Mis pedidos unificada con pestañas separadas Cuenta e Invitado. Sin mezclar permisos ni cachés y sin vincular pedidos automáticamente. Reutiliza el acceso registrado existente y no duplica entradas visuales. |
| D-C2-3 | Una novedad se marca como revisada sólo después de cargar y mostrar correctamente el detalle correspondiente. Una transición posterior genera una novedad nueva. |
| D-C2-4 | Indicador persistente más un aviso emergente por cada cambio detectado. Sin duplicados entre pestañas, remontajes ni recargas. No interrumpe el checkout ni los diálogos. Anuncio accesible. |
| D-C2-5 | Panel inferior de consulta rápida, acceso al detalle individual y botón «Ver todos los pedidos». |
| D-C2-6 | **Modificación comercial.** El seguimiento geográfico del repartidor es exclusivo de usuarios registrados con autorización sobre el pedido. El invitado conserva estados, detalle, avisos y el futuro chat, pero no recibe coordenadas ni mapa del repartidor. |
| D-C2-7 | `/cliente/mis-pedidos`, accesible sin autenticación obligatoria. |

## 1. Política de tracking invitado (D-C2-6)

### 1.1 Qué cambia y qué no

| Dato | Cuenta (sin cambios) | Invitado, desde C2 |
|---|---|---|
| Coordenadas, hora de última posición y revisión de ubicación del repartidor | Sí, con `isTrackingCoreEligible` | **Nunca**, en ninguna ruta, proyección ni canal |
| Mapa de seguimiento | Sí | No |
| Estado, línea de tiempo, ítems e importes | Sí | Sí |
| Dirección y referencia de entrega propias (texto, sólo domicilio) | Sí | Sí, igual que en C1 |
| Ubicación del local para retiro en `listo_para_retirar` (negocio público) | Sí | Sí, igual que en C1. Es la ubicación del establecimiento, no seguimiento del repartidor |
| Coordenadas del destino | Sólo dentro del tracking elegible | No (C1 ya las excluía del detalle) |

**Comportamiento de C1, hoy desplegado en TESTING:**
- `GET /api/invitado/pedidos/[id]/tracking` usa `respuestaTrackingComprador`. Con un pedido elegible devuelve las coordenadas del repartidor.
- El detalle invitado expone `seguimientoDisponible`.

Las dos cosas contradicen D-C2-6, y C2 las corrige del lado del servidor. Riesgo y consecuencia: §10.

### 1.2 Contrato definitivo de la ruta invitada de tracking

Se conserva la ruta para no romper el contrato certificado de autorización. La respuesta pasa a ser constante:

| Caso | Respuesta |
|---|---|
| Pedido invitado autorizado, en cualquier estado | `200 {"trackable":false}` |
| Sin acceso: ajeno, inexistente, fuera de ventana, revocado, de cuenta, de mesa, id inválido u OFF sin sesión | `404 {"code":"PEDIDO_NO_DISPONIBLE"}`, igual que en C1 |
| Error | `500` genérico |

Siempre con `private, no-store`, sin `Set-Cookie` y sin escrituras.

- **Implementación:** la ruta autoriza con `findFirst({ where: { AND: [{ id }, filtroPedidosComprador(req, "invitado")] }, select: { id: true } })`. Es el único dato que selecciona. No lee columnas del repartidor, del destino ni del negocio, así que no puede filtrarlas por error. No llama a `respuestaTrackingComprador`.
- **Sin señal derivable:** la respuesta no distingue si hay un repartidor asignado, si su posición es reciente ni si el local tiene el seguimiento activo. Por eso no lleva `trackingDisabled`.
- **Detalle invitado:**
  - se elimina `seguimientoDisponible` de `DetallePedidoInvitado`;
  - `DETALLE_PEDIDO_INVITADO_SELECT` deja de leer `seguimientoDeliveryHabilitado` y `negocio.seguimientoDeliveryActivo`, que sólo alimentaban ese campo;
  - el detalle ya no importa `isTrackingCoreEligible`;
  - nunca leyó las columnas del repartidor ni las coordenadas del destino;
  - las únicas coordenadas que lee son `negocio.lat` y `negocio.lng`, la ubicación pública del local, que sólo se proyectan como `ubicacionLocal` en retiro listo y con un negocio público (sin cambios desde C1).
- **Listado invitado:** sin cambios en este punto; nunca tuvo datos geográficos.
- **Cuenta sin cambios:** `GET /api/pedidos/[id]/tracking` y `respuestaTrackingComprador` conservan su comportamiento byte a byte.
- **Aislamiento de familias:** iniciar sesión con una cuenta no habilita el tracking de un pedido invitado.
  - La ruta de cuenta filtra por `clienteId`, y un pedido invitado tiene `clienteId` nulo.
  - Responde el 404 histórico «Pedido no encontrado» (M-09 de C1). El tracking llegará sólo con la vinculación voluntaria (C6).

### 1.3 Realtime (condición de C4)

El diseño F19-C §4.1 asignaba al invitado el scope `tracking:watch`. Queda **retirado**.
- **Scopes del invitado:** `chat:read` y `chat:typing`.
- **Política pura:** `canUseScope` rechaza `tracking:watch` para el actor `invitado`, con su prueba.
- **Puente:** no entrega a sockets invitados eventos de ubicación del repartidor. Los de estado sí, sin coordenadas.

## 2. Montaje y persistencia entre layouts

| Ruta | Layout | Burbuja |
|---|---|---|
| `/cliente` | `src/app/cliente/layout.tsx` | Sí |
| `/cliente/n/[slug]` | El mismo | Sí. Al navegar entre negocios o volver con Atrás, el layout no se desmonta |
| `/n/[slug]` (enlace público directo) | `src/app/n/layout.tsx` (nuevo) | Sí |
| `/cliente/mis-pedidos` | `src/app/cliente/layout.tsx` | **No:** la página es la sección completa. La burbuja la oculta por ruta |
| Rutas de otros roles | Otros layouts | No se monta |

- **Una instancia por layout.** Pasar de `/n/...` a `/cliente/...` monta otra instancia. La caché es una sola, porque `QueryProvider` vive en el layout raíz, así que se pinta enseguida con los datos en memoria y sin parpadeo.
- **Enlace directo:** la burbuja no se renderiza en el servidor. Aparece cuando llega el resumen (§4). Sin cookie invitada la respuesta es inmediata y sin consulta a la base.
- **Aparición inmediata tras una compra:**
  - En el punto de éxito de la compra invitada de `cart-panel.tsx` (recibo validado), se invalidan las consultas `["invitado"]`. El resumen se vuelve a pedir en ese momento, ya con la cookie nueva, sin esperar el sondeo.
  - También se emite la señal entre pestañas (§6).
  - Lo mismo ocurre cuando `verificarReciboInvitado` confirma un recibo pendiente.

## 3. Burbuja, panel rápido y sección unificada

### 3.1 Burbuja (D-C2-1)

**Posición y capas:**
- Flotante abajo a la derecha. Lo que hay debajo lo resuelve un **coordinador de capas** (store):
  - la barra del carrito de `cart-panel.tsx` (`fixed bottom-0 z-40`, ocultable con teclado; `CartStickyBar` no se usa en ninguna pantalla);
  - el `BottomNav` (`z-40`, sólo con cuenta cliente en `/cliente`);
  - la safe area inferior.
- Cada barra informa su altura con `ResizeObserver`, y la burbuja queda 12 px por encima de la más alta, sin solaparse horizontalmente con sus controles.
- `z-40`. Nunca por encima de hojas ni diálogos (`z-50`).

**Ocultamiento:**
- Con el teclado: usa las clases existentes `ios-keyboard-hide keyboard-hide-when-editing`.
- Mientras haya una hoja o un diálogo bloqueante abierto: carrito, checkout, alerta de confirmación o selector de dirección. Se registran en el coordinador.

**Contenido y accesibilidad:**
- Ícono, cantidad de activos y un punto persistente si hay novedades sin revisar. Sin negocio ni otros datos.
- Etiqueta accesible: «Mis pedidos como invitado: N activos, M con novedades».

### 3.2 Panel rápido (D-C2-5)

- Hoja inferior con la primera página de activos y recientes. Cada tarjeta lleva negocio, código público, estado e indicador de novedad.
- Tocar una tarjeta abre el detalle dentro de la hoja.
- «Ver todos los pedidos» lleva a `/cliente/mis-pedidos`, con la pestaña Invitado seleccionada.
- Atrás cierra el detalle y después la hoja (una entrada de historial por nivel). El foco vuelve a la burbuja.

### 3.3 Sección unificada (D-C2-2 y D-C2-7)

**Componente:** `SeccionMisPedidos`, con dos pestañas.
- **Cuenta:** reutiliza `ClientOrdersPanel` tal como está (consultas `["cliente-pedidos", …]`, sondeo de 15 s, acciones y tracking de cuenta).
- **Invitado:** usa `MisPedidosInvitado` (consultas `["invitado", …]`).
- Las dos pestañas no comparten consultas, claves de caché, estado de selección ni permisos. Ninguna dispara la vinculación.

**Puntos de entrada, sin duplicar:**
- **Con cuenta cliente:** la pestaña «Pedidos» del `BottomNav` muestra `SeccionMisPedidos`. Es el acceso registrado existente.
  - `/cliente/mis-pedidos` fija la pestaña de navegación en «Pedidos» y la sub-pestaña elegida, y reemplaza la URL por `/cliente`, así la sección vive en un solo lugar.
  - La pestaña Invitado aparece sólo si el resumen invitado informa `hayPedidos`.
- **Sin cuenta:** `/cliente/mis-pedidos` muestra la sección completa sin pedir autenticación.
  - Pestaña Invitado seleccionada.
  - La pestaña Cuenta muestra «Iniciá sesión para ver los pedidos de tu cuenta», con enlace al login y sin consultas.
- **Con sesión de otro rol:** el mismo `WrongRoleNotice` que `/cliente`.
- **Interpretación técnica de «sin duplicar entradas»:** la burbuja abre el panel rápido y la navegación o la página abren la sección completa. La sección existe una sola vez.

**Cuando no hay nada que mostrar:**
- **Sin sesión invitada o sin pedidos vigentes:** la pestaña Invitado muestra «Todavía no hay pedidos como invitado en este navegador». El lugar de la recuperación queda reservado para C5, sin formulario ni texto que la prometa.
- **Paginación:** usa el contrato de C1 («Cargar más» por sección, con cursores opacos).
  - La primera página trae las dos secciones de una misma instantánea.
  - Al agregar páginas se descartan ids repetidos, porque un pedido que se cierra entre páginas puede pasar de sección.

### 3.4 Detalle compartido

**Extracción:** de `client-orders-panel.tsx` se extraen a `src/components/pedidos/` los componentes de presentación:
- la lista de ítems;
- la línea de tiempo (`domicilioTimelineSteps`, `retiroTimelineSteps`);
- los totales;
- el bloque de retiro con la ubicación del local.

**Uso:** los consumen la cuenta y el invitado. Un adaptador puro convierte el detalle invitado de C1 al modelo de presentación, sin recalcular precios, progreso ni permisos.

**Qué queda sin cambios:** la cuenta conserva el mapa, las acciones, la reseña y la opción de repetir pedido. El detalle invitado no monta `DeliveryTrackingMap` (D-C2-6) y no tiene acciones en C2.

## 4. Resumen del servidor

`GET /api/invitado/pedidos/resumen` devuelve `{ ambito, hayPedidos, activos, novedades: string[] }`.

**Sin cookie invitada válida:** `{ ambito: null, hayPedidos: false, activos: 0, novedades: [] }`, sin consultar la base.

**Con cookie:**
- **Instantánea única:** una transacción `REPEATABLE READ` de sólo lectura calcula todo.
- **Contadores:** salen de `count` sobre todos los pedidos autorizados, con el predicado de C1. Nunca dependen de la primera página del listado ni de lo que el cliente tenga cargado.
- **Novedades:** se leen los pares `(pedidoId, estado)` de los pedidos con novedad, como máximo 50 (fecha descendente).
  - Un pedido tiene novedad cuando el permiso vigente de la sesión actual cumple `pedido.estado <> COALESCE(estadoRevisado, 'recibido')`.
  - Ese predicado se comparte en `sesion-invitado.ts` como una disyunción finita sobre los estados, sin SQL crudo que duplique el predicado.
  - El indicador muestra `novedades.length`, y «50+» si llega al límite.

**Valores opacos:**
- `ambito = base64url(SHA-256("deligo:ambito:v1" ‖ sesionId))[0..16]`. Identifica la sesión sin revelarla.
- `clave = base64url(SHA-256("deligo:novedad:v1" ‖ sesionId ‖ pedidoId ‖ estado))[0..22]`. Es estable entre pestañas y recargas, cambia con cada transición y no revela el pedido ni el estado.
- **No son credenciales:** ninguna ruta las acepta como entrada, no autorizan nada y no necesitan secreto ni columna nueva.

**Contrato y extensiones:**
- Mismo contrato que C1: `private, no-store`, 500 genérico y sin emitir ni renovar sesiones. Funciona con compras OFF.
- El listado de C1 suma, de forma aditiva, `cambioSinRevisar: boolean` por pedido y `ambito` en la respuesta.
- El detalle también suma `ambito`.

## 5. Revisión condicionada y alcance de M79

### 5.1 Migración 79 (alcance final)

`ALTER TABLE "accesos_pedido_invitado" ADD COLUMN "estadoRevisado" TEXT NULL`. **Nada más.**
- **Sin CHECK:** el catálogo de estados evolucionó (`aceptado`, `esperando_repartidor`) y el servidor sólo escribe el estado vigente del pedido.
- **Sin índice:** alcanza `@@index([sesionId, revocadoEn])`.
- **Sin backfill:** `NULL` equivale a `recibido`. Los pedidos de F19-B que avanzaron aparecen como novedad hasta abrirlos.
- **Compatibilidad:** el código anterior funciona sobre el esquema nuevo. El rollback es redesplegar el commit anterior.
- **Respaldo:** de TESTING antes del despliegue. No hace falta ensayo aislado: es una columna nula sin datos.

### 5.2 Por qué alcanza el texto del estado

**Transiciones efectivas.** Revisé todas las escrituras de `Pedido.estado`:
- **Grafos de `order-transitions.ts`:**
  - `negocio/pedidos/[id]/estado` y `operaciones/pyr/pedidos/[id]/estado` validan con `isValidForwardTransition` sobre `NEGOCIO_T29B_ROLLOUT_FORWARD_TRANSITIONS` (PyR lo importa con el alias `PYR_ROLLOUT_FORWARD_TRANSITIONS`), y la cancelación con `canTransitionToCancelled`;
  - `operaciones/salon/pedidos/[id]/estado` deriva su tabla de `ACTIVE_FORWARD_TRANSITIONS.mesa`.
- **Rutas de estado literal con condición CAS sobre el estado de origen:**
  - `operativo/pyr/pedidos/[id]/{aceptar,preparar,buscar-repartidor,listo-para-retiro}`;
  - `operativo/salon/pedidos/[id]/{preparar,listo}`;
  - `repartidor/pedidos/[id]/{aceptar,entregar}`;
  - `repartidor/pedidos/auto-cancel`;
  - el cambio de estado de mesa en `negocio/pedidos` (CAS sobre el estado actual).
- **Escrituras delegadas:** `transicionarAPreparandoConStock` (`stock-lifecycle.ts`, autoridad R3A) recibe `casWhere` y `data` de sus llamadores, siempre hacia `preparando`.

Todas avanzan. `entregado` y `cancelado` son terminales, y ninguna escritura devuelve un pedido a un estado anterior.

**Consecuencia:** un pedido nunca repite un estado. El par `(pedido, estado)` identifica una sola novedad, y `estadoRevisado = estado` no puede confundir cambios sucesivos.

**Caso borde:** en el camino heredado, `en_camino` sin repartidor pasa a `en_camino` con repartidor. El estado no cambia, y el invitado no ve datos del repartidor (§1), así que no es una novedad.

**Guarda de prueba.** No se limita a los grafos aislados.
1. **Rango compartido:** `RANGO_ESTADO_PEDIDO` en `order-transitions.ts` (recibido 0, aceptado 1, preparando 2, esperando_repartidor 3, en_camino y listo_para_retirar 4, entregado y cancelado 5).
2. **Prueba pura:** cada arista de `ACTIVE_`, `NEGOCIO_T29B_ROLLOUT_` y `TARGET_FORWARD_TRANSITIONS`, y la cancelación desde cada estado cancelable, sube de rango.
3. **Contrato estático sobre las autoridades reales de escritura:**
   - recorre `src/app/api/**/route.ts` y `src/lib/**`;
   - localiza toda escritura de `estado` sobre `pedido`;
   - exige que la escritura tome el destino de un literal, con un origen literal en su CAS que suba de rango, o que pase por `isValidForwardTransition` o `canTransitionToCancelled` antes de escribir;
   - incluye las llamadas a `transicionarAPreparandoConStock`, cuyo `casWhere` y `data` también se verifican;
   - la creación (`recibido`) es la única escritura sin origen.

Un archivo nuevo que escriba el estado de otra forma hace fallar la prueba. Si alguna vez se necesita retroceder, hará falta un contador de versión con su propia migración.

**Deduplicar avisos no requiere información adicional en la base** (§4 y §6). M79 no se amplía.

### 5.3 Escritura atómica (D-C2-3)

`POST /api/invitado/pedidos/[id]/revisado`, con cuerpo `{ estado }`. Exige el mismo origen (`rechazarMutacionInvitadoDeOtroOrigen`) y corre en **una transacción**:

1. `SELECT 1 FROM "pedidos" WHERE id = $1 FOR SHARE`.
   - Bloquea en modo compartido la fila del pedido.
   - Una transición concurrente espera a que termine, o esta solicitud espera a que la transición confirme.
   - Respeta el orden global de bloqueo: primero `Pedido`, después el permiso.
2. En la misma transacción, después del bloqueo:
   - `findFirst` con `AND: [{ id }, filtroPedidosComprador(req, "invitado"), { estado }]`;
   - el filtro es la autoridad de C1, con credencial, sesión, permiso, ventana y familia;
   - sin fila, nada se escribe.
3. `updateMany` del permiso de **esa** sesión, `revocadoEn: null`, con `data: { estadoRevisado: estado }`.

**Respuestas:**

| Resultado | Respuesta |
|---|---|
| Marcado, o ya estaba marcado | 204 |
| Sin acceso | 404 uniforme |
| El pedido ya está en otro estado | 409 `ESTADO_DESACTUALIZADO`. El cliente no reintenta y vuelve a pedir el detalle |

Nunca toca `Pedido`, `SesionInvitado`, stock ni finanzas.

**Por qué ningún estado avanzado queda revisado por accidente:**
- Autorización, estado observado y escritura se resuelven bajo el mismo bloqueo del pedido.
- Sólo se escribe el estado que el cliente mostró y sólo si sigue siendo el vigente.
- Una solicitud tardía con un estado anterior encuentra otro estado vigente y no escribe nada. Por eso `estadoRevisado` nunca retrocede.

**Por qué una revocación concurrente no hace daño:** puede dejar escrito `estadoRevisado` en un permiso recién revocado, pero no expone datos ni habilita lecturas.

**Cuándo lo llama el cliente:**
- Sólo después de que el detalle de ese pedido se renderizó con éxito: consulta 200 del mismo id y del `ambito` vigente, sin error ni datos provisorios, con el documento visible.
- Envía el `estado` que efectivamente mostró.
- Abrir la lista o el panel no marca nada.

## 6. Avisos y coordinación entre pestañas (D-C2-4)

**Dos conceptos separados:**
- **Novedad pendiente:** la decide el servidor (`estadoRevisado`) y se muestra con el **indicador persistente**. Desaparece sólo al revisar (§5.3).
- **Aviso emitido:** es un registro local de que el toast de una clave ya se mostró en este navegador.

**El indicador persistente cubre toda novedad que no se anunció con un toast:** la sembrada al recargar, la suprimida por falta de Web Locks o de almacenamiento, y la pospuesta.

**Registro local:**
- `localStorage["deligo:invitado:avisos:v1"] = { ambito, claves: string[] }`.
- **Acotado:** como máximo 100 claves. Se descartan las más antiguas.
- **Depuración:** tras cada resumen exitoso se quitan las claves que ya no figuran en `novedades`. Un error de red no depura nada.
- **Cambio de ámbito:** si el `ambito` del resumen no coincide con el registrado, el registro se reinicia.
- **Contenido:** las claves no son credenciales (§4). Ningún dato del pedido pasa por `localStorage`, `sessionStorage` ni `BroadcastChannel`.

**Capacidades:** el toast sólo se habilita si están disponibles `navigator.locks.request` y un `localStorage` operativo (escritura y lectura de prueba, como `comprobarNavegadorCompraInvitada`). Si falta cualquiera de los dos, **no se muestran toasts**; el indicador persistente sigue funcionando y no puede haber duplicados.

**Reglas por resumen exitoso:**

1. **Primer resumen de cada carga del documento** (un indicador del módulo, no del componente).
   - Bajo `navigator.locks.request("deligo-invitado-avisos")`, todas las claves vigentes se registran como emitidas, sin toast.
   - Así no se reproducen avisos históricos al recargar.
   - Los remontajes por navegación no vuelven a sembrar.
2. **Resúmenes siguientes, con claves nuevas:** sólo actúa una pestaña visible, que toma el **mismo** lock. Dentro del lock:
   1. vuelve a leer el registro;
   2. si la clave ya figura, no hace nada;
   3. si hay una capa bloqueante abierta (checkout, hoja del carrito, diálogo o teclado), deja la clave **pendiente, sin registrarla**;
   4. si no, muestra el toast y, sin soltar el lock, registra la clave.
   - Comprobación, emisión y registro ocurren bajo el mismo bloqueo, así que dos pestañas no pueden emitir la misma clave.
   - Una clave nunca se registra antes de mostrarse.
3. **Al cerrarse la capa bloqueante,** se repite el paso 2 con las claves pendientes que sigan en `novedades`. Las que se revisaron mientras tanto se descartan.
4. **Varias claves a la vez:** un solo toast, «Hay novedades en N pedidos», y se registran todas las mostradas.
5. **Si falla la escritura del registro después de mostrar el toast:** los toasts se desactivan para esa carga del documento.

**Contenido del toast:**
- Texto genérico: «Hay novedades en tu pedido», con la acción «Ver».
- Sin negocio, importes ni datos del pedido.
- Se anuncia una vez por una región `aria-live="polite"`. No roba el foco.

**Separación de la cuenta:** el sistema de avisos sólo observa el resumen invitado. No reemplaza ni duplica las notificaciones existentes de la cuenta (in-app, push y sondeo de `ClientOrdersPanel`), y la pestaña Cuenta no emite toasts nuevos.

**Señal entre pestañas:**
- Clave `deligo:invitado:pedidos:senal`, con un valor aleatorio sin datos.
- Se emite tras una compra confirmada, una revisión o el cierre de la sesión invitada.
- El evento `storage` invalida las consultas `["invitado"]`.

## 7. Frecuencias, consultas y caché

| Consulta | Disparadores | Intervalo |
|---|---|---|
| Resumen | Montaje, foco, regreso a la pestaña, señal entre pestañas y compra confirmada | 30 s con `activos > 0` y página visible |
| Lista (panel o sección abiertos) | Apertura, foco y señal | 15 s mientras está visible y hay activos |
| Detalle abierto | Apertura, foco y señal | 15 s mientras está visible y el pedido no es terminal |

**Pedidos terminales con novedad pendiente:** sin intervalo. Se actualizan por foco, regreso a la pestaña y la señal entre pestañas, así una revisión hecha en otra pestaña limpia el indicador.

**Sin mapa ni sondeo geográfico invitado.**

**Pausa:** TanStack no ejecuta `refetchInterval` en segundo plano. Al volver la visibilidad, se refresca una vez.

**Cachés independientes:**
- **Invitado:** `["invitado", generacion, …]`.
- **Cuenta:** `["cliente-pedidos", …]`, sin cambios.
- Ninguna consulta, invalidación ni señal de una familia toca la otra.

**Respuestas tardías de una sesión anterior:**
- `generacion` es un contador en memoria que sube cuando:
  - el `ambito` recibido difiere del vigente;
  - la sesión invitada cambia por una compra o se cierra;
  - llega la señal entre pestañas.
- Al subir, se cancelan y eliminan las consultas de la generación anterior.
- Una respuesta tardía sólo puede escribir en una clave eliminada, que nadie observa.
- Además, se descarta toda respuesta cuyo `ambito` no coincida con el vigente.
- Todas las consultas pasan el `signal` de cancelación a `fetch`, y TanStack deduplica las consultas iguales en vuelo.

**Error de red no equivale a vacío:**

| Respuesta | Qué hace la interfaz |
|---|---|
| Error de red, 500 o tiempo agotado | Se conservan los últimos datos válidos de la misma generación y la burbuja. Se reintenta con el backoff de TanStack. No se depura el registro de avisos ni se marca nada |
| `200` con `hayPedidos:false` | Oculta la burbuja y elimina la lista y los detalles en caché |
| `404 PEDIDO_NO_DISPONIBLE` en el detalle | Elimina ese detalle y muestra «Este pedido ya no está disponible» |

Nunca se muestran datos en caché después de una respuesta sin acceso. No se usa `placeholderData` entre ids distintos.

## 8. Compras OFF, sin pedidos y sin sesión

- **Compras OFF:** la burbuja, el panel, la sección y la revisión funcionan, porque son lecturas y una marca del propio permiso (D7). No se ofrece comprar.
- **Sin sesión invitada:** no hay burbuja. La pestaña Invitado muestra el estado vacío.
- **Sesión sin pedidos vigentes:** mismo resultado.
- **Sesión revocada:** se aplica el §7.

## 9. Pruebas focalizadas y certificación

**Integración PostgreSQL:**
- **Restricción geográfica invitada:**
  - un pedido en `en_camino` con coordenadas y seguimiento elegible da `200 {"trackable":false}` byte a byte, sin campos del repartidor ni del destino;
  - el detalle no contiene `seguimientoDisponible` ni coordenadas, salvo `ubicacionLocal` en retiro listo;
  - la ruta de cuenta devuelve el mismo pedido de cuenta con coordenadas, sin cambios;
  - un pedido invitado por la ruta de cuenta con sesión de cuenta da 404.
- **Coexistencia de identidades:**
  - con las cookies de cuenta e invitado a la vez, cada familia ve sólo lo suyo;
  - el resumen invitado no cambia al iniciar o cerrar la sesión de cuenta.
- **Resumen:**
  - invitados A y B, sesión y permiso revocados, compras OFF y la vía sin cookie, que no hace consultas;
  - más de 20 activos y novedades, para comprobar que los contadores cubren todos los pedidos y no sólo la primera página;
  - `ambito` estable por sesión y distinto entre sesiones.
- **Claves opacas:** son estables entre llamadas, cambian con la transición, son distintas por sesión y no contienen el id.
- **Revisión condicionada:**
  - marca, idempotencia y 409 ante un estado obsoleto;
  - atomicidad: con una transición concurrente que retiene la fila del pedido, la marca del estado anterior termina en 409 o deja revisado sólo el estado anterior, y el estado nuevo sigue como novedad;
  - una solicitud tardía con un estado anterior no hace retroceder `estadoRevisado`;
  - una transición posterior vuelve a generar una novedad;
  - aislamiento por sesión;
  - origen, 404 uniforme y cero escrituras fuera del permiso.
- **Migración 79:** aplicada sobre PostgreSQL efímero.

**Unitarias puras:**
- `RANGO_ESTADO_PEDIDO`: toda arista de los grafos y toda cancelación sube de rango;
- contrato estático sobre las autoridades reales de escritura de `Pedido.estado`, incluidas las rutas con estado literal y `transicionarAPreparandoConStock` (§5.2);
- reglas de aviso:
  - siembra al recargar, sin toast;
  - comprobación, emisión y registro bajo el mismo lock simulado con dos pestañas;
  - clave pendiente sin registrar mientras hay una capa bloqueante, y emisión al cerrarla;
  - ningún toast sin Web Locks o sin almacenamiento operativo;
  - límite y depuración del registro, sin depurar ante un error;
  - reinicio por cambio de `ambito`;
  - desactivación de toasts si falla la escritura del registro;
- caché:
  - un error de red conserva los datos y no oculta la burbuja;
  - una respuesta tardía de otra generación o de otro `ambito` se descarta;
  - las cachés de cuenta e invitado no se cruzan;
- coordinador de capas: desplazamiento sobre el carrito y la navegación, y ocultamiento;
- reglas de sondeo;
- adaptador del detalle;
- desduplicación entre páginas;
- condición de marcar sólo tras un render exitoso.

**Contratos estáticos:**
- la burbuja se monta una sola vez, sólo en los dos layouts y oculta en `/cliente/mis-pedidos`;
- usa las clases de teclado y no supera `z-40`;
- el detalle invitado no importa `DeliveryTrackingMap`;
- la política realtime no da `tracking:watch` al invitado (prueba para C4);
- no hay datos de pedidos en almacenamiento web ni en `BroadcastChannel`;
- el éxito de la compra invalida `["invitado"]`;
- `ClientOrdersPanel` y el tracking de cuenta no cambian.

**Regresión:** las pruebas existentes de tracking de cuenta, proxy, C1, F19-A y F19-B, en CI. Los pasos nuevos se suman a `f10-b2-2-e-testing.yml`.

**Despliegue en TESTING:** respaldo previo por la migración, y verificación de M79 con un script de sólo lectura (columna, nulabilidad y ningún CHECK nuevo).

**Certificación manual** en TESTING OFF, con el navegador y `g37hvz` de F19-B:
1. La burbuja aparece en `/cliente`, en `/cliente/n/<slug>` y en `/n/<slug>` abierto por enlace directo. Persiste al cambiar de negocio y al volver con Atrás.
2. Con carrito, la burbuja queda sobre la barra sin solaparse. Se oculta con el teclado y con la hoja del carrito abierta.
3. El panel abre el detalle, Atrás cierra en orden y «Ver todos los pedidos» lleva a la sección.
4. `/cliente/mis-pedidos` funciona en incógnito sin cuenta. Con cuenta, las pestañas Cuenta e Invitado quedan separadas y la navegación inferior sigue funcionando.
5. **Requiere autorización del operador para cambiar el estado de `g37hvz`:** el cambio genera un solo aviso con dos pestañas abiertas, sin repetirse al recargar. El indicador se mantiene hasta abrir el detalle y se limpia en las dos pestañas.
6. Las respuestas invitadas de detalle y tracking no contienen coordenadas del repartidor (se ve en el inspector de red).
7. Teléfono real: pantalla estrecha, zoom y lector de pantalla, con modelo y sistema operativo registrados (deuda de B-07).

La aparición inmediata tras una compra queda acreditada por la prueba estática y la unitaria. Con compras OFF no se crean pedidos nuevos.

## 10. Riesgos y condiciones pendientes

- **C1 en TESTING expone las coordenadas del repartidor a invitados** con un pedido en `en_camino` elegible. El riesgo es acotado: las compras están OFF, Production no tiene C1 y las sesiones invitadas pertenecen a pedidos QA.
  - **Condición:** C1 no se promueve a Production sin la restricción de C2.
  - Hasta desplegar C2, no hay que llevar ningún pedido invitado de TESTING a `en_camino` con repartidor.
- **Novedades sin toast:** un cambio ocurrido entre el último resumen y una recarga, o en un navegador sin Web Locks o sin almacenamiento operativo, no genera toast. Queda cubierto por el indicador persistente hasta revisarlo. Es una consecuencia deliberada de no reproducir avisos históricos y de no arriesgar duplicados.
- **Bloqueo compartido en la revisión:** el `FOR SHARE` sobre el pedido puede retrasar unos milisegundos una transición concurrente. Respeta el orden global de bloqueo y no cambia R3A.
- **Lectura relacional de C1:** el detalle invitado lee ítems y negocio en sentencias posteriores. C2 las envuelve en la transacción de lectura del listado, sin cambio de contrato. El tracking invitado ya no tiene esa lectura (§1.2).
- **Interpretación de «sin duplicar entradas»** (§3.3): queda abierta a la revisión de ChatGPT.
- **Pendientes de C3 a C7:** siguen en el diseño F19-C §7.1. C4 suma la condición del §1.3.

## 11. Implementación (2026-12-09)

Implementado sobre `0ae3ede5` con las condiciones adicionales de la revisión de diseño. Donde difiere de los §4–§7, manda esta sección.

**Tracking (D-C2-6).** `GET /api/invitado/pedidos/[id]/tracking` conserva la autorización de C1 (404 uniforme) y, con acceso, responde siempre `200 {"trackable":false}` seleccionando sólo `id`. El detalle ya no lee `seguimientoDeliveryHabilitado` ni `seguimientoDeliveryActivo`. El tracking de cuenta no cambia. La integración lo prueba con un pedido sintético elegible con coordenadas reales del repartidor (y el mismo caso en la cuenta sí las recibe).

**M79** (`prisma/migrations/20261210000000_t7_f19_c2_estado_revisado`): `ALTER TABLE "accesos_pedido_invitado" ADD COLUMN "estadoRevisado" TEXT;` — una sola columna, nula, sin índice, CHECK ni backfill.

**Revisión** (`POST /api/invitado/pedidos/[id]/revisado`, `marcarEstadoRevisadoInvitado`): mismo origen; cuerpo `{estado}` validado contra los estados conocidos (400). Una transacción READ COMMITTED:
1. `SELECT … FROM "pedidos" … FOR SHARE` (una transición concurrente espera o se espera a que confirme);
2. sesión de la credencial y `FOR SHARE` de la sesión (una revocación concurrente espera);
3. autorización completa de C1 leída después de los bloqueos: sin acceso → 404 antes de mirar el estado;
4. estado vigente distinto → 409 `ESTADO_DESACTUALIZADO`;
5. `updateMany` del permiso vigente de esa sesión con la credencial; sólo `count === 1` → 204.
Orden de bloqueo Pedido → sesión → permiso, compatible con el global; ninguna transición escribe permisos, así que no hay ciclo. No es una autoridad de estado nueva.

**Rango de estados** (`RANGO_ESTADO_PEDIDO`, `esAvanceDeEstadoPedido` en `order-transitions.ts`): toda arista de los grafos y toda cancelación avanza; la única escritura sin cambio admitida es la aceptación heredada `en_camino → en_camino`. Un contrato estático inventaría las escrituras reales de `Pedido.estado` (Prisma y SQL crudo): una escritura nueva hace fallar la prueba hasta revisarla.

**Resumen** (`GET /api/invitado/pedidos/resumen`): REPEATABLE READ de sólo lectura; `{ambito, hayPedidos, activos, novedadesTotal, novedades, novedadesCompletas}`. Contadores con `count` sobre todos los pedidos autorizados. Hasta 200 claves; `novedadesCompletas` indica si son el universo completo. El listado y el detalle suman `ambito` y `cambioSinRevisar` y se leen en REPEATABLE READ de sólo lectura (también las páginas siguientes).

**Avisos** (`src/lib/avisos-invitado.ts`). El registro `deligo:invitado:avisos:v1` guarda `{v, ambito, reservas: [clave, instante][]}`, acotado a 256. Bajo el Web Lock `deligo-invitado-avisos` se relee, se decide, se escribe la **reserva** y se verifica leyéndola de vuelta; sólo entonces se muestra el toast (como máximo un intento por clave). Reglas:
- conjunto incompleto: no depura, no siembra, no avisa;
- primer resumen completo de cada carga del documento, registro ausente o de otro ámbito: siembra silenciosa;
- depuración sólo con conjunto completo y sólo de reservas anteriores al inicio de la solicitud que produjo el resumen (una respuesta vieja no borra reservas más nuevas; una clave ausente de una instantánea posterior no vuelve, por el contrato de rango);
- pestaña oculta, capa bloqueante o campo de texto con foco: la clave queda pendiente, sin reservar;
- escritura fallida o no verificable: sin toasts el resto de la carga; el indicador persistente sigue.
Límite real: borrar el almacenamiento del sitio, perfiles o particiones distintas, relojes que retroceden entre pestañas, un cierre abrupto entre la reserva y el toast o Web Locks defectuosos pueden perder avisos; ninguno puede duplicarlos salvo un navegador que viole Web Locks o localStorage.

**Caché** (`src/lib/pedidos-invitado-cliente.ts`, `src/hooks/use-pedidos-invitado.ts`). Claves `["invitado", generacion, …]`. El primer `ambito` se adopta sin cambiar la generación. Un `ambito` distinto (otra sesión, cerrada o revocada) es un cambio efectivo de identidad: sube la generación, cancela y elimina la anterior y guarda la respuesta en la nueva (sin otra solicitud ni bucles). Una respuesta de otra generación se descarta. La señal entre pestañas y la compra sólo invalidan. Error de red: se conservan los datos; resumen `hayPedidos:false`: se eliminan listas y detalles; detalle 404: se quita ese pedido del detalle y de todas las páginas en caché, conservando los demás. La ausencia en una página no elimina nada. Sin `placeholderData`; detalle con `gcTime` de 30 s.

**Interfaz.** `BurbujaPedidosInvitado` en `src/app/cliente/layout.tsx` y el nuevo `src/app/n/layout.tsx`; coordinador de capas `src/store/capas-invitado-store.ts` (alturas de carrito y BottomNav, capa bloqueante de la hoja del carrito, sección visible). Panel rápido en hoja con una entrada de historial por nivel. `SeccionMisPedidos` en la pestaña «Pedidos» de `/cliente` (con cuenta y sin pedidos invitados es exactamente `ClientOrdersPanel`) y en `/cliente/mis-pedidos` (sin autenticación; con cuenta redirige a la pestaña; otro rol ve `WrongRoleNotice`). La compra o el recibo confirmados invalidan y emiten la señal. Línea de tiempo e ítems extraídos a `src/components/pedidos/` (la cuenta reexporta los mapas de pasos).

**Pruebas locales.** Integración C2 8/8 y C1 14/14 (PostgreSQL 18 efímero), contrato de rango 7/7, avisos y caché 16/16, contrato de interfaz 9/9, proxy y unitarias C1 104/104, contratos de la cuenta tocados por la extracción y suites de rutas y carrito afectadas en verde. Smoke visual local con datos ficticios sobre base efímera: burbuja, panel, detalle, revisión 204 registrada, Atrás por niveles, un único toast ante una transición, sin toast al recargar y `/cliente/mis-pedidos` sin cuenta.

**Matriz manual propuesta para TESTING** (tras autorización de despliegue y de M79):
- MC-01 compra invitada → burbuja inmediata, sin esperar el sondeo; con carrito, la burbuja queda sobre la barra y se oculta con la hoja abierta.
- MC-02 transición de un pedido invitado → un toast en una sola pestaña visible con dos pestañas abiertas; indicador hasta abrir el detalle.
- MC-03 recarga y navegación entre `/cliente`, `/cliente/n/[slug]` y `/n/[slug]` → sin toasts repetidos.
- MC-04 detalle invitado en `en_camino`/`esperando_repartidor` → sin mapa ni posición; tracking invitado `{"trackable":false}`.
- MC-05 cuenta cliente con y sin pedidos invitados → pestaña «Pedidos» idéntica sin invitado; con invitado, pestañas Cuenta/Invitado y burbuja oculta.
- MC-06 `/cliente/mis-pedidos` sin cuenta, con cuenta y con otro rol.
- MC-07 móvil: teclado, safe area, Atrás (detalle → panel → página) y lector de pantalla (etiquetas y anuncio del toast).
- MC-08 compras OFF: burbuja, panel, sección y revisión funcionan sin ofrecer compra.

## 12. Correcciones de la revisión independiente de código (2026-12-09)

Revisión de ChatGPT sobre `46cdf1d2` (CI 48451638530, 149/149): conformes la restricción geográfica, M79, el resumen global y la revisión atómica del servidor. Cuatro hallazgos corregidos; donde difiere de §11, manda esta sección.

**H1 — Avisos ante respuestas desordenadas** (`src/lib/avisos-invitado.ts`). Causa: la depuración borraba la reserva de una clave ausente de una instantánea posterior a la reserva; una respuesta atrasada, capturada antes de la revisión, todavía la traía y la anunciaba de nuevo. La prueba «respuesta atrasada tras la depuración» lo reprodujo antes de corregir (recibió la clave en `anunciar`). Corrección:
- el registro pasa a `deligo:invitado:avisos:v2` con `horizonte`;
- las reservas ya no se depuran: quedan como marcas, así que una respuesta atrasada encuentra la clave reservada;
- sólo se descartan marcas para respetar el máximo (256), y sólo las retiradas: ausentes de una instantánea completa cuya solicitud empezó después de reservarlas;
- cada descarte sube `horizonte` al instante del descarte, y ninguna respuesta solicitada antes puede anunciar. El razonamiento es causal: el descarte ocurre después de recibir la instantánea que confirmó el retiro, y una solicitud iniciada después lee una instantánea posterior;
- un registro nuevo (ausente, ilegible o de otro ámbito) arranca con el horizonte en su creación;
- sin capacidad segura: sin toasts y con indicador.

Identidad: `reservarAvisos` recibe `vigente()` y, si la generación o el ámbito cambiaron mientras la respuesta esperaba el lock, no toca el registro ni anuncia. El hook lo vuelve a comprobar antes del toast.

**H2 — Revisión sólo tras mostrar el detalle** (`marcaRevisionInvitado` en `src/lib/pedidos-invitado-cliente.ts`, `detalle-pedido-invitado.tsx`). Antes bastaban `data` y `cambioSinRevisar`. Ahora se informa sólo si se cumplen todas estas condiciones:
- la consulta está en `success` (nunca con datos conservados tras un error);
- hubo una obtención tras montar (`isFetchedAfterMount`), así que no basta la caché previa;
- es el pedido abierto;
- generación y ámbito vigentes coinciden con los de la respuesta;
- el `<article>` está renderizado y conectado;
- `document.visibilityState === "visible"` (se reevalúa con `visibilitychange`).

Se informa una vez por generación, ámbito, pedido y estado; un error de red admite un solo reintento ante el próximo cambio, sin temporizadores. Sin acceso (404), los datos del detalle se reemplazan por `{ noDisponible: true }`.

**H3 — Coherencia de identidad y caché.**
- **Servidor:** `leerListadoInvitado(db, filtro, solicitud, { leerAmbito, marcarNovedades })` lee el ámbito como primera sentencia de la transacción REPEATABLE READ (la que fija la instantánea), y después los pedidos y sus marcas; también en las páginas siguientes. Sin sesión vigente en esa instantánea, la respuesta es vacía con `ambito:null`. Una revocación concurrente ya no etiqueta datos anteriores con `null` ni con otro ámbito.
- **Cliente, secuencia de solicitudes:** cada solicitud toma un número de secuencia al empezar, y cada rechazo confirmado se marca con el número del momento en que se procesó (detalle 404: ese pedido; resumen `hayPedidos:false`: todos).
- **Cliente, respuestas anteriores al rechazo:** una respuesta de listado, página o detalle iniciada antes del rechazo no reinserta ese pedido (o ninguno), y su detalle se trata como no disponible. Una solicitud iniciada después manda.
- **Cliente, datos privados:** el detalle 404 reemplaza los datos en caché (no quedan reutilizables). La ausencia en una página no se interpreta como revocación, y los errores transitorios conservan los datos.

**H4 — Navegación y capas** (`burbuja-pedidos-invitado.tsx`, `use-pedidos-invitado.ts`).
- **Historial:** cada entrada lleva un identificador que sólo vale si está registrado en memoria en esta carga del documento. Tras una recarga o un abandono, las entradas viejas cuentan como nivel 0; abrir sobre una entrada muerta primero la limpia (`replaceState`) y después empuja.
- **Atrás y Adelante:** Adelante restaura el detalle.
- **Abandono del panel:** «Ver todos los pedidos» y la sección completa visible (suscripción al coordinador de capas) abandonan el panel, que no queda abierto por debajo ni reaparece al volver.
- **«Ver» del aviso:** con la sección visible pide la pestaña Invitado (`usePestanaMisPedidos`, ahora en `capas-invitado-store.ts` y consumida por la sección); si no, abre el panel.
- **Avisos pendientes:** se reevalúan con `visibilitychange`, `focusout` (teclado), cierre de capa bloqueante y nuevos resúmenes, sólo por eventos.

**Pruebas.**

| Suite | Resultado | Qué cubre |
|---|---|---|
| Avisos y caché | 25/25 | Reproducción de H1, descarte con horizonte, identidad que esperaba el lock, respuestas diferidas ante 404 y ante resumen vacío, ausencia en una página, decisión de revisión |
| Comportamiento en DOM (happy-dom, nueva) | 9/9 | Detalle oculto→visible, error con caché, 404, cambio de identidad; recarga con detalle abierto, Atrás/Adelante, «Ver todos» y regreso, sección visible; teclado, pestaña oculta, capa bloqueante y «Ver» |
| Comportamiento contra los componentes de `46cdf1d2` | 9/9 fallan | Discrimina |
| Integración C2 (PostgreSQL efímero) | 9/9 | Nueva: revocación concurrente tras leer el ámbito y entre consultas, con ámbito, pedidos y marcas de la misma instantánea |
| Integración C1 | 14/14 | |
| Contrato de interfaz | 9/9 | |
| Contrato de rango | 7/7 | |
| Rutas y carrito | 7/7 | |
| Línea de tiempo | 13/13 | |

`bunx tsc` y `bunx eslint` sobre los archivos tocados: exit 0. Smoke local con datos ficticios en PostgreSQL efímero:
- recarga con el detalle abierto: el panel queda cerrado y la burbuja abre (nivel 1); Atrás lo cierra;
- Atrás y Adelante entre detalle y lista, con cierre final;
- «Ver todos» → `/cliente/mis-pedidos?pestana=invitado` con la pestaña Invitado; al volver, el panel está cerrado y la burbuja se reabre;
- una revisión 204 por cada detalle abierto, registrada en `estadoRevisado`;
- registro de avisos v2 sembrado en silencio.

**Límites que se mantienen.** Los de §11: almacenamiento borrado, perfiles o particiones, relojes que retroceden, cierre abrupto o Web Locks defectuosos pueden perder avisos, no duplicarlos. Además:
- un descarte por capacidad bloquea los avisos de respuestas en vuelo hasta la siguiente solicitud;
- tras un cambio de identidad, la revisión espera una obtención propia de la identidad nueva (sondeo o foco);
- la ruta `/cliente/mis-pedidos` con otro rol no abandona el panel, que queda oculto mientras esté en esa ruta.
