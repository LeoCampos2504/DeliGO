// T7-F4 — migración 73 estrictamente aditiva y sin permisos ni datos nuevos para registros existentes.
import { describe, expect, test } from "bun:test"
import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"

const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8")
const MIG = "20261201120000_t7_f4_stock_inicial"

describe("T7-F4 — migración del stock inicial", () => {
  test("es la 73.ª y sólo agrega una columna con DEFAULT false y dos tablas nuevas", () => {
    const dirs = readdirSync(join(process.cwd(), "prisma/migrations")).filter((d) => /^\d+_/.test(d)).sort()
    expect(dirs).toHaveLength(91)
    expect(dirs[72]).toBe(MIG)
    expect(dirs.slice(73)).toEqual(["20261203120000_t7_f18_bcd_cobertura_comercial", "20261203130000_t7_f18_p5_alta_en_enforce", "20261204190000_t7_f19_a_fundamentos_invitado", "20261205000000_t7_f19_a_limite_y_renovacion", "20261205150000_t7_f19_b_resolver_intentos", "20261210000000_t7_f19_c2_estado_revisado", "20261213000000_t7_f19_c3_a0_adjuntos_privados", "20261213120000_t7_f19_c3_a1_endurecimiento_borrado", "20261214200000_t7_f19_c3_c_chat_invitado", "20261216200000_t7_f19_c5_recuperacion_invitado", "20261220120000_t7_f19_c6_vinculacion_invitado", "20261229150000_t7_f19_c7_retencion_y_registro", "20261230120000_t7_f19_c7_apertura_y_bajas", "20261231120000_t7_f19_c7_integridad_registro", "20270101120000_t7_f19_c7_orden_del_bloqueo", "20270102120000_t7_f19_c7_sobres_y_reposicion", "20270103120000_t7_f19_c7_guarda_de_activacion", "20270104120000_t7_f19_c7_simulacion_y_denuncias"])
    const sql = read(`prisma/migrations/${MIG}/migration.sql`).replace(/--.*$/gm, "")
    // Sin DROP, sin escribir datos y sin restricciones NOT VALID.
    expect(sql).not.toMatch(/\bDROP\b|^\s*UPDATE\b|^\s*DELETE\b|\bINSERT\b|NOT VALID/im)
    const alters = sql.match(/ALTER TABLE "(\w+)" ADD (COLUMN|CONSTRAINT)/g) ?? []
    for (const a of alters) expect(['ALTER TABLE "empleados" ADD COLUMN', 'ALTER TABLE "altas_catalogo_empleado" ADD CONSTRAINT', 'ALTER TABLE "cargas_stock_inicial" ADD CONSTRAINT']).toContain(a)
    // Ningún empleado existente recibe el permiso.
    expect(sql).toContain('ALTER TABLE "empleados" ADD COLUMN "catalogoStockInicial" BOOLEAN NOT NULL DEFAULT false;')
    // Una sola carga inicial por producto o variante: clave nunca NULL + UNIQUE + CHECK de coherencia.
    expect(sql).toContain('"clave" TEXT NOT NULL')
    expect(sql).toContain('CREATE UNIQUE INDEX "cargas_stock_inicial_negocioId_clave_key" ON "cargas_stock_inicial"("negocioId", "clave");')
    expect(sql).toContain('("productoVarianteId" IS NULL AND "clave" = "productoId")')
    expect(sql).toContain('CREATE UNIQUE INDEX "altas_catalogo_empleado_negocioId_idempotencyKey_key" ON "altas_catalogo_empleado"("negocioId", "idempotencyKey");')
    // Evidencia histórica: sin FK a productos, variantes ni empleados (su baja o eliminación no borra las cargas); la
    // carga sólo pierde el vínculo al movimiento si éste desaparece con su producto; un alta con cargas no se borra.
    expect(sql.replace(/\s+/g, " ")).not.toMatch(/REFERENCES "(productos|producto_variantes|empleados)"/)
    expect(sql).toContain('FOREIGN KEY ("movimientoInventarioId") REFERENCES "movimientos_inventario"("id") ON DELETE SET NULL')
    expect(sql).toContain('FOREIGN KEY ("altaId") REFERENCES "altas_catalogo_empleado"("id") ON DELETE NO ACTION')
  })

  test("el esquema Prisma declara el permiso apagado por defecto y la unicidad", () => {
    const schema = read("prisma/schema.prisma")
    expect(schema).toContain("catalogoStockInicial Boolean  @default(false)")
    expect(schema).toContain("@@unique([negocioId, clave])")
    expect(schema).toContain("@@unique([negocioId, idempotencyKey])")
  })
})
