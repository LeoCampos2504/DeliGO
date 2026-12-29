# T7-F19-C7 — Registro externo de decisiones: contrato

**Estado: CONTRATO, revisión 1 (2026-12-29), para revisión independiente.** Precisa lo pedido sobre D-C7-16 antes de M85. R2 está
aprobado sólo como **proveedor candidato**: no se creó ningún bucket, credencial ni servicio. La parte de base de datos y un
almacenamiento **simulado** se implementan en la etapa 1 ([diseño de C7](T7_F19_C7_DISENO_TECNICO.md) §10).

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
