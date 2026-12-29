// T7-F19-C7: el chat no sigue funcionando mientras el servidor principal está cerrado (base en recuperación).
const { after, before, describe, test } = require("node:test")
const assert = require("node:assert/strict")
const { io } = require("socket.io-client")
const { SignJWT } = require("jose")
const { createChatService } = require("../index")
const { consultarApertura, createOpeningGate, SIN_RESPUESTA_MS } = require("../apertura-monolito")

const secreto = "test-only-realtime-secret-01234567890123456789"
const token = (n) => new SignJWT({ kind: "socket-actor", userType: "cliente", sid: "s" + n, scopes: [] })
  .setProtectedHeader({ alg: "HS256", kid: "testing-key" }).setIssuer("deligo-next").setAudience("deligo-chat-service")
  .setSubject("cliente-" + n).setIssuedAt().setJti("j" + n).setExpirationTime("5m").sign(new TextEncoder().encode(secreto))

describe("consulta al servidor principal", () => {
  before(() => { process.env.DELIGO_MONOLITH_INTERNAL_URL = "http://monolito.test/"; process.env.REALTIME_SESSION_CHECK_SECRET = "x".repeat(40) })
  after(() => { delete process.env.DELIGO_MONOLITH_INTERNAL_URL; delete process.env.REALTIME_SESSION_CHECK_SECRET })
  const con = (status, cuerpo) => consultarApertura(async (url) => { assert.equal(String(url), "http://monolito.test/api/internal/apertura"); return new Response(cuerpo && JSON.stringify(cuerpo), { status }) })

  test("sólo un 503 con el código propio es «cerrado»; un 404 es de una versión anterior; lo demás es indeterminado", async () => {
    assert.equal(await con(200, { abierto: true }), "abierto")
    assert.equal(await con(404), "abierto")
    assert.equal(await con(503, { code: "SERVICIO_CERRADO" }), "cerrado")
    assert.equal(await con(503, { error: "otra cosa" }), "indeterminado")
    assert.equal(await con(502), "indeterminado")
    assert.equal(await consultarApertura(async () => { throw new Error("red") }), "indeterminado")
  })

  test("cerrado corta en el acto; sin respuesta, recién a los dos minutos; y sólo una afirmación reabre", async () => {
    let ahora = 0, respuesta = "abierto", cortes = 0
    const g = createOpeningGate({ consultar: async () => respuesta, now: () => ahora, alCerrar: () => { cortes += 1 } })
    await g.comprobar()
    respuesta = "indeterminado"
    ahora = SIN_RESPUESTA_MS - 1
    await g.comprobar()
    assert.deepEqual([g.estaCerrado(), cortes], [false, 0]) // un reinicio normal no desconecta a nadie
    ahora = SIN_RESPUESTA_MS
    await g.comprobar()
    assert.deepEqual([g.estaCerrado(), cortes], [true, 1])
    respuesta = "abierto"
    await g.comprobar()
    assert.equal(g.estaCerrado(), false)
    respuesta = "cerrado"
    await g.comprobar()
    assert.deepEqual([g.estaCerrado(), cortes], [true, 2])
    respuesta = "indeterminado"
    await g.comprobar()
    assert.equal(g.estaCerrado(), true)
  })
})

describe("sockets reales", () => {
  let service, base, respuesta = "abierto"
  before(async () => {
    process.env.NODE_ENV = "test"
    process.env.REALTIME_SOCKET_TOKEN_SECRET = secreto
    process.env.REALTIME_KEY_ID = "testing-key"
    process.env.REALTIME_ALLOWED_ORIGINS = "http://localhost:3000"
    service = createChatService({ port: 0, validateSession: async () => ({ valid: true }), consultarApertura: async () => respuesta, consultaAperturaMs: 3_600_000 })
    await new Promise((r) => service.listen(r))
    base = "http://127.0.0.1:" + service.httpServer.address().port
  })
  after(() => service.close())
  const conectar = async (n) => new Promise((resolve, reject) => {
    void token(n).then((t) => {
      const s = io(base, { transports: ["websocket"], auth: { token: t }, extraHeaders: { Origin: "http://localhost:3000" }, reconnection: false, timeout: 1500 })
      s.once("connect", () => resolve(s))
      s.once("connect_error", reject)
    })
  })

  test("un socket ya conectado se corta, no entra ninguno nuevo ni se publica nada, y al reabrir vuelve a funcionar", async () => {
    const s = await conectar(1)
    const cortado = new Promise((r) => s.once("disconnect", r))
    respuesta = "cerrado"
    await service.opening.comprobar()
    await cortado
    await assert.rejects(conectar(2), /TOKEN_INVALID/)
    const r = await fetch(base + "/internal/realtime/publish", { method: "POST", body: "{}" })
    assert.equal(r.status, 503)
    assert.equal((await fetch(base + "/health")).status, 200)
    respuesta = "abierto"
    await service.opening.comprobar()
    const s2 = await conectar(3)
    s2.close()
  })
})
