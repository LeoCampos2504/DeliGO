# T7-F4 — Catálogo de productos para empleados

Rama `codex/terminal-caja` sobre Production `6a4215fe`. Requisitos: prompt del operador «T7-F4 — Mejoras integrales del
catálogo de productos para empleados» (reemplaza los anteriores). Estado: **implementación local de las partes sin
cambio de esquema; el stock inicial espera la revisión de su migración (sección 6).**

## 1. Fotos (implementado)

- Catálogo del empleado: el `ImageUpload` del dueño (PC, galería o cámara del celular, vista previa, reemplazar,
  quitar, error visible en el formulario, Guardar bloqueado mientras sube, la foto anterior se conserva si falla). Una
  sola foto por producto; las variantes usan la del producto.
- Subida del empleado: `POST /api/operativo/caja/[slug]/catalogo/imagen` (30.ª ruta de Caja). Identidad sólo por
  `resolveCajaOperador` (sesión personal o identificación vigente de la terminal; nunca la sesión del dueño; con varias
  sesiones en el navegador cada una usa su propia cookie). Producto nuevo → permiso de crear; existente → permiso de
  editar y producto de ESTE negocio (404 si no). Carpeta `productos/<negocio>` decidida por el servidor; sólo categoría
  productos; mismas validaciones de tipo, tamaño (5 MB) y firma real. `/api/upload` del dueño no se flexibilizó.
- Al guardar, una foto NUEVA tiene que estar en la carpeta de productos del propio negocio (`imagenEnCarpetaDeProductos`):
  no se pueden asociar fotos de otros negocios. Conservar la foto que ya tenía o quitarla siempre se puede. No se borran
  archivos físicos (una foto puede estar referenciada por otros productos).
- Procesamiento y guardado en un solo lugar, `src/lib/subida-imagen.ts`, usado por `/api/upload` y por la ruta del
  empleado.

## 2. Almacenamiento persistente (deuda de T7-F3, implementado)

En un despliegue (variables `RAILWAY_*` presentes o `NODE_ENV=production`), si Cloudinary falla o no está configurado
la subida responde **503** con un mensaje visible, la foto anterior se conserva y nunca se devuelve un éxito guardado en
el disco local (que Railway pierde en cada despliegue). El respaldo local sigue sólo en desarrollo. Consumidores
revisados: selectores del dueño (restaurante, ropa, negocio genérico, configuración) y chat usan `/api/upload` con el
mismo comportamiento; los adjuntos de PyR (`/api/operaciones/pyr/mensajes/[pedidoId]/adjunto`) tienen su propio respaldo
local y quedan como pendiente aparte (fuera de esta etapa). Imágenes históricas: sin cambios.

## 3. Categorías (implementado)

- Selector con búsqueda reutilizable (`categoria-selector.tsx`) en el catálogo del empleado y en el formulario de
  Inventario del dueño: elegir una existente, buscar mientras se escribe y crear una nueva desde el mismo formulario.
- Conjunto compartido dueño/empleados = categorías administradas (`Negocio.categorias`, su orden) + las usadas por los
  productos (`mergeManagedCategories`), aislado por negocio. La categoría usada queda disponible al instante para el
  producto siguiente (también con «Crear y cargar otro») y los filtros/listados se actualizan al recargar.
- Sin duplicados: la clave de comparación (`normalizeCategoryKey`) ahora ignora mayúsculas, espacios al inicio/fin,
  espacios consecutivos y acentos/diéresis. Una escrita equivalente se convierte en la EXISTENTE (con su grafía) en el
  selector y otra vez en el servidor (`resolverCategoriaProducto`, con un candado por negocio para dos altas
  simultáneas), tanto en el alta/edición del empleado como en `POST/PUT /api/negocio/productos` del dueño.
- No se reescribe `Negocio.categorias`, no se fusionan ni mueven categorías históricas ni productos; renombrar, borrar u
  ordenar sigue siendo sólo del dueño. Crear o elegir una categoría desde la ficha exige el permiso de crear/editar.

## 4. Variantes (implementado)

- Crear con variantes (ya existía), editar las existentes y **agregar variantes nuevas a productos existentes**
  (`variantesNuevas`): nombre y código con permiso de editar; precio con permiso de precios (sin él quedan «sin precio»
  y Caja no las vende). Códigos con la misma unicidad atómica (`runBarcodeGuardedWrite`). Auditoría
  `producto.variante_creada` y `producto.modificado` a nombre del empleado. Nunca stock.
- Producto simple → con variantes: sólo si no controla stock, su stock es 0, no tiene ventas ni reservas activas
  (revalidado dentro de la transacción); si no, 409 «pedile al dueño que lo convierta». Nada se traslada, duplica ni
  borra; las variantes no se eliminan.

## 5. Escaneo (implementado)

`BarcodeField` del dueño para el código del producto y de cada variante (nueva o existente) al crear y editar: cámara del
celular con el escáner compartido, lectores USB/Bluetooth HID y escritura o pegado manual. Completa sólo su campo; el
Enter del lector no guarda (el catálogo no usa un `<form>` que se envíe) ni cierra el editor; no hay carrito en esta
pantalla; los ceros iniciales se conservan (`normalizeBarcodeForStorage` sólo recorta espacios). La compatibilidad física
(cámara y lector) se certifica en TESTING, no con pruebas simuladas.

## 6. Permiso «Cargar stock inicial» — IMPLEMENTADO LOCALMENTE (operador, 2026-12-01: diseño aprobado, decisiones B y C)

Migración **`20261201120000_t7_f4_stock_inicial`** (73.ª), aplicada sólo en PostgreSQL efímero local; NO en TESTING
ni Production. El SQL exacto es `prisma/migrations/20261201120000_t7_f4_stock_inicial/migration.sql`. Respecto del
diseño previo: `altas_catalogo_empleado` suma `operacion` (ALTA_PRODUCTO | ALTA_VARIANTES), `huella` (sha256) y
`resultado`; `cargas_stock_inicial` suma `altaId`; la FK de la variante es CASCADE (las variantes no se borran) y se
agregan CHECK de cantidades, de coherencia `clave` ↔ producto/variante y de origen (TERMINAL exige terminal e
identificación). `prisma migrate diff` entre la base migrada y `schema.prisma` no muestra ninguna diferencia en estas
tablas ni en la columna nueva (las diferencias listadas son anteriores y ajenas: nombres de índices truncados y FK sólo en
SQL de F4/F10).

**Políticas de eliminación (ajuste previo a la publicación, 2026-12-01):** `productoId`, `productoVarianteId` y
`empleadoId` NO tienen FK en las dos tablas nuevas, para que nada borre la evidencia:
- baja lógica del producto (`eliminado`) o del empleado (`activo`/`eliminado`): no toca las filas;
- eliminación FÍSICA del producto (DELETE del dueño; el movimiento se va con el producto como hasta ahora): la carga y
  el alta quedan, la carga pierde sólo el vínculo al movimiento (`movimientoInventarioId` → NULL, SET NULL) y conserva
  cantidad, mínimo, empleado y origen; la auditoría `inventario.stock_inicial` también queda;
- las variantes no se borran (sólo `activo`); si se eliminaran con su producto, ídem;
- un alta con cargas no se puede borrar (`altaId` NO ACTION); sólo la baja del negocio completo (superadmin) elimina
  ambas en cascada. La referencia es válida al insertar porque sólo el servidor inserta, en la misma transacción.

**Resultado incierto en la interfaz:** antes de enviar un alta se guarda en el navegador como pendiente (negocio +
operador; sobrevive a recargas y a cerrar el formulario). Sin respuesta o con 5xx queda pendiente: el mismo contenido
reusa la clave; si el empleado cambió el formulario, primero se reenvía el envío ANTERIOR con su clave (si ya estaba
guardado se informa y no se duplica; si fue rechazado se sigue con el nuevo); en la lista se ofrece «Confirmar ahora» o
«Descartar». Nunca se genera en silencio una operación nueva mientras otra no tiene resultado conocido. En la terminal,
el pendiente de otro responsable no se reenvía (la clave del almacenamiento incluye el operador y la huella del servidor
incluye al empleado). Tras guardar una edición el formulario se vuelve a armar con los datos del servidor.

**Correcciones tras la revisión de ChatGPT (CI 46592032761):**
- *Reintentos simultáneos con códigos de barras (reproducido):* el control de códigos de `runBarcodeGuardedWrite` corre
  antes de la transacción del alta, así que de cuatro reintentos simultáneos con la misma clave y código tres recibían
  un «código duplicado» falso (alta con código, alta con variantes con códigos y agregado de variante con código). Ahora,
  ante `BarcodeDuplicateError` o choque de clave, si la clave ya quedó registrada con la MISMA huella se devuelve ese
  resultado; si la clave es nueva el conflicto es real y se mantiene (la autoridad de unicidad y la transacción
  Serializable no cambian). Un pedido distinto con un código existente sigue rechazado.
- *Guardado incierto tras revocación (reproducido):* con el alta ya guardada y el permiso vencido, el reintento responde
  403 y la interfaz lo tomaba como «no se guardó». Nueva consulta de sólo lectura
  `GET /api/operativo/caja/[slug]/catalogo/altas/[clave]` (31.ª ruta de Caja, `resolveCajaOperador`, sin permiso de
  catálogo, sólo altas del propio empleado en su negocio; para cualquier otra responde NO_REGISTRADA). La interfaz
  primero consulta el estado: REGISTRADA → guardado; sin respuesta o 401 → incierto (se conserva); NO_REGISTRADA → se
  reenvía con su clave (401/403 → se conserva; otro 4xx → no se guardó). Descartar advierte que podría haberse guardado.

**Ajuste final de recuperación (operador, 2026-12-01):**
- La consulta y resolución de altas pendientes del propio empleado identificado ya no depende de `permisos.vigente`: el
  aviso y el panel de pendientes se muestran aunque el permiso de catálogo haya vencido (incluso desde la carga inicial
  de la pantalla), mientras el catálogo, los formularios y cualquier alta nueva siguen ocultos sin autorización. El
  servidor no cambia: la resolución usa la consulta de estado de sólo lectura y el reenvío con la misma clave, que sin
  permiso responde 403 y no ejecuta nada.
- Unificado el guardado directo con la resolución: ante 401/403 se consulta el estado; sólo REGISTRADA lo da por
  guardado; NO_REGISTRADA o DESCONOCIDO conservan el pendiente (antes el guardado directo lo borraba con NO_REGISTRADA).
- Accesos: Caja personal y terminal muestran «Productos: guardado sin confirmar» sólo si el permiso venció y ESTE
  operador tiene un pendiente en este navegador (`src/lib/catalogo-pendientes.ts`); sin pendiente, sin acceso nuevo.
- Pruebas: permiso vencido desde la carga inicial (resuelve REGISTRADA y conserva DESCONOCIDO), reintento directo tras
  perder el permiso (conserva el pendiente), aislamiento por operador, y los accesos de Caja personal con permiso vencido.
- Respaldo, ensayo y verificador de TESTING para la migración 73 (fuera del repositorio, `deligo-dev-local/scripts/qa`):
  `testing-respaldo-t7-f4.ps1`, `testing-ensayo-t7-f4.ps1`, `testing-verificacion-t7-f4.ps1`, derivados de los
  certificados de T7-F2 y validados sobre una copia local aislada del respaldo de TESTING (sin conectarse a Railway).

**Verificación estructural y restricciones CHECK (2026-12-01):** al restaurar un dump, PostgreSQL vuelve a interpretar
el texto de cada CHECK y aplana el `AND` que provenía de un `BETWEEN` (antes anidado). Afecta a 4 restricciones de F5A y
F10-C2A en cualquier copia restaurada, antes y después de la migración 73; recrearlas con su SQL original devuelve el texto
de TESTING. El verificador compara cada CHECK por texto exacto y, si difiere, por su forma canónica sólo módulo
asociatividad de `AND`/`OR`; cualquier otro cambio (constantes, operadores, conectivos, `NOT`, `NOT VALID`, operandos,
restricción eliminada) sigue siendo FALLA. Debe conservarse en los verificadores futuros, incluido el de Production.

**Certificación en TESTING (`7205b178`, 2026-12-01):** 24 aprobadas, 0 fallidas; D4 (lector USB/Bluetooth HID) queda como
comprobación física diferida, no bloqueante y no aprobada. Verificador posterior PASS_CON_AVISOS justificado. Evidencia
de sólo lectura: `testing-verificacion-t7-f4-evidencia.ps1`. Scripts de Production: `production-respaldo-t7-f4.ps1`,
`production-ensayo-t7-f4.ps1`, `production-verificacion-t7-f4.ps1` (normalización CHECK focalizada conservada).

**Cierre (2026-12-02):** CERRADA Y PUBLICADA EN PRODUCTION con `7205b178` (verificador posterior PASS sin avisos).
D4 sigue como certificación física diferida. Deuda prioritaria: fuentes locales en lugar de `next/font/google`.

Implementación: `src/lib/catalogo-stock-inicial.ts` (huella, clave, alta, carga por R3A) usado por
`crearProductoEmpleado` y `editarProductoEmpleado` (`variantesNuevas`); permiso en `permisos-catalogo.tsx` y en
`guardarPermisosCatalogo`/`listarPermisosCatalogo`; campos en `caja-catalogo-empleado.tsx`. Pruebas:
`t7-f4-stock-inicial.integration.test.ts` (16), `t7-f4-stock-inicial-static-contract.test.ts` (2), casos nuevos en
`caja-catalogo-empleado.test.tsx` y `permisos-catalogo.test.tsx`.

**Diseño original presentado (se conserva como referencia):**

```sql
ALTER TABLE "empleados" ADD COLUMN "catalogoStockInicial" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "altas_catalogo_empleado" (            -- idempotencia del alta (reintentos)
  "id" TEXT PRIMARY KEY,
  "negocioId" TEXT NOT NULL REFERENCES "negocios"("id") ON DELETE CASCADE,
  "idempotencyKey" TEXT NOT NULL,
  "productoId" TEXT NOT NULL REFERENCES "productos"("id") ON DELETE CASCADE,
  "empleadoId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "altas_catalogo_empleado_negocio_clave" UNIQUE ("negocioId", "idempotencyKey")
);

CREATE TABLE "cargas_stock_inicial" (               -- una sola carga inicial por producto o variante
  "id" TEXT PRIMARY KEY,
  "negocioId" TEXT NOT NULL REFERENCES "negocios"("id") ON DELETE CASCADE,
  "productoId" TEXT NOT NULL REFERENCES "productos"("id") ON DELETE CASCADE,
  "productoVarianteId" TEXT REFERENCES "producto_variantes"("id") ON DELETE SET NULL,
  "clave" TEXT NOT NULL,                             -- productoId | productoId:varianteId
  "empleadoId" TEXT NOT NULL,
  "cantidad" DOUBLE PRECISION NOT NULL CHECK ("cantidad" >= 0),
  "stockMinimo" DOUBLE PRECISION NOT NULL DEFAULT 0 CHECK ("stockMinimo" >= 0),
  "movimientoInventarioId" TEXT UNIQUE REFERENCES "movimientos_inventario"("id") ON DELETE SET NULL,
  "origen" TEXT NOT NULL,                            -- PERSONAL | TERMINAL
  "terminalOperativaId" TEXT,
  "identificacionId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "cargas_stock_inicial_negocio_clave" UNIQUE ("negocioId", "clave")
);
```

(Los nombres reales de tablas se toman de `@@map` al escribir la migración; ningún empleado existente recibe el permiso:
`DEFAULT false`. Sin cambios en migraciones históricas.)

**Comportamiento:**

1. Permiso independiente en `permisos-catalogo` («Cargar stock inicial», apagado por defecto), con la misma vigencia y
   revocación inmediata; `permisosCatalogo` lo devuelve como `stockInicial` (vigente && flag). Nunca implica precios,
   costos ni stock general.
2. Sólo en el ALTA: producto simple (`controlStock`, cantidad, stock mínimo) o cada variante NUEVA (también al agregar
   variantes a un producto existente) con cantidades independientes (Coca-Cola 1,5 L: 20, 2 L: 15, 3 L: 10). Desde la
   Caja personal o la terminal (identidad de `resolveCajaOperador`).
3. En la MISMA transacción que crea el producto/variante: se crea con `controlStock` y `stockCantidad = 0`; la cantidad
   entra por la autoridad R3A (`planificarMovimientoManual` + `registrarMovimientoManual`, tipo `ENTRADA`, motivo
   «Stock inicial (catálogo)»), nunca escribiendo `stockCantidad` directo; se inserta la fila de
   `cargas_stock_inicial` (negocio, empleado, producto, variante, cantidad, fecha, origen, terminal/identificación,
   movimiento) y la auditoría `inventario.stock_inicial`. Permiso revalidado bajo `FOR SHARE` del empleado.
4. Repeticiones: `UNIQUE(negocioId, clave)` impide una segunda carga inicial del mismo producto/variante; el permiso
   nunca sirve para sobrescribir el stock de productos existentes; el empleado sigue sin poder cambiar `controlStock`
   después del alta (no puede ocultar faltantes desactivando y reactivando el control). Reintentos: el cliente manda una
   `idempotencyKey` por envío; si ya existe en `altas_catalogo_empleado`, se devuelve el producto creado sin crear otro
   ni sumar stock.
5. Ajustes, recepciones y demás movimientos siguen con sus autoridades y permisos propios.

**Publicación:** al tener esquema, se mantiene respaldo, ensayo aislado de la migración y verificación de integridad
antes de Production.

**Decisiones para el operador:** (a) aprobar la migración tal como está; (b) si la idempotencia del alta debe cubrir
también las altas sin stock (propuesto: sí, todas las altas del empleado); (c) si al agregar variantes a un producto
existente con permiso de stock inicial cada variante nueva puede tener su carga inicial (propuesto: sí, sólo variantes
nuevas).

## 7. Pruebas

Nuevas: `src/lib/t7-f4-catalogo.test.ts` (8), `src/lib/t7-f4-catalogo.integration.test.ts` (8, PostgreSQL efímero),
`src/components/business/caja-catalogo-empleado.test.tsx` (6, happy-dom), caso 503 en `src/app/api/upload/route.test.ts`;
todas en el CI. Contratos actualizados con la misma garantía: `f9-barcode` (el catálogo del empleado usa el escáner),
`t7-f2-terminal-caja` (30 rutas de Caja), `managed-categories` (selector compartido en lugar de la lista cerrada),
`inventario-imagen` (validaciones movidas a `subida-imagen.ts`).

## 8. Pendientes fuera de esta etapa

Adjuntos del chat con varias sesiones · respaldo local de adjuntos de PyR · Google Fonts en la compilación · T7-F8
(búsquedas sin mayúsculas/acentos en general) · imágenes por variante (descartadas por el operador).
