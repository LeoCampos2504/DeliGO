import { describe, expect, test } from "bun:test"
import { readFileSync, readdirSync, statSync } from "fs"
import { join } from "path"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { CookiesContent, PrivacyContent, TermsContent } from "./legal-content"
import { DeligoAboutBlurb, LegalFooterLinks, LEGAL_PUBLIC_LINKS, PortadaLegalFooter } from "./legal-footer-links"
import { isLegalPublicRoute } from "./install-prompt"
import LegalLayout from "@/app/legal/layout"
import TerminosPage from "@/app/legal/terminos/page"
import PrivacidadPage from "@/app/legal/privacidad/page"
import CookiesPage from "@/app/legal/cookies/page"

// LEGAL-PAGINAS-PUBLICAS (2026-12): páginas legales públicas, enlaces al pie de
// /cliente y textos contrastados con el código. Cada afirmación verificable del
// texto se ata acá a la fuente que la respalda, para que un cambio de código que
// la vuelva falsa rompa esta prueba.

const raiz = process.cwd()
const leer = (ruta: string) => readFileSync(join(raiz, ruta), "utf8")
const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el)

const LEGAL = leer("src/components/shared/legal-content.tsx")
const VERSIONES = leer("src/lib/legal-versions.ts")
const CLIENTE = leer("src/app/cliente/page.tsx")
const PROXY = leer("src/proxy.ts")
const LAYOUT = leer("src/app/legal/layout.tsx")

function archivosTs(dir: string): string[] {
  return readdirSync(join(raiz, dir)).flatMap((nombre) => {
    const ruta = `${dir}/${nombre}`
    if (statSync(join(raiz, ruta)).isDirectory()) return archivosTs(ruta)
    return /\.(ts|tsx)$/.test(nombre) && !/\.test\.(ts|tsx)$/.test(nombre) ? [ruta] : []
  })
}

describe("páginas legales públicas", () => {
  test("las tres rutas renderizan el mismo texto que los diálogos de registro y el perfil", () => {
    const casos = [
      { pagina: TerminosPage, contenido: TermsContent, titulo: "Términos y Condiciones" },
      { pagina: PrivacidadPage, contenido: PrivacyContent, titulo: "Política de Privacidad" },
      { pagina: CookiesPage, contenido: CookiesContent, titulo: "Política de Cookies" },
    ]
    for (const { pagina, contenido, titulo } of casos) {
      const salida = html(createElement(pagina))
      expect(salida).toContain(`<h1`)
      expect(salida).toContain(titulo)
      expect(salida).toContain(html(createElement(contenido)))
    }
  })

  test("el layout es público: logo, enlaces, contacto y ningún acceso a sesión o cuenta", () => {
    const salida = html(createElement(LegalLayout, null, createElement("p", null, "contenido")))
    expect(salida).toContain("icon-cliente-192x192.png")
    expect(salida).toContain("mailto:contacto@deligo.ar")
    for (const { href } of LEGAL_PUBLIC_LINKS) expect(salida).toContain(`href="${href}"`)
    expect(LAYOUT).not.toMatch(/auth-store|useAuth|getUserFromToken|cookies\(\)|headers\(\)|@\/lib\/auth"/)
  })

  test("el proxy no protege /legal y la página no exige sesión", () => {
    expect(PROXY).not.toContain(`"/legal`)
    for (const archivo of ["terminos", "privacidad", "cookies"]) {
      expect(leer(`src/app/legal/${archivo}/page.tsx`)).not.toMatch(/auth|session|sesion|redirect/i)
    }
  })

  test("los enlaces al pie de /cliente están fuera de toda condición de sesión", () => {
    expect(CLIENTE).toContain(`import { PortadaLegalFooter } from "@/components/shared/legal-footer-links"`)
    const pie = CLIENTE.lastIndexOf("<PortadaLegalFooter />")
    expect(pie).toBeGreaterThan(0)
    expect(CLIENTE.slice(CLIENTE.lastIndexOf("\n", pie), pie)).not.toMatch(/isAuthenticated|userType\(|&&|\?/)
    // Debajo del pie sólo queda el espaciador del menú inferior de las cuentas cliente.
    expect(CLIENTE.slice(pie, CLIENTE.indexOf("</main>", pie))).toContain(`isAuthenticated() && userType() === "cliente"`)
    const enlaces = html(createElement(LegalFooterLinks))
    expect(enlaces).toContain(`aria-label="Documentos legales"`)
    expect(enlaces).toContain(`href="/legal/terminos"`)
    expect(enlaces).toContain(`href="/legal/privacidad"`)
    expect(enlaces).toContain(`href="/legal/cookies"`)
  })

  test("el aviso de instalación de la PWA no aparece sobre los documentos legales, sí en el resto", () => {
    for (const p of ["/legal", "/legal/terminos", "/legal/privacidad", "/legal/cookies"]) expect(isLegalPublicRoute(p)).toBe(true)
    for (const p of ["/cliente", "/", "/legales", "/negocio/legal"]) expect(isLegalPublicRoute(p)).toBe(false)
    expect(leer("src/components/shared/install-prompt.tsx")).toContain("if (isLegalPublicRoute(pathname)) return null")
  })

  test("el pie público también está en el esqueleto de carga de /cliente (el HTML estático), sin condición de sesión", () => {
    const esqueleto = CLIENTE.slice(CLIENTE.indexOf("fallback={"), CLIENTE.indexOf("<HomePageContent />"))
    expect(esqueleto).toContain("<PortadaLegalFooter />")
    expect(esqueleto).not.toMatch(/isAuthenticated|userType\(|&&/)
    // exactamente dos usos: el esqueleto y el contenido; nunca a la vez (Suspense reemplaza uno por el otro)
    expect(CLIENTE.split("<PortadaLegalFooter />").length - 1).toBe(2)
  })

  test("la portada identifica a DeliGO, explica su finalidad y enlaza Privacidad, sin condición de sesión", () => {
    const portada = html(createElement(PortadaLegalFooter))
    expect(portada).toContain("es una plataforma para pedir")
    expect(portada).toContain(`aria-label="Documentos legales"`)
    const texto = html(createElement(DeligoAboutBlurb))
    expect(texto).toContain("DeliGO")
    expect(texto).toContain("restaurantes y")
    expect(texto).toContain("ingresar con Google")
    expect(texto).toContain(`href="/legal/privacidad"`)
  })
})

describe("textos contrastados con el código", () => {
  test("correo de contacto: sólo contacto@deligo.ar, también en el botón del perfil", () => {
    expect(LEGAL).not.toContain("soporte@deligo.app")
    const perfil = leer("src/components/client/client-profile-panel.tsx")
    expect(perfil).toContain('navigator.clipboard.writeText("contacto@deligo.ar")')
    expect(perfil).not.toContain("soporte@deligo.app")
    expect(html(createElement(PrivacyContent))).toContain("contacto@deligo.ar")
    expect(html(createElement(CookiesContent))).toContain("contacto@deligo.ar")
  })

  test("contraseñas: PBKDF2-HMAC-SHA256, 600.000 iteraciones nuevas y 100.000 anteriores, como en auth.ts", () => {
    const auth = leer("src/lib/auth.ts")
    expect(auth).toContain("const PBKDF2_ITERATIONS_CURRENT = 600000")
    expect(auth).toContain("const PBKDF2_ITERATIONS_LEGACY = 100000")
    expect(auth).toContain(`const PASSWORD_HASH_ALGORITHM_CURRENT = "pbkdf2-sha256"`)
    expect(leer("src/app/api/auth/login/route.ts")).toContain("PASSWORD-HASH-WORKFACTOR-MIGRATION: rehash oportunista")
    const privacidad = html(createElement(PrivacyContent))
    expect(privacidad).toContain("PBKDF2-HMAC-SHA256")
    expect(privacidad).toContain("600.000 iteraciones")
    expect(privacidad).toContain("100.000 iteraciones")
    expect(privacidad).not.toContain("encriptada")
  })

  test("Google: se informa el identificador de la cuenta, que el código guarda como googleId", () => {
    expect(leer("src/app/api/auth/google/consent/route.ts")).toContain("googleId: claims.sub")
    expect(leer("src/app/api/auth/google/route.ts")).toContain(`"openid email profile"`)
    const privacidad = html(createElement(PrivacyContent))
    expect(privacidad).toContain("identificador de tu cuenta de Google")
    expect(privacidad).toContain("No recibimos tu contraseña de Google, no guardamos tu foto de perfil")
    // La foto llega en userinfo pero no se guarda.
    expect(leer("src/app/api/auth/google/consent/route.ts")).not.toContain("picture")
  })

  test("cookies: cada cookie que crea el código figura en la política (salvo las del panel interno de DeliGO)", () => {
    const fuente = archivosTs("src").map(leer).join("\n")
    const nombres = new Set<string>()
    for (const m of fuente.matchAll(/(?:COOKIE[A-Z_]*|cookieName)\s*[:=]\s*"([a-z][a-z0-9_]*)"/g)) nombres.add(m[1])
    for (const m of fuente.matchAll(/cookies\.set\("([a-z][a-z0-9_]*)"/g)) nombres.add(m[1])
    for (const m of fuente.matchAll(/(cliente|negocio|repartidor): "(deligo_session_[a-z]+)"/g)) nombres.add(m[2])
    const internas = [...nombres].filter((n) => n.startsWith("deligo_superadmin_"))
    expect(internas.length).toBeGreaterThan(0)
    const politica = html(createElement(CookiesContent))
    const faltan = [...nombres].filter((n) => !n.startsWith("deligo_superadmin_") && n !== "sidebar_state")
      .filter((n) => !politica.includes(`>${n}<`))
    expect(faltan).toEqual([])
    expect(nombres.size).toBeGreaterThanOrEqual(15)
    // sidebar_state pertenece a un componente de UI que ninguna pantalla monta.
    expect(fuente.match(/<SidebarProvider/g) ?? []).toEqual([])
  }, 20_000) // recorre todo src: margen para runners cargados (la primera corrida en frío llegó a 5 s)

  test("almacenamiento local: claves reales de los stores, no presentadas como cookies", () => {
    const politica = html(createElement(CookiesContent))
    for (const [archivo, clave] of [
      ["src/store/auth-store.ts", "deligo-auth"],
      ["src/store/cart-store.ts", "deligo-cart-v2"],
      ["src/store/exploracion-store.ts", "deligo-exploracion-v1"],
      ["src/store/nav-store.ts", "deligo-nav"],
      ["src/providers/theme-provider.tsx", "deligo-theme"],
    ] as const) {
      expect(leer(archivo)).toContain(`"${clave}"`)
      expect(politica).toContain(`>${clave}<`)
    }
    const almacenamiento = politica.slice(politica.indexOf("3. Almacenamiento local"))
    expect(almacenamiento).toContain("deligo-cart-v2")
    expect(politica.slice(0, politica.indexOf("3. Almacenamiento local"))).not.toContain("deligo-cart")
  })

  test("versiones: sólo cambió Privacidad; Términos conserva 2026-09", () => {
    expect(VERSIONES).toContain(`export const CURRENT_TERMS_VERSION = "2026-09"`)
    expect(VERSIONES).toContain(`export const CURRENT_PRIVACY_VERSION = "2026-12"`)
    expect(html(createElement(TermsContent))).toContain("Septiembre 2026")
    expect(html(createElement(PrivacyContent))).toContain("Diciembre 2026")
  })

  test("identificador del navegador: seudónimo y asociable a la cuenta, como hacen login, registro y pedidos", () => {
    expect(leer("src/app/api/auth/register/route.ts")).toContain("dispositivoFingerprint: deviceIdentity.deviceId")
    expect(leer("src/app/api/auth/login/route.ts")).toContain("dispositivoFingerprint: deviceIdentity.deviceId")
    expect(leer("src/app/api/pedidos/route.ts")).toContain("dispositivoFingerprint")
    for (const el of [PrivacyContent, CookiesContent]) expect(html(createElement(el))).toContain("seudónimo")
    expect(LEGAL).not.toContain("ni contiene datos personales")
  })

  test("proveedores nombrados: los que usa el código", () => {
    expect(leer("src/lib/email.ts")).toContain(`import { Resend } from "resend"`)
    expect(leer("src/components/location/address-map-picker.tsx")).toContain("nominatim.openstreetmap.org")
    const politica = html(createElement(PrivacyContent))
    for (const p of ["Railway", "Cloudinary", "Resend", "OpenStreetMap", "Google"]) expect(politica).toContain(p)
  })

  test("baja de cuenta: lo que hace client-account-deletion.ts, sin plazos ni obligaciones que el código no aplica", () => {
    const baja = leer("src/lib/client-account-deletion.ts")
    expect(baja).toContain("const pedidoActivo = await tx.pedido.findFirst(")
    expect(baja).toContain("clienteTelefono: \"\"")
    expect(baja).toContain("texto: DELETED_CLIENT_CHAT_MESSAGE_TEXT")
    expect(baja).toContain("await tx.direccion.deleteMany(")
    expect(baja).toContain("await tx.favorito.deleteMany(")
    expect(baja).toContain("await tx.cliente.delete(")
    expect(leer("src/lib/chat-attachment-deletion.ts")).toContain(`DELETED_CLIENT_CHAT_MESSAGE_TEXT = "Mensaje no disponible"`)
    expect(leer("src/lib/client-account-deletion.ts")).toContain(`"Usuario eliminado"`)
    const politica = html(createElement(PrivacyContent))
    expect(politica).toContain("la eliminación es inmediata")
    expect(politica).toContain("Usuario eliminado")
    expect(politica).toContain("Mensaje no disponible")
    expect(politica).not.toMatch(/30 días|5 años|intereses legítimos|promociones relevantes|garantías adecuadas/)
    // eliminación inmediata separada de lo que termina después: adjuntos (outbox con reintentos), respaldos y registros
    expect(leer("src/lib/chat-attachment-deletion.ts")).toContain("export async function queueChatAttachmentDeletionJobs(")
    expect(leer("src/lib/chat-attachment-deletion.ts")).toContain("export async function processPendingChatAttachmentDeletions(")
    expect(politica).toContain("Algunas tareas terminan después de la eliminación")
    expect(politica).toContain("se reintenta hasta")
    expect(politica).toContain("copias de seguridad")
    // no promete borrar las suscripciones push (F-LEGAL-01 pendiente)
    expect(politica).not.toMatch(/borramos[^.]*push/i)
  })

  test("identificador de Google: no se comunica a los negocios ni se usa fuera de la autenticación, sin negar al proveedor", () => {
    const politica = html(createElement(PrivacyContent))
    expect(politica).toContain("no se comunica a los negocios ni se usa para fines distintos de la autenticación")
    expect(politica).toContain("proveedor de infraestructura")
    expect(politica).not.toContain("no se comparte con los negocios ni con otros terceros")
  })

  test("situación legal: no se inventan responsable, domicilio, CUIT, inscripción ni marca registrada", () => {
    expect(LEGAL).not.toMatch(/domicilio legal|CUIT|S\.A\.|S\.R\.L\.|inscript|registrada ante|marca registrada|marcas[^.]*propiedad/i)
    expect(LEGAL).toContain("PENDIENTE antes de publicar: identificación formal del responsable")
    expect(LEGAL).toContain("contacto@deligo.ar")
  })

  test("derechos: exportación real y plazos de la Ley 25.326", () => {
    expect(leer("src/app/api/cliente/cuenta/route.ts")).toContain("export async function GET(")
    expect(leer("src/components/client/client-profile-panel.tsx")).toContain("Exportar mis datos")
    const politica = html(createElement(PrivacyContent))
    expect(politica).toContain("10 días corridos")
    expect(politica).toContain("5 días hábiles")
    expect(politica).toContain("Exportar mis datos")
  })

  test("ubicación de la base y órgano de control, sin afirmar una inscripción", () => {
    const politica = html(createElement(PrivacyContent))
    expect(politica).toContain("La base de datos de DeliGO se aloja en la infraestructura de Railway en los Estados Unidos")
    expect(politica).toContain("Agencia de Acceso a la Información Pública, en su carácter de órgano de control de la Ley")
    expect(politica).not.toMatch(/inscript|n[úu]mero de registro|base registrada/i)
  })

  test("no se incluyen funcionalidades que todavía no están en Production (compras sin cuenta)", () => {
    expect(LEGAL).not.toMatch(/invitad/i)
  })
})
