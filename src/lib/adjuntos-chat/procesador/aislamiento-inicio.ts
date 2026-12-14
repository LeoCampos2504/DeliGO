// T7-F19-C3-A1 (DC-4): primer módulo que evalúa el hijo. Aplica el aislamiento antes de que se evalúen sharp y la
// biblioteca de PDF, para que los hilos que creen después hereden Landlock (seccomp alcanza a todos con TSYNC).
import { aislarProcesoActual } from "./aislamiento"

export const estadoAislamiento = aislarProcesoActual(import.meta.dir)
