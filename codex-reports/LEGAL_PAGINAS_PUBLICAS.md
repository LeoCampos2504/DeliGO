# LEGAL-PAGINAS-PUBLICAS — Páginas legales públicas y textos verificados contra el código

**Estado:** CANDIDATA PARA REVISIÓN INDEPENDIENTE, con los ajustes de la primera revisión (§7, 2026-12-20), de la segunda (§8, 2026-12-22) y el estado legal con el inventario de proveedores (§9, 2026-12-22). **No autorizada para publicar**; bloqueada por la identificación del responsable (§8.3). La revisión técnica de los textos no es una certificación jurídica. Rama `codex/legal-paginas-publicas`, worktree
`C:\Leo Campos\Trabajo\deligo-legal`, creada desde `main` (`35c3b2d8`). Línea de trabajo independiente de T7-F19: no
contiene ningún commit de la rama funcional `codex/t7-f19-c-acceso-invitado` y no está promovida a `testing-codex` ni a
`main`.

**Motivo:** la verificación de marca de Google exige que la política de privacidad sea pública y esté enlazada desde la
página principal. El dominio `deligo.ar` ya está verificado en Google Search Console (operador; el registro TXT se
conserva). `contacto@deligo.ar` funciona (el operador probó envío y recepción). No se tocó Google Cloud, Cloudflare,
variables ni interruptores.

## 1. Qué cambia

- **Páginas públicas, sin cuenta ni sesión:** `/legal/terminos`, `/legal/privacidad` y `/legal/cookies`, con un layout
  propio (logo `public/icon-cliente-192x192.png`, «Volver al inicio», enlaces entre documentos y contacto). Reutilizan
  `TermsContent`, `PrivacyContent` y `CookiesContent` de `src/components/shared/legal-content.tsx`: el texto es el mismo
  que muestran los diálogos de registro, el consentimiento de Google y el perfil. El proxy no protege `/legal`.
- **Enlaces al pie del inicio de `/cliente`:** «Términos y condiciones · Privacidad · Cookies», fuera de toda condición
  de sesión (componente `src/components/shared/legal-footer-links.tsx`).
- **Correo de contacto:** `soporte@deligo.app` → `contacto@deligo.ar` en Privacidad, Cookies y el botón «Email soporte»
  del perfil del cliente.
- **Versionado:** sólo cambió la Política de Privacidad. `CURRENT_PRIVACY_VERSION` pasa de `2026-09` a `2026-12`, con
  «Última actualización: Diciembre 2026». `CURRENT_TERMS_VERSION` sigue en `2026-09`: Términos no cambió. La Política
  de Cookies no tiene versión registrada; su fecha pasa de «Marzo 2025» a «Diciembre 2026».

## 2. Afirmaciones contrastadas con el código

| Tema | Texto anterior | Código actual (`main`) | Texto nuevo |
|---|---|---|---|
| Contraseñas | «encriptadas con PBKDF2 (100,000 iteraciones)» y «contraseña (encriptada)» | `src/lib/auth.ts`: PBKDF2-HMAC-SHA256 con sal aleatoria; hashes nuevos con 600.000 iteraciones; los de 100.000 se re-hashean al iniciar sesión (`auth/login/route.ts`) | Hash, nunca texto plano; 600.000 nuevas, 100.000 anteriores actualizadas al iniciar sesión |
| Google | «recibimos tu nombre y email» | Alcance `openid email profile`; se exige `email_verified`; se guardan `nombre`, `email` y `googleId` (`sub`); la foto llega pero no se guarda | Nombre, email, verificación del email e identificador de la cuenta de Google; sin contraseña de Google ni foto |
| Identificador del navegador | No se mencionaba | Cookies `deligo_device` y `deligo_operativo_device`: 32 bytes aleatorios, httpOnly, ~1 año, para seguridad y prevención de abusos | Mencionado en Privacidad (datos de dispositivo) y en Cookies |
| Cookies | Listaba `deligo-auth`, `deligo-nav`, `deligo-cart` y `theme` como cookies | Esas claves son `localStorage` (`deligo-cart-v2`, `deligo-theme`); las cookies reales son de sesión, terminal, mesa, dispositivo y temporales de Google y push | Inventario real de cookies (todas propias, esenciales y httpOnly, con su duración) y una sección aparte de almacenamiento local |
| Terceros | Sin cookies de seguimiento | No hay scripts de analítica ni de publicidad | Igual; se aclara que la página de Google usa sus propias cookies al ingresar con Google |
| Contacto | `soporte@deligo.app` | — | `contacto@deligo.ar` |

La prueba `legal-public-pages.test.tsx` ata cada afirmación a su fuente: si el código cambia (otra cookie, otro número
de iteraciones, otro dato de Google), la prueba falla. Para las cookies recorre todo `src` y exige que cada nombre de
cookie que crea el código figure en la política, salvo las del panel interno de SuperAdmin.

Los puntos que esta sección dejaba sin verificar (plazos, exportación, edad, base legal, proveedores y cambios) se
contrastaron en la segunda pasada: ver §7.

## 3. Aceptaciones y revisión legal antes de publicar

- **No se registra ninguna aceptación.** `LegalAcceptance` es de sólo inserción: cada fila existente conserva la versión
  que el usuario aceptó (`2026-09`). Desde el despliegue, los registros nuevos (formulario y consentimiento de Google)
  guardan `privacyVersion = 2026-12`. No hay flujo de reaceptación y esta tarea no agrega uno.
- **Requieren revisión legal:**
  1. Si los cambios de Privacidad son «significativos» en el sentido de su punto 11 (que promete avisar por email o en
     la app). Los dos nuevos son la mención del identificador de la cuenta de Google y del identificador del navegador.
     Si lo son, falta decidir el aviso o la reaceptación de las cuentas existentes antes de publicar.
  2. La base legal del identificador del navegador (seguridad y prevención de abusos) y si alcanza con informarlo.
  3. Que la política declare sólo cookies esenciales y no ofrezca un banner de consentimiento.
  4. Los puntos de la sección 2 que no se verificaron en esta tarea.
- **Antes de que T7-F19 llegue a Production**, la política tiene que incorporar las compras sin cuenta (sesión invitada,
  acceso, recuperación, chat y retención), junto con F19-D y C7. Esta rama no las menciona, porque no están en
  Production.

## 4. Pruebas

- **Nueva:** `src/components/shared/legal-public-pages.test.tsx` (11 casos). Renderiza las tres páginas y el layout,
  verifica que el proxy no protege `/legal`, que los enlaces del inicio no dependen de la sesión y que cada texto
  coincide con su fuente (§2).
- **Contratos existentes:** `register-legal-acceptance-static-contract` (actualiza la versión fijada de Privacidad a
  `2026-12`; Términos sigue en `2026-09`), `legal-content-pricing-disclosure-static-contract` (la dirección de contacto
  pasa a `contacto@deligo.ar` y ahora exige que sea la única del documento), `legal-content-founder-program` y
  `google-oauth-consent-gate-static-contract`. Los cinco archivos se agregaron al CI (no estaban).
- **Local:** 57/57 en esos cinco archivos. 256/257 en las 18 pruebas estáticas que leen los archivos tocados. La única
  falla es `use-push-notifications-static-contract`, preexistente: ese hook y su prueba son idénticos en `main`, y la
  prueba no está en el CI. TypeScript y ESLint sin errores.
- **Revisión visual local** (servidor de desarrollo de esta rama, sin base de datos ni `.env`):
  - Escritorio: las tres páginas responden 200 sin sesión y los enlaces entre documentos y el `mailto:` funcionan. En
    `/cliente`, el pie se ve con el botón «Ingresar» (sin sesión) y no lo tapa nada.
  - Móvil (375×812): los tres enlaces entran en una línea. En la primera visita los tapa el aviso de instalación de la
    PWA, que se puede cerrar; después quedan visibles. «Privacidad» abre la página, sin desborde horizontal.
  - Los errores 401 y 500 de la consola vienen de las APIs de datos de `/cliente`, que no tienen base de datos en este
    worktree. Las páginas legales no hacen solicitudes.

## 5. Propuesta de certificación RC/PREPROD (sin interferir con TESTING)

TESTING corre la rama funcional de F19, así que esta rama no puede certificarse ahí sin mezclarse con F19. Se proponen
dos opciones, a elección del operador:

- **A (recomendada, sin infraestructura nueva):** las páginas son estáticas, no leen datos ni cambian el esquema.
  1. Build de producción local de esta rama (el CI no ejecuta `next build`; Railway lo hace al desplegar): hecho, ver §7.8.
  2. Certificación manual sobre un build local de producción de esta rama (`next build` + `next start`, sin `.env` ni
     base de datos): las tres URLs, el pie de `/cliente` y la vista móvil.
  3. Con autorización explícita: fast-forward de `main` a la candidata y verificación técnica en Production. Las tres
     URLs responden 200 sin sesión, el pie aparece en `/cliente` del dominio de Production, `/api/auth/register` sigue
     respondiendo y Railway no muestra errores 5xx nuevos.
  4. Después, `main` se integra en la rama de F19 con un merge antes de su próxima promoción.
- **B:** un entorno temporal de Railway (por ejemplo `preprod-legal`) que despliegue esta rama, con su propia base de
  datos vacía y sin secretos de Production, y que se elimine después. Requiere autorización para crear el entorno y sus
  variables, y no aporta más evidencia que A para páginas estáticas.

En los dos casos, el operador envía la verificación de marca en Google después de que las páginas estén públicas en
Production.

## 6. Excepción al flujo de una sola rama

`DEVELOPMENT_WORKFLOW.md` pide una única rama funcional activa y certificar en TESTING antes de Production. Esta rama es
una excepción autorizada por el operador (2026-12-20): línea independiente desde `main`, con commits, pruebas y
documentación separados de F19. Su paso a Production necesita una autorización aparte.

## 7. Ajustes de la primera revisión independiente (2026-12-20)

### 7.1 Ley 25.326: qué pide y cómo queda el texto

Fuente: texto original de la ley en argentina.gob.ar (`/normativa/nacional/ley-25326-64790/texto`; InfoLEG no respondió).
No se revisaron decretos reglamentarios ni disposiciones de la autoridad de control.

| Artículo | Qué pide (paráfrasis) | Estado del texto |
|---|---|---|
| 2 (definiciones) | Dato personal: información de personas determinadas o determinables | El identificador del navegador pasa a describirse como seudónimo: no revela el nombre, pero se asocia a la cuenta al registrarse, iniciar sesión o pedir (`register`, `login`, `pedidos`), y desde ahí es dato personal. Corregido en Privacidad y Cookies; ya no dice «no contiene datos personales» |
| 5 (consentimiento) | Libre, expreso e informado, por escrito o equiparable; excepciones del 5.2, entre ellas la relación contractual necesaria (inc. d) | Base legal reescrita: consentimiento al registrarse y, para lo necesario para el pedido, la relación contractual (5.2.d). Se quitó «intereses legítimos», que no es una base de esta ley |
| 6 (información al recabar) | a) finalidad y destinatarios; b) existencia del archivo, identidad y domicilio del responsable; c) obligatoriedad de las respuestas; d) consecuencias de no darlas; e) derechos de acceso, rectificación y supresión | a) finalidades y destinatarios con nombre (negocios, repartidor, proveedores); c) y d) agregadas (sin los datos obligatorios no hay cuenta ni pedido); e) con plazos. **b) incompleto: faltan los datos del responsable (§7.2)** |
| 12 (transferencia internacional) | Prohibida a países sin protección adecuada, salvo excepciones | Se nombran los proveedores y se informa que pueden procesar fuera de Argentina. Se quitó «DeliGO procura garantías adecuadas» (no hay contratos ni cláusulas verificados). **Decisión legal (§7.3)** |
| 14 (acceso) | Respuesta en 10 días corridos; gratuito cada 6 meses salvo interés legítimo | Agregado, con «Exportar mis datos» (existe: `GET /api/cliente/cuenta`) como vía inmediata |
| 16 (rectificación y supresión) | 5 días hábiles; no procede si perjudica a terceros o hay obligación legal de conservar | Agregado. La conservación describe lo que hace `client-account-deletion.ts` |
| 21 (registro) | Inscribir las bases destinadas a dar informes; el art. 24 alcanza a archivos no personales de particulares | **Decisión legal (§7.3)** |

### 7.2 Datos del responsable que faltan (los provee el operador; no se inventaron)

El art. 6.b exige informar la identidad y el domicilio del responsable. Hoy el texto dice sólo «DeliGO … Nuestro
domicilio legal se encuentra en la República Argentina». Falta:
1. **Nombre o razón social del titular** (persona humana o sociedad) que opera DeliGO.
2. **CUIT** (si se decide publicarlo).
3. **Domicilio legal completo** (calle, número, localidad, provincia).
4. **Número de inscripción** en el registro de bases de datos de la autoridad de control, si corresponde (§7.3).

Hasta tenerlos, §1 de Privacidad queda como está. Publicar datos de una persona humana requiere su autorización expresa.

### 7.3 Decisiones legales pendientes antes de publicar

1. **Cambios significativos y aceptaciones:** si los cambios de Privacidad 2026-12 son significativos (Google, identificador
   del navegador, proveedores con nombre, plazos). La política dice ahora que esos cambios se avisan por email o en la app
   antes de entrar en vigencia: **no hay un mecanismo automático**; el aviso sería manual (o una tarea de código aparte).
   Las aceptaciones existentes conservan `2026-09`; no se registra ninguna.
2. **Transferencias internacionales (art. 12):** Railway, Cloudinary, Resend, Google, los servicios push y OpenStreetMap
   pueden procesar fuera del país. Falta decidir si alcanza con informar y consentir o si hacen falta cláusulas
   contractuales con cada proveedor, y en qué región está la base de Railway.
3. **Registro de la base (art. 21) y leyenda de la autoridad de control:** si corresponde inscribir la base y publicar el
   número y la leyenda que exige la autoridad (hoy la AAIP; confirmar).
4. **Edad mínima:** Términos y Privacidad dicen 13 años; **el código no verifica la edad**. Falta decidir la edad (capacidad
   para contratar y consentimiento de menores) y si se pide una declaración en el registro.
5. **Cookies esenciales sin banner:** confirmar que no hace falta consentimiento aparte.
6. **Bloqueos y seudónimos:** se informa que un bloqueo puesto por un negocio se conserva tras la baja, asociado al
   identificador del navegador, para evitar que se eluda; confirmar la base y el plazo.

### 7.4 Contraste con el código (lo que el texto promete y el código cumple)

| Tema | Código (`main`) | Texto nuevo |
|---|---|---|
| Baja de cuenta | Inmediata (`deleteClientAccountInTransaction`), bloqueada si hay un pedido en curso; borra cuenta (con `googleId`), direcciones, favoritos, sesiones, notificaciones y tokens de recuperación; pedidos y reseñas con «Usuario eliminado», sin teléfono ni dirección; mensajes del cliente → «Mensaje no disponible» sin archivos; bloqueos conservados sin nombre con el identificador del navegador; `LegalAcceptance` se conserva | Lo mismo. Se quitaron «dentro de los 30 días» y «datos fiscales durante 5 años» (el código no aplica esos plazos; DeliGO no es el vendedor) |
| Exportación | `GET /api/cliente/cuenta` y «Exportar mis datos» en el perfil: perfil, direcciones, favoritos, pedidos e ítems, reseñas | «Descargar una copia de los datos principales…» con ese alcance, sin decir «todos» |
| Promociones | No hay envíos promocionales (email ni push) | Se quitó «promociones relevantes»; queda pedidos y avisos de cuenta |
| Proveedores | `resend` (`src/lib/email.ts`), `cloudinary`, `web-push`, Nominatim/OpenStreetMap desde el navegador (`address-map-picker`, `location-map-picker`), Google OAuth, Railway | Nombrados |
| Datos de Google | Se guardan nombre, email y `googleId`; no se lee nada más; se borra con la cuenta | Uso sólo para la cuenta, sin compartir con negocios ni terceros, borrado con la cuenta, revocable desde Google |
| Repartidor | `/api/repartidor/pedidos` devuelve nombre, teléfono y dirección del pedido | Informado |

**Hallazgo F-LEGAL-01 (no corregido, fuera del alcance de textos):** la baja de cuenta no borra las suscripciones push de
la cuenta (`PushSubscription` con `ownerType/ownerId`). La política no promete borrarlas. Corregir en una tarea de código
aparte (borrarlas en `deleteClientAccountInTransaction`) o informarlo. **Obligatorio antes de Production de F19** (§8.4).

### 7.5 Portada pública

`/cliente` (adonde redirige `/`) suma al pie, sin condición de sesión, un párrafo que identifica a DeliGO, explica su
finalidad (pedidos a restaurantes y comercios, envío o retiro; gestión de pedidos y entregas para negocios), menciona el
ingreso con Google y enlaza la Política de Privacidad (`DeligoAboutBlurb`). **Confirmar con el operador** qué URL figura
como página principal en la pantalla de consentimiento de Google: tiene que ser la que muestra este contenido.

**Limitación anterior a este cambio:** `/cliente` se arma en el navegador; su HTML inicial (sin JavaScript) no trae el
contenido de la portada, tampoco este párrafo ni los enlaces. Un revisor con navegador los ve; un rastreador sin
JavaScript, no. Las páginas `/legal/*` sí son HTML estático completo. Si Google lo objeta, la alternativa es un pie
renderizado en el servidor (tarea aparte). **Resuelto en §8.2.**

**Aviso de instalación de la PWA:** en móvil tapaba el texto de las páginas legales. `InstallPrompt` ya no se muestra
en `/legal` ni `/legal/*` (`isLegalPublicRoute`, mismo patrón que `/mozo`); el resto de las rutas no cambia.

### 7.6 Pruebas de esta pasada

`legal-public-pages.test.tsx` pasa de 11 a 17 casos (incluye la exclusión del aviso de instalación en `/legal`): identificador seudónimo atado a `register`, `login` y `pedidos`;
proveedores atados a sus imports; la baja atada a `client-account-deletion.ts` y sin «30 días», «5 años», «intereses
legítimos», «promociones relevantes» ni «garantías adecuadas»; exportación y plazos; portada sin condición de sesión.
Locales: los cinco archivos legales en verde (la integración `legal-acceptance-versioning` necesita base y corre en el
CI); `mesa-cliente-cuenta-panel` falla sólo cuando se corre junto con otros archivos y pasa sola (10/10), sin relación
con este cambio. TypeScript sin errores fuera de `.next/dev/types` (generado por el servidor de desarrollo local, ignorado
por Git); ESLint sin errores.

### 7.8 Build de producción local y revisión visual (2026-12-20)

`next build --webpack` sin `.env` ni base de datos: termina sin errores; `/cliente`, `/legal/terminos`,
`/legal/privacidad` y `/legal/cookies` salen prerenderizadas como estáticas. Con `next start` (puerto local 3912):
- Las tres páginas legales responden 200 sin sesión y su HTML ya trae el texto (sin depender de JavaScript).
- Escritorio: el pie de `/cliente` muestra el párrafo de DeliGO y «Términos y condiciones · Privacidad · Cookies».
- Móvil (375×812): `/legal/privacidad` sin el aviso de instalación y sin desborde horizontal; `/cliente` con el
  párrafo, los tres enlaces y sin desborde; el aviso de instalación sigue apareciendo en `/cliente`, como antes.
- Los 401 y 500 de la consola vienen de las APIs de datos de `/cliente`, sin base de datos en este build local.

### 7.7 Procedimiento de publicación independiente y vuelta atrás

**Publicación** (sólo con autorización explícita del operador para Production):
1. CI verde de la candidata en `codex/legal-paginas-publicas` y revisión independiente aprobada.
2. Datos del responsable incorporados (§7.2) y decisiones de §7.3 tomadas; nuevo commit, CI y revisión.
3. Comprobar que `main` sigue en `35c3b2d8` (o que la candidata desciende del `main` vigente).
4. `git push origin <sha-candidata>:main` por fast-forward, sin force. Railway despliega Production solo.
5. Verificación técnica en Production: despliegue SUCCESS con el SHA; `/legal/terminos`, `/legal/privacidad` y
   `/legal/cookies` con 200 sin sesión; el pie y el párrafo de `/cliente`; `/api/auth/register` responde; sin 5xx
   nuevos en Railway.
6. El operador envía la verificación de marca en Google.
7. Antes de la próxima promoción de F19, `main` se integra en `codex/t7-f19-c-acceso-invitado` con un merge.

**Vuelta atrás:** los cambios son de texto e interfaz, sin migraciones, variables ni datos. Si algo falla:
1. En Railway, «Redeploy» del despliegue anterior de Production (el de `35c3b2d8`): restaura el servicio en minutos, sin
   tocar Git.
2. Después, un commit de reversión en `main` (`git revert` del commit legal, sin force) para que Git y Production
   coincidan.
3. Las aceptaciones registradas con `privacyVersion = 2026-12` mientras estuvo publicada se conservan (`LegalAcceptance`
   es de sólo inserción): reflejan lo que el usuario aceptó, y no se borran ni reescriben.
4. Si la verificación de marca ya se envió, avisar a Google o reenviarla cuando las páginas vuelvan a estar públicas.

## 8. Ajustes de la segunda revisión independiente (2026-12-22)

### 8.1 Textos
- **Identificador de Google:** «no se comunica a los negocios ni se usa para fines distintos de la autenticación; como el resto
  de los datos de tu cuenta, se guarda en la base de datos que aloja nuestro proveedor de infraestructura». Ya no dice «no se
  comparte con otros terceros», que negaba el tratamiento del proveedor (Railway).
- **Eliminación inmediata y lo que termina después:** la baja sigue siendo inmediata para lo que borra la transacción. Un
  párrafo aparte informa lo posterior, tal como lo hace el código o la infraestructura, sin plazos ni finalidades que no se
  puedan garantizar: los archivos adjuntos del chat se borran del almacenamiento en un proceso posterior con reintentos
  (`queueChatAttachmentDeletionJobs` en la transacción y `processPendingChatAttachmentDeletions` en el mantenimiento); las
  copias de seguridad del proveedor pueden contener los datos hasta que se renuevan; los registros técnicos del servicio y
  de los proveedores (p. ej., emails enviados) se conservan lo que cada uno los mantiene. «Notificaciones» pasa a
  «notificaciones dentro de la aplicación» y se indica cómo desactivar las push en el navegador, **sin prometer su borrado**
  (F-LEGAL-01).
- **§1 Responsable:** se quitó «Nuestro domicilio legal se encuentra en la República Argentina» (no hay domicilio legal
  definido). Queda «DeliGO es una plataforma que opera en la República Argentina» y el contacto, con un comentario en el
  código que marca la identificación formal como pendiente antes de publicar.
- **Términos §10:** «marcas … son propiedad de la plataforma» pasa a «el diseño, el nombre, el logo y el contenido de DeliGO
  pertenecen a su titular» (la marca no está registrada).
- Sin cambios en la edad mínima (13 años; el código no la verifica) ni restricciones nuevas, por indicación del operador.
- `contacto@deligo.ar` se mantiene como contacto público (recepción y reenvío comprobados por el operador).

### 8.2 Portada: descripción y enlaces en el HTML inicial
**Causa:** `/cliente` lee los parámetros de la URL (`useSearchParams`) dentro de un `<Suspense>`; en el prerender estático
Next.js sólo guarda el esqueleto de carga, así que el HTML inicial no traía la descripción ni los enlaces.
**Cambio:** `PortadaLegalFooter` (descripción + enlaces) se usa en el contenido y también en ese esqueleto. Sin contenido
duplicado en pantalla (Suspense reemplaza el esqueleto por el contenido) y sin cambios de navegación, de sesión ni de
rutas. Una prueba fija los dos usos y que ninguno depende de la sesión. Verificación con el build de producción: §8.5.

### 8.3 Situación legal actual (informada por el operador) y lo que falta para publicar
DeliGO **no está constituida como sociedad** y **la marca no está registrada**; sólo está registrado el dominio
`deligo.ar`. Por eso los textos no nombran razón social, CUIT, domicilio legal ni número de inscripción, y no afirman
ningún registro ante organismos. La identificación formal del responsable del tratamiento sigue pendiente y bloquea la
publicación.

**Si al principio operás como persona física**, lo que podría corresponder (a confirmar con asesoría legal; no es una
certificación jurídica):
1. **Identificación del responsable** (Ley 25.326 art. 6 b): nombre y apellido del titular y un domicilio donde ejercer
   los derechos. Publicarlo requiere tu autorización expresa; puede evaluarse un domicilio constituido o profesional.
2. **Inscripción fiscal** de la actividad (CUIT y régimen ante ARCA, p. ej. monotributo), si se cobra por el servicio;
   publicar el CUIT es una decisión aparte.
3. **Registro de la base de datos** (art. 21) ante la autoridad de control (hoy la AAIP; confirmar si corresponde para
   esta base y con qué número y leyenda).
4. **Defensa del consumidor** (Ley 24.240 y normas de comercio electrónico): identificación del proveedor en el sitio y
   las obligaciones que correspondan al servicio.
5. Si más adelante se constituye una sociedad: reemplazar la identificación, revisar la titularidad de la base y de los
   contratos con proveedores, y actualizar las páginas con una nueva versión.

**Decisiones legales que siguen pendientes** (sin cambios en esta pasada): registro ante la AAIP, transferencias
internacionales (art. 12; región de la base en Railway), edad mínima, cookies esenciales sin banner, notificación de
cambios significativos (hoy manual) y conservación de los bloqueos tras la baja (§7.3).

### 8.4 F-LEGAL-01: obligatorio antes de Production de F19
La baja de cuenta no borra las suscripciones push (`PushSubscription` de la cuenta). Queda **obligatorio antes de que F19
llegue a Production** (registrado también en los hallazgos de F19). Los textos no prometen ese borrado; si las páginas se
publicaran antes de corregirlo, siguen siendo fieles.

### 8.5 Verificación de Google (estado informado por el operador)
Confirmado: `deligo.ar` verificado en Search Console (el TXT de Cloudflare se conserva), correo de contacto operativo,
logotipo preparado, advertencia de contactos esenciales resuelta. Falta: verificar la marca en Google Cloud (habilita las
declaraciones de duración de sesión, necesarias para G1-A). URLs previstas, **todavía no autorizadas para publicarse**:
página principal `https://deligo.ar/cliente`, Privacidad `https://deligo.ar/legal/privacidad`, Términos
`https://deligo.ar/legal/terminos` y Cookies `https://deligo.ar/legal/cookies`.

### 8.6 Pruebas y build de esta pasada
- `legal-public-pages.test.tsx`: 17 → 20 casos (pie en el esqueleto de /cliente, identificador de Google, no se inventa
  responsable ni marca registrada) más las aserciones nuevas de la baja (proceso posterior de adjuntos, sin prometer el
  borrado de las push). Con `install-prompt.test.ts`: 33/33, dos veces. La prueba de cookies, que recorre todo `src`,
  tuvo un timeout de 5 s en una primera corrida en frío; se le dio un margen de 20 s, sin cambiar lo que comprueba.
- Tipos sin errores fuera de `.next` (generado por el build e ignorado por Git); ESLint 0.
- `next build --webpack` sin `.env` ni base: exit 0; `/cliente` y las tres páginas legales, estáticas. Con `next start`:
  las cuatro rutas responden 200 sin sesión; **el HTML inicial de `/cliente` ya contiene la descripción de DeliGO y la
  navegación «Documentos legales»** con el enlace a Privacidad; el de Privacidad trae los textos nuevos (identificador de
  Google, tareas posteriores a la baja). En el navegador, escritorio (1024 px) y móvil (375 px): un solo pie después de
  hidratar, sin desborde horizontal; Privacidad en móvil sin el aviso de instalación.

## 9. Estado legal, inventario de proveedores y revisión de pendientes (2026-12-22)

No es una certificación jurídica. Lo marcado CONFIRMADO sale del código de esta rama o de lo informado por el operador;
lo marcado PENDIENTE no se verificó y no se presenta como resuelto. Que un proveedor tenga una política de privacidad
**no** resuelve una transferencia internacional.

### 9.1 Avances informados por el operador
- Inscripción ante la AAIP como **responsable privado de bases de datos, persona humana**, con constancia y código RL en
  poder del operador (no se incorporan al repositorio, como tampoco CUIT, domicilio, teléfono ni documentación).
- **Solicitud de inscripción de la base de datos de DeliGO presentada; aprobación definitiva PENDIENTE.** Las páginas no
  afirman ninguna inscripción ni número.
- `deligo.ar` verificado; `contacto@deligo.ar` funciona. DeliGO no está constituida como sociedad ni tiene marca registrada.
- La base PostgreSQL de Production en Railway está en la región de San Francisco, Estados Unidos.

Efecto: el punto 3 de §8.3 (registro de la base) pasa de «decidir si corresponde» a «presentado, pendiente de aprobación».
Con la aprobación habrá que decidir si se publica el número y con qué texto (requiere autorización). La identificación
del responsable en las páginas (nombre y un domicilio para ejercer los derechos) sigue pendiente y bloquea la publicación.

### 9.2 Inventario de proveedores que reciben o procesan datos personales

| Proveedor | Función | Datos que recibe | Quién los envía | País | Garantía contractual |
|---|---|---|---|---|---|
| Railway | Hosting de la aplicación, del servicio de chat y de PostgreSQL | Todo lo que guarda la base (cuentas, hashes de contraseñas, direcciones, pedidos, chat, sesiones, suscripciones push, auditoría) y los registros HTTP del servicio (incluyen la IP del cliente) | Servidor | EE. UU. (San Francisco): PostgreSQL, aplicación, chat y servicios programados, CONFIRMADO por el operador en Railway Production | PENDIENTE: el DPA requiere firma (§10.2) |
| Cloudinary | Imágenes públicas (productos, logos) y adjuntos privados del chat | Fotos y PDF que sube el usuario; los comprobantes pueden incluir nombre, alias o CBU y montos | Servidor | EE. UU. por defecto según su DPA; región de la cuenta PENDIENTE | PENDIENTE: el DPA acompaña un formulario de pedido (§10.2) |
| Resend | Emails transaccionales | Email, nombre y contenido del mensaje (verificación, restablecimiento); metadatos de envío en sus registros | Servidor | Operación principal en EE. UU. según su DPA | DPA incorporado a sus términos (§10.2); PENDIENTE la ley argentina y el plazo de sus registros |
| Google | Inicio de sesión con Google | Nombre, email, email verificado e identificador (`sub`); Google ve el inicio de sesión | Navegador y servidor | PENDIENTE | PENDIENTE: términos de las API y política de datos de usuario (verificación de marca en curso) |
| Servicios push de cada navegador (Google, Mozilla, Apple, Microsoft) | Entrega de notificaciones | Identificador de la suscripción y metadatos de entrega; el contenido viaja cifrado con las claves de la suscripción (`web-push`) | Servidor | PENDIENTE (depende del navegador) | Sin contrato directo; PENDIENTE de evaluación legal |
| OpenStreetMap (mapas y Nominatim) | Mosaicos del mapa y búsqueda inversa de direcciones | IP y navegador; zona del mapa vista; coordenadas elegidas | Navegador | PENDIENTE | Sin contrato; sólo políticas de uso (además limitan el uso intensivo: riesgo operativo) |
| unpkg | Íconos de los marcadores del mapa, sólo en el panel del negocio | IP y navegador del personal del negocio | Navegador | PENDIENTE | Sin contrato |
| Cloudflare | DNS de `deligo.ar` (TXT de verificación) | Si el proxy está activo, todo el tráfico en tránsito; si sólo es DNS, consultas de nombre | — | PENDIENTE (confirmar si el proxy está activo) | PENDIENTE |
| Correo de `contacto@deligo.ar`: Cloudflare Email Routing (reenvía) y Gmail de negocios del operador (almacena) | Atención de consultas y de pedidos de derechos | Identidad y contenido de cada pedido | — | CONFIRMADOS los proveedores; países PENDIENTES | PENDIENTE: confirmar si el buzón es Google Workspace (con contrato de tratamiento) o una cuenta gratuita |
| Programador externo de tareas (activo: ejecuciones del 22 y 23/12/2026) | Llama a `/api/chat/cleanup` | Ningún dato personal: recibe sólo cantidades. Conoce el secreto de la tarea | — | PENDIENTE: nombre del servicio (§10.3) | No aplica a datos personales |
| GitHub | Código y CI | Ningún dato de usuarios: el CI usa bases efímeras con datos ficticios | — | — | No aplica |

**No hay** analítica, publicidad, píxeles ni fuentes de Google en tiempo de ejecución (Nunito se sirve desde la propia
aplicación). Residuos sin flujo de datos, para una limpieza aparte: la CSP todavía permite `fonts.googleapis.com` y la
dependencia `z-ai-web-dev-sdk` está declarada pero no se importa. Mercado Pago aparece sólo como etiqueta de medio de
pago; no hay integración.

### 9.3 Plazos efectivos de conservación

| Dato | Plazo efectivo | Estado |
|---|---|---|
| Cuenta (nombre, email, teléfono, contraseña, `sub` de Google), direcciones, favoritos, sesiones, notificaciones en la app | Hasta la baja; la baja es inmediata | CONFIRMADO (código y pruebas) |
| Pedidos y reseñas | Se conservan anonimizados («Usuario eliminado», sin teléfono ni dirección), sin plazo definido | DECISIÓN PENDIENTE: plazo |
| Texto del chat | Se reemplaza en la baja («Mensaje no disponible»); si no hay baja, sin plazo definido | DECISIÓN PENDIENTE: plazo |
| Adjuntos del chat | En la baja, borrado posterior con reintentos (outbox). Además existe `/api/chat/cleanup`, que borra los archivos de más de 10 días si una tarea programada lo llama | Ningún servicio de Railway la ejecuta; la llama un programador externo. Ejecuciones comprobadas el 22 y el 23/12/2026, sin archivos para borrar: el borrado físico con adjuntos reales no se ensayó (§10.3). Las páginas no prometen los 10 días |
| Suscripciones push | Sobreviven a la baja (F-LEGAL-01) | ABIERTO; obligatorio antes de Production de F19 |
| Bloqueos puestos por negocios | Se conservan tras la baja, asociados al identificador del navegador, sin plazo | DECISIÓN PENDIENTE: base y plazo |
| Aceptación de los documentos | Se conserva como constancia | DECISIÓN PENDIENTE: plazo |
| Registros HTTP de Railway (incluyen IP) y de los proveedores | Railway, según el plan: 3 días (Free), 7 (Trial y Hobby), 30 (Pro), hasta 90 (Enterprise). Los demás, según su política | PENDIENTE: plan contratado y plazos de Resend y Cloudinary |
| Copias de seguridad de la base (Railway) | Un respaldo manual del 12/12/2026, vence el 11/01/2027. Sin programación automática en ese volumen | CONFIRMADO por el operador. Riesgo abierto: §10.5 |
| Copias de Cloudinary | Puede conservar copias por sus rutinas de respaldo; el DPA no fija un plazo para ellas | Sin plazo publicado |
| Respaldos manuales hechos durante el desarrollo | Son de TESTING (datos de QA), guardados en el equipo del operador | CONFIRMADO; decidir su retención |

### 9.4 Formulario AAIP, funcionamiento y páginas
No tuve acceso al formulario presentado. Lista para que el operador lo contraste:
1. **Ubicación de la base:** EE. UU. Si el formulario dice Argentina o no informa transferencias, habrá que rectificarlo.
2. **Cesiones y transferencias:** los proveedores de §9.2 con sus países; los negocios y repartidores reciben nombre,
   teléfono y dirección de entrega de cada pedido.
3. **Categorías de datos:** identificación y contacto, direcciones y coordenadas, pedidos, chat (texto libre y archivos,
   que pueden contener datos financieros o de cualquier tipo), dispositivo e identificador del navegador, IP en los
   registros. DeliGO no pide datos sensibles, pero el chat libre puede recibirlos.
4. **Finalidades, plazos (§9.3), medidas de seguridad y edad mínima (13 años).**
5. **Compras sin cuenta (F19):** no están en Production. Si el formulario no las describe, habrá que actualizarlo
   cuando F19 llegue a Production (ver F-LEGAL-02).

### 9.5 Puntos revisados
- **F-LEGAL-01:** sigue abierto y obligatorio antes de Production de F19; las páginas no prometen borrar las suscripciones.
- **F-LEGAL-02 (nuevo, obligatorio antes de Production de F19):** esta rama sale de `main` y describe sólo lo que está
  en Production (una prueba impide mencionar compras sin cuenta). F19 agrega la cookie `__Host-deligo_invitado`, el alias
  del comprador sin cuenta, la ventana de acceso de 30 días, el chat del invitado, las claves de recuperación y la
  vinculación con una cuenta. Antes de que F19 llegue a Production, Privacidad, Cookies y Términos deben describirlos.
- **Cookies y almacenamiento local:** las cookies listadas son propias y esenciales, contrastadas con el código (§7.4); sin
  cookies de terceros propias. Los terceros que reciben la IP desde el navegador (OpenStreetMap, unpkg, Google en el
  inicio de sesión) no ponen cookies desde DeliGO, pero aparecen en §9.2. Banner de consentimiento: decisión pendiente (§7.3).
- **Edad mínima:** 13 años en los textos; el código no la verifica. Sin cambios; decisión pendiente.
- **Avisos de cambios significativos:** Términos promete 15 días de anticipación y Privacidad un aviso por email o en la
  app; **no hay mecanismo automático**. Propuesta (requiere autorización, es código aparte): aviso en la app y email por
  Resend a las cuentas activas antes de la vigencia, y nueva aceptación versionada en el próximo ingreso cuando el cambio
  sea significativo (ya se registra la versión aceptada).
- **Procedimiento para pedidos de acceso, rectificación, actualización y supresión** (propuesta, no implementada):
  1. Canal: `contacto@deligo.ar` o las opciones del perfil (exportar, editar, eliminar).
  2. Identidad: respuesta desde el email de la cuenta o con la sesión iniciada; nunca pedir documentos de más.
  3. Registro mínimo fuera del repositorio: fecha, tipo, cuenta y fecha de respuesta.
  4. Plazos: acceso, 10 días corridos; rectificación, actualización o supresión, 5 días hábiles.
  5. Lo que el perfil no cubre se hace a mano y se informa: adjuntos pendientes del outbox, suscripciones push
     (F-LEGAL-01), registros y respaldos de proveedores (se informa su plazo).
  6. Respuesta con la leyenda del órgano de control.

### 9.6 Cambios en las páginas en esta pasada
- Privacidad §6: la base se aloja en Railway en los Estados Unidos (CONFIRMADO); los demás proveedores pueden procesar
  fuera del país.
- Privacidad §9: leyenda del órgano de control (AAIP), sin mencionar ninguna inscripción ni número.
- Prueba nueva en `legal-public-pages.test.tsx`: exige ambos textos y que no aparezca una inscripción. El paso de CI de
  las páginas legales, con su lista completa de archivos: 67/67. ESLint 0. Tipos: los 13 errores están todos en `.next/`
  (generado e ignorado por Git), ninguno fuera.

### 9.7 Decisiones pendientes antes de publicar
1. Identificación del responsable en las páginas (requiere tu autorización expresa sobre qué datos publicar).
2. Transferencias (art. 12): DPA y cláusulas argentinas con Railway, Cloudinary y Resend (§10.2); criterio para Google, los servicios push,
   OpenStreetMap, unpkg y Cloudflare.
3. Datos PENDIENTES de §9.2 y §9.3 (plan de Railway, región de Cloudinary, tipo de buzón, nombre del programador externo).
4. Plazos de pedidos, reseñas, chat, bloqueos y aceptaciones (recomendación en §10.4).
5. Edad mínima, respaldos automáticos y aviso de cambios (recomendaciones en §10.5 a §10.7).
6. Contraste del formulario AAIP (§9.4) y, con la aprobación de la base, si se publica su número.
7. F-LEGAL-01 y F-LEGAL-02 antes de Production de F19.

## 10. Datos comprobados en Production, acuerdos de tratamiento y recomendaciones (2026-12-22)

Documentos leídos ese día. No es asesoramiento jurídico: lo marcado PROFESIONAL necesita validación legal antes de
publicar. Nada de esta sección se implementó ni se configuró.

### 10.1 Comprobado por el operador en Railway Production
- PostgreSQL, la aplicación DeliGO, el servicio de chat y los servicios programados están en San Francisco, EE. UU.
- Hay un respaldo manual de PostgreSQL del 12/12/2026, que vence el 11/01/2027. El volumen no tiene respaldos automáticos.
- El correo de contacto pasa por Cloudflare Email Routing y llega al Gmail de negocios del operador. La dirección de
  destino no se registra en el repositorio.

### 10.2 Acuerdos de tratamiento: tres preguntas distintas

Que el documento exista no significa que obligue a DeliGO, y que obligue no significa que cumpla la ley argentina.

| Proveedor | 1. ¿Está disponible? | 2. ¿Se aplica a DeliGO? | 3. ¿Alcanza para la Ley 25.326? |
|---|---|---|---|
| Railway — <https://railway.com/legal/dpa> | Sí, público; no indica fecha | **Todavía no:** obliga recién cuando el cliente lo firma (formulario DocuSign). PENDIENTE: no consta la firma | **No demostrado.** Nombra las normas de la UE, el Reino Unido, Suiza y estados de EE. UU.; no menciona la Argentina. Avisa incidentes «sin demora indebida», sin horas. No fija plazo de borrado al terminar |
| Resend — <https://resend.com/legal/dpa> | Sí, público; actualizado el 31/12/2025 | **En principio sí:** se incorpora al aceptar los términos. PENDIENTE: guardar constancia de la cuenta y la fecha | **No demostrado.** Mismas jurisdicciones, sin la Argentina. Borra los datos hasta 90 días después del cierre de la cuenta; incidentes «sin demora indebida» |
| Cloudinary — <https://cloudinary.com/trust/legal-updates> (enlaza el DPA de junio de 2026) | Sí, público | **Dudoso:** rige «desde la firma de un formulario de pedido» y como parte del contrato de suscripción. PENDIENTE: consultar a Cloudinary si cubre el plan contratado | **No demostrado.** Se apoya en cláusulas de la UE y en el marco UE–EE. UU.; no menciona la Argentina. Borra en 30 días tras el cierre, salvo copias de respaldo; avisa incidentes en 72 horas |

**Lo que pide la Argentina** (AAIP, <https://www.argentina.gob.ar/transferencias-internacionales>):
- Estados Unidos **no figura** en la lista oficial de países adecuados. El acuerdo comercial firmado en febrero de 2026
  incluye el compromiso de reconocerlo, según la prensa y estudios jurídicos; no encontré una norma vigente que lo haga.
- Para transferir a un país no adecuado hace falta una excepción del art. 12, el consentimiento expreso o cláusulas
  modelo. Hay tres juegos aprobados: Disposición 60/2016, Resolución 198/2023 y **Resolución 188/2026** (cláusulas del
  Convenio 108, vigente desde el 25/11/2026: <https://www.argentina.gob.ar/normativa/nacional/norma-432523/texto>).
- Un contrato distinto de los modelos se presenta a la AAIP dentro de los **30 días corridos desde su firma**.

**Recomendación (PROFESIONAL):**
1. Antes de firmar el DPA de Railway, consultar si corresponde presentarlo a la AAIP: la firma podría iniciar los 30 días.
2. Pedir a los tres proveedores que acepten las cláusulas modelo argentinas como anexo. Si se niegan, el profesional
   define la base alternativa; un consentimiento genérico en las páginas no debería darse por suficiente.
3. Archivar fuera del repositorio cada DPA, su fecha y la constancia de aceptación.

### 10.3 ¿Quién ejecuta la limpieza de adjuntos?
**Ningún servicio de Railway.**
- El proyecto tiene seis servicios. Los dos programados son el vencimiento de reseñas (cada hora) y el de ocupación de
  mesas (cada 15 minutos). Su comando de inicio, leído en TESTING, sólo ejecuta su propio script; ninguno llama a
  `/api/chat/cleanup`. En Production no se leyó la configuración: conviene que el operador confirme los mismos comandos.
- Tampoco la llama la aplicación ni el servicio de chat. Existe `scripts/chat-cleanup.ts`, sin nadie que lo programe.
- La ruta está pensada para un programador **externo**. El 30/08/2026 quedó registrado que existía y que hizo una
  ejecución real.

**Funcionamiento periódico: COMPROBADO en dos fechas** (operador, en los registros de Railway Production, 2026-12-23).

| Fecha | Hora aproximada (Argentina) | Pedido | Respuesta | Registro |
|---|---|---|---|---|
| 22/12/2026 | 00:01 | `POST /api/chat/cleanup` | HTTP 200 | `processed=0`, `deleted=0`, `failed=0`; ningún mensaje antiguo con archivos |
| 23/12/2026 | 00:01 | `POST /api/chat/cleanup` | HTTP 200 | `processed=0`, `deleted=0`, `failed=0`; ningún mensaje antiguo con archivos |

**Qué demuestra:** la tarea se llama, se autentica y termina bien, una vez por día en esas dos fechas.
**Qué no demuestra:**
- que borre un archivo real: no había archivos pendientes, así que **el borrado físico no se ensayó en Production**;
- que vaya a seguir corriendo: conviene volver a mirarlo antes de publicar un plazo;
- el mantenimiento que agrega F19 (adjuntos privados, sesiones invitadas y autenticaciones recientes): ese código
  todavía no está en Production. Se comprueba después de su promoción.

**Observación que sigue abierta:** la ruta también acepta el secreto en la URL, que quedaría en los registros. No consta
cómo lo envía el programador; si va en la URL, conviene pasarlo al encabezado y rotarlo (no se cambió nada).

### 10.4 Recomendación: plazos de conservación (PROFESIONAL)

| Dato | Plazo propuesto | Motivo |
|---|---|---|
| Cuenta sin actividad | 24 meses; aviso por email 30 días antes y baja | No guardar datos de quien ya no usa el servicio |
| Teléfono, dirección, coordenadas y notas de pedidos cerrados | 12 meses; después se borran del pedido | Alcanza para reclamos habituales de entrega |
| Resto del pedido, con la identidad | 3 años; después se anonimiza | Margen para reclamos de consumo |
| Importes y estados sin identidad | 10 años | Respaldo contable; ya no es un dato personal si la anonimización es efectiva |
| Reseñas | Mientras exista la cuenta; anónimas después | Es lo que hace hoy la baja |
| Texto del chat | 12 meses desde el cierre del pedido, salvo retención por reclamo | Es texto libre: puede contener cualquier dato |
| Adjuntos del chat | Mantener 10 días (y la regla de F19: hasta 30 días, o 10 desde el cierre). La tarea corre (§10.3); publicarlo recién cuando se ensaye un borrado real | Pueden incluir CBU y nombres |
| Suscripciones push | Borrar en la baja, cuando el navegador las rechaza o tras 12 meses sin uso | Resuelve F-LEGAL-01 |
| Bloqueos puestos por negocios | 12 meses, renovables por el negocio | Hoy no vencen |
| Constancia de aceptación | Vida de la cuenta y 5 años más | Prueba ante un reclamo |
| Registro de pedidos de derechos | 5 años, con datos mínimos | Demostrar el cumplimiento |
| Respaldos de TESTING en el equipo del operador | Los 3 últimos y los de etapas abiertas | Son datos de QA |

Orden sugerido: primero lo que ya falta (suscripciones push y ensayo de un borrado real de adjuntos), después los plazos nuevos. Cada plazo
se publica recién cuando el sistema lo cumple.

### 10.5 Recomendación: respaldos automáticos
**Riesgo actual:** desde el 11/01/2027, si no se hace nada, Production queda sin ningún respaldo en Railway. Además, según
Railway, **borrar el contenido del volumen elimina todos sus respaldos** (<https://docs.railway.com/reference/backups>).

1. Antes del 11/01/2027, activar en el volumen los respaldos **diario** (se conserva 6 días) y **semanal** (27 días). No
   recomiendo el mensual (89 días): alarga el tiempo en que una cuenta eliminada sigue existiendo en una copia.
2. Sumar una copia lógica **mensual cifrada fuera de Railway**, con las 3 últimas conservadas y la clave guardada aparte.
3. Ensayar una restauración cada 3 meses en una base aislada, con el procedimiento ya usado en TESTING.
4. Después de restaurar Production, **volver a aplicar las bajas** hechas desde la fecha de la copia. Hace falta un
   registro mínimo de bajas (identificador y fecha) guardado fuera de la base.
5. Decir en Privacidad que los datos eliminados pueden permanecer en copias de seguridad por el plazo máximo real.

Activarlos es un cambio en Production: requiere autorización del operador.

### 10.6 Recomendación: edad mínima (PROFESIONAL)
**Propongo 18 años** para registrarse y para comprar sin cuenta, en lugar de los 13 actuales.
- Cada pedido es un contrato con pago y entrega, y la plena capacidad se alcanza a los 18.
- Con 13 años, DeliGO recibe datos de adolescentes sin comprobar la intervención de sus padres.
- Implementación mínima: una declaración («Soy mayor de 18 años») al registrarse y al comprar como invitado, guardada con
  la versión aceptada. Sin pedir DNI ni fecha de nacimiento, para no sumar datos.
- Efecto: es un cambio significativo de los Términos (§10.7) y hay que decidir qué pasa con las cuentas existentes.

Alternativa: 16 años con autorización de un adulto. Es más amplia, pero obliga a definir cómo se acredita. Mientras no
se decida, los textos siguen en 13.

### 10.7 Recomendación: aviso de cambios de privacidad
1. **Clasificar.** Significativo: nuevas finalidades, datos, proveedores, países, plazos más largos o edad. Menor:
   redacción o correcciones. Ante la duda, significativo.
2. **Preparar** la versión nueva con fecha de vigencia, un resumen de qué cambia y la anterior archivada y accesible.
3. **Avisar 15 días antes** (lo que ya prometen los Términos), por email a las cuentas activas y con un aviso en la app.
4. **Pedir nueva aceptación** en el primer ingreso desde la vigencia, con la opción de exportar los datos o eliminar la
   cuenta. DeliGO ya guarda la versión aceptada (`legal-versions.ts`).
5. **Compradores sin cuenta:** no hay email para avisarles. Ven la versión vigente antes de cada compra, y el pedido
   conserva la que aceptaron.
6. **Dejar constancia** fuera del repositorio: versión, fechas, cantidad de avisos enviados y fallidos.
7. **Cambio urgente** por seguridad o por ley: se aplica de inmediato y se avisa el mismo día con el motivo.

Hasta que exista el aviso automático, un cambio significativo no debería publicarse sin el envío manual de los emails.

### 10.8 Qué sigue bloqueando la publicación
Se mantienen todos los puntos de §9.7. Las páginas no cambiaron en esta pasada. F-LEGAL-01 y F-LEGAL-02 figuran como
obligatorios antes de Production en `FINDINGS.md` y `ROADMAP.md` de la rama F19.
