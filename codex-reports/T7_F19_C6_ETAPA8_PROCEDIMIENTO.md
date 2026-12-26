# T7-F19-C6 — Etapa 8: promoción de M84 y certificación en TESTING

**Estado: EJECUTADO entre el 2026-12-25 y el 2026-12-26; 11/11 pruebas PASS, pendiente de la revisión independiente.**
Resultados, limitaciones y evidencia: [informe](T7_F19_C6_CERTIFICACION_TESTING.md). Lo que sigue es el procedimiento tal como
se aprobó. Ningún paso empieza sin la autorización expresa del operador. Production,
`main`, Google Cloud, Cloudflare y las variables quedan fuera. Compras invitadas y cobertura **OFF/OFF**, salvo la ventana
breve de §6. G1-A sigue apagada.

## 1. Identidad de la promoción

| Dato | Valor |
|---|---|
| Candidata (código) | `04de21dac7fc3d78fc241495f9722c7f48049d90` |
| CI de la candidata | 51277282703 SUCCESS 202/202 |
| Baseline | `testing-codex` = `e8be76a9c2c310c0a22444f71f5f6f5769497809`, 83 migraciones |
| Migración | `20261220120000_t7_f19_c6_vinculacion_invitado` (M84), aditiva y sin backfill |
| SHA-256 de M84 | `7e18e9bbb29d636e187cd43fc02f1e71a59d7187f4101d9806b2091640ea8875` |
| Piso de rollback | `b98002b0c92af14c0b35a0be13195169f97ccef9`: rige en TESTING desde esta promoción |
| Variables nuevas | Ninguna |

Puede promoverse la candidata o un descendiente que **sólo** cambie documentación. El script lo comprueba.

**Herramientas** (en `C:\Leo Campos\Trabajo\deligo-testing-backups`, fuera del repositorio): piden la
`DATABASE_PUBLIC_URL` de Postgres TESTING con entrada oculta, verifican que el destino sea TESTING y se conectan en sólo
lectura. No escriben la URL en ningún lado.
- `respaldar-y-verificar-m84-f19-c6-testing.ps1`: apuntado a esta candidata. Simulacro local sobre un volcado ficticio de
  83 migraciones: PASS (`m84-f19-c6-simulacro-20261223T073829Z`).
- `consultar-mc6-vinculacion-testing.ps1` con `F19-C6-MC6-VINCULACION.sql`: evidencia por pedido, sin datos personales.
  Probada en una base local; detectó las inconsistencias que otra prueba fuerza a propósito.

## 2. Comprobación previa (sólo lectura)

1. Claude: `testing-codex` en el baseline, `main` en `35c3b2d8`, CI verde, rama promovible y servicios de TESTING en
   SUCCESS, sin errores nuevos en los registros.
2. Operador, conteo:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "C:\Leo Campos\Trabajo\deligo-testing-backups\respaldar-y-verificar-m84-f19-c6-testing.ps1" -Fase Conteo
```

**Esperado:** `PASS`; `migraciones|83`, `fallidas|0`, `config|OFF|f`, `m84|f`; las dos invariantes en 0.
**Si no da PASS:** detenerse.

## 3. Respaldo verificado y ensayo de restauración

Lo más cerca posible de la promoción, sin compras ni pruebas en curso:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "C:\Leo Campos\Trabajo\deligo-testing-backups\respaldar-y-verificar-m84-f19-c6-testing.ps1" -Fase Respaldo
```

Hace el respaldo con su SHA-256, lo lee completo, lo restaura en un PostgreSQL 18.7 local descartable y aplica ahí sólo M84.

**Esperado en `resumen.json`:** `PASS`; 83 → 84 migraciones, sólo M84 aplicada; datos y catálogo históricos `IDENTICOS`;
67 objetos nuevos; verificador `PASS`; respaldo intacto; copia local retirada. Guardar la carpeta de evidencia que imprime.
- Si falla sólo «restauración local», no repetir el respaldo: usar `-Fase Ensayo -Referencia "<carpeta>"`.
- Cualquier otro fallo: detenerse y no promover.

## 4. Promoción y aplicación de M84

1. Claude confirma otra vez que `testing-codex` sigue en el baseline y hace **un solo** avance por fast-forward, sin force.
2. Railway despliega desde ese push. **M84 la aplica el arranque de DeliGO Copy** (`prisma migrate deploy`); nadie la
   ejecuta a mano.
3. Claude verifica en DeliGO Copy: SHA correcto, «84 migrations found», M84 aplicada, arranque correcto. En «chat en vivo»:
   SHA correcto y SUCCESS. Además, los trabajos programados y que no haya 5xx.

**Orden entre servicios.** Los dos salen del mismo push y Railway no garantiza cuál termina primero. No hace falta forzarlo:

| Queda activo primero | Efecto hasta que termina el otro |
|---|---|
| Monolito | El servicio de chat anterior sigue funcionando: la consulta interna que ya usaba no cambió |
| Chat | Los invitados no entran a la sala y siguen por sondeo, porque el monolito anterior no confirma el permiso. Las cuentas no se ven afectadas |

La certificación no empieza hasta que los dos estén en SUCCESS con el mismo SHA.

**Mientras el monolito anterior convive con M84:** es compatible (diseño C6 §2.6).

## 5. Verificación posterior

**Antes de cualquier prueba manual**: el verificador exige que todavía no haya vinculaciones ni autenticaciones recientes.
También evitar ingresos con contraseña de clientes entre el despliegue y este paso, porque ya dejan esa evidencia.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "C:\Leo Campos\Trabajo\deligo-testing-backups\respaldar-y-verificar-m84-f19-c6-testing.ps1" -Fase Postdeploy -Referencia "<carpeta del respaldo aprobado>"
```

**Esperado:** `PASS`: 84 migraciones con el checksum de Git, catálogo histórico igual al respaldo, 67 objetos nuevos iguales
al ensayo, verificador `PASS`, OFF/OFF. `ACTIVIDAD_A_CONCILIAR` significa que hubo escrituras después del respaldo: Claude
las contrasta con los registros antes de seguir.
**Si el verificador falla sólo por `filas_autenticaciones_recientes`:** hubo un ingreso con contraseña. No es un daño; Claude
lo confirma por hora en los registros y el operador decide.

## 6. Certificación manual

### 6.1 Preparación

**Cuentas de prueba en TESTING** (con correos a los que tengas acceso; ninguna real):
- **A**: con contraseña.
- **B**: con contraseña y descartable, porque se borra en MC6-8.
- **G**: creada con Google y sin contraseña.

**Navegadores:** un perfil nuevo de Chrome «QA-C6» en la PC, el celular y Edge. Todos sin sesión abierta en DeliGO.

**Pedidos:** todos de **retiro y en efectivo**, en el negocio QA, sin iniciar sesión. Se crean en una sola ventana:

| Pedido | Dónde | Para qué |
|---|---|---|
| P1 | PC | Vincular abierto, chat y clave |
| P2 | PC | Control: queda como invitado |
| P3 | PC | Vincular cerrado |
| P4 | PC | Cambio de cuenta y borrado de cuenta |
| P5 | Celular | Dos dispositivos y autenticación vencida |
| P6 | Celular | Cuenta que sólo usa Google (G1-B) |

1. El operador autoriza y enciende las compras invitadas en SuperAdmin. Cobertura sigue OFF.
2. Crear los seis pedidos y anotar sus códigos y la hora UTC de inicio.
3. **Apagar las compras invitadas enseguida.** Claude confirma OFF/OFF. Todas las pruebas se hacen con OFF/OFF.
4. En P1: guardar la clave de recuperación. En P1 y en P4: mandar un mensaje. El negocio contesta en P1.

Evidencia por pedido, antes y después de vincular (importes, tarifa, estado, reservas y finanzas tienen que quedar iguales):

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "C:\Leo Campos\Trabajo\deligo-testing-backups\consultar-mc6-vinculacion-testing.ps1" -Pedido <código> -InicioUtc <hora de inicio>
```

### 6.2 Pruebas

Una por vez. Ante un fallo se detiene la certificación y se diagnostica antes de seguir.

**En la PC**

| Prueba | Pasos | Resultado esperado |
|---|---|---|
| MC6-1 Vincular abierto | Iniciar sesión con A con contraseña. Antes de 10 minutos: Mis pedidos → Invitado → P1 → «Vincular a mi cuenta» → leer los avisos → «Vincular pedido» | No pide contraseña. P1 pasa a Cuenta, desaparece de Invitado y el chat sigue. El mensaje anterior dice «Enviado como invitado». El negocio lo ve igual |
| MC6-6 Expulsión del chat | Antes de confirmar MC6-1, abrir en **otra pestaña** el chat invitado de P1 y dejarlo visible | Se cierra solo. Claude verifica en Railway `revocar-acceso` con `sockets=1` y 404 posterior |
| MC6-7 Clave anterior | En Edge, sin sesión, recuperar con la clave de P1 | «No pudimos verificar esa clave» |
| MC6-5 Control | Abrir P2 en Invitado, su chat y su clave | Todo sigue como antes |
| MC6-9 Leídos simultáneos | Chat de P1 abierto en la cuenta y en el negocio; escribir a la vez en los dos | Llegan todos, sin errores ni duplicados |
| MC6-4 Pedido cerrado | El negocio **cancela** P3. Vincularlo con A | Se vincula. Sigue cancelado, con los mismos importes |
| MC6-11 Cambio de cuenta | Con A, abrir el diálogo de P4. En otra pestaña cerrar sesión e iniciar con B. Volver y tocar «Vincular pedido» | **No vincula**: avisa que cambió la cuenta y muestra la de B. Al confirmar otra vez, P4 queda en B |
| MC6-8 Borrar la cuenta | Con P4 abierto, intentar borrar B. Después el negocio cancela P4 y se borra B | Primero lo impide; después se borra. P4 no reaparece como invitado. SQL: `vinculadoEn` se conserva, cuenta vacía, mensajes asociados enmascarados |

**En el celular y dos dispositivos**

| Prueba | Pasos | Resultado esperado |
|---|---|---|
| MC6-2 Autenticación vencida | Iniciar sesión con A y esperar más de 10 minutos. Vincular P5; probar primero una contraseña incorrecta y después la correcta | Pide la contraseña; la incorrecta se rechaza. Con la correcta vuelve a «Confirmar»: **no vincula solo** |
| MC6-12 Dos dispositivos | Con A abierta también en la PC, confirmar P5 en el celular | P5 aparece en Cuenta en la PC al actualizar, y el chat funciona en los dos |
| MC6-10 Cuenta sólo Google (G1-B) | Ver §6.3 | Ver §6.3 |

Revisar además en los dos tamaños que el diálogo se lea completo y se pueda usar sin que nada lo tape.

### 6.3 MC6-10: crear contraseña por correo en una cuenta que sólo usa Google

En el celular, con P6 como invitado:
1. Entrar con Google en G y tocar «Vincular» en P6. **Esperado:** explica que hay que crear una contraseña; no ofrece
   confirmar con Google.
2. Pedir el correo, abrir el enlace y crear la contraseña. **Esperado:** el correo real llega y las sesiones de G se cierran.
   P6 sigue en Invitado.
3. Entrar en G con la contraseña nueva. **Esperado:** si el diálogo se reabre, igual hay que confirmar; no vincula solo.
4. Confirmar P6. **Esperado:** pasa a Cuenta.
5. Cerrar sesión y entrar en G con Google. **Esperado:** es la misma cuenta, con P6.

SQL de P6: misma cuenta con contraseña y Google a la vez, un restablecimiento usado y auditoría con método `password`.

**Límite:** el correo real sólo se prueba acá. Si no llega, MC6-10 queda sin certificar; no se reemplaza con otra vía.
**No se ejecutan:** MC6-0 ni la confirmación con Google de MC6-3, porque G1-A está apagada.

### 6.4 Cierre

1. El negocio cancela los pedidos que sigan abiertos (P1, P2, P5 y P6). No se marcan entregados, para no generar tarifa.
2. Consulta final con `-InicioUtc`: todas las invariantes en 0, ninguna sesión invitada revocada por vincular y OFF/OFF.
3. Claude revisa en Railway los 401, 404 y 409 esperados, sin 5xx y sin datos sensibles en los registros.
4. Registro en `GIT_DEPLOY_HISTORY.md`, `COMPLETED_TASKS.md` y los handoffs.

> **Las consultas de C5 cambian de significado.** «Pedidos invitados con cuenta» debía dar 0; desde C6 es normal que no.
> Usar la consulta de C6.

## 7. Rollback y sus límites

| Situación | Qué hacer |
|---|---|
| Falla el conteo, el respaldo o el ensayo | No se promueve. TESTING no cambió |
| Falla la compilación o la migración | Railway conserva el despliegue anterior. Antes de reintentar, comprobar en sólo lectura si M84 figura como fallida y si dejó objetos. No marcarla a mano como resuelta |
| M84 aplicada y el monolito nuevo no arranca | Sigue el anterior, compatible con M84. Corregir hacia adelante |
| Falla después de desplegar | **Corrección hacia adelante** en la rama funcional, con CI y nuevo fast-forward |
| Problema grave de vinculación | Confirmar OFF/OFF y, con autorización, un commit que oculte el botón o cierre la ruta |

**Límites:**
- **No usar «Rollback» de Railway** una vez activo el monolito nuevo: todos los despliegues anteriores están por debajo del
  piso. Con ellos no se podrían borrar cuentas con mensajes asociados; M84 lo impide para no perder la asociación.
- **No hay un interruptor propio para vincular.** Apagar las compras invitadas no lo detiene: se puede vincular con OFF/OFF.
- **Una vinculación no se deshace**, ni desde la aplicación ni con SQL: los triggers lo impiden.
- **Restaurar el respaldo** pierde todo lo escrito después y exige volver también al código anterior. Es el último recurso y
  necesita una autorización aparte.
- **Quitar M84** no está previsto (diseño C6 §9.2).

## 8. Condiciones para dar por certificada la etapa 8

- Respaldo, ensayo y Postdeploy en `PASS`; los dos servicios en el SHA promovido; 84 migraciones; OFF/OFF.
- MC6-1, MC6-2 y MC6-4 a MC6-12 aprobadas por el operador, con su evidencia SQL y de Railway.
- Sin cambios de importes, tarifa, stock ni finanzas por vincular.

Certificar C6 **no autoriza** Production. Siguen pendientes C7, F19-D, F-LEGAL-01, F-LEGAL-02 y el respaldo de Production que
vence el 11/01/2027 (F-OPS-01).
