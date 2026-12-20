# LEGAL-PAGINAS-PUBLICAS — Páginas legales públicas y textos verificados contra el código

**Estado:** CANDIDATA PARA REVISIÓN INDEPENDIENTE (2026-12-20). Rama `codex/legal-paginas-publicas`, worktree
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

**No verificado en esta tarea** (fuera del alcance pedido, queda para la revisión legal): plazo de 30 días para la
eliminación de datos, conservación fiscal de 5 años, exportación de datos, edad mínima de 13 años, proveedores fuera de
Argentina y el resto de los Términos.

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
  1. El CI de esta rama ejecuta además el build de producción completo.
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
