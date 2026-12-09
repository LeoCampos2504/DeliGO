# T7-F19-B — Certificación en TESTING con compras invitadas OFF

**Estado:** `F19_B_CERTIFIED_IN_TESTING_OFF — MIXED_EVIDENCE` (2026-12-09).

**Fuentes.** Certificación manual realizada por el operador con ChatGPT y entregada a Claude el 2026-12-09. Las comprobaciones de Git, CI y Railway las hizo Claude en modo solo lectura. Este documento es la autoridad persistente de la certificación de F19-B. Los demás documentos remiten a él y no repiten su detalle.

**Privacidad.** El documento no contiene secretos, credenciales, coordenadas, IP ni datos personales. Los pedidos se identifican por su código QA ficticio.

## 1. Estado técnico acreditado

| Elemento | Valor |
|---|---|
| SHA certificado | `cd3dc50a1406b8fbca8e92be0b213581e8d425bc` en `testing-codex` |
| Railway TESTING | `f37d0c49-b737-49e8-be89-a00c13734fae`, servicio DeliGO Copy `c6335604-063a-4a10-9c82-b0acb9e8ca7a`, despliegue `09a46aff-d598-4c5d-a107-e2118a98fab5` SUCCESS desde 2026-12-05T19:35:53Z |
| Otros servicios TESTING | chat en vivo `658116ff`, Mesa Occupancy Cron `89785f10` y Review Moderation Expiry `c9476546`, en SUCCESS sobre el mismo commit |
| CI | `testing-codex` run `47560299741` / job `145799778466`, 143/143. Rama `codex/t7-f19-b-checkout-invitado` run `47538439304`, 143/143 |
| Migraciones | 78 aplicadas, 0 fallidas y 0 pendientes. 112/112 huellas históricas idénticas en `deligo-testing-backups/verificacion-m78-postdeploy-20261205T195157Z/resumen.json` |
| Secreto de intentos | El operador acreditó `SECRETO_RUNTIME_PRESENTE` con Bash por SSH. Sólo se registró la presencia |
| Interruptores | Compras invitadas OFF y cobertura comercial F18 OFF |
| `main` y Production | `main` sigue en `35c3b2d86c09dc4df75d131691b33f8f255b2d82`. `testing-codex` está 9 commits por delante y 0 por detrás. Production no se modificó |

## 2. Ventanas de certificación

**Ventana certificada.** Sobre `cd3dc50a`, despliegue `09a46aff`.
- Apertura auditada: 2026-12-05T20:14:16.788Z. Cierre auditado: 2026-12-05T20:57:11.080Z.
- El operador ejecutó la conciliación SQL ampliada el 2026-12-09 y verificó que el SHA y el despliegue seguían siendo los mismos.
- **Precisión (regularización 2026-12-09):** dentro de la ventana activa se crearon **7 pedidos** (`xqcyzs`, `751jnc`, `uxnbr5`, `g37hvz`, `x7gtd5`, `zymgsx`, `bt039u`). Los **2 pedidos de B-08** (`gzl8ce` y `4w9xql`) se hicieron **después** de la ventana, con compras invitadas OFF. La conciliación del §7 cubre los 9 y los distingue.

**Fixtures.**
- Restaurante: `qa-t7-f19-b`. La nota de la primera ventana (`F19-B-VENTANA-QA-20261205T072456Z.txt`) lo llama `qa-t7-f19-b-restaurante`. La nota se conserva sin cambios, pero el nombre correcto es `qa-t7-f19-b`.
- Comercio: `qa-t7-f19-b-comercio`.

**Primera ventana (antecedente separado).**
- Sobre `a2fbe7cc`, despliegue `4cf3b641`, de 2026-12-05T07:24:56.962Z a 07:37:42.291Z.
- B-01 aprobado funcionalmente: paridad de retiro de $1.000.
- B-02 bloqueado por INC-01 e INC-02 (F-T7-28 y F-T7-29).
- `ojusma` quedó identificado; `qislhs` sigue pendiente de cotejo documental.
- No se repiten esas compras.

## 3. Dictamen

**F19-B queda certificada en TESTING con ambos interruptores OFF y evidencia mixta.**

- **B-01, B-02, B-04, B-05, B-06 y B-08:** aprobados manualmente.
- **B-03:** aprobado con evidencia mixta. OFF se comprobó manualmente; OBSERVE y ENFORCE, por CI.
- **B-04a:** aprobado con evidencia mixta. La continuidad del borrador quedó acreditada sólo por CI.
- **B-07:** evidencia parcial. Sólo cubre el teléfono probado.
- **SQL:** concilia exactamente los nueve pedidos QA de los fixtures, sin duplicados ni efectos fuera de ellos. Son los 7 de la ventana activa y los 2 de B-08, creados después con compras invitadas OFF (§2 y §7). *Redacción original del 2026-12-09: «los nueve pedidos de la ventana»; corregida porque B-08 quedó fuera de ella.*

**No hay bloqueo material, y la certificación no requiere ningún control adicional.** Los contratos de salida de F19-B (§8 del diseño) quedan acreditados de forma manual y automatizada: pestañas, renovación, respuestas tardías, pérdida de respuesta y guarda transaccional. La compatibilidad móvil amplia es una condición previa al lanzamiento comercial (diseño §8), no una condición de salida de F19-B; se conserva en §5.

## 4. Matriz final

**Leyenda.**
- **M:** evidencia manual del operador.
- **A:** prueba automatizada del SHA `cd3dc50a`, verde en el CI `47560299741` y revisada por ChatGPT. Los pasos del CI son:
  - 133: `t7-f19-a-invitado.integration.test.ts`
  - 134: `t7-f19-b-compra.integration.test.ts`
  - 135: `compra-invitado-cliente.test.ts`
  - 137: `cart-delivery-checkout.test.tsx`
- **P:** pendiente.

La evidencia automatizada no reemplaza ni se presenta como manual.

| Caso | M · evidencia manual | A · prueba automatizada | P · pendiente o limitación |
|---|---|---|---|
| B-01 Retiro restaurante | APROBADO 8/8. `xqcyzs` $1.000. Exploración sin GPS, ubicación obligatoria para retiro, alias sin contacto, sin domicilio, recibo y carrito vaciado | 134 «retiro usa precio, promoción y tarifa del servidor, con alias sin cuenta, contacto ni destino». 137 «retiro invitado en OFF no envía con GPS denegado y no solicita domicilio» | El marcador B-01 aparece vacío en el observador SQL. Se concilió por código e importe, sin afirmar que la nota se registró |
| B-02 Delivery comercio | APROBADO 15/15. Invitado `751jnc` $1.400 y registrado `uxnbr5` $1.400. GPS actual, marcador fijo, recaptura, cotización por zona, bloqueo fuera de zona y paridad comercial | 134 «delivery por zona iguala cotización, total e ítems de una sesión registrada». 137 «catálogo por zonas distingue pendiente, válidas, fuera de cobertura y error» e «invitado captura destino fijo y recotiza otro GPS sin perder el checkout» | Marcador B-02 vacío en SQL; conciliado por código e importe |
| B-03 Ubicación y cobertura F18 | APROBADO 5/5 en OFF. GPS inválido o denegado impide la compra invitada | 134 «GPS obligatorio en OFF para retiro y delivery; rechazos preservan pedido, stock, permisos y finanzas» y «OBSERVE permite GPS válido fuera de cobertura y ENFORCE lo rechaza» | OBSERVE y ENFORCE sólo por CI. No se abrió una ventana con cobertura activa |
| B-04 Respuesta perdida después del commit | APROBADO. `g37hvz` $1.400. 201 retenido a las 20:30:56.034Z. SQL: 1 pedido, 1 permiso, 1 reserva. Pérdida simulada, GPS vencido, recarga y recibo original recuperado en B-08 con OFF | 134 «recibo y replay sobreviven a respuesta perdida, OFF, negocio suspendido y cambio de catálogo». 135 «404 y rechazos de un reintento conservan el intento ambiguo y la clave original» | — |
| B-04a Intento ambiguo sin commit | EVIDENCIA MIXTA. Corte antes del POST a las 20:36:34.555Z. SQL: 0 pedidos. Reintento con GPS vencido 422, resolución `cerrado_sin_pedido`, envío tardío 409 y SQL: 0 pedidos. Nueva captura y recotización. Confirmación voluntaria: `x7gtd5` $1.400, con 1 pedido, 1 permiso y 1 reserva | 134: los cinco casos B-04a (detalle en §4.1). 135 «B-04a pierde ambas respuestas, reusa la preparación y sólo compra de nuevo por confirmación explícita». 137 «B-04a cierra intento perdido, conserva borrador y pide otra captura y confirmación» | El operador reconstruyó el carrito conservando alias y notas. La continuidad íntegra del borrador sólo está acreditada por la prueba 137 |
| B-05 Edición en otra pestaña | APROBADO. `zymgsx` $1.400. 201 retenido en A; en B se pasó de 1 a 2 unidades. Mismo recibo en ambas pestañas; el carrito de 2 unidades quedó intacto tras recargar y cerrar el recibo. SQL: 1 pedido, 1 permiso, 1 unidad reservada | 135 «dos pestañas sobre el mismo carrito emiten una sesión y usan la misma clave» y «recuperar tras recarga sólo concilia la revisión confirmada y no sobrescribe otra pestaña» | — |
| B-06 Cambio de identidad simultáneo | APROBADO. `bt039u` $1.400. 201 retenido en A; inicio de sesión registrado en B; nueva compra bloqueada con el intento pendiente; recibo recuperado desde B. SQL: identidad invitada original, `clienteId` nulo, 1 permiso, 1 reserva | 134 «Safari sin Fetch Metadata y cambio de cuenta conservan sólo el acceso invitado autorizado» | — |
| B-07 Compatibilidad móvil | PARCIAL. 8/8 controles de navegación, permisos GPS, captura, marcador fijo, recaptura e interfaz en un teléfono físico con PWA. No se informaron modelo, sistema operativo ni versión | Ninguna prueba sustituye un dispositivo físico. 135 «preflight comprueba lock efectivo, contexto seguro, almacenamiento escribible y UUID antes de emitir» y «sin exclusión de navegador se detiene antes de emitir o comprar» cubren sólo la lógica | Sin acreditar: recuperación móvil de respuesta perdida, Safari iOS, Samsung Internet, navegación privada y contenedores de redes sociales. El GPS simulado de escritorio no equivale al GPS físico en PWA |
| B-08 OFF y regresiones | APROBADO. Compras OFF. `g37hvz` recuperado con OFF. Compra invitada ausente en la interfaz. `POST /api/invitado/sesion` 403 `COMPRAS_INVITADO_DESHABILITADAS` (comprobado el 2026-12-09). Retiro registrado `gzl8ce` $1.000. Mesa `4w9xql` $900, sin tarifa de servicio ni vínculo invitado | 134 «OFF y guardas de sesión, Origin, cuenta y modo mesa fallan sin efectos» y «el interruptor y la credencial se revalidan si cambian después de la primera lectura». 133 suite F19-A | La ubicación del restaurante QA se confirmó para generar el QR. No es una incidencia de F19-B |

### 4.1 Controles de B-04a y sus aserciones (paso 134 salvo indicación)

| Control | Prueba y aserción |
|---|---|
| Cierre repetido | «B-04a cierra sin commit…»: dos `resolver` consecutivos devuelven 200 `{estado:"cerrado_sin_pedido"}` |
| Resolución con compras OFF | Misma prueba: con `pedidosInvitadosHabilitados:false` la resolución responde 200 y una preparación nueva, 403 |
| Rechazo de sesiones ajenas | Misma prueba: un Origin ajeno da 403; otra sesión y otro negocio dan 404 con cuerpos idénticos, y los efectos quedan en `[0,0,0,0,0,0,0]` |
| Envío tardío | Misma prueba: el POST pausado antes de leer el negocio termina en 409 después del cierre, y los efectos quedan en cero |
| Nueva preparación tras el cierre | Misma prueba: la clave nueva es distinta, una tarifa adulterada da 422, otra intención da 409, la compra da 201 y el replay 200 |
| Concurrencia entre cierre y creación | «B-04a devuelve exclusivamente el recibo ganador…»: la resolución espera el commit y devuelve el mismo recibo; `[201,200]` |
| Reutilización de preparación | «B-04a preparación repetida consume un cupo…»: 4 preparaciones con el mismo identificador devuelven el mismo intento. Además, cupo de 20 por sesión con 429 y purga de vencidos |
| Saturación global | «B-04a la última plaza global es exclusiva…»: `[200,429]`, y se conservan la resolución y el recibo |
| Fila purgada | «B-04a una fila purgada no reabre la clave…»: 409 al crear; el comprobante inválido da 404 y sólo el auténtico acredita el cierre |
| Pérdida de respuesta de preparación | 135 «B-04a pierde ambas respuestas…»: se rechaza con «preparación perdida», sin POST de pedido, y se reutiliza la misma preparación |
| Conservación del borrador | 137 «B-04a cierra intento perdido, conserva borrador…»: alias y nota se conservan, sin total confirmado, y se pide una nueva captura |
| Nueva confirmación explícita | 137: no hay pedidos hasta el clic en «Confirmar pedido · $1.530»; el envío lleva el nuevo `precioDelivery` 430. 135: 201 sólo con una llamada explícita |

## 5. Pendientes y condiciones antes de la habilitación comercial

Las compras invitadas siguen OFF en TESTING y no existen en Production. Ninguna de estas condiciones impide la certificación de F19-B; todas impiden una habilitación comercial.

**Seguridad y abuso**
1. **F-T7-22:** IP derivada de `X-Forwarded-For`. La IP queda fuera de la identidad y de la autorización hasta comprobarla (diseño §5.3).
2. **Límites piloto y protecciones de F19-D:** contadores compartidos, reportes, bloqueos y calibración de 30/min y 1.200/día. ThumbmarkJS sólo en observación.
3. **Rotación de `PEDIDO_INVITADO_INTENTO_SECRET`:** secreto independiente de al menos 32 caracteres, común a las réplicas, con `_ANTERIOR` durante la transición. Hay que verificar la presencia en el entorno de destino antes de cualquier activación.

**Privacidad y compatibilidad**
4. **Privacidad de Nominatim y OpenStreetMap:** destinatarios, metadatos, referer, retención, condiciones y comportamiento ante fallos. El dictamen debe registrarse antes de habilitar.
5. **Compatibilidad móvil complementaria:** Chrome Android con modelo y versión registrados, Safari iOS, Samsung Internet, navegación privada, contenedores de redes sociales y recuperación móvil de una respuesta perdida.
6. **Alternativa o comportamiento seguro sin Web Locks:** hoy el preflight detiene la compra si falta la exclusión. Hay que evaluar la alternativa.

**Funcionalidad y Production**
7. **F19-C:** recuperación por clave privada, vinculación, «Mis pedidos», chat y tracking, antes del lanzamiento comercial.
8. **Production:** requiere respaldo, ensayo de las migraciones 76 a 78 y autorización propia. Antes de una futura habilitación hay que confirmar que no quedan réplicas capaces de crear invitados con claves antiguas.

**Ajenos a F19**
- GPS-01 requiere comprobación física antes de ENFORCE en Production.
- Siguen vigentes los demás hallazgos del ROADMAP: F-T7-23, F-T7-26, F-T7-27 y UI-01 a UI-05.

## 6. Observaciones de la revisión de logs (2026-12-09, solo lectura)

**503 en la consola del navegador.**
- Las métricas del borde de Railway para DeliGO Copy registran 0 respuestas 5xx entre 2026-12-05T15:20Z y 2026-12-09T19:30Z. Los dos tramos que cubren la ventana tuvieron 0 5xx.
- Los logs de la aplicación entre 20:10Z y 21:05Z no contienen «503» ni entradas de nivel error.
- No se pudo correlacionar y la causa no está demostrada. Queda abierto como F-T7-30.
- El registrador de la aplicación anota el estado antes del handler (F-T6-04), así que sus códigos no sirven como evidencia.

**PostgreSQL.** Ambos entornos informan 2 advertencias sin diagnóstico confirmado. Se observaron entradas «SSL error: unexpected eof while reading»:
- **TESTING:** 13 a las 2026-12-05T19:35:56Z, al retirarse el despliegue `4cf3b641`, y 1 a las 2026-12-09T16:57:44Z.
- **Production:** 2026-12-08 a las 15:30:05Z y 16:16:57Z, y 2026-12-09 a las 16:59:25Z, sin despliegues de DeliGO posteriores al 2026-12-04.

No se clasifican como benignas y queda abierto como F-T7-31. La conciliación SQL no muestra efectos sobre los datos.

**Sondeo 401 en TESTING.** Desde alrededor de las 2026-12-06T09:40Z, un navegador con el panel del dueño abierto y la sesión vencida consulta cada pocos segundos `GET /api/negocio/pedidos`, `/api/negocio/dashboard/counts`, `/api/auth/me` y `/api/chat/no-leidos`, que responden 401. Fue de unas 3.160 solicitudes cada 100 minutos hasta el 2026-12-06T18:00Z y de unas 100 después. Es ajeno a F19-B y queda registrado como F-T7-32.

## 7. Conciliación SQL definitiva (operador, 2026-12-09)

| Código | Canal | Momento | Total | Permisos invitados | Reservas |
|---|---|---|---:|---:|---:|
| xqcyzs | Invitado retiro | Ventana activa | 1000 | 1 | 0 |
| 751jnc | Invitado delivery | Ventana activa | 1400 | 1 | 1 |
| uxnbr5 | Registrado delivery | Ventana activa | 1400 | 0 | 1 |
| g37hvz | Invitado delivery | Ventana activa | 1400 | 1 | 1 |
| x7gtd5 | Invitado delivery | Ventana activa | 1400 | 1 | 1 |
| zymgsx | Invitado delivery | Ventana activa | 1400 | 1 | 1 |
| bt039u | Invitado delivery | Ventana activa | 1400 | 1 | 1 |
| gzl8ce | Registrado retiro | B-08, posterior, con OFF | 1000 | 0 | 0 |
| 4w9xql | Mesa | B-08, posterior, con OFF | 900 | 0 | 0 |

**Totales**
- 9 pedidos: 6 invitados, 2 registrados y 1 de mesa.
  - Ventana activa: 7 pedidos (6 invitados y 1 registrado), $9.400, 6 permisos y 6 reservas.
  - B-08, posterior y con OFF: 2 pedidos (1 registrado de retiro y 1 de mesa), $1.900, sin permisos ni reservas.
  - La conciliación entregada no desglosa por grupo las tarifas de servicio. La mesa no tiene tarifa (B-08).
- Importe total $11.300, del cual $800 son tarifas de servicio.
- 6 permisos invitados activos.
- 6 reservas, con 6 unidades reservadas en total.

**Integridad y estado**
- Stock físico del producto QA: 20. Sin movimientos de stock.
- 0 duplicados y 0 pedidos invitados fuera de los fixtures.
- Las dos auditorías de transición del interruptor están presentes.
- 78 migraciones aplicadas, 0 fallidas. Interruptores OFF/OFF.

**Verificación de Claude.** Cotejó la aritmética del total, los permisos y las reservas con la tabla y coincide. También coincide la separación por grupo: $9.400 + $1.900 = $11.300. No ejecutó SQL contra TESTING.

## 8. Evidencia fuera del repositorio (sin modificar)

`C:\Leo Campos\Trabajo\deligo-testing-backups`:
- `F19-B-MATRIZ-CERTIFICACION-TESTING.txt`
- `F19-B-M78-VERIFICACION-RUNTIME-TESTING.md`
- `verificacion-m78-preflight-20261205T192830Z/`
- `verificacion-m78-postdeploy-20261205T195157Z/`
- `promocion-m78-testing-20261205.json`
- `consultar-certificacion-f19-b-m78-testing.ps1` y los SQL M78
- `F19-B-VENTANA-QA-20261205T072456Z.txt`
- `postdeploy-t7-f19-b-20261205T065531Z/`
- los respaldos previos a F19-B y a M78

No se leyeron dumps ni credenciales.
