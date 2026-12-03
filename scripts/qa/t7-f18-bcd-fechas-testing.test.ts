import { describe, expect, test } from "bun:test"
import { destinoTesting, POSTGRES, PRODUCTION, PROYECTO, TESTING } from "./t7-f18-bcd-fechas-testing"

const entorno = {
  RAILWAY_PROJECT_ID: PROYECTO,
  RAILWAY_ENVIRONMENT_ID: TESTING,
  RAILWAY_SERVICE_ID: POSTGRES,
  PGDATABASE: "fixture",
  DATABASE_PUBLIC_URL: "postgresql://fixture:ficticio@reseau.proxy.rlwy.net:36244/fixture",
}

describe("guardas de destino del script de fechas", () => {
  test("sólo admite el destino TESTING verificado y exige SSL", () => {
    const destino = destinoTesting(entorno)
    expect(destino.base).toBe("fixture")
    expect(new URL(destino.url).searchParams.get("sslmode")).toBe("require")
  })

  test("rechaza Production, identidad ausente, ambientes y servicios desconocidos, incluso con URL de TESTING", () => {
    for (const invalido of [
      { RAILWAY_ENVIRONMENT_ID: PRODUCTION },
      { RAILWAY_ENVIRONMENT_ID: "TESTING" },
      { RAILWAY_ENVIRONMENT_ID: undefined },
      { RAILWAY_PROJECT_ID: "otro" },
      { RAILWAY_SERVICE_ID: "otro" },
    ]) {
      expect(() => destinoTesting({ ...entorno, ...invalido })).toThrow("Identidad Railway incompleta")
    }
  })

  test("rechaza URL ajena, puerto, base, query de override y credenciales ausentes sin imprimir la URL", () => {
    for (const url of [
      "postgresql://a:ficticio@acela.proxy.rlwy.net:36244/fixture",
      "postgresql://a:ficticio@reseau.proxy.rlwy.net:5432/fixture",
      "postgresql://a:ficticio@reseau.proxy.rlwy.net:36244/otra",
      "postgresql://a:ficticio@reseau.proxy.rlwy.net:36244/fixture?host=otra",
      "postgresql://reseau.proxy.rlwy.net:36244/fixture",
    ]) {
      expect(() => destinoTesting({ ...entorno, DATABASE_PUBLIC_URL: url }))
        .toThrow("La conexión no coincide con el proxy y la base autorizados")
    }
  })
})
