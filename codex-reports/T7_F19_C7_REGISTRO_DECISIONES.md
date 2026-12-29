# T7-F19-C7 — Registro externo de decisiones: contrato

**Estado: revisión 2 (2026-12-29), para revisión independiente. La base y un almacenamiento simulado están implementados y probados
(etapa 1, §12); nada está conectado a la aplicación.** Precisa lo pedido sobre D-C7-16. R2 está aprobado sólo como **proveedor
candidato**: no se creó ningún bucket, credencial ni servicio ([diseño de C7](T7_F19_C7_DISENO_TECNICO.md) §10).

## 1. Para qué existe

Restaurar un respaldo devuelve la base al pasado: vuelven cuentas borradas y datos retirados, y se pierden retenciones. El registro
guarda **fuera de la base** qué se decidió, para volver a aplicarlo. Resuelve H-C7-11, que **no depende de C7**: puede activarse antes.

**Regla general ante la duda: conservar los datos, cerrar el acceso y no abrir el servicio.** Las dos primeras son reversibles.

## 2. Estados de una decisión

| Estado | Cómo se reconoce | ¿Se ejecutó? |
|---|---|---|
| **Pendiente** | Hay una *intención* (en la base y afuera) sin decisión ni anulación | No se sabe sin mirar la base |
| **Confirmada** | Hay una fila en `registro_decisiones`. La escribe un trigger en la **misma transacción** que el cambio | Sí |
| **Sellada** | Tiene número de secuencia, hash y contenido definitivo | Sí |
| **Exportada** | El almacenamiento confirmó el objeto, o ya tenía uno idéntico | Sí, y se puede recuperar |
| **Anulada** | Una decisión `intencion_anulada` cierra la intención | No, y consta |

Recorrido completo de una operación protegida:

1. La aplicación guarda la intención y la **exporta**. Si falla, no se ejecuta nada.
2. La transacción hace el cambio. El trigger exige la intención exportada y escribe la decisión. Si la transacción falla, no queda decisión.
3. Un proceso sella las decisiones confirmadas, en orden, y las exporta de a una.

| Decisión | ¿Exige intención? | Motivo |
|---|---|---|
| Fases A, B y C | Siempre | Son irreversibles y las inicia el sistema |
| Baja de cuenta y retención nueva | Con `exigirIntencion` encendido | Perderlas reviviría una cuenta o destruiría evidencia |
| Retención resuelta | No | Perderla sólo conserva datos de más |
| Vinculación | No | Perderla deja el pedido como invitado y sin acceso; se lista para resolver |
| Latido, inicio, cambios de control | No | No cambian datos de personas |

`exigirIntencion` nace **apagado**: hoy no hay almacenamiento. Apagado, las bajas y las retenciones se registran igual, pero lo no
exportado puede perderse.

## 3. Si falla PostgreSQL

| Momento de la falla | Qué queda afuera | Qué se hace |
|---|---|---|
| Antes de exportar la intención | Nada | No se había ejecutado nada |
| Intención exportada, sin confirmar | Intención | **Incierta** (§5) |
| Confirmada, sin exportar | Intención | **Incierta**. Si la base vuelve, se exporta y deja de serlo |
| Decisión exportada | Intención y decisión | Se vuelve a aplicar |
| Falla durante una exportación | Puede llegar tarde | Un «no existe» no es definitivo mientras haya envíos en curso. Antes de recuperar, se detiene el servidor viejo y se revoca su credencial |

Si la base vuelve **sin restaurar un respaldo**, no hay nada que recuperar: se reanuda la exportación y se anulan las intenciones que no
se ejecutaron. La anulación espera a la transacción en curso, porque ambas bloquean la intención.

## 4. Exportaciones incompletas, duplicadas o desordenadas

**Formato.** Un objeto por decisión, `registro/v1/<entorno>/decisiones/<secuencia de 12 dígitos>.json`, y uno por intención. Incluye
versión, entorno, secuencia, identificador, tipo, sujeto, datos mínimos, fecha, intención y el hash del objeto anterior.

| Problema | Cómo se detecta | Resultado |
|---|---|---|
| Falta un objeto en el medio | La secuencia no es continua | No se abre |
| Falta el final | La base tiene como exportado algo que afuera no está, o el último latido es demasiado viejo respecto de la falla | No se abre |
| Contenido alterado | El hash no coincide con el que guarda el siguiente, o con el de la base | No se abre |
| Exportación repetida | Sólo se crea si no existe. Si ya existe, se compara: idéntico es éxito | Sin efecto |
| Mismo número con otro contenido | La comparación difiere: hay dos bases escribiendo | **Conflicto**: se detiene todo |
| Desorden | Se exporta estrictamente en secuencia y se detiene en la primera falla | No puede ocurrir; si aparece, no se abre |
| Objeto de otro entorno | El entorno está en la ruta, en el contenido y en la base | Se rechaza |

**Orden histórico.** El número se asigna al sellar. Dos decisiones sobre un mismo pedido o cuenta se esperan entre sí por los
bloqueos de sus filas, así que conservan el orden real. Entre decisiones que no se tocan, el orden no importa.

**Límite:** la cadena detecta errores y faltantes, **no un falsificador** que tenga la credencial de escritura (D-C7-18).

## 5. Decisiones de resultado incierto

| Tipo | Qué se hace al recuperar | Por qué |
|---|---|---|
| Baja de cuenta | **Bloquea la apertura.** SuperAdmin la completa o la anula, y queda registrado | Completarla sola podría borrar una cuenta cuya baja se había rechazado; ignorarla podría reactivar una eliminada |
| Fase A, B o C | No se aplica; se anula. C7 la vuelve a evaluar con las retenciones ya recuperadas | Los datos se conservan y el acceso está cerrado |
| Retención nueva | **Bloquea la apertura** hasta confirmarla o anularla | La intención no guarda los elementos elegidos; decide una persona |

La base no permite salir del modo de recuperación mientras quede una intención abierta.

## 6. Recuperación

Con el servicio cerrado al público y **sin el programador del mantenimiento**:

1. Detener el servidor anterior y revocar su credencial de escritura.
2. Restaurar en una base nueva y aplicar las migraciones pendientes.
3. Leer y comprobar el registro completo (§4). Si algo no cierra, no se sigue.
4. Pasar la base a `RESTAURACION` e importar las decisiones posteriores al respaldo.
5. **Volver a aplicarlas una por una, en su orden histórico.** Una falla detiene el proceso en ese punto; se corrige y se continúa.
6. Resolver las intenciones inciertas (§5).
7. Cerrar todas las sesiones, revocar claves activas y borrar reservas: esas revocaciones no están en el registro.
8. Sellar y exportar lo nuevo. Comprobar la apertura (§8) y volver a `NORMAL`.

**Corrección a la revisión 2 del diseño.** Decía «primero las retenciones». Es incorrecto:

| Historia real | Con «primero las retenciones» | En orden histórico |
|---|---|---|
| Retención → resuelta → fase B | Igual | Igual |
| Fase B → **retención posterior** | La retención frena a B y **reaparecen datos ya retirados** | B, y después la retención sobre lo que quedaba |
| Retención → baja de cuenta | Igual | La baja respeta la retención, como la primera vez |

Las retenciones vuelven con su identificador y fechas originales. Una de alcance «selección» ya vencida, o cuyos elementos no existen en
el respaldo, vuelve con alcance **«pedido»**: protege de más, nunca de menos.

Cada decisión recuperada termina **aplicada**, **sin efecto** (la cuenta o el pedido no existen en el respaldo) u **omitida** (una
vinculación, que se lista para resolverla con la persona). Repetir la recuperación no cambia nada.

**Límite:** la baja de una cuenta falla si en el respaldo tiene un pedido en curso, aunque después haya terminado. La recuperación se
detiene ahí y una persona debe cerrar ese pedido.

## 7. Respaldos anteriores al registro

El registro empieza con una decisión de inicio, con secuencia 1. Un respaldo que no la contiene **no puede abrirse al público**: nadie
puede saber qué se borró entre el respaldo y el inicio. Sirve sólo para consulta, en un entorno aislado. No hay excepción en el código.

Por eso, el día que se encienda: iniciar el registro, tomar enseguida un respaldo y probar su restauración. Hasta entonces, los
respaldos actuales tienen esa limitación. Cuándo eliminarlos es parte de D-C7-9.

## 8. Apertura al público

Se puede abrir sólo si **todo** esto se cumple: el registro externo se leyó completo; está iniciado y es del mismo entorno; secuencia y
hashes son válidos; la base y el registro terminan en la misma decisión; no hay decisiones sin aplicar o exportar, intenciones
abiertas ni conflictos; el último latido es reciente respecto de la falla, y los accesos anteriores se cerraron.
**Si algo no puede comprobarse, la respuesta es no.** También cuando el almacenamiento no responde.

La base impone una parte por sí misma: no sale de `RESTAURACION` con decisiones sin aplicar ni intenciones abiertas.

**Pendiente de la etapa 2:** que la aplicación consulte esta comprobación al arrancar y responda 503. En la etapa 1 existe la
comprobación, pero **nada la consulta todavía**.

**Límite:** si se restaura un respaldo y no hubo ninguna decisión ni latido desde que se tomó, no hay diferencia que detectar. El latido
periódico acota esa ventana.

## 9. Versiones anteriores del código

- **No pueden omitir el registro:** las decisiones las escriben triggers de la base, no la aplicación.
- **Con `exigirIntencion` encendido**, una versión anterior no puede borrar cuentas ni crear retenciones: la base las rechaza y no cambia
  nada. Es deliberado: la alternativa es una baja que puede perderse.
- Una versión anterior **no exporta**. Lo confirmado se acumula en la base y se exporta al volver a una versión que lo haga.
- Por eso, el piso de rollback **sube** a la primera versión con exportador cuando se encienda `exigirIntencion`. Hasta entonces sigue
  siendo candidato `b98002b0`.

Un administrador con acceso directo a la base puede desactivar triggers. El registro no protege contra eso.

## 10. Diseño sobre Cloudflare R2 (sin crear nada)

| Tema | Diseño |
|---|---|
| Separación | Un bucket y credenciales por entorno. Recomiendo además **cuentas de Cloudflare distintas**, para que un permiso de administrador de TESTING no alcance a Production |
| Acceso | Privado: sin dominio público ni `r2.dev`. Sólo por la API S3, que evita la caché |
| Credencial del servidor | «Object Read & Write» limitada a ese bucket. Lee porque debe comparar. **No existe un permiso de sólo crear** |
| Credencial de recuperación | «Object Read only», guardada por el operador fuera de Railway |
| Administración del bucket | «Admin Read & Write», sólo del operador. Nunca en el servidor |
| Sobrescritura | `If-None-Match: *` en cada escritura, y regla de bloqueo del bucket |
| Eliminación | Regla de bloqueo sobre `registro/`, creada **antes** del primer objeto. Bloquea borrar y sobrescribir, también por reglas de vencimiento |
| Plazo del bloqueo | **Pendiente (D-C7-9).** No menor que la antigüedad del respaldo más viejo que se pueda restaurar |

**Lo que R2 no garantiza, según su documentación** ([bloqueos](https://developers.cloudflare.com/r2/buckets/bucket-locks/),
[credenciales](https://developers.cloudflare.com/r2/api/tokens/), [consistencia](https://developers.cloudflare.com/r2/reference/consistency/),
[escrituras condicionales](https://developers.cloudflare.com/r2/api/s3/conditional-operations/)):
- Un administrador **puede quitar la regla de bloqueo**. No documenta un modo que lo impida.
- No dice si una credencial de objetos puede borrar. Hay que asumir que sí y confiar en el bloqueo.
- Lectura y listado son consistentes de inmediato. Un cambio de permisos puede tardar un minuto.

**Datos personales.** Se exportan identificadores internos, tipo, fechas y, en una retención, motivo (de una lista cerrada), alcance y
vencimiento. Nunca nombres, correos, textos, direcciones, sesiones invitadas ni quién la creó. El identificador de una cuenta eliminada
sigue siendo un dato seudónimo: su conservación necesita aprobación legal (D-C7-9).

## 11. Decisiones pendientes

| ID | Decisión | Recomendación |
|---|---|---|
| D-C7-9 | Plazo del bloqueo, del registro y de los respaldos | Definir primero la antigüedad máxima de un respaldo |
| D-C7-17 | Con el almacenamiento caído, ¿una baja de cuenta espera o se ejecuta igual? | Que espere y responda «intentá más tarde». Cambia lo dicho en la revisión 2, que la ejecutaba |
| D-C7-18 | Firmar cada objeto con una clave propia, además de encadenarlo | Sí, antes de Production, con copia de la clave fuera de Railway |
| D-C7-19 | Frecuencia del latido y atraso máximo aceptado | Diario, junto con el mantenimiento |
| D-C7-20 | ¿Una cuenta de Cloudflare o dos? | Dos |

## 12. Etapa 1: qué existe y qué se probó

| Parte | Dónde |
|---|---|
| Tablas, triggers y reglas | M85, `20261229150000_t7_f19_c7_retencion_y_registro` |
| Formato y cadena; almacenamiento simulado; exportación; recuperación y apertura; verificador | `src/lib/registro-decisiones/` |
| Pruebas (apoyo en `tests/t7-f19-c7-apoyo.ts`) | `formato.test.ts`, `t7-f19-c7-m85.integration.test.ts`, `t7-f19-c7-restauracion.integration.test.ts` |

**Pruebas de recuperación**, con PostgreSQL real. El respaldo se hace copiando la base en el CI, y con `pg_dump` y `pg_restore` en local.

| Prueba | Resultado comprobado |
|---|---|
| S1: respaldo, más de diez decisiones posteriores, pérdida de la base y recuperación | La recuperada queda igual que la perdida: cuentas borradas, fases, pedidos y retenciones con sus fechas. Un corte a mitad se retoma en la misma decisión |
| S1: retención creada después de la fase B | Vuelve después de B, sin que reaparezcan los datos |
| S2: caída antes del commit, y caída después del commit sin exportar | Afuera se ven igual. No se borra nada y no se abre hasta que una persona completa o anula cada una |
| S3: respaldo anterior al registro; base que nunca lo inició | Rechazados, sin cambios en la base |
| S4: falta uno en el medio, el primero, el último o todos; contenido u orden cambiado; objeto ajeno; otro entorno; caído; silencioso | Los doce casos quedan cerrados, cada uno con su motivo |
| S5: base restaurada que sigue escribiendo sin recuperar | Conflicto. No pisa lo exportado |

**Observación importante:** la base restaurada, mirada sola, **pasa todos los verificadores**. Sólo la comparación con el registro externo
muestra que está atrasada.

**Límites de la etapa 1**
- La simulación reproduce las reglas que el diseño usa de R2; **no prueba R2**.
- Nada llama a este módulo: ni las bajas de cuenta anuncian su intención, ni la aplicación responde 503 al arrancar. **H-C7-11 sigue
  abierto** hasta la etapa 2.
- Mientras no se inicie el registro, las decisiones se anotan en la base pero no se numeran ni se exportan.
