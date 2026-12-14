// Fechas y edades de la pantalla de Salud financiera.

import { MESES_CORTOS } from "../proyectos/formato";

const MESES_LARGOS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

/** "2026-12-04" → "4 dic"; con otro año, "4 dic 25". */
export function fechaCorta(iso: string, anioActual?: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  const base = `${d} ${MESES_CORTOS[(m ?? 1) - 1]}`;
  return anioActual && iso.slice(0, 4) === anioActual ? base : `${base} ${String(y).slice(2)}`;
}

/** "2026-11-01" → "noviembre". */
export const mesLargo = (iso: string) => MESES_LARGOS[Number(iso.slice(5, 7)) - 1] ?? iso;
/** "2026-11-01" → "nov 26". */
export const mesCorto = (iso: string) => `${MESES_CORTOS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(2, 4)}`;

/** Edad de un dato: "hoy", "ayer", "hace 12 días". */
export function edad(dias: number | null): string {
  if (dias === null) return "";
  if (dias <= 0) return "hoy";
  if (dias === 1) return "ayer";
  return `hace ${dias} días`;
}

/** Cuánto falta para una fecha: "hoy", "mañana", "en 12 días". */
export function faltan(dias: number): string {
  if (dias <= 0) return "hoy";
  if (dias === 1) return "mañana";
  return `en ${dias} días`;
}

/** Cuánto confiar en una conciliación según su antigüedad. */
export function tonoConciliacion(dias: number | null): "ok" | "vieja" | "muy-vieja" | null {
  if (dias === null) return null;
  return dias <= 45 ? "ok" : dias <= 75 ? "vieja" : "muy-vieja";
}

/** "Banistmo - Cta. Corriente" → "Banistmo": en la pantalla el tipo ya va aparte. */
export const nombreCorto = (nombre: string) => nombre.replace(/\s*-\s*cta\.?\s*(corriente|de ahorros?)$/i, "").trim() || nombre;

/** Qué tan al día está un saldo del banco: de hoy o ayer, de esta semana, o más viejo. */
export function tonoSaldo(dias: number | null): "al-dia" | "semana" | "viejo" | null {
  if (dias === null) return null;
  return dias <= 1 ? "al-dia" : dias <= 7 ? "semana" : "viejo";
}

/** "Banistmo", "Banistmo y Banco Aliado", "Banistmo, Banco Aliado y Banco General". */
export function enLista(nombres: string[]): string {
  if (nombres.length <= 1) return nombres[0] ?? "";
  return `${nombres.slice(0, -1).join(", ")} y ${nombres[nombres.length - 1]}`;
}
