# T7-F19-C3-A0+A1 · Certificación en TESTING (2026-12-14)

Estado: `F19_C3_A1_CERTIFIED_IN_TESTING_OFF`. Adjuntos privados del chat cliente↔negocio (A0+A1), con M80 y M81.
Sin Production. Interruptores OFF/OFF. Diseño: [T7_F19_C3_DISENO_TECNICO.md](T7_F19_C3_DISENO_TECNICO.md) §12–§14.9.

## 1. Despliegue y migraciones

| Elemento | Evidencia |
|---|---|
| Respaldo previo a M80/M81 | Operador, `respaldar-y-verificar-m80-m81-f19-c3-testing.ps1 -Fase Respaldo` → PASS. Dump `deligo-testing-pre-t7-f19-c3-m80-m81-20261214T181328Z.dump`, 1.708.334 bytes, SHA-256 `7f9e0824…ba754` (re-hasheado por Claude). Ensayo local M80→M81: datos y catálogo históricos idénticos, 202 objetos nuevos |
| Primera promoción | `testing-codex` `100a1e63..acec15e6`, CI 49358459397 verde, DeliGO Copy `51932615` SUCCESS. M80 y M81 aplicadas (81 migraciones) |
| Incidente | La primera subida (18:27:03Z) respondió 500: el servidor cargaba sharp (F-C3-10, diseño §14.9) |
| Corrección | `1c0e5040` + `d387ff75`. CI de la rama 49362874334 verde. Revisión de ChatGPT aprobada |
| Promoción certificada | `testing-codex` `acec15e6..d387ff75`, CI 49364455769 verde (176/176 según ChatGPT). DeliGO Copy `9a3b34f7-1462-448e-99f2-53127b3955d5` SUCCESS: «81 migrations found», «No pending migrations to apply», `bun .next/standalone/server.js` Ready |
| Postdeploy | Primer intento FAIL en el paso Git: el script esperaba `acec15e6` y las referencias ya estaban en `d387ff75`. Se adaptó el script para exigir que `d387ff75` descienda de `acec15e6` sin cambios en `prisma/`. Segundo intento `ACTIVIDAD_A_CONCILIAR`, conciliado (abajo) |
| Interruptores | Cobertura `{"modo":"OFF"}` e invitados `{"habilitados":false}`, leídos sin sesión |
| Production | DeliGO `f918a582` sobre `35c3b2d8`, sin cambios |

**Conciliación del Postdeploy** (detalle en `deligo-testing-backups\m80-m81-f19-c3-postdeploy-20261214T185811Z-CONCILIACION.txt`):
- **Coincide con el respaldo y Git:**
  - 81 migraciones, sin fallidas ni pendientes; los checksums de M80/M81 son iguales a los de Git;
  - catálogo histórico idéntico (3459 elementos) y objetos nuevos idénticos al ensayo (202);
  - 110 de 113 tablas con la misma huella, incluidas `pedidos`, `chat_mensajes` y las de dinero y stock.
- **Tablas con diferencias**, todas por el inicio de sesión de la cuenta cliente QA del operador (18:26:29Z) y su
  suscripción a notificaciones:

  | Tabla | Respaldo → Postdeploy |
  |---|---|
  | `sesiones` | 1101 → 1102 |
  | `push_subscriptions` | 47 → 48 |
  | `clientes` | 19 filas; una actualizada |

  Es actividad normal, no un problema de integridad.

## 2. Certificación manual del operador: 7/7 aprobadas

Pedido QA `cmx840hh50061mm0aefm7w5aj`, cuenta cliente QA y negocio QA. Archivos ficticios generados por Claude y
comprobados con el procesador real (`deligo-testing-backups\f19-c3-archivos-ficticios\INVENTARIO.txt`).

| Caso | Archivo | HTTP (logs del proxy de Railway) |
|---|---|---|
| A1 foto pequeña | `01-foto-chica.jpg` (0,27 MiB) | 201 en 3,1 s (19:01:31Z; incluye el arranque y el saludo del hijo) |
| A2 foto grande | `02-foto-casi-10MB.jpg` (9,59 MiB) | 201 en 14,2 s (19:03:14Z; incluye la transferencia) |
| A3 PDF | `03-documento-casi-5MB.pdf` (4,52 MiB, 3 páginas) | 201 en 8,0 s (19:07:48Z) |
| A4 tres subidas | `05`, `06` y `07` | 201, 201 y 201 (19:06:20Z, 19:06:22Z y 19:06:24Z; 1,7, 1,2 y 1,6 s) |
| A5 archivo falso | `08-falso-no-es-imagen.jpg` | 422 en 131 ms, sin mensaje |
| A6 demasiado grande | `09-foto-12MB-excede.jpg` (12,03 MiB) | Rechazado en el navegador; no se envió ninguna solicitud |
| A7 acceso y descarga | Cliente y negocio | Descargas `GET …/adjuntos/<id>` → 200 |

Cero respuestas 5xx entre las 18:49Z y el cierre. Sin reinicios, OOM ni «sin aislamiento obligatorio» en los logs.

## 3. Controles técnicos

- **DC-4 (sonda B), confirmado.** Log de las 19:01:32Z:
  `procesador aislado: {"runtime":"bun","obligatorio":true,"padreProtegido":true,"plataforma":"linux-x64","noNewPrivs":true,"landlockAbi":7,"landlock":true,"seccomp":true,"entornoPadreBloqueado":true,"error":null}`.
  Railway usa Landlock ABI 7 y el CI, ABI 8; las dos cumplen los requisitos.
- **DC-3.** Memoria del contenedor, medida con RailQL en pasos de 60 s:

  | Momento | Memoria |
  |---|---|
  | Reposo antes de las subidas | ~229 MB |
  | A1 | ~264–300 MB |
  | A2 | ~303–306 MB |
  | Tres subidas y archivo falso | ~313 MB |
  | Pico con el PDF (19:07) | ~346 MB de 8 GB |
  | Bajada a ~60 s de la última subida | ~270 MB (19:05) y ~282 MB (19:09) |
  | 19:10 | ~276 MB |

  CPU máxima: ~0,055 núcleos por minuto. Sin OOM, reinicios ni degradación: el resto de las rutas respondió 200
  durante las pruebas.
- **Liberación del procesador.** Hubo bajadas de 36 y 48 MB unos 60 s después de terminar cada trabajo, coherentes con
  el apagado del hijo por inactividad (`ocioMs` 60 s). El padre quedó unos 47 MB por encima del reposo previo.
- **Acceso sin autorización.** Claude, sin sesión, el 2026-12-14:
  - `GET …/adjuntos/8467add2…` y `…/13f43270…` → 401 JSON, sin redirección ni URL de almacenamiento;
  - con una cookie de sesión inválida → 401;
  - `POST …/adjunto` → 401.
- **Almacenamiento privado (Cloudinary real).** Seis subidas 201 y descargas 200 por la ruta privada. Esa ruta
  verifica la integridad y, por diseño y por las pruebas de rutas, nunca devuelve ni redirige a una URL del proveedor.

## 4. Limitaciones de medición (sin resultados inventados)

1. **Las «tres subidas simultáneas» no se solaparon.** Cada una duró entre 1,2 y 1,7 s y empezaron con unos 2 s de
   separación. La admisión concurrente (3 ranuras por réplica) no se ejerció en TESTING. La cubren `admision.test.ts`
   (5/5) y `subida.integration` en el CI.
2. **Memoria del contenedor completo, con muestras de 60 s.** No separa el RSS del hijo del padre y puede perder picos
   de menos de un minuto. El tope de 300 MiB del hijo no se observó directamente.
3. **El apagado del hijo a los 60 s no se registra en los logs.** Se infiere de las bajadas de memoria. El padre retuvo
   unos 47 MB tras la primera carga de las rutas; en la ventana corta no se vio una tendencia de crecimiento.
4. **El rechazo por tamaño ocurrió en el navegador.** El 413 del servidor no se ejerció en TESTING; lo cubren las pruebas.
5. **No se probó el acceso entre cuentas** (otro cliente u otro negocio): requiere una segunda cuenta. Lo cubren las
   pruebas de las rutas de adjunto en el CI.
6. **No se inspeccionó la cuenta de Cloudinary** (credenciales sólo del operador). El carácter privado se sostiene por
   la ruta y por el diseño.
7. **La primera subida midió el arranque en frío del hijo** (3,1 s). No hubo una medición separada con el hijo ya en
   reposo antes del pico.

## 5. Hallazgos registrados

- **F-C3-10** (corregido y certificado): el servidor cargaba sharp. Diseño §14.9.
- **F-C3-11** (registrado, sin investigar): avisos `[Push] Error sending notification (statusCode=403, endpoint=redacted)`.
  Hubo 12 entre las 18:20Z y las 19:11Z, en los envíos que siguen a cada mensaje con adjunto. No afectan la subida ni la
  descarga. Ver `FINDINGS.md`.

## 6. Alcance breve de C3-B (preparado, no implementado)

Fuente: diseño §4. Acciones del comprador invitado sobre su pedido, con compras invitadas OFF también (D7).

1. **Núcleos compartidos** en `src/lib/pedido-acciones-comprador.ts`: `cancelarPorComprador` y
   `confirmarRecepcionPorComprador`.
   - Se extraen de `PUT /api/cliente/pedidos/[id]` sin cambiar el comportamiento de la cuenta.
   - Usan los mismos efectos: `aplicarEfectosCancelacion` (deuda y reservas, R3A) y el incremento condicional de deuda.
   - CAS por comprador: cuenta `{ id, clienteId }`; invitado `{ id, clienteId: null }` con el permiso revalidado bajo
     bloqueo.
2. **Tolerancia de cancelación** evaluada dentro de la transacción, después del `FOR UPDATE`, con `clock_timestamp()`.
3. **Orden de bloqueo del invitado:** pedido → sesión invitada `FOR SHARE` → acceso `FOR SHARE` y ventana → CAS →
   negocio y reservas.
4. **F-C3-01:** la confirmación con reintento acotado (3 intentos) ante `40P01`/`40001`, para los dos compradores. La
   ruta de ubicación del repartidor no se modifica.
5. **Rutas** `POST /api/invitado/pedidos/[id]/cancelar` y `/confirmar`:
   - sólo la cookie invitada y el rechazo de otro origen;
   - `private, no-store`;
   - 404 uniforme y 409 con el mismo mensaje que la cuenta;
   - nunca consultan el interruptor.
6. **Interfaz:** «Cancelar pedido» y «Confirmar recepción» en `detalle-pedido-invitado.tsx`, con las mismas condiciones y
   textos que la cuenta, la señal entre pestañas de C2 y la invalidación de `["invitado"]`. Sin mapa.
7. **Fuera de C3-B:** chat invitado (C3-C, M82), C3-D, F19-D, reseñas de invitados y cualquier cambio en la ruta de
   ubicación.
8. **Pruebas mínimas:**
   - contrato de la cuenta conservado;
   - integración del invitado (cancelar, confirmar, ajeno, revocado, fuera de ventana, conflicto);
   - entrelazado confirmación/ubicación con dos conexiones;
   - deuda y reservas aplicadas una sola vez.
9. **Sin migraciones previstas.**
