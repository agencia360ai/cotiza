// Lo que la IA lee de un archivo del banco o de un reporte de conciliación,
// limpio y listo para confirmar. La IA propone; una persona confirma antes de
// que se guarde nada. Puro: se prueba sin red.

import type { CuentaBanco } from "./reportes-core";

export type LecturaSaldo = {
  banco: string | null;
  numero: string | null; // como aparece: completo o los últimos dígitos
  nombre: string | null; // tipo o alias de la cuenta en el banco
  fecha: string | null;
  saldo: number | null; // negativo = sobregiro usado
  disponible: number | null;
  limite: number | null;
};

export type LecturaConciliacion = {
  cuenta: string | null;
  fechaCorte: string | null;
  saldoEstado: number | null;
  saldoConciliado: number | null;
  pendientes: number | null; // partidas sin conciliar, en neto
};

const texto = (v: unknown): string | null => {
  if (v == null) return null;
  const s = String(v).trim();
  return s.length ? s : null;
};

/** Un monto como lo puede devolver la IA: número, "1,234.56", "(1,234.56)", "-B/. 1.234,56". */
export function montoLeido(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? Math.round(v * 100) / 100 : null;
  const s = texto(v);
  if (!s) return null;
  const neg = /^\(.*\)$/.test(s) || /^-|\s-/.test(s);
  let limpio = (s.match(/\d[\d.,]*/)?.[0] ?? "").replace(/[.,]$/, "");
  // "1.234,56" (coma decimal) → "1234.56"; "1,234.56" → "1234.56".
  if (/,\d{1,2}$/.test(limpio) && limpio.includes(".")) limpio = limpio.replace(/\./g, "").replace(",", ".");
  else if (/,\d{1,2}$/.test(limpio)) limpio = limpio.replace(",", ".");
  else limpio = limpio.replace(/,/g, "");
  const n = Number(limpio);
  if (!limpio || !Number.isFinite(n)) return null;
  return Math.round((neg ? -n : n) * 100) / 100;
}

/** Fecha leída a YYYY-MM-DD. Acepta ISO y día/mes/año (como se escribe en Panamá). */
export function fechaLeida(v: unknown): string | null {
  const s = texto(v);
  if (!s) return null;
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return valida(+iso[1], +iso[2], +iso[3]);
  const dmy = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/);
  if (dmy) {
    const y = dmy[3].length === 2 ? 2000 + +dmy[3] : +dmy[3];
    return valida(y, +dmy[2], +dmy[1]);
  }
  return null;
}

function valida(y: number, m: number, d: number): string | null {
  if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const f = new Date(Date.UTC(y, m - 1, d));
  if (f.getUTCMonth() !== m - 1) return null;
  return f.toISOString().slice(0, 10);
}

export function normalizarLecturaSaldo(raw: unknown): LecturaSaldo {
  const o = (raw ?? {}) as Record<string, unknown>;
  const saldo = montoLeido(o.saldo);
  let disponible = montoLeido(o.disponible);
  let limite = montoLeido(o.limite);
  if (limite !== null) limite = Math.abs(limite);
  // Sin límite explícito, pero con saldo y disponible: en sobregiro el límite
  // es lo disponible menos el saldo (saldo −40k y disponible 60k → línea 100k).
  if (limite === null && saldo !== null && disponible !== null && disponible > saldo && saldo < 0) {
    limite = Math.round((disponible - saldo) * 100) / 100;
  }
  if (disponible !== null && saldo !== null && disponible < 0 && saldo >= 0) disponible = null;
  return {
    banco: texto(o.banco),
    numero: texto(o.numero),
    nombre: texto(o.nombre),
    fecha: fechaLeida(o.fecha),
    saldo,
    disponible,
    limite,
  };
}

export function normalizarLecturaConciliacion(raw: unknown): LecturaConciliacion {
  const o = (raw ?? {}) as Record<string, unknown>;
  return {
    cuenta: texto(o.cuenta),
    fechaCorte: fechaLeida(o.fecha_corte ?? o.fechaCorte),
    saldoEstado: montoLeido(o.saldo_estado ?? o.saldoEstado),
    saldoConciliado: montoLeido(o.saldo_conciliado ?? o.saldoConciliado),
    pendientes: montoLeido(o.pendientes),
  };
}

const plano = (s: string | null) =>
  (s ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();

// "caja" sola no distingue: "Caja de Ahorros" es un banco y "Caja Chica" no.
const RELLENO = new Set(["caja", "banco", "bank", "de", "del", "la", "el", "sa", "s.a.", "s.a", "panama", "cta", "cta.", "cuenta", "corriente", "inc", "corp", "-"]);

/**
 * La cuenta de QuickBooks a la que corresponde lo leído, o null si no hay una
 * clara. Se compara el nombre del banco con el de la cuenta ("Banco General" →
 * "Banco General - Cta. Corriente"); entre dos del mismo banco gana la que no
 * es de inversión, salvo que lo leído diga plazo fijo o valores.
 */
export function sugerirCuenta(l: { banco: string | null; nombre?: string | null; numero?: string | null }, cuentas: CuentaBanco[]): string | null {
  const leido = plano(`${l.banco ?? ""} ${l.nombre ?? ""}`);
  const palabras = leido.split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !RELLENO.has(w));
  if (palabras.length === 0) return null;
  const quiereInversion = /plazo|valores|inversion/.test(leido);
  const puntajes = cuentas.map((c) => {
    const n = plano(c.nombre);
    let p = palabras.filter((w) => new RegExp(`\\b${w}\\b`).test(n)).length * 2;
    if (p === 0) return { id: c.id, p };
    const esInversion = /plazo|valores|inversion/.test(n);
    if (esInversion === quiereInversion) p += 1;
    return { id: c.id, p };
  });
  const max = Math.max(...puntajes.map((x) => x.p));
  if (max <= 0) return null;
  const mejores = puntajes.filter((x) => x.p === max);
  return mejores.length === 1 ? mejores[0].id : null;
}
