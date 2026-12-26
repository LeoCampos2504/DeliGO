# T7-F19-C6 — Informe de certificación en TESTING (etapa 8)

**Estado: CERTIFICADA EN TESTING (2026-12-26).** 11 de 11 pruebas PASS. El operador aprobó expresamente el cierre después de
la revisión independiente favorable, condicionado al CI de este informe: 52016331151 (`a91d564d`), SUCCESS 202/202. Rigen las
limitaciones de §5. G1-A sigue apagada y H-C6-15, pendiente. Las cuentas A y G se conservan.
Production, `main`, Google Cloud, Cloudflare y las variables no se tocaron.

Procedimiento y matriz: [T7_F19_C6_ETAPA8_PROCEDIMIENTO.md](T7_F19_C6_ETAPA8_PROCEDIMIENTO.md). Todas las horas son UTC.

## 1. Entorno

| Dato | Valor |
|---|---|
| Commit en TESTING | `c276e672` (código de `04de21da`), desplegado el 2026-12-25 |
| CI de `testing-codex` | 51835574332 SUCCESS 202/202 |
| Migraciones | 84; M84 aplicada el 2026-12-25 19:22:11 |
| Postdeploy | PASS, `m84-f19-c6-postdeploy-20261226T203009Z` |
| Compras invitadas | Encendidas de 20:44:57 a 21:01:35 (16 min 38 s) sólo para crear los seis pedidos |
| Cobertura | OFF todo el tiempo |
| Negocio | Burger King de TESTING; retiro y efectivo; $300 cada pedido |

**Quién hizo qué.** Claude manejó la interfaz real con Chromium automatizado, un perfil aislado por navegador. El operador
escribió todas las contraseñas, verificó los correos y completó MC6-10 en su celular físico.

| Pedido | Código | Sesión invitada de origen |
|---|---|---|
| P1 a P4 | `ramitg`, `9olpqs`, `perloq`, `n5alin` | PC |
| P5 y P6 | `6ndck2`, `1zdy11` | Móvil **emulado** |

## 2. Resultados

| Prueba | Pedido | Hora | Resultado obtenido | Dispositivo | Estado |
|---|---|---|---|---|---|
| MC6-1 Vincular un pedido abierto | P1 | 21:13:17 | 200 sin pedir contraseña (ingreso reciente). Pasó a Cuenta; el mensaje previo dice «Enviado como invitado»; el negocio lo ve igual | PC | PASS |
| MC6-2 Autenticación vencida | P5 | 21:45:05 a 21:47:02 | 401 y pide la contraseña; la incorrecta da 401 y la correcta 200; vuelve a «Confirmar» sin vincular solo | Emulado | PASS |
| MC6-4 Pedido cerrado | P3 | 21:39:26 | Cancelado por el negocio y vinculado después; sigue cancelado con los mismos importes | PC | PASS |
| MC6-5 Los otros pedidos no cambian | P2 | 21:14:38 | Sigue como invitado; el chat y la emisión de clave responden 201 | PC | PASS |
| MC6-6 Expulsión del chat invitado | P1 | 21:13:20 | El chat abierto en otra pestaña se cerró solo en 1,1 s; Railway: `revocar-acceso sockets=1`; después 404 | PC | PASS |
| MC6-7 Clave de recuperación previa | P1 | 21:14:05 | 404 «No pudimos verificar esa clave» desde un tercer navegador | PC | PASS |
| MC6-8 Borrar la cuenta | P4 | 21:54:12 y 21:56:23 | 409 con el pedido en curso; 200 después de cancelarlo. P4 no volvió a Invitado y conserva `vinculadoEn`, sin cuenta y con el mensaje enmascarado | PC | PASS |
| MC6-9 Marcado de leídos simultáneo | P1 | 21:35:53 a 21:37:07 | Seis mensajes cruzados sin duplicados y cuatro aperturas simultáneas: todo 200, todo leído, sin interbloqueos en los registros | PC | PASS |
| MC6-10 Cuenta que sólo usaba Google | P6 | 21:59:31 a 22:05:46 | Ver §3 | **Celular físico** | PASS |
| MC6-11 Cambio de cuenta entre pestañas | P4 | 21:52:36 y 21:52:56 | Avisó el cambio, mostró la cuenta nueva y no envió nada; al confirmar otra vez quedó en B | PC | PASS, con observación (§5) |
| MC6-12 Dos dispositivos | P5 | 21:47:24 | Apareció en la PC al actualizar; cada mensaje se vio una sola vez en los dos lados | PC y emulado | PASS |

**No ejecutadas, por diseño:** MC6-0 y la confirmación con Google de MC6-3, porque G1-A está apagada.

## 3. MC6-10 paso a paso

Google rechazó el ingreso en el navegador automatizado («Es posible que no sean seguros este navegador o la app»). No se
intentó esquivarlo: P6 pasó al celular físico del operador con su clave de recuperación (C5) y la prueba siguió ahí.

| Hora | Paso | Resultado |
|---|---|---|
| 21:59:31 | Canje de la clave de P6 | 200; el navegador de origen perdió el acceso |
| 22:00:42 | Ingreso con Google | Correcto |
| 22:01:04 | Intento de vincular | 401; exigió crear una contraseña y no ofreció confirmar con Google |
| 22:01:59 | Pedido del correo | Correo real enviado y recibido |
| 22:03:12 | Contraseña creada | 200; se cerró la sesión. A las 22:03:38 P6 seguía como invitado |
| 22:04:10 | Ingreso con correo y contraseña | 200; el diálogo se reabrió solo, sin vincular |
| 22:04:22 | Confirmación expresa | 200; P6 pasó a la cuenta, auditoría con método `password` |
| 22:05:46 | Nuevo ingreso con Google | La misma cuenta, con P6 |

En la base, la cuenta tiene a la vez contraseña y Google, y un restablecimiento usado. Lo que se vio en pantalla lo confirmó
el operador.

## 4. Verificación final (consulta de sólo lectura, 22:08:32)

- **Pedidos:** los seis cancelados por el negocio; ninguno entregado. P2 nunca se vinculó.
- **Auditoría:** exactamente una por cada pedido vinculado (cinco) y ninguna para P2.
- **Integridad financiera y stock:** $300, $200 de productos y $100 de tarifa en los seis, antes y después; ninguna
  tarifa acumulada; 0 reservas y 0 movimientos de inventario; los movimientos financieros de la base siguen en 83.
- **Invariantes:** las ocho en 0.
- **Accesos:** seis revocados (cinco por `vinculacion`, uno por `canje`); ninguna sesión invitada revocada por vincular.
- **Interruptores:** OFF/OFF. 84 migraciones.
- **Railway (20:44 a 22:07):** ninguna respuesta 5xx; los 401, 404 y 409 son los esperados; sin `deadlock`, `P2034` ni
  `P2028`. No aparecen claves, tokens ni cookies, y los correos salen enmascarados.

## 5. Limitaciones

1. **Móvil emulado:** MC6-2 y MC6-12 usaron Chromium con tamaño y agente de un Pixel 8. No reemplazan un celular físico.
   Sólo MC6-10 se hizo en uno.
2. **MC6-11, diferencia con la matriz:** si A cierra sesión antes de que entre B, el diálogo se cierra solo en lugar de
   avisar, porque sin cuenta abierta el componente no se muestra. No vincula nada. El aviso aparece cuando el navegador
   pasa directamente de A a B, y así se probó.
3. **MC6-11, capa probada:** el cambio lo detuvo la interfaz. El rechazo del servidor (409 `CUENTA_CAMBIADA`, H-C6-13)
   está cubierto por las pruebas del CI; no se ejercitó a mano.
4. **MC6-2:** no quedó captura del mensaje de contraseña incorrecta; sí el 401 en el registro HTTP y en Railway.
5. **MC6-10:** no hay capturas del celular; la evidencia es Railway, la base y la confirmación del operador.
6. **La cuenta G no era nueva:** su identificador indica que se creó el 2026-08-06, y la consigna pedía cuentas creadas
   para esta certificación. A y B sí se registraron el 2026-12-26. G entraba sólo con Google, así que la prueba es válida,
   pero ahora tiene contraseña y P6 en su historial. No se borró.
7. **La ventana de compras invitadas** duró 16 min 38 s, más de lo previsto: el móvil emulado demoró P5 y P6.

## 6. Limpieza

- B se borró por el flujo normal, con autorización expresa, como parte de MC6-8. A y G se conservan.
- Las sesiones de A y del negocio se cerraron en los navegadores de prueba, y sus perfiles se eliminaron.
- El historial y las auditorías se conservan. No hubo cambios directos en la base.

## 7. Diagnóstico de los errores 400 y 403 de push

**Conclusión: son previos a C6 y no tienen relación con la vinculación.** No se corrigió nada.

- **Antes que cualquier vinculación:** fallan desde el aviso del primer pedido (20:53:35); la primera vinculación fue a las
  21:13:17.
- **C6 no toca push:** entre `e8be76a9` y `c276e672` no cambió ningún archivo de push. `push.ts` es del 2026-11-26.
- **Ya estaban registrados:** F-T6-01, F-T7-27 (2026-12-03) y F-C3-11 (2026-12-14), con el mismo patrón.

**Causa muy probable: suscripciones creadas con una clave VAPID anterior.** El cuerpo de la respuesta no se registra, pero
su largo coincide en los 111 rechazos con los mensajes de clave que no corresponde:

| Código | Cantidad | Largo | Mensaje con ese largo exacto |
|---|---|---|---|
| 400 | 30 | 32 | Apple: `{"reason":"VapidPkHashMismatch"}`, ya visto en TESTING |
| 403 | 81 | 121 | Google: las credenciales VAPID no corresponden a las usadas al crear la suscripción |

**Por qué no se corrige solo:**
1. `sendPushNotification` sólo elimina suscripciones con 404 o 410; las de clave vieja quedan y fallan siempre. La cuenta G
   acumuló nueve.
2. Al iniciar sesión, `runPushSessionReconciliation` vuelve a guardar la suscripción del navegador **sin comparar su clave**.
   Activar los avisos a mano sí la compara. A las 20:39:29 Burger King guardó una así (200, sin consultar
   `/api/push/vapid-key`) y siguió en «0/3 envíos entregados».

**Impacto:** el chat, el tiempo real y las notificaciones dentro de la aplicación funcionan; no llegan los avisos push a esos
dispositivos.

**Sin comprobar:** el texto exacto de las respuestas, cuándo cambió la clave de TESTING y si una suscripción nueva se entrega
hoy (en F-T6-01 renovar las suscripciones alcanzó). Tampoco se miró Production.

**Propuesta, sin implementar:** comprobar primero una suscripción renovada en TESTING. Después, comparar la clave también al
iniciar sesión y dar de baja las suscripciones rechazadas por clave, distinguiendo ese motivo de otros 400 o 403 para no borrar
suscripciones válidas ante un error de configuración.

## 8. Hallazgos

| Hallazgo | Estado |
|---|---|
| F-T7-27 / F-T6-01 / F-C3-11 (push 400 y 403) | Diagnosticado (§7); corrección sin autorizar |
| UX-C6-01: en móvil, el aviso «Instalar DeliGO» tapa el carrito y el botón de compra hasta cerrarlo, y reaparece en cada carga | Nuevo, menor |
| UX-C6-02: el enlace «Registrate acá» de `/login` lleva a `/login?register=true`, y esa página no lee el parámetro (visto en el código) | Nuevo, menor |
| H-C6-15: el inicio de G1-A no recibe la cuenta esperada | Abierto; obligatorio antes de habilitar G1-A |
| F-C5-04: denuncia y bloqueo de compradores invitados | Abierto; F19-D, antes de Production |
| F-LEGAL-01 y F-LEGAL-02 | Abiertos; antes de Production de F19 |
| F-OPS-01: el respaldo de Production vence el 11/01/2027 | Abierto, operador |

H-C6-11 a H-C6-14 están desplegados en TESTING desde el 2026-12-25.

## 9. Evidencia

Fuera del repositorio, en `deligo-testing-backups\mc6-certificacion-20261226`: `capturas\` (67), `sql\` (30 consultas de sólo
lectura), `http.log` (hora, método, ruta y código) y `MANIFIESTO-SHA256.txt`
(SHA-256 `5b3956dd4cd8d764918a1983d08aa9b2089efee81711229f6a3a8f31bb45cdaf`). Sin contraseñas, cookies, tokens ni claves.
