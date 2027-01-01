# T7-F19-C7 — Registro externo de decisiones: contrato

**Estado: revisión 10 (2027-01-01). Etapa 1 aprobada (§12 y §13). Etapa 2 implementada en la rama funcional (§16), con las correcciones de sus
dos revisiones aprobadas (§17 y §18) y la reposición de objetos perdidos, aprobada (§19). Ejecutor de las fases A, B y C (§20), aprobado. Tres correcciones suyas (M91), el panel de SuperAdmin y el aviso al vincular (§21), implementados y en revisión. Todo APAGADO y sin desplegar. El almacenamiento es simulado y las claves son de prueba.** Precisa lo pedido sobre D-C7-16. R2 está aprobado sólo como **proveedor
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
| Baja de cuenta, retención nueva o ampliada | Con `exigirIntencion` encendido | Perderlas reviviría una cuenta o destruiría evidencia |
| Vinculación | Con `exigirIntencion` encendido | Perderla devolvería el pedido al comprador invitado |
| Retención resuelta | No | Perderla sólo conserva datos de más |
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

Si la base vuelve **sin restaurar un respaldo**, no hay nada que recuperar: se reanuda la exportación. La anulación espera a la
transacción en curso, porque ambas bloquean la intención.

**Quién puede decir «no se ejecutó».** Una base restaurada no sabe que lo es: puede contener la intención, abierta, y no la baja que se
hizo después. Por eso cada intención guarda qué servidor la escribió: base, tabla y momento de arranque de PostgreSQL. La base compara:

| Servidor actual | Significado | Qué se permite |
|---|---|---|
| El mismo, sin interrupciones | No hubo restauración: si la decisión no está, no se ejecutó | El código puede anularla, y la apertura no se frena |
| Otro, o reiniciado | **Resultado incierto** | No abre. Sólo una persona la anula o la confirma, y queda quién |

**Costo:** un reinicio común de PostgreSQL con una operación a medias también cierra el servicio hasta que alguien decida. Es raro, porque
una intención vive lo que dura la operación, pero la etapa 2 necesita una pantalla y un aviso para resolverlo.

## 4. Exportaciones incompletas, duplicadas o desordenadas

**Formato (v3).** Un objeto por decisión, `registro/v3/<entorno>/decisiones/<secuencia de 12 dígitos>.json`, uno por intención y uno por
latido. Una decisión lleva además la huella del sobre de su intención, y un latido, la de cada intención abierta (§19.1). Cada objeto es un sobre firmado (§15.2). Adentro lleva versión, entorno, secuencia, identificador, tipo, sujeto, datos mínimos, fecha, intención y el hash del objeto anterior.

| Problema | Cómo se detecta | Resultado |
|---|---|---|
| Falta un objeto en el medio | La secuencia no es continua | No se abre |
| Falta el final | La base tiene como exportado algo que afuera no está, o el último latido es demasiado viejo respecto de la falla | No se abre |
| Contenido alterado | El hash no coincide con el que guarda el siguiente, o con el de la base | No se abre |
| Decisión sin su intención, con la de otro sujeto o de otro tipo, o dos decisiones con la misma | Cada decisión se compara con su intención | No se importa ni se abre |
| Intención externa distinta de la que guardó la base | Se comparan byte a byte | No se abre |
| Exportación repetida | Sólo se crea si no existe. Si ya existe, se compara: idéntico es éxito | Sin efecto |
| Mismo número con otro contenido | La comparación difiere: hay dos bases escribiendo | **Conflicto**: se detiene todo |
| Desorden | Se exporta estrictamente en secuencia y se detiene en la primera falla | No puede ocurrir; si aparece, no se abre |
| Objeto de otro entorno | El entorno está en la ruta, en el contenido y en la base | Se rechaza |

**Única ausencia legítima:** una intención anulada que nunca llegó a exportarse. La propia anulación dice `exportada: false`; si dice
que sí, o no lo dice, su falta es un error. Las fases A, B y C sin intención se rechazan siempre.

**Orden histórico.** El número se asigna al sellar. Dos decisiones sobre un mismo pedido o cuenta se esperan entre sí por los
bloqueos de sus filas, así que conservan el orden real. Entre decisiones que no se tocan, el orden no importa.

**Límite:** la cadena detecta errores y faltantes. Contra quien tenga sólo la credencial de escritura protege la firma; contra un servidor
tomado por completo, ninguna de las dos.

## 5. Decisiones de resultado incierto

| Tipo | Qué se hace al recuperar | Por qué |
|---|---|---|
| Baja de cuenta | **Bloquea la apertura.** SuperAdmin la completa o la anula, y queda registrado | Completarla sola podría borrar una cuenta cuya baja se había rechazado; ignorarla podría reactivar una eliminada |
| Fase A, B o C | **Bloquea la apertura.** No se aplica sola; al anularla, C7 la vuelve a evaluar con las retenciones ya recuperadas | Los datos se conservan y el acceso está cerrado |
| Vinculación | **Bloquea la apertura** hasta confirmarla o anularla | Si se había hecho, el pedido ya no era del invitado |
| Retención nueva | **Bloquea la apertura** hasta confirmarla o anularla | La intención no guarda los elementos elegidos; decide una persona |

Nada de esto se resuelve solo: ni la aplicación ni el mantenimiento pueden anular o ejecutar una intención incierta. La base no permite
salir del modo de recuperación mientras quede una abierta.

## 6. Recuperación

Con el servicio cerrado al público y **sin el programador del mantenimiento**:

1. Detener el servidor anterior y revocar su credencial de escritura.
2. Restaurar en una base nueva y aplicar las migraciones pendientes.
3. Leer y comprobar el registro completo (§4). Si algo no cierra, no se sigue.
4. Pasar la base a `RESTAURACION` e importar las decisiones posteriores al respaldo. C7 queda **apagada**: el modo y los plazos que trae
   el respaldo son viejos, y volver a encenderla exige una simulación nueva.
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

| Resultado | Cuándo |
|---|---|
| **Aplicada** | El cambio se repitió |
| **Sin efecto** | La cuenta o el pedido no existen en el respaldo |
| **Omitida** | No cambia datos: inicio, control, latido o anulación |
| **Ya presente** | La base la tenía, sin numerar |
| **Aplicada sin cuenta** | Baja de una cuenta que el respaldo no tiene, pero que había vinculado pedidos que sí tiene |
| **Sin titular** | Vinculación cuya cuenta no estaba en el respaldo. Impide abrir hasta que alguien la revise |

**La base comprueba cada resultado contra lo que quedó.** Si el código dice «sin efecto» y la cuenta existe, o «aplicada» y no hubo cambio,
se detiene. Repetir la recuperación no cambia nada.

**Vinculaciones.** Se repiten enteras: titular, fecha, cierre de accesos y mensajes que se borran con la cuenta. Si la cuenta se creó
después del respaldo, no se la puede reconstruir: el registro no guarda datos personales. El pedido queda **vinculado y sin titular**, el
mismo estado que deja una cuenta borrada. Nunca vuelve a ser invitado, y `M84` impide reasignarlo.

**Bajas.** Que la cuenta no esté en el respaldo **no significa que no quede nada por hacer**: pudo crearse después, vincular pedidos que sí
están y borrarse. Esos pedidos se sanean con los mismos pasos del borrado de cuenta, sin recrearla (§13.1). «Sin efecto» queda sólo para una
cuenta ausente que no había vinculado ningún pedido del respaldo; la base lo comprueba.

**Fase B.** La decisión guarda si se enmascararon los mensajes del negocio (`enmascararNegocio`). Se repite con **esa** política, no con la
del respaldo. La base rechaza enmascarar de menos y también de más.

**Límite:** la baja de una cuenta falla si en el respaldo tiene un pedido en curso, aunque después haya terminado. La recuperación se
detiene ahí y una persona debe cerrar ese pedido.

## 7. Respaldos anteriores al registro

El registro empieza con una decisión de inicio, con secuencia 1. Un respaldo que no la contiene **no puede abrirse al público**: nadie
puede saber qué se borró entre el respaldo y el inicio. Sirve sólo para consulta, en un entorno aislado. No hay excepción en el código.

Por eso, el día que se encienda: iniciar el registro, tomar enseguida un respaldo y probar su restauración. Hasta entonces, los
respaldos actuales tienen esa limitación. Cuándo eliminarlos es parte de D-C7-9.

## 8. Apertura al público

Se puede abrir sólo si **todo** esto se cumple: el registro externo se leyó completo; está iniciado y es del mismo entorno; secuencia y
hashes son válidos y cada decisión coincide con su intención; la base y el registro terminan en la misma decisión; no hay decisiones sin
aplicar o exportar, intenciones de resultado incierto ni conflictos; no hay vinculaciones sin titular por revisar; **la base refleja cada decisión** (una cuenta eliminada
no existe **ni quedan sus datos en los pedidos que había vinculado**, una fase tiene su marca, un vínculo sigue); el último latido es reciente respecto de la falla, y los accesos anteriores se
cerraron.
**Si algo no puede comprobarse, la respuesta es no.** También cuando el almacenamiento no responde.

La base impone una parte por sí misma: no sale de `RESTAURACION` con decisiones sin aplicar o sin su efecto, intenciones abiertas ni
vinculaciones sin revisar.

Quién consulta esta comprobación, cuándo, y qué queda cerrado: §16.1.

**Límite:** si se restaura un respaldo y no hubo ninguna intención, decisión ni latido desde que se tomó, no hay diferencia que detectar.
Tampoco hay ninguna decisión perdida, salvo las que se ejecutan sin intención y no llegaron a exportarse (§2). El latido acota esa ventana.

## 9. Versiones anteriores del código

- **No pueden omitir el registro:** las decisiones las escriben triggers de la base, no la aplicación.
- **Con `exigirIntencion` encendido**, una versión anterior no puede borrar cuentas, vincular pedidos ni crear o ampliar retenciones: la
  base las rechaza y no cambia nada. Es deliberado: la alternativa es una baja que puede perderse.
- Una versión anterior **no exporta**. Lo confirmado se acumula en la base y se exporta al volver a una versión que lo haga.
- Una versión anterior a la etapa 2 **no tiene control de apertura**: abriría una base en recuperación.
- Por eso, **al iniciar el registro el piso de rollback sube** a la primera versión de la etapa 2. Mientras el registro siga sin iniciar, sigue siendo
  candidato `b98002b0`, también con M86 aplicada (§16.6).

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

## 11. Decisiones

| ID | Decisión | Estado |
|---|---|---|
| D-C7-9 | Plazo del bloqueo, del registro y de los respaldos | **Pendiente.** Definir primero la antigüedad máxima de un respaldo |
| D-C7-17 | Sin registro externo garantizado, la baja no se ejecuta | Implementada, apagada (§16) |
| D-C7-18 | Firma digital de decisiones e intenciones, con identificación y rotación de claves | Implementada con claves de prueba (§16) |
| D-C7-19 | Latido cada 5 minutos, alerta a los 15 y exportación sin esperar al latido | Implementada, apagada (§16) |
| D-C7-20 | Dos cuentas de Cloudflare | Aprobada como criterio de diseño (§15.4) |
| D-C7-22 | Reponer un objeto perdido con su sobre original, con autorización de una persona | Implementada con almacenamiento simulado (§19) y aprobada; dos casos más corregidos en §20.1 y §20.2, en revisión |
| D-C7-23 | Qué hacer si se pierden a la vez la base y el registro externo (§19.7) | **Decidida:** el servicio sigue cerrado si no se demuestra una recuperación íntegra. Sin apertura forzada (§20.6) |
| D-C7-21 | Una baja que no pudo registrarse se reintenta sola, con condiciones | Implementada, apagada (§16.3). **Pendiente el plazo máximo**, sin valor hasta la validación legal |

Ninguna autoriza a tocar Cloudflare ni a crear credenciales.

## 12. Etapa 1: qué existe y qué se probó

| Parte | Dónde |
|---|---|
| Tablas, triggers y reglas | M85, `20261229150000_t7_f19_c7_retencion_y_registro` |
| Formato y cadena; almacenamiento simulado; exportación; recuperación y apertura; verificador | `src/lib/registro-decisiones/` |
| Pruebas (apoyo en `tests/t7-f19-c7-apoyo.ts`) | `formato.test.ts`, `t7-f19-c7-m85.integration.test.ts`, `t7-f19-c7-restauracion.integration.test.ts`, `t7-f19-c7-integridad.integration.test.ts` |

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

## 13. Corrección complementaria (revisión de `dd2b8dd7`)

Los cuatro casos se reprodujeron primero con el código de `dd2b8dd7`, sobre PostgreSQL real. Después se corrigieron y quedaron como
pruebas permanentes (I1 a I5).

| Caso | Con `dd2b8dd7` | Ahora |
|---|---|---|
| **I1.** Respaldo con la intención de baja exportada; la baja se ejecuta y la base se pierde | En modo normal **abría**. Se podía anular sin control y, anulada, también abría en modo recuperación, con la cuenta borrada de vuelta | No abre en ningún modo. Ni se anula ni se ejecuta sin una persona |
| **I2.** Intención de otro sujeto o de otro tipo | Abría | Rechazado |
| **I2.** Intención ausente, vista desde un respaldo que no la conocía | Se importaba y abría | Rechazado, sin tocar la base |
| **I2.** Intención usada dos veces, con hashes y secuencia correctos | La comprobación la daba por buena; sólo la frenaba después un índice único de la base | Rechazado antes de importar |
| **I3.** Vinculación posterior al respaldo | «Omitida»: abría, y el pedido volvía a ser invitado y sin titular | Se repite entera. Sin la cuenta, queda sin titular, cerrada al invitado y no abre hasta revisarla |
| **I4.** Se enmascaró el texto del negocio; el respaldo tenía la política contraria | **Reaparecía** el texto del negocio | Se repite la política original |
| **I4.** No se enmascaró; el respaldo decía que sí | **Se borraba de más** | Ídem. Un ejecutor equivocado se rechaza en los dos sentidos |

**Además:**
- La base exige **todos** los campos de la fase B ([diseño](T7_F19_C7_DISENO_TECNICO.md) §5.6), no sólo pedido, chat y adjuntos. Dice qué falta; un tipo de
  aviso que no conoce cuenta como pendiente.
- El resultado de cada decisión reaplicada se contrasta con la base, y se vuelve a comprobar al abrir (I5).
- Restauración física ensayada en local: con una copia del directorio de datos, la base se reconoce como otro servidor y rechaza la anulación.

**M85 se corrigió en su mismo archivo**, porque no se aplicó en ninguna base persistente. La función de M84 que reemplaza suma una segunda
excepción: volver a vincular sin titular, sólo en `RESTAURACION` y con la decisión importada exacta.

**Resultados locales**

| Prueba | Resultado |
|---|---|
| Formato 8, M85 25, recuperación 5, integridad 6 | Todas pasan. Las tres últimas, también con `pg_dump` y `pg_restore` |
| Invitados, cuentas, chat, vinculación, M84 y adjuntos, con el código actual | 390 pasan. Falla E6.5, que ya fallaba en esta PC sin M85 |
| Las mismas suites con el código de `b98002b0` | 373 pasan. Fallan E6.5 y B1, igual que en la revisión anterior |
| Rutas reales con pedidos en A, B y C | Pasan con los dos códigos |

**Límites**
- La base no puede recuperar una cuenta creada después del respaldo, ni avisarle a su titular.
- Al restaurar **en la misma base, en marcha y sólo los datos**, sin recrear las tablas, el servidor parece el mismo. El procedimiento exige una
  base nueva (§6, paso 2).
- De una baja se comprueban la cuenta y los pedidos **que había vinculado**. Los pedidos hechos con la cuenta no constan en el registro: si la
  cuenta está en el respaldo, los limpia el mismo borrado de siempre.
- Una fase B con mensajes del negocio posteriores al respaldo se repite sobre los que el respaldo tiene.

### 13.1 Residuo de H3 (revisión de `eda46b9b`)

**Reproducido con `eda46b9b`.** Una cuenta se crea después del respaldo, vincula un pedido invitado y se elimina. Al recuperar, la baja daba
«sin efecto» porque la cuenta no existía, y se podía abrir. Comparación con la base original:

| Dato | Con `eda46b9b` | Ahora |
|---|---|---|
| Alias, teléfono, dirección, referencia, coordenadas y notas | **Seguían** | Retirados |
| Mensajes que la vinculación asoció a la cuenta | **Legibles** | Enmascarados |
| Adjuntos privados y heredados; trabajos de borrado físico | **Sin borrar y sin encolar** | En eliminación, con su trabajo |
| Avisos al negocio con esos datos | **Seguían** | Texto neutro |
| Contenido con retención vigente | Conservado, pero sin enmascarar | Conservado y enmascarado, como en la original |
| Mensajes y adjuntos de otras sesiones invitadas y del negocio | Sin cambios | Sin cambios |
| Autoría, estado, importes, ítems, stock y caja | Sin cambios | Sin cambios |

**Cómo se resolvió**
- El borrado de cuenta se dividió en pasos: pedidos, mensajes con sus retenciones y archivos, enmascarado y avisos. La recuperación llama a **los
  mismos pasos**. El borrado normal conserva sus consultas, su orden y sus bloqueos.
- El alcance sale de la decisión de vincular, que guarda los identificadores de los mensajes asociados. Lo que no está ahí no se toca.
- Valen las mismas condiciones: si en el respaldo el pedido sigue **en curso**, la recuperación se detiene hasta que una persona lo cierre.
- La base calcula qué falta (`fn_rd_baja_pendiente`: pedido, mensajes, adjuntos o avisos). Con algo pendiente no acepta el resultado, no sale de
  `RESTAURACION` y la apertura informa `EFECTO_AUSENTE`.
- Una baja **incierta** de una cuenta ausente también se puede completar, después de que una persona la confirme.

**Pruebas permanentes.** I6 compara base original y recuperada en cuatro situaciones: sin retención, con una anterior al respaldo, con una sobre un
solo archivo y con una posterior a la baja. También comprueba que no cambie ninguna otra tabla. I7 prueba bajas incompletas, un pedido en
curso, una baja incierta y datos que vuelven después.

**Límite:** los avisos se exigen al recuperar, pero no se vuelven a mirar en cada apertura.

**Resultados locales de esta corrección**

| Prueba | Resultado |
|---|---|
| M85 25, recuperación 5 e integridad 8, con `pg_dump` y `pg_restore` | Todas pasan |
| Invitados, cuentas, chat, vinculación, M84 y adjuntos, con el código actual | 391 pasan, 0 fallan |
| Las mismas con el código de `b98002b0` | 374 pasan. Falla B1, que espera una tabla menos |
| Rutas reales con pedidos en A, B y C, con los dos códigos | Pasan |

**E6.5 quedó explicada.** Fallaba sólo en esta PC porque el PostgreSQL local usa la hora argentina, y el límite de intentos guarda fechas sin zona.
En una corrida también falló E6.2, por lo mismo. Con la base en UTC, como en el CI, esa suite pasa entera: 50/50, y 45/45 con el código del piso.

## 14. Conservación y compactación (diseño, sin implementar)

**Hoy no se borra nada:** ni afuera ni en la base. Compactar será una etapa aparte, con su migración, después de definir D-C7-9.

**Qué se necesita.** Para recuperar un respaldo sólo hacen falta las decisiones **posteriores** a él. Todo respaldo conoce su última
secuencia y su hash. Por eso:

> Se puede retirar hasta la secuencia N sólo si **ningún respaldo restaurable** termina antes de N.

**Cómo, sin romper la cadena:**
1. Listar los respaldos vigentes, de Railway y del operador, con la secuencia en que termina cada uno. Si de alguno no se sabe, no se compacta.
2. Elegir N menor o igual que la más baja de esas secuencias, y que todas las intenciones hasta N estén cerradas.
3. Verificar la cadena completa hasta N.
4. Escribir un **punto de control**: entorno, N, hash de N, cantidad por tipo y hash del punto anterior, firmado (§15.2). Sin identificadores de
   personas. Se crea una sola vez, como cualquier objeto.
5. Desde entonces, la verificación empieza en el punto de control: la decisión N+1 debe traer el hash de N. Lo anterior ya no se lee.
6. Recién cuando vence el bloqueo del almacenamiento, retirar los objetos hasta N. Nunca reescribirlos ni renumerarlos.

| Situación | Resultado |
|---|---|
| Respaldo que termina antes de N | No se puede abrir, igual que uno anterior al registro (§7) |
| Corte entre los pasos 4 y 6 | Sobran objetos viejos. No falta nada |
| Falta el punto de control, o su firma no vale | No se abre |
| Dos puntos de control distintos para el mismo N | Conflicto |

**Relación entre plazos:** bloqueo ≥ antigüedad máxima de un respaldo restaurable + margen para detectar una falla. El plazo legal puede exigir
más, pero **no menos sin eliminar antes esos respaldos**. Los respaldos actuales sin fecha de baja impiden compactar.

**En la base:** `registro_decisiones` guarda los identificadores de cuentas eliminadas mientras exista. Retirarlos hasta N necesita una migración
que reemplace el origen de la cadena por el punto de control, y que el verificador lo acepte. Los sobres guardados (`registro_sobres`, §19.2) siguen la
misma regla y se retiran juntos: no pueden irse antes que el objeto que respaldan. Las copias cifradas viejas contienen lo mismo, así que también tienen que
vencer; su plazo depende de D-C7-9.

## 15. Criterios aprobados para la etapa 2 (implementación: §16)

### 15.1 Baja de cuenta sin registro disponible (D-C7-17)

1. Guardar la intención y exportarla, con pocos reintentos y un tope de segundos. El tiempo se mide; no se ejecuta nada mientras tanto.
2. **Si se confirma:** se ejecuta la baja.
3. **Si no:** no cambia ningún dato y la cuenta sigue activa. La persona ve que la baja **todavía no se hizo**, y qué va a pasar. Nunca un «listo».
4. Si la respuesta fue ambigua, el objeto puede haber quedado afuera. Se reintenta con el **mismo** identificador: crear dos veces lo mismo no
   tiene efecto.
5. La solicitud queda guardada y se reintenta sola (§15.5).
6. **Alerta operativa** en la primera falla y otra si dura 15 minutos, con cantidades y sin identificar cuentas.

Vincular y crear o ampliar una retención tampoco se ejecutan sin registro, pero **no se reintentan solas**: quien lo pidió ve que no se hizo y
decide si lo repite. Comprar, chatear y vender no dependen del registro.

### 15.2 Firma (D-C7-18)

| Tema | Diseño |
|---|---|
| Qué se firma | Los bytes exactos de cada decisión, intención, latido y punto de control, precedidos por el propósito y el entorno, para que una firma no sirva en otro lugar |
| Algoritmo | Ed25519 |
| Dónde va | Junto al contenido, fuera de su hash: `{ cuerpo, firma: { clave, valor } }`. Es otra versión del formato (`v2`) |
| Identificación | `clave` es una huella de la clave pública. Las públicas van en el repositorio, con la secuencia desde la que valen |
| Clave privada | Una por entorno, sólo en el servidor que exporta. Nunca en la base ni en sus respaldos |
| Copia del operador | La clave **pública** y la lista de claves, fuera de Railway y de Cloudflare: alcanzan para verificar y recuperar |
| Rotación normal | Una decisión `rotacion_clave`, firmada por la clave que sale y por la que entra. Desde la siguiente secuencia vale la nueva |
| Clave comprometida | El operador la revoca desde una secuencia. Lo posterior no se acepta sin revisión, aunque la firma sea válida |
| Verificación | Firma ausente, desconocida, revocada o inválida: no se abre |

**Lo que no resuelve:** un servidor tomado por completo puede firmar decisiones falsas. La firma protege contra quien sólo tiene la credencial
del almacenamiento.

### 15.3 Latido y exportación (D-C7-19)

- **La exportación no espera al latido:** se intenta apenas se confirma cada decisión, y un proceso repasa lo que haya quedado.
- **Latido cada 5 minutos, fuera de la cadena.** Serían unos 105.000 por año. Dentro de la cadena habría que leerlos y guardarlos todos. Va en
  `latidos/<fecha y hora>`, con la última secuencia, su hash, las intenciones abiertas y la firma, y puede tener un bloqueo más corto.
- Así cumple una función nueva: si el último latido dice «secuencia 40» y afuera hay 38, **falta el final** y se sabe.
- **Alerta a los 15 minutos** sin latido, o con decisiones sin exportar. La emite algo externo al servidor: un servidor caído no avisa.
- Al recuperar, el silencio máximo aceptado son esos 15 minutos.
- El arranque lee sólo desde la última secuencia que la base conoce: por la cadena, ese hash ya prueba lo anterior. La verificación completa queda
  para el mantenimiento y las recuperaciones.

### 15.4 Dos cuentas de Cloudflare (D-C7-20)

- TESTING y Production en cuentas distintas, con administradores, facturación y credenciales propios. Ninguna credencial sirve en la otra.
- El entorno está además en la ruta, en el contenido y en la firma: un error de configuración se detecta antes de escribir.
- La cuenta de Production sólo la administra el operador, con segundo factor, y no se usa para nada más.
- Orden: primero TESTING, con una recuperación completa ensayada; después, Production.

### 15.5 Reintento automático de la baja (D-C7-21)

**Solicitud.** La persona confirma como hoy, escribiendo ELIMINAR con su sesión abierta. En una misma transacción se guardan la solicitud y su
intención. Guarda: cuenta, fecha, versión del texto que aceptó, identificador de la intención, estado, intentos, próximo intento y último motivo
(de una lista cerrada). Una sola solicitud activa por cuenta: repetir el pedido devuelve la misma.

| Estado | Qué ve la persona | Qué sigue |
|---|---|---|
| **Pendiente** | «Recibimos tu pedido. **Tu cuenta todavía no se eliminó.** Lo vamos a reintentar.» Puede cancelarlo | Reintentos |
| **En espera** | «Tenés un pedido en curso. La eliminamos cuando termine.» | Se revisa al cerrar el pedido |
| **A confirmar** | «Necesitamos que confirmes de nuevo.» | Sólo la persona |
| **En revisión** | «Está demorando más de lo previsto. Lo estamos revisando.» | Alerta y resolución humana. **Nunca se descarta en silencio** |
| **Cancelada** | «Cancelaste la eliminación.» | La intención se anula |
| **Ejecutada** | La sesión se cierra. Aviso por correo, con la dirección leída antes de borrar y sin guardarla | Fin |

**Cada intento**
1. Tomar la solicitud con bloqueo. Dos procesos no trabajan la misma.
2. Exportar la intención, **siempre con el mismo identificador y los mismos bytes**. Si ya estaba afuera, idéntica, vale como éxito.
3. En la transacción del borrado, **volver a comprobar todo**: solicitud activa y no cancelada, cuenta existente, sin pedidos en curso, base en
   modo `NORMAL`, intención exportada y abierta, guardada por este mismo servidor, y plazo sin vencer. Las retenciones las respeta el borrado de siempre.
4. El borrado, el cierre de la intención, la decisión y el estado de la solicitud se confirman juntos o no se confirma ninguno. Repetir un intento
   ya ejecutado no hace nada.

**Reintentos limitados.** Espaciado creciente, provisional: 1, 5, 15 y 60 minutos, y después cada hora. Al llegar al máximo pasa a «en revisión». El
máximo es un parámetro **sin valor** hasta la validación legal.

**Alertas.** En la primera falla, a los 15 minutos y al pasar a revisión. Con cantidades y antigüedad, sin identificar cuentas.

**Después de una restauración o de un reinicio de PostgreSQL**
- Si la intención llegó a exportarse, su resultado es incierto: vale §5 y decide una persona. **El reintento nunca la resuelve.**
- Si nunca se exportó y afuera no existe, no pudo haberse ejecutado. Aun así **no se retoma sola**, porque la persona pudo haberla cancelado después
  del respaldo y esa cancelación no consta afuera. Pasa a «a confirmar»; al confirmar se anula la anterior y nace otra intención.

**Intenciones que nunca salieron (H-C7-18, resuelto).** No impiden abrir si, además, se comprueba en ese momento que afuera no existen: §16.2.

**Alcance:** sólo bajas de cuenta. No incluye vinculaciones, retenciones ni fases de C7.

## 16. Etapa 2: qué existe

Todo depende de la variable `REGISTRO_DECISIONES`, que **no está definida en ningún entorno**. Sin ella, la aplicación funciona como antes, con una
excepción deliberada: una base en `RESTAURACION`, o con el registro ya iniciado, no se abre. Un valor mal escrito cierra; no abre.

### 16.1 Control de apertura

| Dónde | Qué hace |
|---|---|
| Servidor, al arrancar | Comprueba antes de atender el primer pedido. Si no puede verificar, responde **503 a todo**: páginas, API, chat, mantenimiento y SuperAdmin. No dice por qué |
| Servidor, en marcha | Cada 15 s mira si la base cambió de servidor, entró en recuperación o en conflicto. Si cambió, cierra, vuelve a comprobar todo y recién después abre |
| Cerrado | Vuelve a comprobar cada 15 s y abre solo cuando todo se verifica |
| Sin PostgreSQL | Con el registro exigido, cierra: §17.1 |
| Chat en vivo | Pregunta cada 10 s. Si el servidor está cerrado, **desconecta a todos** y no admite a nadie. Sin ninguna respuesta afirmativa en 2 minutos, también |
| Procesos programados | Vencimiento de mesas y de reseñas: comprueban por su cuenta y salen con error. El mantenimiento del chat entra por el servidor |
| Comandos que escriben (stock, importes) | Se niegan; en modo de sólo lectura, siguen |

**Al arrancar** se lee sólo lo posterior a la última decisión que la base exportó. **Una vez por día**, y en toda recuperación, se verifica el
registro completo; si algo no cierra, avisa.

**Que el almacenamiento se caiga después de abrir no cierra el servicio.** Dejan de funcionar sólo las bajas, las vinculaciones y las retenciones.

### 16.2 Intenciones que nunca salieron (H-C7-18)

| Al arrancar, en otro servidor | ¿Abre? |
|---|---|
| `exportadaEn` nulo **y** recién comprobado que afuera no está | Sí. Se anula como «nunca exportada», y su solicitud pasa a «a confirmar» |
| `exportadaEn` nulo, pero está afuera (se perdió la respuesta) | No: resultado incierto |
| Exportada | No: resultado incierto |
| No se puede leer el almacenamiento | No |

Que `exportadaEn` sea nulo **nunca alcanza solo**. Ninguna de las cuatro se ejecuta sin una persona, y la base lo impide aunque el código lo intente.

### 16.3 Baja de cuenta con reintento

Implementa §15.5. Tres precisiones que surgieron al hacerlo:
- **Con un pedido en curso no se anuncia nada afuera.** Una intención exportada que espera horas sería incierta ante cualquier reinicio.
- **Si la persona hace un pedido después de pedir la baja**, justo entre el anuncio y el borrado, se le pide confirmar de nuevo.
- **A los 30 intentos** pasa a revisión humana. Es un tope técnico provisional, no el plazo legal, que sigue sin valor. Si la falla fue otra que el
  almacenamiento, vuelve a pedir confirmación.

Vincular un pedido y crear o renovar una retención también se anuncian. Si no se puede, no cambian nada y **no se reintentan**. Una vinculación
se comprueba entera antes de anunciarla: un pedido ajeno o inexistente no genera ningún anuncio.

### 16.4 Alertas

El servidor avisa en su registro y a SuperAdmin, una vez por hora mientras dure: latido o decisiones con más de 15 minutos de atraso, bajas
demoradas o en revisión, evidencia vencida sin borrar, conflicto, registro inaccesible o alterado. Sólo cantidades. **Un servidor caído no puede
avisar**: para eso está el comando `vigia`, que lee sólo el almacenamiento con las claves públicas. Falta decidir dónde corre.

### 16.5 Recuperación: herramienta del operador

`bun scripts/registro/operador.ts <comando>`. Es la única forma de resolver una recuperación. No hay pantalla ni ruta que lo haga, y el servicio sigue
cerrado mientras se usa. Quien la corre necesita acceso directo a la base. Sin `--ejecutar` sólo muestra qué haría.

| Paso de §6 | Comando |
|---|---|
| Ver el estado y qué falta | `estado`, `verificar`, `pendientes` |
| 3 a 5, 7 y 8: importar, volver a aplicar, cerrar accesos | `recuperar` |
| 6: resolver cada intención incierta | `anular <id> --persona <quién>` o `confirmar <id> --persona <quién>` |
| Vinculación sin titular | `revisar <id> --persona <quién>` |
| Comprobar todo y habilitar la apertura | `terminar` |

En una base restaurada, todos exigen además las condiciones de aislamiento de §17.4.

**Límite de esa etapa, resuelto en §20.5:** C7 no tenía ejecutor de fases en la aplicación. Si el registro traía una fase A, B o C, la recuperación se detenía ahí. Hoy no puede
haber ninguna, porque C7 está apagada.

### 16.6 Migración M86 y piso de rollback

`20261230120000_t7_f19_c7_apertura_y_bajas`, aparte de M85, que quedó como se aprobó. Agrega la tabla de solicitudes, una columna sin valor
(`plazoMaximoBajaHoras`) y tres triggers. Reemplaza cuatro funciones de M85, cada una con un cambio puntual. No modifica filas.

| Suites sobre M85 + M86, en local | Resultado |
|---|---|
| Código actual: C1 a C7, M84, M85, cuentas, adjuntos, chat y recuperación (con `pg_dump`) | 480 pasan, 0 fallan |
| Código de `b98002b0` | 374 pasan. Falla B1, que espera una tabla menos |
| Rutas reales con pedidos en A, B y C, con los dos códigos | Pasan |

**Conclusión:** con el registro sin iniciar, `b98002b0` sigue siendo un piso válido. Al iniciarlo, el piso pasa a ser la primera versión de esta etapa (§9).

### 16.7 Retenciones terminadas

**Corregido:** la comprobación de apertura daba por protegido cualquier contenido de un pedido que hubiera tenido **alguna** retención, para siempre.
Ahora sólo cuenta la que cubría ese mensaje cuando se decidió la baja. Terminada su gracia hay 48 horas de margen; después se avisa, y el propio
servidor la borra si el registro está activo. Una retención vieja, o sobre otro mensaje, no disculpa nada. El mantenimiento de siempre ya
borraba bien; se comprobó día por día.

**No cierra el servicio:** ese contenido ya estaba enmascarado y no se ve en ninguna pantalla.

### 16.8 Zona horaria (H-C6-16)

| Zona de la base | Registro, solicitudes, candados y alertas | Límite de intentos de contraseña por cuenta |
|---|---|---|
| UTC | Correcto | Bloquea |
| America/Argentina/Buenos_Aires | Correcto | No bloqueaba; **corregido** (§17.6) |

El límite por dirección IP no depende de la base. Era el único código de la aplicación que comparaba así.
Consulta de sólo lectura para TESTING y Production: `scripts/qa/consulta-zona-horaria.sql`, sin ejecutar.

### 16.9 Pruebas

CI 52625367527 SUCCESS 213/213 sobre `922f3959`.

| Prueba | Qué cubre |
|---|---|
| `t7-f19-c7-apertura` (11) | §16.1, §16.2, rotación de claves y operador de punta a punta |
| `t7-f19-c7-bajas` (11) | Duplicadas, dos trabajadores, cancelación contra borrado, pedidos en curso, cortes en cada paso, límites, rutas |
| `t7-f19-c7-tiempo` (4) | §16.7 y §16.8 |
| `formato` (12), pantalla (3), proxy y chat | Firma, turnos y revocación de claves; lo que ve la persona; nada pasa con el servicio cerrado |
| **Ensayo local con el servidor compilado** (21 comprobaciones) | Procesos separados, muerte del servidor con una baja pendiente, **reinicio real de PostgreSQL**, restauración con `pg_dump` y recuperación con el operador |

**Límites de la etapa 2**
- **No prueba R2.** La firma, los latidos y la lectura se ensayaron contra una carpeta local.
- Si la base cambia debajo de un servidor en marcha, puede atender hasta 15 segundos antes de notarlo. El procedimiento exige detenerlo antes (§6).
- Los pedidos que ya estaban en curso cuando se cierra terminan de responder.
- Cerrado, responde 503 también en la portada. Cómo convive eso con la verificación de salud de Railway: §17.5.
- El ensayo con el servidor compilado es sólo local, con otra herramienta de compilación que la del CI, porque la carpeta de módulos de esta copia es un
  enlace. El CI compila con la de siempre.
- El ejecutor de fases de C7, que esta etapa no incluía, está en §20.

## 17. Corrección complementaria de la etapa 2 (revisión de `922f3959`)

Todo se reprodujo primero con el código de `922f3959`. Todo quedó como prueba permanente.

| Caso | Con `922f3959` | Ahora |
|---|---|---|
| Servidor abierto con la variable apagada; el registro se inicia después en la misma base | **Seguía abierto** | Cierra en la siguiente vigilancia |
| PostgreSQL deja de responder con el registro exigido | **Seguía autorizado sin límite** | Cierra |
| Inicio cortado: sin exportar, o sin exigir anuncios | **Abría** | No abre, y se reanuda |
| Latido de una clave que no regía, fuera de su ranura, o que retrocede | **Abría** | No abre |
| Registro alterado, detectado por la relectura diaria | **La baja pendiente se ejecutaba igual, en la misma vuelta** | Se suspende antes |

### 17.1 Vigilancia

| Situación, con el registro exigido | Qué pasa |
|---|---|
| Falla un instante | Nada: se prueba dos veces |
| La base no responde o tarda más de 3 s, dos veces | Cierra (`BASE_INACCESIBLE`) y vuelve a probar cada 3 s |
| Vuelve la misma, sin haberse reiniciado | Abre, aunque el almacenamiento esté caído: nada pudo cambiar |
| Vuelve otra, o la misma reiniciada | Verificación entera. Sin almacenamiento, no abre |
| Sólo cae el almacenamiento | Sigue abierto |
| La propia vigilancia se traba | La autorización **vence sola a los 60 s** |

**Cuánto tarda:** hasta 15 s entre una vigilancia y otra, más lo que tarde en convencerse de que la base no responde. En el ensayo, sin PostgreSQL cerró a
los 17 s, y un registro iniciado por otro lado se notó a los 15 s.

La vigilancia y el trabajo del registro son dos ciclos separados: una exportación lenta no demora la vigilancia. Con el registro apagado, una base
caída no cambia nada, como hasta ahora.

**Inicio.** El comando se puede cortar en cualquier punto y repetir. Antes de tocar la base comprueba que pueda firmar, que pueda leer afuera y que
**no haya ya un registro**: si lo hay, esa base es un respaldo anterior a él. No está completo hasta que la primera decisión está afuera **y** la base
exige anunciar.

### 17.2 Latidos

Cada uno debe cumplir las cinco condiciones:
1. lo firma la clave que rige en la secuencia siguiente a la que informa, según las rotaciones de la base y de la cadena externa;
2. su hora de emisión corresponde a su ranura. La hora es la de la base, para que dos procesos con relojes distintos no parezcan un retroceso;
3. la secuencia y la cantidad de intenciones nunca bajan;
4. su hash coincide con el de esa decisión;
5. todo lo que vio sigue afuera.

Para lo último, el latido informa ahora cuántas intenciones había y **cuáles seguían abiertas**. Son las peligrosas: ninguna decisión las nombra, y si se
pierde el objeto nadie más sabe que existieron. Al arrancar se miran los últimos 24 latidos; en la lectura completa, dos días.

### 17.3 Falta de conexión contra alteración

| Resultado | Cuándo | Consecuencia |
|---|---|---|
| **Sin comprobar** | No se pudo leer, o esta versión no conoce la clave que firmó | No se ejecuta nada irreversible. Se vuelve a probar |
| **Alterado** | Se leyó y no cuenta la misma historia, **en dos lecturas separadas por 2 s**. La segunda es completa | Bloqueo guardado en la base |

**Faltan decisiones o intenciones que un latido vio:** es una alteración, no un atraso. No se importa, no se abre y se bloquea.

**Mientras dura el bloqueo:**
- No se ejecutan bajas ni vinculaciones, y no se anuncia, exporta ni late nada. Tampoco se pueden crear retenciones, porque habría que anunciarlas.
- La base lo impone sola (M87): rechaza la decisión aunque la pida un SQL directo.
- Las solicitudes de baja esperan sin gastar intentos.
- Como no late, también lo nota `vigia`, desde afuera.
- **El servicio que ya estaba abierto sigue**, porque la base está sana. Al reiniciar, no abre.
- Que el objeto reaparezca no alcanza. Lo levanta una persona, con `levantar-bloqueo`, y sólo si la lectura completa cierra. Queda como decisión en la
  cadena, sin el nombre de quien la tomó.

**Cuándo se mira.** Antes de cada baja, en cada ranura de 5 minutos y, completo, una vez por día. Siempre **antes** de escribir.

**Límite:** la comprobación previa a una baja lee sólo lo reciente. Una alteración en el medio de la cadena se descubre en la relectura diaria.
**Si un objeto se perdió para siempre (D-C7-22),** se repone el original desde la copia guardada: §19 y [T7_F19_C7_REPOSICION_OBJETOS.md](T7_F19_C7_REPOSICION_OBJETOS.md).

### 17.4 Aislamiento para recuperar

Que un servidor cierre solo a los pocos segundos no alcanza. Con una base restaurada, cada comando que escribe comprueba **antes y después de cada
tramo**, y si falta algo no escribe:

| Condición | Cómo la comprueba |
|---|---|
| Nadie más conectado a esa base | Cuenta las conexiones ajenas: servidor nuevo, procesos programados o consolas |
| El servidor anterior no siguió después de la falla | No hay latidos posteriores al momento declarado |
| El servidor anterior está detenido | Su último latido tiene más de 6 minutos: pasó una ranura entera sin señales |
| Su credencial de escritura se revocó | **No se puede comprobar.** Lo declara quien opera, con `--servidor-anterior-detenido` |
| Un solo operador | Candado de la base |

El servidor nuevo se arranca **después** de `terminar`, no antes. Para resolver una intención tras un simple reinicio de PostgreSQL hay que declarar
`--sin-restauracion`: la herramienta no puede distinguir una cosa de la otra.

### 17.5 Railway: vivo no es lo mismo que habilitado (H-C7-20, diseño; implementación: §18.4)

**Qué dice su documentación** ([verificación de salud](https://docs.railway.com/deployments/healthchecks)):
- Sin una ruta configurada, una versión se considera sana apenas arranca.
- Con una ruta, espera una respuesta 2xx hasta 300 s. Si no llega, la publicación falla y **sigue la versión anterior**.
- Después de publicar **sigue verificando**: una réplica que falla repetidamente queda marcada como «Unresponsive».

No miré qué tiene configurado hoy el proyecto.

**Riesgo.** Si la ruta fuera la portada, un servicio cerrado a propósito parecería roto. Railway dejaría atendiendo la versión anterior, que podría abrir
justo la base que no se pudo verificar.

| Señal | Ruta | Cerrado al público | Quién la usa |
|---|---|---|---|
| **Vivo**: el proceso responde | `/api/internal/vivo` | 200 | Railway, y nadie más |
| **Habilitado**: puede atender | `/api/internal/apertura` (existe) | 503 | Chat y monitoreo |

**Reglas para implementarla:**
1. Sería la **única** excepción del cierre: ruta exacta, sólo GET, sin consultar la base y con una respuesta fija que no dice si está abierto.
2. Un proceso cerrado no termina ni se reinicia: queda vivo, verificando.
3. La portada cerrada sigue respondiendo 503. Nunca 200.
4. Una versión nueva cerrada **debe reemplazar** a la anterior: es el resultado seguro.
5. Orden: implementar la ruta, desplegar, recién entonces configurarla en Railway, y ensayar en TESTING una publicación con el servicio cerrado.

### 17.6 Límite de intentos de contraseña (H-C6-16)

Corregido en `50ce21d7`, aparte. La consulta convierte todas las fechas a UTC. Probado en UTC, America/Argentina/Buenos_Aires y Asia/Tokyo, y las suites
de autenticación completas en las dos primeras: 114 de 114 en cada una. En una base que ya estuviera en UTC no cambia nada.

### 17.7 Migración M87, pruebas y piso

`20261231120000_t7_f19_c7_integridad_registro`: tres columnas nulas en `registro_control` y tres funciones reemplazadas. M85 y M86 no cambiaron.

| Prueba | Resultado local |
|---|---|
| Apertura (18), bajas (11), tiempo (4), M85 (25), recuperación (5), integridad (8), formato (12) | Todas pasan |
| Todas las suites de C1 a C7, M84, cuentas, adjuntos, autenticación y recuperación, con `pg_dump` | 541 pasan, 0 fallan |
| Código de `b98002b0` sobre M85, M86 y M87 | 374 pasan. Falla B1, que espera una tabla menos |
| Servidor compilado, con PostgreSQL detenido y reiniciado, aislamiento y alteración | 35 comprobaciones, todas pasan |

El piso no cambia: `b98002b0` mientras el registro no se inicie; después, la primera versión con esta corrección.

## 18. Correcciones de la segunda revisión de la etapa 2 (sobre `b64a6e20`)

Reproducido primero, con el código de `b64a6e20`:

| Caso | Con `b64a6e20` | Ahora |
|---|---|---|
| Base restaurada y atrasada | Figuraba **íntegra** y **ejecutaba la baja** | No la ejecuta |
| Una cuenta eliminada que reapareció | Figuraba **íntegra**, ejecutaba otras bajas y **dejaba levantar el bloqueo** | Nada de eso |
| Baja en curso cuando se confirma el bloqueo | **Se confirmaba después del bloqueo** | El bloqueo espera a que termine |
| Último latido ilegible, o de una clave desconocida | Contaba como **aislada** | `LATIDO_NO_VERIFICABLE` |
| Ningún latido, con el registro iniciado | Contaba como **aislada** | `SIN_LATIDOS` |

### 18.1 Qué permite una operación irreversible

El error era preguntar sólo si el registro **externo** estaba alterado. Una base vieja frente a un registro sano pasaba por íntegra. Ahora cada motivo de
cierre tiene una clase, y agregar uno sin clasificarlo no compila.

| Estado | Cuándo | ¿Bajas y vinculaciones? | ¿Se puede levantar un bloqueo? | ¿Servicio ya abierto? |
|---|---|---|---|---|
| **Íntegro** | No hay **ningún** motivo de cierre | Sí | Sí | Sigue |
| **En recuperación** | Registro sano, base en `RESTAURACION` con pasos por hacer | No | Sí. No abre el servicio | Ya está cerrado |
| **Sin comprobar** | No se pudo leer, o falta configuración | No. Se reintenta | No | Sigue |
| **Incompatible** | Registro sano, pero esta base no lo refleja: atrasada, un efecto que falta, un conflicto, una intención incierta | No | **No** | **Cierra** |
| **Alterado** | Dos lecturas no cuentan la misma historia | No. Queda bloqueado | No | Sigue (§17.3) |

- Los pasos normales de una recuperación —decisiones por reaplicar o exportar, intenciones por resolver, vinculaciones por revisar— sólo son normales con la
  base en `RESTAURACION`. En una base en uso cuentan como incompatibles.
- **Incompatible cierra, y alterado no.** En el primer caso la base puede mostrar datos que ya se habían eliminado; en el segundo, la base está sana. Se
  detecta al pedir una baja, o a más tardar en la ranura siguiente de 5 minutos, que es cuando cierra.
- **La vinculación ahora se comprueba igual que la baja.** Antes sólo exigía poder anunciarse.
- Un bloqueo que venía en el respaldo no se levanta solo al importar. Lo levanta una persona, después de `recuperar`.

### 18.2 Bloqueo contra operaciones en curso (M88)

`20270101120000_t7_f19_c7_orden_del_bloqueo`: una función nueva y dos de M87 reemplazadas. M85, M86 y M87 no cambiaron. No modifica filas ni columnas.

M87 miraba si había un bloqueo, pero nada impedía que se confirmara un instante después. Ahora hay un candado (`7185, 3`) que las operaciones
irreversibles comparten hasta confirmar, y que quien bloquea pide en exclusiva:

| Qué empezó primero | Resultado, con PostgreSQL real |
|---|---|
| La operación | El bloqueo espera. La operación se confirma, y **recién después** el bloqueo |
| El bloqueo | La operación espera y se rechaza entera. Si el bloqueo se revierte, sigue |

Vale igual para una alteración y para un conflicto.

- **Orden global:** no cambia. El candado se suma después de las filas del pedido y de la cuenta. Quien bloquea sólo tiene la fila de control, que ninguna
  operación irreversible espera; por eso no puede formar parte de un ciclo.
- **Interbloqueos:** 24 cuentas que se borran y reciben un pedido a la vez, cruzadas con seis bloqueos y levantamientos. Ninguno, según el contador de
  PostgreSQL. Y ninguna decisión irreversible quedó entre un bloqueo y su levantamiento.
- **Sin M88, cinco de las seis pruebas fallan.** La sexta cubre la respuesta de la aplicación.
- La base exige `READ COMMITTED` para estas operaciones, que es lo que ya usaban: con una lectura fija no podría ver un bloqueo nuevo.
- **Costo:** confirmar un bloqueo espera a la operación irreversible más lenta. Las de la aplicación tienen un tope de 20 segundos.

### 18.3 Qué prueba el aislamiento

La regla era «no veo actividad, entonces no hay». Ahora hace falta una **prueba positiva**: un latido auténtico, anterior a la falla, de más de 6 minutos, y nada
después.

- Auténtico es que se lea, que lo firme la clave que regía y que su hash sea el de la cadena, releída entera. Lo demás es `LATIDO_NO_VERIFICABLE`.
- **Cualquier** objeto en la carpeta de latidos posterior a la falla frena, aunque tenga fecha futura. No hace falta poder leerlo.
- Sin ningún latido hay que averiguar por qué. No hay opción para saltearlo.

**Límite.** Se buscan latidos en los dos días anteriores a la falla. Si el servidor estuvo más tiempo sin latir, la recuperación se detiene ahí. Es deliberado:
con ese silencio tampoco se podría saber qué se perdió (`REGISTRO_SILENCIOSO`).

### 18.4 «Vivo» (H-C7-20)

`GET /api/internal/vivo` responde **200** y `{"vivo":true}`, siempre igual: abierto, cerrado, sin PostgreSQL, sin almacenamiento o bloqueado.

- **La contesta el propio proxy.** No existe una ruta detrás, así que la excepción no deja pasar nada. No toca la base ni el almacenamiento.
- Los mismos bytes y encabezados en todos los casos: no se puede deducir si el servicio está abierto.
- Ruta exacta y sólo GET. Otros métodos, subrutas, mayúsculas, codificaciones y extensiones siguen dando 503 con el servicio cerrado. Next une las barras repetidas
  antes del proxy: `//api/internal/vivo` responde lo mismo que `vivo`, y `//api/negocios` sigue cerrada.
- El chat no la mira: sigue dependiendo de `/api/internal/apertura`, que no cambió.
- **Arranque:** con el registro exigido, el servidor ya no espera a la primera verificación para responder. Nace cerrado y contesta «vivo» mientras verifica. Sin
  esto, un almacenamiento lento habría parecido un proceso muerto. Con PostgreSQL detenido, contestó a los 3 segundos de arrancar.
- **Qué no dice:** que se pueda usar DeliGO. Un monitoreo de disponibilidad tiene que mirar `apertura`.

**Procedimiento futuro en Railway (sin ejecutar; requiere autorización)**

1. Desplegar en TESTING la versión que ya la incluye, **sin** configurar nada. Comprobar 200 en `vivo` y que la portada responda como siempre.
2. Anotar la configuración actual del servicio principal: ruta de verificación, tiempo de espera y política de reinicio.
3. El operador configura `/api/internal/vivo` como ruta de verificación del **servicio principal** de TESTING. El del chat no cambia. Nunca usar la portada ni
   `apertura`.
4. Certificar en TESTING:

| Ensayo | Resultado esperado |
|---|---|
| Publicación normal | Sana, y reemplaza a la anterior |
| Publicación con el servicio cerrado | Sana, **reemplaza a la anterior**, y el público ve 503 |
| Servicio cerrado durante 30 minutos | Railway no lo reinicia ni lo marca «Unresponsive» |
| Versión que no arranca | Falla la publicación y sigue la anterior |
| Monitoreo sobre `apertura` | Avisa en los dos primeros casos en que el público no puede entrar |

5. Para volver atrás, quitar la ruta de verificación. No depende de ninguna migración.
6. Production, con otra autorización y después de TESTING.

**Ojo con el rollback:** una versión anterior a ésta no conoce `vivo`. Con la ruta configurada, abierta respondería 404 y no quedaría sana. Antes de volver a una de
ésas hay que quitar la configuración.

### 18.5 Pruebas y piso

| Prueba | Resultado local |
|---|---|
| `t7-f19-c7-bloqueo` (11, nueva): clases, base atrasada, efecto ausente, ambos órdenes, interbloqueos y aislamiento | Todas pasan |
| Todas las suites de C1 a C7, M84, cuentas, adjuntos, autenticación y recuperación, con `pg_dump` | 552 pasan, 0 fallan |
| Código de `b98002b0` sobre M85 a M88 | 374 pasan. Falla B1, que espera una tabla menos |
| Servidor compilado, con PostgreSQL detenido, restauración, alteración y «vivo» | 40 comprobaciones, todas pasan |

El piso no cambia: `b98002b0` mientras el registro no se inicie; después, la primera versión con esta corrección.

**Sobre el ensayo.** La primera corrida dio dos errores que no eran del código: el PostgreSQL local tenía `synchronous_commit` apagado, y al detenerlo de golpe perdió una
solicitud ya confirmada. Se repitió entero con esa opción activa. **Es también un requisito para TESTING y Production** (es el valor normal de PostgreSQL): sin ella, un
corte puede perder decisiones que ya se dieron por hechas. No se consultó cómo está en ninguno de los dos.

**Sólo local:** el piso, `pg_dump` y `pg_restore`, y el ensayo con el servidor compilado.
**No probado:** Railway y R2. La reposición de objetos llegó después: §19.

## 19. Sobres originales, copia y reposición (D-C7-22, revisión de `fdeba88b`)

La revisión aprobó M88, las clases de integridad, el aislamiento y «vivo», y autorizó implementar la
[reposición de objetos perdidos](T7_F19_C7_REPOSICION_OBJETOS.md) con condiciones. Esta sección dice qué existe; aquel documento, el procedimiento.

### 19.1 Nombrar una intención no prueba qué decía

**Reproducido con `fdeba88b`.** Una intención abierta, cambiada afuera por otra con el mismo identificador, otra cuenta y una firma válida, no se notaba: el
latido sólo nombraba el identificador, y servía igual de ancla para la original y para la cambiada.

| Quién menciona | Antes | Ahora (v3) |
|---|---|---|
| Decisión que cierra una intención | Identificador, y se comparaban tipo y persona | Además, `intencionSobre`: el SHA-256 del sobre exacto, con su firma |
| Latido, por cada intención abierta | Identificador | Identificador y SHA-256 del sobre |
| Decisión siguiente | Hash del **contenido** de la anterior | Igual |

**Por qué una decisión no necesita la huella de su sobre.** Su contenido ya está fijado por la cadena; la clave que le toca, por su posición; y Ed25519 da siempre
la misma firma para el mismo contenido y la misma clave. No hay dos sobres válidos posibles. Además se sella antes de firmar, así que la huella todavía no existe.

Si la intención nunca salió, `intencionSobre` es nulo y la anulación lo dice. El formato pasa a v3 sin conversión: no hay registros iniciados.

### 19.2 Los sobres se guardan antes de salir (M89)

`20270102120000_t7_f19_c7_sobres_y_reposicion`. Agrega cuatro tablas vacías y no modifica filas. **Se niega a aplicarse si el registro ya se inició.**

1. Se arma y se firma el sobre, una sola vez.
2. Se guarda en `registro_sobres`, con sus bytes exactos, y se confirma.
3. Se sube **ese** contenido. Cualquier reintento vuelve a leerlo: no se firma de nuevo.
4. Recién entonces se marca como exportado. La base rechaza la marca si no tiene el sobre (`DELIGO_RD_SIN_SOBRE`).

La base comprueba que la ruta, el contenido y el hash correspondan a una decisión sellada o a una intención abierta propias. No admite cambios, borrados ni
vaciado. La firma la verifica la aplicación: PostgreSQL no puede. Los latidos no se guardan.

**Rotación y revocación.** Un sobre firmado antes de una rotación sigue valiendo si le tocaba esa clave. Si al subirlo su clave está revocada o fuera de turno, no
sale (`REGISTRO_SOBRE_FUERA_DE_TURNO`) y nadie lo vuelve a firmar.

### 19.3 Reponer

Comando `reponer`. No firma, no sobrescribe y no tiene opción para forzar. Resumen; el detalle está en
[su documento](T7_F19_C7_REPOSICION_OBJETOS.md):

| Paso | Qué hace |
|---|---|
| Simulacro | No escribe nada. Lista qué falta, de dónde sale cada original y qué lo confirma, verifica el registro entero como quedaría y da la huella del plan |
| Primera ejecución | Exige la misma huella, persona, causa, aislamiento y que no esté la clave privada. Vuelve a comprobar la ausencia y **sólo autoriza** |
| Segunda, 10 minutos después | Comprueba todo otra vez y crea cada objeto sólo si no existe. La espera la impone también la base |
| Levantar el bloqueo | Aparte, con el comando que ya existía. Relee todo |

### 19.4 Que un corte no pierda la evidencia

| Momento | Qué consta, y dónde |
|---|---|
| Al autorizar | En la base: persona, causa, huella, objetos. No se puede cambiar ni borrar |
| Antes del primer objeto | Afuera: un **acta** con lo mismo, sin la persona |
| Antes de cada objeto | En la base: que se va a intentar |
| Después de cada uno | En la base: el resultado, leído de vuelta |
| Al levantar el bloqueo | En la cadena: una decisión `objeto_repuesto` por objeto, **en la misma transacción** |

- **Corte en cualquier punto:** se repite el mismo comando. Lo ya escrito se reconoce y no se duplica.
- **Levantar a medias no se puede:** la base lo rechaza mientras haya una reposición con algo intentado y sin verificar (`DELIGO_RD_REPOSICION_INCOMPLETA`).
- **Si después se pierde la base:** al recuperar, el acta vuelve a entrar y se asienta en la cadena al terminar, marcada como tomada de un acta.
- **El acta no está firmada,** porque reponer exige que la clave privada no esté. Dice qué se intentó; no prueba nada ni habilita nada. Una mal formada se cuenta y no frena.
- **Queda sin exportar** hasta que arranca el servidor, que tiene la clave. Mientras tanto consta en la base y en el acta.

### 19.5 Copia externa cifrada

Comando `copiar`, **una por día y otra antes de cada migración**. Lleva todos los sobres, los de afuera y los de la base, y las actas. No pisa un archivo anterior.

- **Cifrado** con una clave pública (X25519, HKDF y AES-256-GCM). Quien hace la copia no puede leerla. La privada la guarda el operador, aparte, y sólo hace falta para reponer.
- **No contiene claves privadas** ni nombres, correos o textos. Sí dice qué identificadores se dieron de baja: por eso va cifrada.
- **No hace falta confiar en ella:** alterada, la firma no cierra.
- Con el almacenamiento caído o alterado **se hace igual**, con lo que tiene la base, y termina en error para que se mire.
- Alerta `COPIA_ATRASADA` a las 26 horas de la última.

**Falta decidir** dónde corre y dónde se guarda. No se contrató ni configuró nada. La base no puede obligar a copiar antes de migrar: es un paso del procedimiento.

### 19.6 Preflight obligatorio antes de iniciar (H-C7-29)

En **cualquier** entorno, y en este orden:

1. `bun scripts/registro/operador.ts preflight`. Funciona con el registro apagado. Tiene que decir `apta: true`. También se puede consultar antes con
   `scripts/qa/consulta-durabilidad.sql`, de sólo lectura.
2. Todas las migraciones aplicadas y su verificador en verde.
3. Copia de respaldo de la base, y clave pública de la copia cifrada disponible.
4. `iniciar`. **Vuelve a comprobar el punto 1 y se niega** (`REGISTRO_BASE_SIN_DURABILIDAD`), también al reanudar un inicio interrumpido.
5. Primera copia cifrada.

| Se exige | Por qué |
|---|---|
| `fsync` activo | Sin él, un corte puede dañar la base entera |
| `synchronous_commit` distinto de `off`, también para otros usuarios de esa base | Con `off`, un corte pierde lo recién confirmado, sin aviso |
| `full_page_writes` activo | Sin él, una página escrita a medias no se puede recuperar |
| Ninguna tabla `UNLOGGED` | Se vacían después de un corte |

Si cambia más tarde, el servidor avisa (`BASE_SIN_DURABILIDAD`) y no cierra. **No se consultó TESTING ni Production.**

### 19.7 Si se pierde todo a la vez

| Qué se perdió | Qué queda | Resultado |
|---|---|---|
| Un objeto | Base y copia | Se repone desde la base |
| La base | Registro externo | Recuperación normal (§6) |
| La base y algunos objetos | Copia cifrada y el resto del registro | Primero se repone desde la copia, después se recupera |
| La base y objetos **posteriores a la última copia** | Lo que un objeto que sigue afuera delate | Si algo los nombra, se sabe que faltan y **no abre**. Si nada los nombra, no hay forma de saberlo |
| **Todo el almacenamiento externo**, con la base sana | Base y copia | Las bajas se suspenden y no vuelve a abrir tras un reinicio: sin nada afuera no hay ancla, y `reponer` se niega |
| **La base, el almacenamiento y lo posterior a la última copia** | Un respaldo de la base y la última copia | **No abre, y ninguna herramienta lo resuelve** |

En el último caso, la copia permite **leer** qué se decidió hasta ese momento. Lo posterior no está en ningún lado:

- hasta un día de bajas, o más si la copia venía atrasada, cuyos datos el respaldo trae de vuelta;
- las vinculaciones y retenciones de ese lapso, que dejan de constar.

**Volver a abrir así sería asumir que no hubo ninguna.** El sistema no lo asume por nadie. Hace falta una decisión aparte, **D-C7-23** (decidida después: sigue cerrado, §20.6): si se cierra ese registro y se
empieza otro, cómo se vuelve a aplicar lo que dice la copia, y qué se hace con el lapso que no consta. Tiene una parte legal. Para achicar el riesgo sirven copias más
seguidas, un segundo almacenamiento (descartado por ahora) o que cada baja deje constancia en un tercer lugar.

**Otro límite:** el último objeto, perdido antes de que un latido lo viera, no tiene ancla y queda bloqueado, aunque la base lo tenga.

### 19.8 Una vigilancia en curso no vuelve a abrir

**Reproducido con `fdeba88b`.** Una comprobación de apertura que ya había leído la base terminaba después de que otra parte del servidor invalidara la apertura, y la
volvía a habilitar. Pasaba en los dos caminos: el rápido y el completo.

Ahora cada invalidación cuenta. Una comprobación recuerda en qué número empezó; si cambió antes de terminar, no abre ni toca los motivos, y la siguiente empieza de
cero. Se probó demorando **cada una** de las consultas que hacen los dos caminos. Vale dentro de un proceso, que es donde vive esa habilitación.

### 19.9 Pruebas y piso

| Prueba | Resultado |
|---|---|
| `t7-f19-c7-reposicion` (14, nueva): sobres, qué se acepta y qué no, cortes en cada escritura, pérdida de la base, herramienta | Todas pasan |
| `t7-f19-c7-apertura`: A8 (invalidar durante una vigilancia) y A9 (preflight), nuevas | Todas pasan |
| Todas las suites de C1 a C7, M84, cuentas, adjuntos, autenticación y recuperación, con `pg_dump` y `pg_restore` reales, en local | 543 pasan, 0 fallan (seis repetidas con menos carga) |
| Código de `b98002b0` sobre M85 a M89, en local | 374 pasan. Falla B1, que espera una tabla menos |
| Servidor compilado, con PostgreSQL detenido, restauración, pérdida y reposición de un objeto, en local | 51 comprobaciones, todas pasan |
| CI sobre el código | 53016688995 SUCCESS 217/217 (`a454bb55`) |

El piso no cambia: `b98002b0` mientras el registro no se inicie; después, la primera versión con M89.

**Corridas repetidas en local.** Con todas las suites a la vez y el disco ocupado, seis pruebas superaron su límite de tiempo o el de una transacción: cinco de C7, por
`pg_restore`, y una de F19-A (P2028), ajena a este cambio. Se repitieron con menos carga y pasaron. En el CI pasaron en la primera corrida.

**Simplificaciones.** La espera de diez minutos se adelanta cambiando la fecha en la base de prueba; aparte se comprueba que sin eso no deja seguir. El rechazo con
`fsync` o `full_page_writes` apagados se comprobó a mano, en local, porque exige reconfigurar el servidor entero; el de `synchronous_commit` y las tablas sin WAL está en A9.
**No probado:** Railway y R2.

## 20. Conciliación de reposiciones y ejecutor de las fases (etapa 2C, revisión de `395d74ed`)

La revisión aprobó M89, el formato v3, las copias, la corrección de apertura y el control de durabilidad. Pidió cerrar dos casos de la reposición y autorizó el ejecutor.

### 20.1 Un respaldo tomado entre la autorización y la reposición

**Reproducido con `395d74ed`.** Se autoriza una reposición, se toma un respaldo, se repone y se pierde la base. El respaldo ya tiene la autorización, sin resultados.

| Caso | Antes | Ahora |
|---|---|---|
| El acta externa dice que se repuso y la base restaurada no lo sabe | `importarActas` veía el mismo identificador y la salteaba. Al terminar no quedaba ninguna decisión `objeto_repuesto`: **se perdía la auditoría** | Se completan los resultados desde el acta y quedan asentados en la cadena |
| La cadena ya tenía la decisión `objeto_repuesto` | La base local seguía creyendo que faltaba hacerla | Se marca como asentada, sin repetirla |
| El plan del acta no coincide con el de la base | No se miraba | Manda la base, y el acta se cuenta como no usada |

Se concilia al recuperar, antes de levantar un bloqueo y al reponer. Sólo se acepta un objeto que hoy **está** afuera con el mismo hash.

### 20.2 Lo repuesto no sirve de ancla, aunque la base no lo recuerde

**Reproducido con `395d74ed`.** Lo que repuso esta herramienta no puede confirmar a otro objeto. Esa exclusión se leía sólo de la base: restaurada una anterior a la reposición,
el objeto repuesto volvía a contar como testigo independiente.

Ahora se juntan tres fuentes: la base, las decisiones `objeto_repuesto` de la cadena y las actas externas. **Con un acta ilegible no se sabe qué se repuso**, así que sólo
valen como ancla los latidos.

**Límites.** Un objeto conciliado por el acta figura como «ya estaba»: puede atribuirse de más a una reposición, nunca de menos. Si se pierden a la vez el acta y la base antes de
asentarlo, no queda constancia.

### 20.3 Ejecutor

`src/lib/retencion-invitados`. Último paso del mantenimiento (`/api/chat/cleanup`), aislado: un error ahí no afecta a los demás.

| Modo | Qué hace |
|---|---|
| `APAGADO` (como nace) | Lee el interruptor y termina |
| `SIMULACION` | Cuenta pedidos por fase y motivo en una transacción de sólo lectura. Escribe sólo la constancia de la corrida y, con los plazos completos, su fecha |
| `ACTIVO` | Ejecuta |

**Cada fase, en orden:**
1. Con el pedido bloqueado, se comprueba que corresponde. Si otra operación lo tiene, se saltea sin esperar.
2. Se anuncia la intención en el registro externo. Sin confirmación, no se sigue.
3. En una sola transacción de hasta 10 segundos: se vuelve a bloquear y comprobar, se escriben los cambios y la marca, y la base verifica que esté completa.
4. La decisión queda escrita en esa misma transacción.

**Antes de empezar se relee el registro entero.** La lectura rápida, que usan las bajas, no ve una alteración al principio de la cadena; se comprobó en una prueba. El ejecutor corre una vez por día y
puede pagar la lectura completa.

| Límite | Valor | Al llegar |
|---|---|---|
| Fases por corrida | 256 | Sigue en la próxima |
| Tiempo por corrida | 25 s, más la lectura del registro (hasta 60 s) | Ídem |
| Transacción | 10 s | Se revierte ese pedido |

**Qué frena a un pedido.** Cada uno se informa, sin identificadores: abierto, sin fecha de cierre, sin plazo, en plazo, retenido o en gracia, denunciado, con archivos sin borrar.

- **Un pedido abierto nunca se cierra solo:** se cuenta y nada más.
- **Con una retención en efecto no se toca ninguna parte** de B ni de C. Terminada la gracia, sigue solo.
- **Denuncias.** Hoy denunciar no crea una retención; lo hará F19-D. Hasta entonces, un pedido con una denuncia que ninguna retención cubrió no se toca (M90, precisado por M91: §21.2).
  Cuando la tenga, manda la retención, que vence: no queda una excepción permanente.
- **Restricciones de sesión.** Todavía no existen. Entran en `fn_c7_impedimento` con F19-D. Criterio provisorio de D-C7-15: frenan sólo C.
- **D-C7-8, criterio provisorio:** la baja de cuenta con una retención vigente sigue como hoy.
- **Mensajes del negocio (D-C7-6):** las dos opciones están hechas y probadas. Sin elegir una, no se puede encender.

**Un corte** deja el pedido entero o terminado. La intención que queda abierta de un proceso interrumpido la cierra la corrida siguiente, a los 10 minutos y sólo si es el mismo PostgreSQL sin interrupciones.
Si no, su resultado es incierto y lo decide una persona.

**Apagar** espera a la fase en curso y ninguna otra empieza. Lo ya hecho no se deshace.

### 20.4 Cuándo no se puede encender (M90)

`20270103120000_t7_f19_c7_guarda_de_activacion`. Agrega una función, un trigger y un índice, y reemplaza `fn_c7_impedimento` para sumar las denuncias. No modifica filas.

| Regla, impuesta por la base | Código |
|---|---|
| **En Production no se enciende.** Lo habilitará otra migración, después de certificar F19-D y aprobar los plazos. No hay variable ni permiso que lo evite | `DELIGO_C7_PRODUCTION_SIN_HABILITAR` |
| Hace falta una simulación con **los mismos** plazos y la misma política. Cambiar cualquiera la descarta | `DELIGO_C7_SIN_SIMULACION` |
| Las de M85 siguen: plazos completos, simulación de menos de 24 horas, registro iniciado y sin conflicto | Los de M85 |

El entorno se guarda una sola vez, al iniciar el registro, y no se puede cambiar. El modo y los plazos se cambian sólo desde el panel de SuperAdmin (§21.4). M91 cambió qué simulación vale: §21.1.

### 20.5 Repetir las fases al recuperar

Un respaldo trae de vuelta accesos, datos y vínculos ya retirados. `recuperar` repite cada fase en su orden histórico, **con las mismas escrituras del ejecutor** y con la política
de mensajes de aquel momento, no con la del respaldo. No dependen del modo ni de los plazos: la decisión ya estaba tomada.

- **Archivos.** El respaldo los trae como existentes. Antes de repetir B se borran otra vez por el camino normal, con comprobación en el almacén. Sirve también si el almacén se restauró de una copia vieja.
- **Sin almacén de archivos configurado, o si el borrado falla, la recuperación se detiene,** con el servicio cerrado y los datos de ese pedido enteros. Al repetir, sigue desde ahí.
- **Una retención que la historia no explica** también la detiene: lo mira una persona.
- **La marca** de cada fase lleva la hora en que se repitió. La fecha original queda en la decisión, que es la misma.
- **Una fase anunciada sin resultado conocido** mantiene cerrado el servicio. Una persona la anula; nadie la ejecuta sola.
- La retención queda en `APAGADO` después de recuperar, aunque la base perdida la tuviera activa.

### 20.6 Pérdida total (D-C7-23, decidida)

**Si se pierden la base y el registro, y no puede demostrarse una recuperación íntegra, el servicio sigue cerrado.** No hay ni habrá una opción para forzar la apertura. §19.7 dice qué
queda en cada caso. La copia diaria, que achica ese riesgo, se automatiza según [su diseño](T7_F19_C7_COPIA_DIARIA.md), sin implementar.

### 20.7 Pruebas y piso

Suites nuevas en el CI: `t7-f19-c7-ejecutor` (12) y `t7-f19-c7-ejecutor-recuperacion` (4). `t7-f19-c7-reposicion` suma siete casos (21).

| Qué se comprobó, con PostgreSQL real | Resultado |
|---|---|
| Apagado: el mantenimiento real no cambia una sola fila de ninguna tabla | J1 |
| Simulación: cuenta y no toca ningún pedido; sólo vale con los plazos con los que se hizo | J2 |
| Encender sin plazos, sin simulación, sin registro o en Production | Lo rechaza la base (J3) |
| Recorrido completo, con cada política. Comparación de **todas** las tablas antes y después | Cambia sólo lo previsto; ítems, stock, caja, ventas y movimientos, iguales (J4) |
| Abiertos, en plazo, retenidos, en gracia, denunciados y con archivos sin borrar | No se tocan (J5) |
| Dos corridas a la vez, y contra retener, escribir, vincular y borrar la cuenta, en los dos órdenes | Cada fase una vez, sin interbloqueos (J6) |
| Corte en cada fase: error, conexión perdida, proceso muerto | El pedido queda entero y la corrida siguiente termina (J7) |
| Apagar con una fase en curso; límites de lote y de tiempo | J8 y J9 |
| Registro caído, alterado o bloqueado a mitad de la corrida | No se ejecuta nada más (J10) |
| Pantallas del negocio, el repartidor y la cuenta con el pedido ya procesado | Responden, sin los datos retirados (J11) |
| **Restaurar un respaldo anterior** | No reaparecen accesos, datos, archivos ni vínculos en ninguna tabla; lo comercial queda igual que en la base perdida (Y1) |
| Recuperar sin almacén de archivos, con un corte en cada fase o con una fase incierta | Cerrado hasta terminar o decidir (Y2 a Y4) |

**CI:** 53070991943 SUCCESS 219/219 (`7c7da0df`).

| Sólo en local | Resultado |
|---|---|
| Suites de C1 a C7, M84, cuentas, adjuntos, mantenimiento y contratos, con `pg_dump` y `pg_restore` en las de recuperación | 862 pasan, varias al repetirlas |
| Piso `b98002b0` sobre M85 a M90 | 374 pasan. Falla B1, que espera una tabla menos, como antes |
| Servidor compilado: fases desde el mantenimiento real, respaldo, pérdida y recuperación con la herramienta del operador | 56 comprobaciones, todas pasan |

**Contratos ajustados.** `formato` prohibía cualquier uso del interruptor de C7: ahora lo admite sólo en `src/lib/retencion-invitados`, y sigue fallando si alguien lo enciende. V3 de `m85` encendía
y cambiaba los plazos en la misma escritura: M90 lo rechaza, y la prueba lo exige.

**Repeticiones.** Con muchas bases en el disco de esa PC, algunas pruebas pasaron el límite de 2 minutos; se repitieron con menos carga. El primer ensayo también se repitió: PostgreSQL tardó varios
minutos en volver de un corte forzado, porque sincroniza todos sus archivos antes de aceptar conexiones. En un entorno real, ese tiempo también es tiempo cerrado.

**Piso de rollback.** Sin cambios: `b98002b0` mientras el registro no se inicie. **Una vez que corrió una fase, no se puede volver a una versión sin el ejecutor**, porque su herramienta no sabe repetirla al
recuperar.

**No probado:** Railway, R2 y volúmenes grandes de pedidos.

## 21. Etapa 3: panel de SuperAdmin, y tres correcciones del ejecutor (M91)

Revisión de `a8fd2822` (CI 53077281241, 219/219): aprobó §20 y pidió tres comprobaciones. **Las tres fallaban.** Se reprodujeron sobre `a8fd2822` antes de corregir.
Migración `20270104120000_t7_f19_c7_simulacion_y_denuncias`: agrega tres columnas a `retencion_invitados_control`, una función y un trigger, y reemplaza `fn_c7_activacion` y `fn_c7_impedimento`. M85 a M90 no cambian.

### 21.1 Una simulación vale para una versión de la configuración

| Caso | Con `a8fd2822` | Ahora |
|---|---|---|
| Plazos A → B → A mientras se cuenta: lo contado es de B | Quedaba válida y dejaba encender con A | No vale |
| Corte entre marcar la simulación y escribir su auditoría | Quedaba válida, sin constancia, y dejaba encender | Quedan las dos cosas o ninguna |

- La configuración tiene un **número de versión** que sólo aumenta la base, con cada cambio de plazos o de política. Volver a los mismos valores es otra versión.
- El conteo y la configuración se leen de la misma foto de la base. Después, en **una** transacción: bloquear la configuración, comparar versión y modo, escribir la constancia y marcar.
- **La base lo exige.** Rechaza una marca sin una constancia recién escrita, de esa versión y válida (`DELIGO_C7_SIMULACION_INVALIDA`), y no deja encender con una simulación de otra versión.

### 21.2 Denuncias

| Caso | Con `a8fd2822` | Ahora |
|---|---|---|
| Retención ya vencida y, después, una denuncia nueva sin retención | Se retiraban los datos | El pedido no se toca |
| Denuncia que llega mientras corre la fase B o C | Ninguna esperaba a la otra: la denuncia quedaba sobre datos recién retirados, sin que nadie lo notara | Van en orden |

- **Una retención cubre sólo las denuncias anteriores o iguales a su comienzo.** Una posterior frena B y C hasta que alguien decida.
- **Crear una denuncia bloquea su pedido** (trigger `c7_denuncia`), en el mismo lugar del orden global. Si la denuncia llega primero, la fase saltea el pedido. Si la fase ya lo tiene, la denuncia
  espera, se crea igual y el panel la cuenta como incidencia. Se probó también junto con el borrado de la cuenta, sin interbloqueos.
- **Al recuperar un respaldo no rige.** Una denuncia que SuperAdmin borró después del respaldo volvía con él y detenía la recuperación: la fase ya se había decidido.
- **No anticipa F19-D:** denunciar sigue sin crear retenciones ni restricciones.

### 21.3 La simulación decía de menos

Se vio al usar el panel. Un pedido viejo pasa por varias fases seguidas en la misma corrida, pero la simulación lo contaba una sola vez, en la primera. Con cinco pedidos de prueba decía «fase A: 4, fase B:
ninguno», y la corrida retiró los datos de 3 y los vínculos de 2.

Ahora informa además el **alcance**: cuántos pedidos perderían el acceso, los datos y los vínculos si se activara en ese momento. Una prueba compara ese número con lo que hace la corrida (J14). Sigue siendo una
foto: lo que venza entre la simulación y la corrida se suma. Una corrida tiene un tope de 256 fases, así que el alcance puede repartirse en varios días.

### 21.4 Panel

Pestaña «Datos de invitados» de SuperAdmin. Rutas en `/api/superadmin/retencion-invitados`:

| Ruta | Qué hace |
|---|---|
| `GET` | Modo, plazos, lo que falta para activar, última simulación válida, pedidos abiertos, incidencias, registro externo e historial |
| `PATCH` | Cambiar los plazos o el modo |
| `POST …/simulacion` | Simular. Sólo en modo simulación |
| `GET …/conteo` | Contar en cualquier modo. No vale como simulación |

- **Autorización:** sesión de SuperAdmin vigente; las escrituras, sólo desde el mismo sitio. Sin caché y con tope de pedidos.
- **Cada cambio** lleva motivo y queda en la auditoría con la persona, lo anterior y la versión, en la misma transacción. Nombra además la versión que se estaba viendo: si otra persona cambió algo, se rechaza.
- **Encender** pide motivo y escribir `ACTIVO`. La pantalla muestra lo que falta, pero **quien decide es la base**: llamar a la ruta sin la pantalla no saltea nada, y en Production se rechaza siempre.
- **Apagar** se puede siempre, también con una pantalla vieja, con el registro caído o bloqueado y sin tope de pedidos. Espera a la fase en curso. Con el servicio cerrado por el control de apertura
  el panel tampoco responde, pero ahí no corre ninguna fase.
- **Modos:** APAGADO → SIMULACION → ACTIVO. Desde cualquiera se vuelve a APAGADO.
- **Sin datos personales.** De un pedido abierto se ve el negocio, el estado, la fecha y el final de su número. Del resto, sólo cantidades.
- **No recupera, no repone ni levanta bloqueos.** Los muestra, y remite a la herramienta del operador.
- **El registro caído no rompe el panel:** espera 5 segundos y muestra lo que sabe la base.

**Aviso al vincular (D-C7-3).** Antes de confirmar, el cliente lee que lo que cargó como invitado sigue sujeto a la política de conservación, y que después de un tiempo tampoco lo vería desde su cuenta. No dice
un plazo, porque no hay ninguno aprobado.

### 21.5 Pruebas y piso

| Suite | Qué cubre |
|---|---|
| `t7-f19-c7-ejecutor` (16) | Suma J12 (versión y cortes), J13 (denuncias en los dos órdenes, por la ruta real) y J14 (alcance igual a lo retirado) |
| `t7-f19-c7-ejecutor-recuperacion` (5) | Suma Y5: una denuncia borrada después del respaldo |
| `t7-f19-c7-panel` (7, nueva) | Autorización, auditoría, lo que la pantalla no puede saltear, Production, datos personales, dos personas a la vez, apagado con una fase en curso y registro caído |
| `t7-f19-c7-retencion-tab` (7, nueva) | La pantalla: qué ofrece cada modo, confirmación, doble toque, plazos, errores y que no haya acciones de recuperación |

**Contrato ajustado.** `formato` admite el interruptor también en la ruta del panel, exige que sus tres rutas autoricen y sigue fallando ante cualquier otro uso.

**CI:** 53090732265 SUCCESS 221/221 (`d08201eb`).

| Sólo en local | Resultado |
|---|---|
| Suites de C1 a C7, M84, cuentas, adjuntos, mantenimiento, pantallas y contratos, con `pg_dump` y `pg_restore` en las de recuperación | 909 pasan, seis al repetirlas |
| Piso `b98002b0` sobre M85 a M91 | 374 pasan. Falla B1, que espera una tabla menos, como antes |
| Servidor compilado: fases, cortes reales, pérdida y recuperación con la herramienta del operador | 56 comprobaciones, todas pasan al repetirlo |

**Repeticiones.** Tres pruebas de reposición superaron los 2 minutos y, en el primer ensayo, PostgreSQL tardó más de un minuto en volver de un corte forzado: las bases de prueba acumuladas habían saturado el disco de esa PC.
Se repitieron en una instancia nueva. Otras tres, de `chat-historical-cleanup`, necesitan `CLEANUP_SECRET` o `NODE_ENV=development`.

**Revisado en el navegador,** en PC y en móvil (375 px), con el servidor compilado y datos ficticios: plazos, simulación, activación, corrida del mantenimiento real y apagado.

**Piso de rollback.** Sin cambios (§20.7).

**No probado:** Railway, R2, volúmenes grandes de pedidos y teléfonos reales. El aviso al vincular se comprobó con pruebas de la pantalla, no a mano en el navegador.
