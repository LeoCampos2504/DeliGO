# T7-F19-C7 — Reponer objetos perdidos del registro externo (D-C7-22)

**Estado: IMPLEMENTADO en la rama funcional (2026-12-31), apagado, con almacenamiento simulado y claves de prueba y aprobado en la revisión de `395d74ed`. Dos casos más, corregidos y en revisión: contrato §20.1 y §20.2.** El diseño se aprobó en la
revisión de `fdeba88b`, con condiciones. Qué existe, la migración M89, la copia y el preflight: [contrato](T7_F19_C7_REGISTRO_DECISIONES.md) §19. Acá está el
procedimiento y sus razones.

## 1. Problema

Si un objeto del registro desaparece del almacenamiento, el servicio suspende las bajas y las vinculaciones y no vuelve a abrir después de un reinicio.
Es lo correcto. Pero si el objeto no reaparecía, no había salida: aunque se supiera exactamente qué decía, nadie podía volver a ponerlo.

**Regla:** se repone el **original**, con los mismos bytes y la misma firma, o no se repone nada. Reponer nunca es volver a escribir la historia.

## 2. Por qué hay que conservar los sobres

Hasta M88 la base guardaba el contenido y el hash de cada decisión, pero **no su firma**. La firma sólo estaba afuera, junto con el objeto que se perdió.

Volver a firmar no es una opción, ni siquiera con la misma clave:
- con una clave nueva, se falsearía quién firmó y se eludiría la rotación o la revocación;
- con la clave de entonces, el resultado sería idéntico al original. Por eso mismo no probaría nada: quien tenga la clave podría fabricar cualquier cosa.

Conclusión: **hay que conservar los sobres firmados originales**, y hacerlo antes de iniciar el registro en cualquier entorno. Así ningún objeto queda sin
copia. No se inició en ninguno, y M89 se niega a aplicarse sobre uno iniciado.

## 3. Dónde conservar los sobres

| Opción | A favor | En contra |
|---|---|---|
| **A. En la base**, en una tabla inmutable. El sobre se guarda **antes** de subirlo | Ningún objeto sale sin copia. No suma servicios ni credenciales | Una base restaurada no tiene los sobres posteriores al respaldo |
| **B. Copia fuera de línea del operador**: descarga periódica de los objetos, sin claves privadas | Cubre justamente lo que A pierde. Sobrevive a la cuenta de Cloudflare | Depende de hacerla. Lo posterior a la última copia no está |
| **C. Un segundo almacenamiento**, en otra cuenta | Automática y al día | Otro costo, otra credencial y otra falla posible en cada baja |

**Aprobado: A y B.** A cubre la pérdida con la base sana, que es el caso probable. B, la pérdida simultánea de la base y del objeto: cifrada, una por día y
otra antes de cada migración. C no se contrata por ahora. Detalle de las dos: contrato §19.2 y §19.5.

**Una copia no necesita ser de confianza.** Quien la altere no puede fabricar una firma válida: §5 la rechaza.

## 4. Cuándo se considera perdido

Las cuatro condiciones, juntas:

1. hay un faltante concreto: un hueco, un final que un latido o la base vieron, o una intención nombrada por una decisión, un latido o la base;
2. el almacenamiento responde bien: lista, y se pueden leer los objetos vecinos;
3. el objeto no aparece en el listado **ni** en la lectura directa;
4. se repite igual al menos 10 minutos después. Es un valor provisorio, y la base también lo exige.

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
| Intención | La decisión que la cerró o un latido que la vio abierta, **si llevan la huella de ese mismo sobre**. Que nombren el identificador no alcanza |
| Rotación de clave | Como cualquier decisión, y además la firma de la clave entrante |
| Lo que repuso esta misma herramienta | **No sirve de ancla** para otro objeto. Consta en la base, en la cadena y en las actas: se miran las tres. Con un acta ilegible, sólo valen los latidos |
| Latido | **No se repone.** No forma parte de la cadena; su falta cuenta como falta de evidencia |

Sin ancla no se repone, aunque todo lo demás cierre.

## 6. Procedimiento

Comando `reponer` de la herramienta del operador (`bun scripts/registro/operador.ts reponer`): un simulacro y dos ejecuciones, separadas por diez minutos.

**Simulacro (siempre primero).** No escribe nada. Muestra, por objeto: ruta, tipo, secuencia, de dónde sale la copia, cada prueba de §5 y qué ancla la
confirma. Después verifica en memoria la cadena **como quedaría**. Si algo no cierra, dice qué, y no ofrece ejecutar. Si todo cierra, entrega una **huella del
plan**: el hash de la lista exacta de rutas y contenidos.

**Ejecución.** La primera sólo **autoriza**: queda en la base quién, por qué y qué lista exacta. La segunda, el mismo comando diez minutos después, escribe.
Las dos exigen:
- `--plan <huella>`. El plan se recalcula, y si no es idéntico al que se revisó, se detiene. Después de un corte vale el mismo;
- `--persona <quién decide>` y `--causa`: `regla_mal_configurada`, `borrado_administrativo` o `falla_del_proveedor`;
- `--falla <momento>` y `--servidor-anterior-detenido`;
- aislamiento: nadie más conectado a la base, silencio de más de 6 minutos y un solo operador. Antes de cada objeto se vuelve a mirar que nadie se haya
  conectado ni haya latido;
- que la clave privada de firma **no** esté presente. Si está, la herramienta se niega a correr;
- si la copia sale del archivo del operador, `--copia` y `--clave-copia`.

**Cuando haya almacenamiento real,** la credencial tiene que ser temporal, permitir sólo **crear**, y revocarse al terminar. La herramienta no puede comprobarlo.

Por cada objeto, en orden: se vuelve a comprobar que falta → se crea con la condición «sólo si no existe» → se lee y se compara byte a byte.

| Respuesta | Qué se hace |
|---|---|
| Creado, y se lee idéntico | Sigue |
| Ya existía, idéntico | Vale como hecho. Permite repetir después de un corte |
| Ya existía, **distinto** | Se detiene todo. No se toca. Queda bloqueado (§8) |
| Respuesta perdida | Se lee para saber qué pasó. Si no se puede leer, se detiene |

**Detalle del aislamiento.** La prueba de silencio exige que el latido coincida con la cadena completa, y con un objeto perdido eso no puede cumplirse.
Este comando la evalúa contra la cadena reconstruida del simulacro. El resto no cambia.

## 7. Después

1. Se relee **todo** el registro, dos veces, con las mismas reglas de la apertura.
2. El bloqueo **no se levanta solo**. Una persona corre `levantar-bloqueo`, que ya existe y vuelve a comprobar todo.
3. Recién entonces se arranca el servidor.

**Auditoría**
- **En la base, antes de escribir afuera:** persona, causa, huella del plan, objetos y resultado de cada uno. Sin modificaciones ni borrados.
- **Afuera, antes del primer objeto:** un acta con lo mismo, sin la persona y sin firma. Sobrevive si después se pierde la base (contrato §19.4), y completa los resultados si el respaldo ya traía la autorización (§20.1).
- **En la cadena, al levantarse el bloqueo y en la misma transacción:** una decisión `objeto_repuesto` por objeto, con ruta, hash, causa y huella del plan, y sin el nombre de la persona. La firma
  la clave vigente. Es un hecho nuevo y no cambia nada de lo anterior.

Así, quien relea el registro dentro de un año puede ver que ese objeto se repuso, y cuándo.

## 8. Cuándo sigue bloqueado

- No hay copia del sobre original, o no hay ancla.
- Firma inválida, clave fuera de turno, o revocada para esa secuencia.
- El objeto existe y es distinto o está dañado. No se sobrescribe, y el bloqueo de R2 tampoco lo permitiría.
- La causa no se conoce.
- Se perdió todo lo de afuera, o la base y lo posterior a la última copia: contrato §19.7.

**No hay una opción para forzarlo.** Si se pierde todo y no puede demostrarse una recuperación íntegra, el servicio sigue cerrado (D-C7-23, decidida).

## 9. Qué protege y qué no

| Amenaza | Resultado |
|---|---|
| Alguien altera la copia de la base | La firma no coincide: rechazado |
| Alguien repone una decisión de otra base o de otro entorno | Falla la ruta, el hash o el ancla |
| Alguien usa una clave revocada | Rechazado, también con una copia auténtica |
| El operador se equivoca de objeto | El plan se calcula solo; no se eligen archivos a mano |
| Un tercero con la clave privada vigente **y** acceso a la base y al almacenamiento | **No lo resuelve.** Es el límite ya declarado de la firma (contrato §15.2) |

## 10. Pruebas (`t7-f19-c7-reposicion`)

- Pérdida de la primera, una del medio, la última, varias seguidas, una intención y una rotación.
- Copia ausente, alterada, de otra base, de otro entorno, con clave revocada o fuera de turno; objeto sin ancla.
- Objeto existente idéntico, distinto y dañado; que reaparece entre el simulacro y la ejecución; plan que cambió.
- Corte antes y después de cada escritura, y repetición completa.
- Dos bases con la misma secuencia: sólo se acepta la que el ancla confirma.
- Almacenamiento lento, inaccesible o sin permiso: nunca cuenta como ausencia.
- Sin aislamiento, con dos operadores, o con la clave privada presente: se niega.
- Que nada permita abrir, ni levantar el bloqueo, con un solo objeto sin reponer.

## 11. Decisiones tomadas (revisión de `fdeba88b`)

| Tema | Decisión |
|---|---|
| Dónde conservar los sobres | En la base (M89) y en una copia externa cifrada. Sin segundo almacenamiento por ahora |
| Frecuencia de la copia | Diaria, y además antes de cada migración |
| Entre las dos comprobaciones de ausencia | 10 minutos, provisorio: sin medición con R2 real |

La clave privada de la copia la guarda el operador. **Falta decidir** dónde corre la copia diaria y dónde se guarda: [diseño](T7_F19_C7_COPIA_DIARIA.md).
