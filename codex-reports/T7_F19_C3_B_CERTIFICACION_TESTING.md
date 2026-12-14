# T7-F19-C3-B · Certificación en TESTING (2026-12-14)

Estado: `F19_C3_B_CERTIFIED_IN_TESTING_OFF`. El invitado cancela su pedido y confirma la recepción sobre los núcleos
compartidos con la cuenta, también con las compras invitadas apagadas. Sin Production. Cobertura OFF. Diseño:
[T7_F19_C3_DISENO_TECNICO.md](T7_F19_C3_DISENO_TECNICO.md) §4 y §15.

## 1. Candidata y despliegue

| Dato | Valor |
|---|---|
| Candidata | `f8fee4e8` (rama `codex/t7-f19-c-acceso-invitado`) |
| CI | Rama 49374632329 y `testing-codex` 49376454830: SUCCESS (179/179 pasos según la revisión independiente) |
| TESTING | DeliGO Copy `87b5b5e2`, «81 migrations found», «No pending migrations to apply», Ready 19:47:46Z |
| Esquema | Sin migraciones; 81 aplicadas |
| Production / `main` | Sin cambios (`35c3b2d8`) |

## 2. Preparación de datos (autorizada por el operador)

- Compras invitadas encendidas sólo para crear dos pedidos desde la interfaz: POST `/api/invitado/compra` 200 a las
  20:05:40Z y 20:06:05Z. Apagadas a las 20:06:26Z (PATCH SuperAdmin 200). Cobertura OFF todo el tiempo.
- Ningún dato insertado por SQL. Negocio y cuentas QA existentes (negocio QA «Burger King»).

## 3. Certificación manual del operador: 6/6 aprobadas

| # | Caso | Resultado | Evidencia HTTP (Railway, DeliGO Copy) |
|---|---|---|---|
| B1 | El invitado cancela dentro de la tolerancia con compras OFF | Aprobado: `…mnf68b` cancelado | POST `…/cmxnpdf3w0009s80ax9mnf68b/cancelar` 200 a las 20:06:51Z |
| B2 | Sin botón de cancelar fuera de la tolerancia | Aprobado | La alarma inicial sobre `…16cwmb` en «Aceptado» fue una confusión entre el tiempo de entrega y la tolerancia de cancelación; sin defecto ni corrección |
| B3 | El invitado confirma la recepción | Aprobado: `…16cwmb` confirmado; deuda +100 una sola vez | POST `…/cmxnpcw8r0004s80a4416cwmb/confirmar` 200 a las 20:23:47Z |
| B4 | Doble toque o dos pestañas | Aprobado: la interfaz no permitió una segunda confirmación | Un solo POST `confirmar` en toda la ventana |
| B5 | Acceso desde otro navegador | Aprobado: 404 | POST `…/cmxnpcw8r0004s80a4416cwmb/cancelar` 404 a las 20:24:51Z |
| B6 | Regresión de la cuenta | Aprobado: canceló `…cxko7` y confirmó `…xkhbr` | PUT `/api/cliente/pedidos/cmxnq3kjw001gs80a4q4cxko7` 200 (20:26:47Z) y `…/cmxnq48f6001os80anobxkhbr` 200 (20:31:21Z) |

Logs HTTP de la ventana 19:59–20:35Z: sólo esas cinco acciones de comprador y ningún 5xx. Hubo un pedido adicional a
domicilio de la cuenta por error del operador, ajeno a las pruebas.

## 4. Conciliación financiera (deuda del negocio QA)

| Momento | Deuda | Variación |
|---|---|---|
| Inicial | 1050 | — |
| Después de la confirmación invitada (B3) | 1150 | +100, una vez |
| Después de la confirmación de la cuenta (B6) | 1250 | +100, una vez |

Diferencia respecto de lo esperado: 0. Las cancelaciones no sumaron deuda.

Consulta final de sólo lectura a las 20:31:45Z: 81 migraciones, compras invitadas `false`, avisos de los pedidos
invitados sin cuenta de origen.

## 5. Limitaciones (sin resultados inventados)

- **B6 sin consulta SQL propia:** el script de sólo lectura consultaba la cuenta QA anterior
  (`cmx840hh50061mm0aefm7w5aj`), no la usada en B6. B6 se acredita con la observación del operador, los dos PUT 200 de
  Railway y el saldo agregado del negocio (+100 de la confirmación de la cuenta).
- **B4 y concurrencia:** en TESTING la interfaz impidió el segundo envío, así que no hubo dos solicitudes simultáneas.
  La confirmación concurrente (4 a la vez, deuda una sola vez) y el entrelazado con la ubicación del repartidor
  (F-C3-01) están cubiertos sólo por la integración del CI.
- **B2:** se comprobó la ausencia del botón; la respuesta 409 del servidor fuera de la tolerancia está cubierta sólo
  por el CI.

## 6. Hallazgos

- **F-C3-01:** corrección certificada en TESTING con C3-B (reintento acotado). El entrelazado real sólo está probado en
  el CI. Cambiar el orden de la ruta de ubicación sigue como endurecimiento futuro, sin implementar.
- Sin hallazgos nuevos. B2 no fue un defecto.

## 7. Alcance concreto de C3-C · Chat del invitado (preparado, no implementado)

Fuente: diseño §5, §3.9 y §6.2. Prioridad comercial: terminar F19, después T7-F17 y T7-F6.

1. **M82 (requiere ventana de migración autorizada):** en `chat_mensajes`:
   - `autorInvitado` (con CHECK `NOT VALID` y luego `VALIDATE`);
   - `enmascaradoEn`;
   - `autorTipo`, `autorRef`, `claveIdempotencia`, `huellaIdempotencia`;
   - índice único parcial de idempotencia e índice `(autorTipo, autorRef, fecha)`.

   Antes de promover:
   - conteo de sólo lectura de `chat_mensajes` en TESTING y Production, para decidir si hace falta
     `CREATE INDEX CONCURRENTLY`;
   - respaldo y ensayo de la migración, como en M80/M81.
2. **Enmascarado:** `sanitizeDeletedClientChatMessageForRead` enmascara por `enmascaradoEn` explícito o por la regla
   compatible de filas anteriores a M82 (cliente sin `clienteId` y sin `autorInvitado`). El mensaje invitado sin
   vincular queda visible. El borrado de cuenta pasa a fijar `enmascaradoEn`.
3. **Rutas invitadas** (cookie invitada y resolver de C1, revalidación bajo bloqueo, 404 uniforme, rechazo de otro
   origen, `private, no-store`):
   - `GET /api/invitado/pedidos/[id]/chat?knownRevision=n`: marca como leídos los mensajes del negocio y del
     repartidor y suma la revisión;
   - `POST …/chat`: texto;
   - `POST …/chat/adjunto`: reutiliza `subirAdjuntoChat` con una autoridad `invitado`;
   - `GET …/chat/adjuntos/[adjuntoId]`: descarga por el proxy privado.
4. **Núcleo `crearMensajeChat(tx, actor, contenido)`:**
   - bloqueo del pedido, revalidación, chat abierto e inserción con `chatRevision + 1`;
   - idempotencia de texto por clave y huella (misma huella → mismo mensaje; otra huella → 409);
   - la cuenta lo adopta sin cambiar su contrato.
5. **Límites del invitado:**
   - texto: 10 por minuto por pedido, 100 por día por sesión, 2000 caracteres (429);
   - adjuntos: 5 por minuto y 20 por día por pedido, 40 por día por sesión (nueva entrada `invitado` en `CUOTAS`).
6. **Política:** se escribe mientras el pedido no sea terminal; se lee durante la ventana de 30 días; los adjuntos
   borrados se muestran como «Archivo no disponible».
7. **No leídos sin sondeo nuevo:** `chatNoLeidos` en el resumen (total), el listado y el detalle invitados. Mientras el
   chat está abierto y visible, sondeo de 10 s con una solicitud en vuelo y espera creciente hasta 60 s. Sin realtime
   ni push al invitado (D4).
8. **Interfaz:**
   - `ChatView` con transporte inyectado (`cuenta` | `invitado`) y store propio con clave
     `["invitado", generacion, "chat", pedidoId]`;
   - se abre desde el detalle invitado y el panel rápido de C2, sin burbuja nueva;
   - el indicador se suma a la burbuja existente;
   - el cambio de `ambito` cierra el chat y descarta los datos;
   - un 404 quita el pedido.
9. **Negocio, Terminal y PyR:** sin cambios de permisos. Ven los mensajes invitados sin máscara; se reutiliza el push al
   negocio.
10. **Compartir comprobante (§5.6):** `/cliente/share-target` ofrece los pedidos activos del listado invitado, con
    secciones separadas cuando también hay cuenta.
    - Es el punto más separable: si conviene acortar C3-C, puede pasar a C3-D por decisión del operador.
11. **Fuera de C3-C:** C3-D, F19-D, realtime invitado (C4), vinculación de cuenta (C6), sanitización (C7) y cambios en
    la ruta de ubicación.
12. **Pruebas mínimas:**
    - integración del chat invitado: lectura y escritura, ajeno o revocado (404), idempotencia de texto, 429, terminal
      cerrado, enmascarado (las cinco filas de §5.2);
    - adjunto invitado subido y descargado, y descarga revocada;
    - contrato de la cuenta conservado;
    - verificador de M82.
13. **Certificación manual prevista:** MC3-11 a MC3-14 del diseño §8. Requiere una ventana QA de compras invitadas
    autorizada para crear el pedido.
