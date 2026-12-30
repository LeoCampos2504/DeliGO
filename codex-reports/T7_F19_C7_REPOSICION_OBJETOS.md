# T7-F19-C7 — Reponer objetos perdidos del registro externo (D-C7-22)

**Estado: DISEÑO para revisión (2026-12-29). Nada de esto está implementado.** Completa el [contrato](T7_F19_C7_REGISTRO_DECISIONES.md) §17.3 y §18.

## 1. Problema

Si un objeto del registro desaparece del almacenamiento, el servicio suspende las bajas y las vinculaciones y no vuelve a abrir después de un reinicio.
Es lo correcto. Pero si el objeto no reaparece, hoy no hay salida: aunque se sepa exactamente qué decía, nadie puede volver a ponerlo.

**Regla:** se repone el **original**, con los mismos bytes y la misma firma, o no se repone nada. Reponer nunca es volver a escribir la historia.

## 2. Qué falta hoy

La base guarda el contenido y el hash de cada decisión, pero **no su firma**. La firma sólo está afuera, junto con el objeto que se perdió.

Volver a firmar no es una opción, ni siquiera con la misma clave:
- con una clave nueva, se falsearía quién firmó y se eludiría la rotación o la revocación;
- con la clave de entonces, el resultado sería idéntico al original. Por eso mismo no probaría nada: quien tenga la clave podría fabricar cualquier cosa.

Conclusión: **hay que conservar los sobres firmados originales**, y hacerlo antes de iniciar el registro en cualquier entorno. Así ningún objeto queda sin
copia. Todavía estamos a tiempo: no se inició en ninguno.

## 3. Dónde conservar los sobres

| Opción | A favor | En contra |
|---|---|---|
| **A. En la base**, en una tabla inmutable. El sobre se guarda **antes** de subirlo | Ningún objeto sale sin copia. No suma servicios ni credenciales | Una base restaurada no tiene los sobres posteriores al respaldo |
| **B. Copia fuera de línea del operador**: descarga periódica de los objetos, sin claves privadas | Cubre justamente lo que A pierde. Sobrevive a la cuenta de Cloudflare | Depende de hacerla. Lo posterior a la última copia no está |
| **C. Un segundo almacenamiento**, en otra cuenta | Automática y al día | Otro costo, otra credencial y otra falla posible en cada baja |

**Recomendación: A y B.** A cubre la pérdida con la base sana, que es el caso probable. B cubre la pérdida simultánea de la base y del objeto. C sólo si la
revisión considera insuficiente esa combinación.

**Tabla de A** (`registro_sobres`, en una migración futura, M89):
- ruta, contenido exacto y fecha. Sin modificaciones ni borrados, salvo por la compactación ya diseñada (contrato §14);
- se escribe y se confirma antes de subir. Si no se pudo guardar, no se sube, y por lo tanto no se ejecuta la baja;
- guarda los mismos identificadores internos que ya están en la base. Ningún nombre, correo ni texto;
- al reintentar se sube **ese** sobre. La clave privada interviene una sola vez por objeto.

**Una copia no necesita ser de confianza.** Quien la altere no puede fabricar una firma válida: §5 la rechaza.

## 4. Cuándo se considera perdido

Las cuatro condiciones, juntas:

1. la verificación completa informa un faltante concreto: un hueco, un final que un latido vio, o una intención nombrada por una decisión o un latido;
2. el almacenamiento responde bien: lista, y se pueden leer los objetos vecinos;
3. el objeto no aparece en el listado **ni** en la lectura directa;
4. se repite igual al menos 10 minutos después.

Un error, una demora o un permiso negado **no** son una ausencia. Un objeto que existe pero está dañado o es distinto **tampoco**: ver §8.

Antes de reponer hay que saber por qué faltó. Con el bloqueo de R2 activo no debería poder pasar, así que la causa probable es una regla mal configurada o un
borrado con permisos de administrador. Reponer sin resolverla invita a que se repita.

## 5. Qué hay que demostrar de cada objeto

| Prueba | Cómo | Si falla |
|---|---|---|
| **Ruta** | El contenido declara el mismo entorno, tipo y secuencia o identificador que la ruta | Sigue bloqueado |
| **Firma** | Válida para esa ruta y esos bytes, con una clave pública conocida | Sigue bloqueado |
| **Turno** | Esa clave regía en esa secuencia y no estaba revocada para ella | Sigue bloqueado |
| **Hash** | Coincide con el que guarda la base, si la base conoce esa decisión | Sigue bloqueado |
| **Posición** | Encadena con el objeto anterior | Sigue bloqueado |
| **Ancla externa** | Algo que **sigue afuera** confirma que era ése: ver abajo | Sigue bloqueado |

**Por qué hace falta el ancla.** Dos bases que hubieran escrito a la vez tendrían dos decisiones 40, las dos bien firmadas. La base propia no puede ser el
único testigo de su propia versión.

| Objeto perdido | Ancla aceptada |
|---|---|
| Decisión en el medio | El objeto siguiente, que contiene su hash |
| Decisión del final | Un latido válido con esa secuencia y ese hash, u otro posterior que la encadene |
| Varias seguidas | La primera que quede después, o un latido. Se prueban hacia atrás, una por una |
| Intención | La decisión que la cerró, con el mismo tipo y la misma persona, o un latido que la nombre como abierta |
| Rotación de clave | Como cualquier decisión, y además la firma de la clave entrante |
| Latido | **No se repone.** No forma parte de la cadena; su falta cuenta como falta de evidencia |

Sin ancla no se repone, aunque todo lo demás cierre.

## 6. Procedimiento

Un comando nuevo de la herramienta del operador, `reponer`, en dos pasos.

**Simulacro (siempre primero).** No escribe nada. Muestra, por objeto: ruta, tipo, secuencia, de dónde sale la copia, cada prueba de §5 y qué ancla la
confirma. Después verifica en memoria la cadena **como quedaría**. Si algo no cierra, dice qué, y no ofrece ejecutar. Si todo cierra, entrega una **huella del
plan**: el hash de la lista exacta de rutas y contenidos.

**Ejecución.** Exige:
- `--plan <huella>`. El plan se recalcula, y si no es idéntico al que se revisó, se detiene;
- `--persona <quién decide>` y `--causa <por qué faltó>`, de una lista cerrada;
- aislamiento: servidor detenido, nadie conectado a la base, silencio de más de 6 minutos y un solo operador, comprobado antes y después de cada objeto;
- una credencial temporal que sólo permita **crear**, y se revoca al terminar;
- que la clave privada de firma **no** esté presente. Si está, la herramienta se niega a correr.

Por cada objeto, en orden: se vuelve a comprobar que falta → se crea con la condición «sólo si no existe» → se lee y se compara byte a byte.

| Respuesta | Qué se hace |
|---|---|
| Creado, y se lee idéntico | Sigue |
| Ya existía, idéntico | Vale como hecho. Permite repetir después de un corte |
| Ya existía, **distinto** | Se detiene todo. No se toca. Queda bloqueado (§8) |
| Respuesta perdida | Se lee para saber qué pasó. Si no se puede leer, se detiene |

**Detalle del aislamiento.** Hoy la prueba de silencio exige que el latido coincida con la cadena completa, y con un objeto perdido eso no puede cumplirse.
Este comando la evaluaría contra la cadena reconstruida del simulacro. El resto no cambia.

## 7. Después

1. Se relee **todo** el registro, dos veces, con las mismas reglas de la apertura.
2. El bloqueo **no se levanta solo**. Una persona corre `levantar-bloqueo`, que ya existe y vuelve a comprobar todo.
3. Recién entonces se arranca el servidor.

**Auditoría**
- **En la base, antes de escribir afuera:** persona, causa, huella del plan, objetos y resultado de cada uno. Sin modificaciones ni borrados.
- **En la cadena, al levantarse el bloqueo:** una decisión `objeto_repuesto` por objeto, con ruta, hash, causa y huella del plan, y sin el nombre de la persona. La firma
  la clave vigente. Es un hecho nuevo y no cambia nada de lo anterior.

Así, quien relea el registro dentro de un año puede ver que ese objeto se repuso, y cuándo.

## 8. Cuándo sigue bloqueado

- No hay copia del sobre original, o no hay ancla.
- Firma inválida, clave fuera de turno, o revocada para esa secuencia.
- El objeto existe y es distinto o está dañado. No se sobrescribe, y el bloqueo de R2 tampoco lo permitiría.
- La causa no se conoce.

**No hay una opción para forzarlo.** Si alguna vez pasa, hace falta otra decisión: si se cierra ese registro y se inicia otro, y qué respaldos dejan de poder
restaurarse. Este diseño no la toma.

## 9. Qué protege y qué no

| Amenaza | Resultado |
|---|---|
| Alguien altera la copia de la base | La firma no coincide: rechazado |
| Alguien repone una decisión de otra base o de otro entorno | Falla la ruta, el hash o el ancla |
| Alguien usa una clave revocada | Rechazado, también con una copia auténtica |
| El operador se equivoca de objeto | El plan se calcula solo; no se eligen archivos a mano |
| Un tercero con la clave privada vigente **y** acceso a la base y al almacenamiento | **No lo resuelve.** Es el límite ya declarado de la firma (contrato §15.2) |

## 10. Pruebas previstas

- Pérdida de la primera, una del medio, la última, varias seguidas, una intención y una rotación.
- Copia ausente, alterada, de otra base, de otro entorno, con clave revocada o fuera de turno; objeto sin ancla.
- Objeto existente idéntico, distinto y dañado; que reaparece entre el simulacro y la ejecución; plan que cambió.
- Corte antes y después de cada escritura, y repetición completa.
- Dos bases con la misma secuencia: sólo se acepta la que el ancla confirma.
- Almacenamiento lento, inaccesible o sin permiso: nunca cuenta como ausencia.
- Sin aislamiento, con dos operadores, o con la clave privada presente: se niega.
- Que nada permita abrir, ni levantar el bloqueo, con un solo objeto sin reponer.

## 11. Orden propuesto

1. Revisión de este diseño.
2. Tabla de sobres y su escritura antes de cada exportación. **Antes de iniciar el registro en cualquier entorno.**
3. Comando `reponer` y sus pruebas, con almacenamiento simulado.
4. Copia fuera de línea, junto con el almacenamiento real.

## 12. Para decidir

- **¿Alcanza con A y B, o hace falta C?** Recomiendo A y B.
- **¿Cada cuánto se hace la copia fuera de línea, y dónde se guarda?** Recomiendo una por semana y siempre antes de una migración.
- **¿Diez minutos entre las dos comprobaciones de ausencia?** Es un valor propuesto, sin medición con R2 real.
