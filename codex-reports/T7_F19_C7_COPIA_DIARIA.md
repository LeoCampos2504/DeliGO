# T7-F19-C7 — Copia diaria cifrada del registro: automatización

**Estado: DISEÑO APROBADO (2027-01-01). No se implementó, contrató ni configuró nada: los proveedores se eligen y contratan en la etapa 4A, con otra autorización.** La copia en sí ya existe y se hace a mano con el comando `copiar`
([contrato](T7_F19_C7_REGISTRO_DECISIONES.md) §19.5). Acá se define cómo correrla sola. Pertenece a la etapa 4A ([diseño](T7_F19_C7_DISENO_TECNICO.md) §10).

## 1. Qué tiene que cumplir

1. Corre todos los días aunque el servidor de DeliGO esté caído, y además antes de cada migración.
2. Se guarda lejos de la base **y** del registro: perder cualquiera de los dos no la afecta.
3. Si no corre, alguien se entera **sin depender de que el proceso avise**.
4. Ni DeliGO ni el proceso pueden leerla. Sólo el operador tiene la clave privada.

## 2. Piezas

| Pieza | Dónde | Qué puede hacer |
|---|---|---|
| **Proceso de copia** | Un servicio programado aparte, sin dirección pública, con el mismo código del repositorio | Ejecutar `copiar` y terminar |
| **Base** | La de DeliGO, con un usuario propio | Leer las tablas `registro_*` e `intenciones_decision`, y agregar filas en `registro_copias`. Nada más |
| **Registro externo** | Cuenta de Cloudflare del registro (D-C7-20) | Listar y leer. No crear ni borrar |
| **Almacenamiento de copias** | **Otro proveedor u otra cuenta**, distinto de los dos anteriores | Crear si no existe. No sobrescribir, borrar ni leer |
| **Monitor externo** | Un servicio de terceros que espera una señal | Avisar si la señal no llega |

El proceso **no tiene** la clave privada de firma, la privada de la copia ni credenciales de la aplicación. Si alguien lo toma, puede leer identificadores de
la base y del registro, pero no alterar el registro, las copias anteriores ni los datos de clientes.

## 3. Recorrido

1. Leer la base y el registro, y armar la copia. Con el registro caído o alterado se hace igual, con lo que tiene la base.
2. Cifrarla con la clave pública del operador.
3. Subirla con un nombre que no se repite: `{entorno}/{año}/{mes}/{fecha y hora}-{diaria|migracion}-{huella}.copia`. Sólo si no existe.
4. Comprobar que el almacenamiento confirmó ese tamaño y esa huella.
5. Anotarla en `registro_copias`.
6. **Recién entonces** avisar al monitor externo. La señal no lleva identificadores ni cantidades.

Un fallo en cualquier paso termina en error y sin señal. Se reintenta a los 15 y a los 60 minutos; repetir es seguro, porque cada copia está completa y no pisa otra.

**Antes de una migración:** la misma copia con motivo `migracion`, a mano, y se espera su confirmación antes de desplegar.

## 4. Alertas

| Alerta | Quién la da | Cuándo |
|---|---|---|
| No llegó la señal | Monitor externo | 26 horas desde la última |
| `COPIA_ATRASADA` | Servidor de DeliGO, mirando `registro_copias` | 26 horas. Es un segundo camino: no sirve si el servidor está caído |
| La copia se hizo, pero el registro no cerraba | El proceso termina en error, sin señal | En el momento |
| Nadie la probó | Recordatorio al operador | Cada 3 meses (§6) |

El mismo monitor puede esperar la señal de `vigia`, que mira los latidos cada pocos minutos. Las alertas llegan al operador por un medio que no dependa de DeliGO.

## 5. Clave de la copia

- El par se genera **en el equipo del operador**, nunca en un servidor. Al proceso se le entrega sólo la pública.
- La privada se guarda en **dos lugares físicos distintos**, fuera de DeliGO, de Railway y de Cloudflare: por ejemplo, un gestor de contraseñas y un dispositivo guardado aparte.
- Cada archivo dice con qué clave pública se cifró. El procedimiento compara esa huella con la que tiene el operador.
- **Rotación:** una vez por año, o ante cualquier duda. Se genera otro par, se cambia la pública y se hace una copia en el momento. La privada anterior se guarda mientras
  existan copias hechas con ella.
- **Si se pierde la privada,** esas copias no se pueden leer. Con la base y el registro sanos no se perdió nada: se genera otro par y se copia enseguida.

## 6. Prueba periódica

Cada 3 meses, y después de cambiar la clave, el operador baja la última copia a su equipo, la abre y compara la última secuencia y las firmas contra el registro. Una copia
que nunca se abrió no cuenta como respaldo.

Falta un comando de sólo lectura para hacerlo. Hoy el archivo sólo se abre desde `reponer`.

## 7. Cuánto cubre

| Frecuencia | Lo que puede perderse si se pierden a la vez la base y el registro |
|---|---|
| Diaria (aprobada) | Hasta un día de decisiones, más si venía atrasada |
| Cada 6 horas | Hasta 6 horas, con el mismo proceso y 4 archivos por día |

**En esa pérdida doble el servicio sigue cerrado** (D-C7-23, decidida). La copia sirve para saber qué se decidió, no para forzar la apertura.

## 8. Qué falta

**Código, en la etapa 4A:** subir la copia a un almacenamiento (hoy escribe un archivo local), la señal al monitor, el comando para probarla y el usuario limitado de la
base. Hoy `copiar` también compara el registro con las cuentas y los pedidos; con ese usuario hay que dejar esa comparación en el servidor, que ya la hace.

**Decidido por el operador (2027-01-01):**

| Tema | Decisión |
|---|---|
| Dónde corre | Un proceso independiente de DeliGO |
| Dónde se guarda | Otro proveedor, separado de Railway y de Cloudflare |
| Frecuencia | Diaria, y antes de cada migración |
| Alertas | Externas. Al principio, sólo al operador |
| Clave privada | Bajo custodia exclusiva del operador |
| Prueba de recuperación | Cada tres meses |

**Abierto:** los proveedores (4A) y cuánto se conserva, que depende de D-C7-9 (legal). Mientras tanto, no borrar ninguna.
