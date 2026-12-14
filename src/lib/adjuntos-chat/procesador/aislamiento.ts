// T7-F19-C3-A1 (DC-4): aislamiento del hijo sin cambios de infraestructura, sólo Linux x64 y Bun (bun:ffi).
// El hijo comparte usuario y contenedor con el servidor y puede leer /proc del padre (evidencia del CI). Estos
// mecanismos reducen lo que un fallo explotado en libvips o en la biblioteca de PDF podría alcanzar:
// 1. no_new_privs: requisito de Landlock y seccomp; el hijo no gana privilegios con exec.
// 2. Landlock: lectura sólo de las bibliotecas que carga (paquetes del hijo y del sistema) y de /proc/self; ninguna
//    escritura. Impide leer /proc/<padre>/environ y cualquier archivo del contenedor fuera de esas rutas. Se aplica
//    al hilo principal antes de cargar sharp: los hilos que crea después (libuv, libvips) lo heredan.
// 3. seccomp con TSYNC (todos los hilos): sin red, exec, ptrace, lectura de memoria ajena, señales a otros procesos,
//    io_uring ni operaciones de escritura sobre el sistema de archivos.
// Ninguno exige root ni capacidades. Si el kernel no los admite, el estado lo informa (sin ocultarlo): decidir si
// se exige es parte de DC-4.
export type EstadoAislamiento = {
  plataforma: string
  noNewPrivs: boolean
  landlockAbi: number | null
  landlock: boolean
  seccomp: boolean
  /** Opción A comprobada desde el hijo antes de aislarse: abrir (sin leer) /proc/<padre>/environ fue denegado. */
  entornoPadreBloqueado?: boolean | null
  error: string | null
}

type Ffi = typeof import("bun:ffi")
type Libc = {
  prctl: (a: number, b: number, c: number, d: number, e: number) => number
  syscall: (n: number, a: number | bigint, b: number | bigint, c: number | bigint, d: number | bigint, e: number | bigint) => number | bigint
  open: (ruta: number | bigint, flags: number, modo: number) => number
  close: (fd: number) => number
}

const PR_SET_NO_NEW_PRIVS = 38
const PR_SET_DUMPABLE = 4
const SYS_SECCOMP = 317
const SYS_LANDLOCK_CREATE_RULESET = 444
const SYS_LANDLOCK_ADD_RULE = 445
const SYS_LANDLOCK_RESTRICT_SELF = 446
const O_PATH = 0x200000
const O_CLOEXEC = 0x80000
const LANDLOCK_READ_FILE = 4
const LANDLOCK_READ_DIR = 8

function cargarLibc(): { ffi: Ffi; libc: Libc } {
  // bun:ffi sólo existe en Bun; el hijo siempre corre con Bun.
  const ffi = require("bun:ffi") as Ffi
  const { symbols } = ffi.dlopen("libc.so.6", {
    prctl: { args: ["i32", "u64", "u64", "u64", "u64"], returns: "i32" },
    syscall: { args: ["i64", "i64", "i64", "i64", "i64", "i64"], returns: "i64" },
    open: { args: ["ptr", "i32", "i32"], returns: "i32" },
    close: { args: ["i32"], returns: "i32" },
  })
  return { ffi, libc: symbols as unknown as Libc }
}

function num(v: number | bigint): number {
  return typeof v === "bigint" ? Number(v) : v
}

/** Derechos de Landlock que se controlan según la versión del ABI (todo lo del sistema de archivos). */
function derechosFs(abi: number): number {
  let d = (1 << 13) - 1 // EXECUTE … MAKE_SYM (ABI 1)
  if (abi >= 2) d |= 1 << 13 // REFER
  if (abi >= 3) d |= 1 << 14 // TRUNCATE
  if (abi >= 5) d |= 1 << 15 // IOCTL_DEV
  return d
}

function aplicarLandlock(ffi: Ffi, libc: Libc, lecturas: string[]): number {
  const abi = num(libc.syscall(SYS_LANDLOCK_CREATE_RULESET, 0, 0, 1, 0, 0))
  if (abi < 1) throw new Error("landlock_no_disponible")
  const attr = Buffer.alloc(8)
  attr.writeBigUInt64LE(BigInt(derechosFs(abi)))
  const conjunto = num(libc.syscall(SYS_LANDLOCK_CREATE_RULESET, BigInt(ffi.ptr(attr)), 8, 0, 0, 0))
  if (conjunto < 0) throw new Error("landlock_conjunto")
  try {
    for (const ruta of lecturas) {
      const cstr = Buffer.from(`${ruta}\0`, "utf8")
      const fd = libc.open(ffi.ptr(cstr), O_PATH | O_CLOEXEC, 0)
      if (fd < 0) continue // ruta inexistente en esta imagen: no se agrega
      // landlock_path_beneath_attr empaquetada: u64 allowed_access + s32 parent_fd. Sobre un archivo (no directorio)
      // Landlock sólo admite derechos de archivo: READ_DIR daría EINVAL (CI 49231052759: /etc/ld.so.cache), así que se
      // reintenta con READ_FILE solamente. Nunca se amplían los derechos.
      const agregar = (derechos: number) => {
        const regla = Buffer.alloc(12)
        regla.writeBigUInt64LE(BigInt(derechos), 0)
        regla.writeInt32LE(fd, 8)
        return num(libc.syscall(SYS_LANDLOCK_ADD_RULE, conjunto, 1, BigInt(ffi.ptr(regla)), 0, 0))
      }
      const r = agregar(LANDLOCK_READ_FILE | LANDLOCK_READ_DIR) === 0 ? 0 : agregar(LANDLOCK_READ_FILE)
      libc.close(fd)
      if (r !== 0) throw new Error("landlock_regla")
    }
    if (num(libc.syscall(SYS_LANDLOCK_RESTRICT_SELF, conjunto, 0, 0, 0, 0)) !== 0) throw new Error("landlock_restringir")
  } finally {
    libc.close(conjunto)
  }
  return abi
}

// --- seccomp -----------------------------------------------------------------------------------------------------
type Instr = { code: number; jt: number | string; jf: number | string; k: number }
const LD_ABS = 0x20
const JEQ = 0x15
const JGE = 0x35
const JSET = 0x45
const RET = 0x06
const AUDIT_ARCH_X86_64 = 0xc000003e
const RET_KILL_PROCESS = 0x80000000
const RET_ERRNO_EPERM = 0x00050001
const RET_ALLOW = 0x7fff0000
// Escritura o creación al abrir: O_WRONLY | O_RDWR | O_CREAT | O_TRUNC.
const FLAGS_ESCRITURA = 0x1 | 0x2 | 0x40 | 0x200
const BLOQUEADAS = [
  41, 42, 43, 49, 50, 53, 288, // socket, connect, accept, bind, listen, socketpair, accept4
  57, 58, 59, 322, // fork, vfork, execve, execveat
  101, 310, 311, // ptrace, process_vm_readv, process_vm_writev
  200, 424, 434, // tkill, pidfd_send_signal, pidfd_open
  425, 426, 427, 437, // io_uring_setup/enter/register, openat2
  76, 82, 83, 84, 85, 86, 87, 88, 90, 92, 94, 133, // truncate, rename, mkdir, rmdir, creat, link, unlink, symlink, chmod, chown, lchown, mknod
  258, 259, 260, 263, 264, 265, 266, 268, 316, // *at y renameat2
  161, 165, 272, 308, // chroot, mount, unshare, setns
]

/** Programa BPF del filtro. Las señales (kill, tgkill, rt_*sigqueueinfo) sólo se permiten hacia el propio proceso. */
export function programaSeccomp(pidPropio: number): Instr[] {
  const p: Instr[] = [
    { code: LD_ABS, jt: 0, jf: 0, k: 4 }, // arch
    { code: JEQ, jt: 1, jf: 0, k: AUDIT_ARCH_X86_64 },
    { code: RET, jt: 0, jf: 0, k: RET_KILL_PROCESS },
    { code: LD_ABS, jt: 0, jf: 0, k: 0 }, // nr
    { code: JGE, jt: "denegar", jf: 0, k: 0x40000000 }, // ABI x32
  ]
  for (const nr of BLOQUEADAS) p.push({ code: JEQ, jt: "denegar", jf: 0, k: nr })
  p.push({ code: JEQ, jt: "abrir", jf: 0, k: 2 }) // open: flags en arg1
  p.push({ code: JEQ, jt: "abrirat", jf: 0, k: 257 }) // openat: flags en arg2
  for (const nr of [62, 234, 129, 297]) p.push({ code: JEQ, jt: "senal", jf: 0, k: nr }) // kill, tgkill, rt_sigqueueinfo, rt_tgsigqueueinfo
  p.push({ code: RET, jt: 0, jf: 0, k: RET_ALLOW })
  const etiquetas: Record<string, number> = {}
  etiquetas.abrir = p.length
  p.push({ code: LD_ABS, jt: 0, jf: 0, k: 24 }, { code: JSET, jt: "denegar", jf: 0, k: FLAGS_ESCRITURA }, { code: RET, jt: 0, jf: 0, k: RET_ALLOW })
  etiquetas.abrirat = p.length
  p.push({ code: LD_ABS, jt: 0, jf: 0, k: 32 }, { code: JSET, jt: "denegar", jf: 0, k: FLAGS_ESCRITURA }, { code: RET, jt: 0, jf: 0, k: RET_ALLOW })
  etiquetas.senal = p.length
  p.push({ code: LD_ABS, jt: 0, jf: 0, k: 16 }, { code: JEQ, jt: 0, jf: "denegar", k: pidPropio }, { code: RET, jt: 0, jf: 0, k: RET_ALLOW })
  etiquetas.denegar = p.length
  p.push({ code: RET, jt: 0, jf: 0, k: RET_ERRNO_EPERM })
  return p.map((ins, i) => {
    const salto = (v: number | string) => {
      if (typeof v === "number") return v
      const d = etiquetas[v] - i - 1
      if (d < 0 || d > 255) throw new Error("seccomp_salto")
      return d
    }
    return { ...ins, jt: salto(ins.jt), jf: salto(ins.jf) }
  })
}

function aplicarSeccomp(ffi: Ffi, libc: Libc): void {
  const prog = programaSeccomp(process.pid)
  const filtro = Buffer.alloc(prog.length * 8)
  prog.forEach((ins, i) => {
    filtro.writeUInt16LE(ins.code, i * 8)
    filtro.writeUInt8(ins.jt as number, i * 8 + 2)
    filtro.writeUInt8(ins.jf as number, i * 8 + 3)
    filtro.writeUInt32LE(ins.k >>> 0, i * 8 + 4)
  })
  // struct sock_fprog { unsigned short len; struct sock_filter *filter; } (16 bytes en x86_64).
  const fprog = Buffer.alloc(16)
  fprog.writeUInt16LE(prog.length, 0)
  fprog.writeBigUInt64LE(BigInt(ffi.ptr(filtro)), 8)
  // SECCOMP_SET_MODE_FILTER con SECCOMP_FILTER_FLAG_TSYNC: todos los hilos del proceso.
  const r = num(libc.syscall(SYS_SECCOMP, 1, 1, BigInt(ffi.ptr(fprog)), 0, 0))
  if (r !== 0) throw new Error("seccomp")
}

/** Rutas de sólo lectura que necesita el hijo: sus paquetes nativos, las bibliotecas del sistema y /proc/self. */
export function rutasLectura(dirHijo: string): string[] {
  const rutas = new Set<string>([dirHijo, "/lib", "/lib64", "/usr/lib", "/usr/lib64", "/etc/ld.so.cache", "/proc/self"])
  for (const paquete of ["sharp", "@img/colour", "detect-libc", "semver"]) {
    try {
      const archivo = Bun.resolveSync(`${paquete}/package.json`, dirHijo)
      // node_modules completo: sharp carga los paquetes @img de la plataforma como hermanos.
      const nm = archivo.slice(0, archivo.lastIndexOf("/node_modules/") + "/node_modules".length)
      rutas.add(nm)
    } catch {}
  }
  return [...rutas]
}

/**
 * Aplica no_new_privs, Landlock y seccomp al proceso actual. Debe ejecutarse en el hijo antes de cargar sharp.
 * Cada mecanismo informa si quedó activo; un error no se oculta.
 */
export function aislarProcesoActual(dirHijo: string, opciones: { landlock?: boolean; seccomp?: boolean } = {}): EstadoAislamiento {
  const estado: EstadoAislamiento = {
    plataforma: `${process.platform}-${process.arch}`,
    noNewPrivs: false,
    landlockAbi: null,
    landlock: false,
    seccomp: false,
    error: null,
  }
  if (process.platform !== "linux" || process.arch !== "x64" || !process.versions.bun) return estado
  try {
    const { ffi, libc } = cargarLibc()
    if (libc.prctl(PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0) !== 0) throw new Error("no_new_privs")
    estado.noNewPrivs = true
    if (opciones.landlock !== false) {
      try {
        estado.landlockAbi = aplicarLandlock(ffi, libc, rutasLectura(dirHijo))
        estado.landlock = true
      } catch (e) {
        estado.error = (e as Error).message
      }
    }
    if (opciones.seccomp !== false) {
      aplicarSeccomp(ffi, libc)
      estado.seccomp = true
    }
  } catch (e) {
    estado.error = estado.error ? `${estado.error},${(e as Error).message}` : (e as Error).message
  }
  return estado
}

/**
 * Defensa adicional en el padre: PR_SET_DUMPABLE=0 vuelve sus archivos de /proc (environ, mem, maps) propiedad de
 * root, ilegibles para otro proceso del mismo usuario. Lo usan las sondas DC-4; en el servidor lo aplica `padre.ts`
 * (opción A autorizada), fuera del empaquetado de Next.
 */
export function protegerProcesoPadre(): boolean {
  if (process.platform !== "linux" || !process.versions.bun) return false
  const { libc } = cargarLibc()
  return libc.prctl(PR_SET_DUMPABLE, 0, 0, 0, 0) === 0
}
