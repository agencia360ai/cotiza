// Lectura de lo que QuickBooks devuelve para Salud financiera: cuentas de
// banco, libro mayor, antigüedad de cuentas por pagar, facturas abiertas y,
// si el gateway la tiene, la herramienta de conciliaciones. Sin red: se prueba
// solo con los JSON tal como llegan.

import { montoDe } from "@/lib/quickbooks/parse";
import { esPorFacturar } from "@/lib/quickbooks/estimados-core";

const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : Number(v) || 0);
const r2 = (n: number) => Math.round(n * 100) / 100;
const texto = (v: unknown): string | null => {
  if (v == null) return null;
  const s = String(v).trim();
  return s.length ? s : null;
};
const ref = (v: unknown): { id: string | null; nombre: string | null } => {
  const o = (v ?? {}) as { value?: unknown; name?: unknown };
  return { id: texto(o.value), nombre: texto(o.name) };
};

// ── Cuentas ─────────────────────────────────────────────────────────────────

export type CuentaBanco = {
  id: string;
  nombre: string;
  numero: string | null; // AcctNum del plan de cuentas ("1206"), no el del banco
  subtipo: string | null; // Checking · Savings · CashOnHand · MoneyMarket…
  saldoLibros: number;
};

/** Las cuentas tipo Bank activas, con su saldo en libros. */
export function cuentasBancoDe(entidades: Record<string, unknown>[]): CuentaBanco[] {
  const vistas = new Set<string>();
  const out: CuentaBanco[] = [];
  for (const a of entidades) {
    const id = texto(a.Id);
    if (!id || vistas.has(id)) continue;
    if (a.AccountType !== undefined && a.AccountType !== "Bank") continue;
    if (a.Active === false) continue;
    vistas.add(id);
    out.push({
      id,
      nombre: texto(a.Name) ?? texto(a.FullyQualifiedName) ?? `Cuenta ${id}`,
      numero: texto(a.AcctNum),
      subtipo: texto(a.AccountSubType),
      saldoLibros: r2(num(a.CurrentBalanceWithSubAccounts ?? a.CurrentBalance)),
    });
  }
  return out.sort((x, y) => (x.numero ?? x.nombre).localeCompare(y.numero ?? y.nombre));
}

// ── Libro mayor ─────────────────────────────────────────────────────────────

export type Movimiento = {
  cuenta: string;
  fecha: string;
  tipo: string;
  txn: string | null;
  num: string | null;
  nombre: string | null;
  memo: string | null;
  contra: string | null;
  contraId: string | null;
  monto: number;
};

export type LibroCuenta = { id: string; nombre: string; saldoInicial: number; movimientos: Movimiento[] };

type Celda = { value?: string; id?: string };
type Fila = {
  type?: string;
  group?: string;
  ColData?: Celda[];
  Header?: { ColData?: Celda[] };
  Summary?: { ColData?: Celda[] };
  Rows?: { Row?: Fila[] };
};
type Columna = { ColTitle?: string; ColType?: string; MetaData?: { Name?: string; Value?: string }[] };

const columnasDe = (report: unknown): Columna[] =>
  ((report as { Columns?: { Column?: Columna[] } } | null)?.Columns?.Column ?? []) as Columna[];
const filasDe = (report: unknown): Fila[] => ((report as { Rows?: { Row?: Fila[] } } | null)?.Rows?.Row ?? []) as Fila[];
const claveDe = (c: Columna) => c.MetaData?.find((m) => m.Name === "ColKey")?.Value ?? null;

const SALDO_INICIAL = /^(saldo inicial|beginning balance|saldo de apertura|opening balance)$/i;

/**
 * El libro mayor de una o varias cuentas. Las columnas se ubican por su ColKey
 * (tx_date, txn_type, subt_nat_amount…), no por posición: el reporte en
 * español y en inglés trae las mismas claves con otro título.
 */
export function parseLibroMayor(report: unknown): LibroCuenta[] {
  const cols = columnasDe(report);
  const idx = (clave: string, tipo?: string) => {
    const i = cols.findIndex((c) => claveDe(c) === clave);
    if (i >= 0 || !tipo) return i;
    return cols.findIndex((c) => c.ColType === tipo);
  };
  const iFecha = idx("tx_date", "Date");
  const iTipo = idx("txn_type");
  const iNum = idx("doc_num");
  const iNombre = idx("name");
  const iMemo = idx("memo");
  const iContra = idx("split_acc");
  const iMonto = idx("subt_nat_amount", "Money");
  let iSaldo = idx("rbal_nat_amount");
  if (iSaldo < 0) {
    const money = cols.map((c, i) => (c.ColType === "Money" ? i : -1)).filter((i) => i >= 0);
    iSaldo = money.length > 1 ? money[money.length - 1] : -1;
  }
  if (iFecha < 0 || iMonto < 0) return [];

  const out: LibroCuenta[] = [];
  const recorrer = (filas: Fila[], prof: number) => {
    if (prof > 6) return;
    for (const f of filas) {
      const cab = f.Header?.ColData?.[0];
      const hijas = f.Rows?.Row ?? [];
      if (!cab?.id) {
        if (hijas.length) recorrer(hijas, prof + 1);
        continue;
      }
      const cuenta: LibroCuenta = { id: cab.id, nombre: (cab.value ?? "").trim(), saldoInicial: 0, movimientos: [] };
      for (const h of hijas) {
        const cd = h.ColData;
        if (!cd) continue;
        const primera = (cd[0]?.value ?? "").trim();
        if (SALDO_INICIAL.test(primera)) {
          const s = iSaldo >= 0 ? cd[iSaldo]?.value : undefined;
          cuenta.saldoInicial = r2(montoDe(s || cd[iMonto]?.value));
          continue;
        }
        const fecha = (cd[iFecha]?.value ?? "").slice(0, 10);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) continue;
        const contra = iContra >= 0 ? cd[iContra] : undefined;
        cuenta.movimientos.push({
          cuenta: cuenta.id,
          fecha,
          tipo: (iTipo >= 0 ? cd[iTipo]?.value : "")?.trim() ?? "",
          txn: iTipo >= 0 ? texto(cd[iTipo]?.id) : null,
          num: iNum >= 0 ? texto(cd[iNum]?.value) : null,
          nombre: iNombre >= 0 ? texto(cd[iNombre]?.value) : null,
          memo: iMemo >= 0 ? texto(cd[iMemo]?.value) : null,
          contra: texto(contra?.value),
          contraId: texto(contra?.id),
          monto: r2(montoDe(cd[iMonto]?.value)),
        });
      }
      out.push(cuenta);
      // Subcuentas: vienen como secciones dentro de la sección de la cuenta.
      recorrer(hijas.filter((h) => h.Header?.ColData?.[0]?.id), prof + 1);
    }
  };
  recorrer(filasDe(report), 0);
  return out;
}

// ── Cuentas por pagar por antigüedad ───────────────────────────────────────

export type Tramos = { corriente: number; d1_30: number; d31_60: number; d61_90: number; d91: number; total: number };
export type AgingCxP = { tramos: Tramos; proveedores: ({ id: string | null; nombre: string } & Tramos)[] };

const TRAMO_DE_CLAVE: Record<string, keyof Tramos> = {
  current: "corriente",
  "0": "d1_30",
  "1": "d31_60",
  "2": "d61_90",
  "3": "d91",
  total: "total",
};
const ORDEN_TRAMOS: (keyof Tramos)[] = ["corriente", "d1_30", "d31_60", "d61_90", "d91", "total"];
export const tramosVacios = (): Tramos => ({ corriente: 0, d1_30: 0, d31_60: 0, d61_90: 0, d91: 0, total: 0 });

/** El reporte de antigüedad de saldos de proveedores (AgedPayables). */
export function parseAgingCxP(report: unknown): AgingCxP | null {
  const cols = columnasDe(report);
  if (cols.length < 3) return null;
  const tramoPorCol = new Map<number, keyof Tramos>();
  cols.forEach((c, i) => {
    const k = claveDe(c);
    if (k && TRAMO_DE_CLAVE[k]) tramoPorCol.set(i, TRAMO_DE_CLAVE[k]);
  });
  // Sin ColKey: después de la columna del proveedor van en el orden de siempre.
  if (tramoPorCol.size === 0) cols.slice(1).forEach((_, i) => ORDEN_TRAMOS[i] && tramoPorCol.set(i + 1, ORDEN_TRAMOS[i]));

  const leer = (cd: Celda[] | undefined): Tramos => {
    const t = tramosVacios();
    for (const [i, k] of tramoPorCol) t[k] = r2(montoDe(cd?.[i]?.value));
    return t;
  };

  const proveedores: AgingCxP["proveedores"] = [];
  let total: Tramos | null = null;
  const recorrer = (filas: Fila[], prof: number) => {
    if (prof > 4) return;
    for (const f of filas) {
      if ((f.group ?? "").toLowerCase() === "grandtotal") {
        total = leer(f.Summary?.ColData);
        continue;
      }
      if (f.ColData?.[0]?.value) {
        proveedores.push({ id: texto(f.ColData[0].id), nombre: f.ColData[0].value.trim(), ...leer(f.ColData) });
      } else if (f.Header?.ColData?.[0]?.value && f.Summary?.ColData) {
        proveedores.push({ id: texto(f.Header.ColData[0].id), nombre: f.Header.ColData[0].value.trim(), ...leer(f.Summary.ColData) });
      } else if (f.Rows?.Row) {
        recorrer(f.Rows.Row, prof + 1);
      }
    }
  };
  recorrer(filasDe(report), 0);
  if (!total && proveedores.length === 0) return null;
  const sumado = tramosVacios();
  for (const p of proveedores) for (const k of ORDEN_TRAMOS) sumado[k] = r2(sumado[k] + p[k]);
  proveedores.sort((a, b) => b.total - a.total);
  return { tramos: total ?? sumado, proveedores };
}

// ── Facturas abiertas ──────────────────────────────────────────────────────

export type Pendiente = { id: string; doc: string | null; nombre: string; fecha: string | null; vence: string | null; saldo: number };

const fechaDe = (v: unknown): string | null => {
  const s = texto(v);
  return s && /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null;
};

function pendientes(docs: Record<string, unknown>[], quien: string, incluir: (d: Record<string, unknown>) => boolean): Pendiente[] {
  const vistas = new Set<string>();
  const out: Pendiente[] = [];
  for (const d of docs) {
    const id = texto(d.Id);
    if (!id || vistas.has(id)) continue;
    vistas.add(id);
    const saldo = r2(num(d.Balance));
    if (saldo <= 0 || !incluir(d)) continue;
    const fecha = fechaDe(d.TxnDate);
    out.push({
      id,
      doc: texto(d.DocNumber),
      nombre: ref(d[quien]).nombre ?? "—",
      fecha,
      vence: fechaDe(d.DueDate) ?? fecha,
      saldo,
    });
  }
  return out.sort((a, b) => (a.vence ?? "").localeCompare(b.vence ?? ""));
}

/** Facturas de proveedores con saldo: lo que hay que pagar y cuándo vence. */
export const porPagarDe = (bills: Record<string, unknown>[]): Pendiente[] => pendientes(bills, "VendorRef", () => true);

/**
 * Facturas de clientes con saldo. Las EST y las fechadas a futuro no son
 * plata por cobrar: son lo por facturar de los proyectos (ver estimados-core).
 */
export const porCobrarDe = (facturas: Record<string, unknown>[], hoy: string): Pendiente[] =>
  pendientes(facturas, "CustomerRef", (f) => !esPorFacturar(f, hoy));

// ── Conciliaciones desde una herramienta del gateway ───────────────────────

export type ConciliacionLeida = {
  cuentaId: string | null;
  cuentaNombre: string | null;
  fechaCorte: string;
  saldoEstado: number;
  saldoConciliado: number | null;
};

const CLAVE_FECHA = /(statement.?(end(ing)?.?)?date|end(ing)?.?date|fecha.?(de.?)?corte|period.?end|as.?of|reconcile.?date|fecha)/i;
const CLAVE_SALDO = /(statement.?(ending.?)?balance|ending.?balance|saldo.?(final|estado|del.?estado)|closing.?balance)/i;
const CLAVE_CONCILIADO = /(cleared.?balance|reconciled.?balance|saldo.?conciliado|book.?balance)/i;
const CLAVE_CUENTA = /^(account|cuenta|account.?ref|accountref|bank.?account)$/i;
const CLAVE_CUENTA_ID = /^(account.?id|cuenta.?id|accountid)$/i;
const CLAVE_CUENTA_NOMBRE = /^(account.?name|cuenta.?nombre|nombre.?cuenta|accountname)$/i;

/**
 * Lo que devuelva una herramienta de conciliaciones, sea cual sea su forma:
 * busca objetos con una fecha de corte y un saldo final de estado de cuenta.
 * No se conoce el formato de antemano, así que se reconoce por los nombres de
 * los campos; lo que no se reconoce se ignora en vez de inventarse.
 */
export function conciliacionesDe(json: unknown): ConciliacionLeida[] {
  const out: ConciliacionLeida[] = [];
  const visitar = (v: unknown, prof: number, cuentaPadre: { id: string | null; nombre: string | null }) => {
    if (prof > 8 || v == null || typeof v !== "object") return;
    if (Array.isArray(v)) {
      for (const x of v) visitar(x, prof + 1, cuentaPadre);
      return;
    }
    const o = v as Record<string, unknown>;
    let cuenta = cuentaPadre;
    for (const [k, x] of Object.entries(o)) {
      if (CLAVE_CUENTA.test(k)) {
        if (x && typeof x === "object") {
          const r = x as { value?: unknown; id?: unknown; Id?: unknown; name?: unknown; Name?: unknown };
          cuenta = { id: texto(r.value ?? r.id ?? r.Id), nombre: texto(r.name ?? r.Name) };
        } else cuenta = { id: null, nombre: texto(x) };
      } else if (CLAVE_CUENTA_ID.test(k)) cuenta = { ...cuenta, id: texto(x) };
      else if (CLAVE_CUENTA_NOMBRE.test(k)) cuenta = { ...cuenta, nombre: texto(x) };
    }
    const kFecha = Object.keys(o).find((k) => CLAVE_FECHA.test(k) && fechaDe(o[k]));
    const kSaldo = Object.keys(o).find((k) => CLAVE_SALDO.test(k) && o[k] !== null && o[k] !== "" && Number.isFinite(Number(o[k])));
    if (kFecha && kSaldo) {
      const kConc = Object.keys(o).find((k) => CLAVE_CONCILIADO.test(k) && Number.isFinite(Number(o[k])));
      out.push({
        cuentaId: cuenta.id,
        cuentaNombre: cuenta.nombre,
        fechaCorte: fechaDe(o[kFecha])!,
        saldoEstado: r2(Number(o[kSaldo])),
        saldoConciliado: kConc ? r2(Number(o[kConc])) : null,
      });
      return;
    }
    for (const x of Object.values(o)) visitar(x, prof + 1, cuenta);
  };
  visitar(json, 0, { id: null, nombre: null });
  return out;
}
