// Los números de Salud financiera. Todo puro: recibe lo que ya se leyó de
// los bancos y de QuickBooks, y devuelve lo que se muestra.
//
// El chequeo de salud sale SOLO del banco: la captura de la banca en línea que
// se sube, o el estado de cuenta de la última conciliación, lo más reciente de
// los dos. Los libros de QuickBooks no entran en ningún total: suelen decir
// otro monto (movimientos sin registrar) y mezclarlos daba un disponible que
// no existía. Un saldo viejo se sigue usando, con su fecha a la vista; una
// cuenta sin ningún dato del banco queda fuera de los totales y se avisa.
// Los libros se muestran aparte, en el reporte de QuickBooks.

import type { AgingCxP, ConciliacionLeida, CuentaBanco, LibroCuenta, Movimiento, Pendiente } from "./reportes-core";

const r2 = (n: number) => Math.round(n * 100) / 100;
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : Number(v) || 0);

// ── Fechas ──────────────────────────────────────────────────────────────────

const ms = (iso: string) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));
export const diasEntre = (desde: string, hasta: string): number => Math.round((ms(hasta) - ms(desde)) / 86400000);
export const sumarDias = (iso: string, n: number): string => new Date(ms(iso) + n * 86400000).toISOString().slice(0, 10);
export const mesDe = (iso: string): string => `${iso.slice(0, 7)}-01`;
const mesSiguiente = (mes: string): string => {
  const [y, m] = mes.split("-").map(Number);
  return new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10);
};
/** Primer día del mes que está `n` meses antes del de `iso`. */
export function mesesAtras(iso: string, n: number): string {
  const [y, m] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 - n, 1)).toISOString().slice(0, 10);
}

// ── Cuentas: cómo leer cada una ─────────────────────────────────────────────

export type TipoCuenta = "corriente" | "sobregiro" | "inversion" | "caja" | "otra";
export const TIPOS_CUENTA: { id: TipoCuenta; label: string; ayuda: string }[] = [
  { id: "corriente", label: "Corriente", ayuda: "Cuenta normal: lo disponible es el saldo" },
  { id: "sobregiro", label: "Con sobregiro", ayuda: "Lo disponible es el límite más el saldo" },
  { id: "caja", label: "Caja", ayuda: "Efectivo en la oficina o en campo" },
  { id: "inversion", label: "Inversión", ayuda: "Plazo fijo o valores: reserva, no se usa en el día a día" },
  { id: "otra", label: "Puente u otra", ayuda: "Caja General, fondos por depositar: se muestra, pero no entra en lo disponible ni en el flujo" },
];
export const esTipoCuenta = (v: unknown): v is TipoCuenta => TIPOS_CUENTA.some((t) => t.id === v);
/** Las que cuentan para lo disponible del día a día. */
export const esOperativa = (t: TipoCuenta) => t === "corriente" || t === "sobregiro" || t === "caja";

export type ConfigCuenta = { tipo: TipoCuenta; limite: number | null; visible: boolean; orden: number };

/**
 * Lo que se propone antes de que nadie configure la cuenta. Una cuenta que en
 * algún cierre de mes quedó negativa trabaja con sobregiro; falta su límite,
 * y eso se pide en pantalla en vez de suponerlo.
 */
export function tipoSugerido(c: CuentaBanco, cierres: number[] = []): TipoCuenta {
  const n = c.nombre.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  if (/plazo fijo|valores|inversion|deposito a plazo|fondo de inversion/.test(n) || c.subtipo === "MoneyMarket") return "inversion";
  // Cuentas puente: la "Caja General" donde se juntan los recibos antes de ir
  // al banco, los fondos por depositar. Mueven mucho y no son plata para usar.
  if (/^cash and cash equivalents$|caja general|fondos por depositar|undeposited/.test(n)) return "otra";
  if (c.subtipo === "CashOnHand" || /\bcaja\b|petty cash/.test(n)) return "caja";
  if (c.saldoLibros < 0 || cierres.some((s) => s < 0)) return "sobregiro";
  return "corriente";
}

// ── Movimientos y meses ─────────────────────────────────────────────────────

export type Categoria = "cobros" | "otros_ingresos" | "proveedores" | "planilla" | "impuestos" | "gastos" | "otros_egresos" | "interna";
export const CATEGORIAS: Record<Categoria, { label: string; entrada: boolean }> = {
  cobros: { label: "Cobros a clientes", entrada: true },
  otros_ingresos: { label: "Otros ingresos", entrada: true },
  proveedores: { label: "Pagos a proveedores", entrada: false },
  planilla: { label: "Planilla y cargas", entrada: false },
  impuestos: { label: "Impuestos", entrada: false },
  gastos: { label: "Gastos y compras", entrada: false },
  otros_egresos: { label: "Otros egresos", entrada: false },
  interna: { label: "Entre cuentas propias", entrada: true },
};

const norm = (s: string | null) => (s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/**
 * Una transacción que aparece en dos o más cuentas propias y suma cero es una
 * transferencia entre ellas, se llame como se llame (un asiento de diario con
 * "-Dividir-" no dice adónde fue la plata, pero el mismo id del otro lado sí).
 */
export function transaccionesInternas(libros: LibroCuenta[]): Set<string> {
  const por = new Map<string, { cuentas: Set<string>; suma: number }>();
  for (const l of libros) {
    for (const m of l.movimientos) {
      if (!m.txn) continue;
      const k = `${m.tipo}|${m.txn}`;
      const x = por.get(k) ?? { cuentas: new Set<string>(), suma: 0 };
      x.cuentas.add(m.cuenta);
      x.suma += m.monto;
      por.set(k, x);
    }
  }
  const out = new Set<string>();
  for (const [k, x] of por) if (x.cuentas.size > 1 && Math.abs(x.suma) < 0.01) out.add(k);
  return out;
}

export function categoriaDe(m: Movimiento, idsBanco: Set<string>, internas: Set<string>): Categoria {
  const tipo = norm(m.tipo);
  const contra = norm(m.contra);
  if ((m.contraId && idsBanco.has(m.contraId)) || /transfer/.test(tipo) || (m.txn && internas.has(`${m.tipo}|${m.txn}`))) {
    return "interna";
  }
  if (m.monto > 0) {
    if (/receivable|por cobrar|\ba\/r\b|undeposited|no depositados/.test(contra)) return "cobros";
    if (/^(pago|payment|recibir pago|receive payment)$|recibo de venta|sales receipt/.test(tipo)) return "cobros";
    return "otros_ingresos";
  }
  if (/pago de factura|bill ?payment|pago a proveedor/.test(tipo)) return "proveedores";
  if (/salari|sueldo|planilla|payroll|\bcss\b|seguro social|seguro educativo|decimo|vacacion|prestacion/.test(`${contra} ${norm(m.memo)}`)) return "planilla";
  if (/itbms|impuesto|\bdgi\b|\btax\b|renta/.test(contra)) return "impuestos";
  if (/gasto|expense|cheque|check|compra|purchase|cargo|tarjeta/.test(tipo)) return "gastos";
  return "otros_egresos";
}

export type MovimientoCat = Movimiento & { categoria: Categoria };

export type FlujoCuenta = { entradas: number; salidas: number; internas: number; categorias: Partial<Record<Categoria, number>> };

export type MesCaja = {
  mes: string; // primer día: "2026-11-01"
  parcial: boolean; // el mes en curso
  entradas: number; // sin transferencias entre cuentas propias
  salidas: number; // en positivo
  neto: number;
  internas: number; // lo que se movió entre cuentas propias (en positivo)
  categorias: Partial<Record<Categoria, number>>; // en positivo
  cierre: Record<string, number>; // saldo por cuenta al último día del mes (o a hoy)
  flujo?: Record<string, FlujoCuenta>; // lo mismo, por cuenta: para sumar solo las que cuentan
};

/**
 * Entradas, salidas y saldo de cierre por mes, de `desde` al mes de `hoy`.
 * El saldo de cada cuenta arranca en su saldo inicial del libro mayor y suma
 * los movimientos; una cuenta que no vino en el libro (sin movimiento en el
 * período) queda con su saldo en libros todos los meses.
 */
export function resumirMeses(libros: LibroCuenta[], cuentas: CuentaBanco[], desde: string, hoy: string): { meses: MesCaja[]; movimientos: MovimientoCat[] } {
  const ids = new Set(cuentas.map((c) => c.id));
  for (const l of libros) ids.add(l.id);
  const internas = transaccionesInternas(libros);
  const movimientos: MovimientoCat[] = libros
    .flatMap((l) => l.movimientos)
    .filter((m) => m.monto !== 0)
    .map((m) => ({ ...m, categoria: categoriaDe(m, ids, internas) }))
    .sort((a, b) => a.fecha.localeCompare(b.fecha) || a.cuenta.localeCompare(b.cuenta));

  const saldo = new Map<string, number>();
  for (const c of cuentas) saldo.set(c.id, c.saldoLibros);
  for (const l of libros) saldo.set(l.id, l.saldoInicial);

  const meses: MesCaja[] = [];
  let i = 0;
  const ultimo = mesDe(hoy);
  for (let mes = mesDe(desde); mes <= ultimo; mes = mesSiguiente(mes)) {
    const fin = mesSiguiente(mes);
    const flujo: Record<string, FlujoCuenta> = {};
    for (; i < movimientos.length && movimientos[i].fecha < fin; i++) {
      const x = movimientos[i];
      saldo.set(x.cuenta, r2((saldo.get(x.cuenta) ?? 0) + x.monto));
      if (x.fecha < mes) continue;
      const f = (flujo[x.cuenta] ??= { entradas: 0, salidas: 0, internas: 0, categorias: {} });
      if (x.categoria === "interna") {
        if (x.monto > 0) f.internas = r2(f.internas + x.monto);
        continue;
      }
      if (x.monto > 0) f.entradas = r2(f.entradas + x.monto);
      else f.salidas = r2(f.salidas - x.monto);
      f.categorias[x.categoria] = r2((f.categorias[x.categoria] ?? 0) + Math.abs(x.monto));
    }
    const cierre: Record<string, number> = {};
    for (const [id, s] of saldo) cierre[id] = s;
    meses.push({ ...sumarFlujo(flujo, null), mes, parcial: mes === ultimo, cierre, flujo });
  }
  return { meses, movimientos };
}

function sumarFlujo(flujo: Record<string, FlujoCuenta>, ids: Set<string> | null) {
  const t = { entradas: 0, salidas: 0, neto: 0, internas: 0, categorias: {} as Partial<Record<Categoria, number>> };
  for (const [id, f] of Object.entries(flujo)) {
    if (ids && !ids.has(id)) continue;
    t.entradas = r2(t.entradas + f.entradas);
    t.salidas = r2(t.salidas + f.salidas);
    t.internas = r2(t.internas + f.internas);
    for (const [k, v] of Object.entries(f.categorias) as [Categoria, number][]) t.categorias[k] = r2((t.categorias[k] ?? 0) + v);
  }
  t.neto = r2(t.entradas - t.salidas);
  return t;
}

/**
 * Los meses con el flujo de solo estas cuentas (las que cuentan para la caja).
 * Una foto vieja, sin el flujo por cuenta, queda como está.
 */
export function soloCuentas(meses: MesCaja[], ids: Set<string>): MesCaja[] {
  return meses.map((m) => (m.flujo ? { ...m, ...sumarFlujo(m.flujo, ids) } : m));
}

/** Promedio mensual de los últimos `n` meses cerrados (el mes en curso no cuenta). */
export function promedioMensual(meses: MesCaja[], valor: (m: MesCaja) => number, n = 3): { monto: number; meses: string[] } {
  const cerrados = meses.filter((m) => !m.parcial).slice(-n);
  if (cerrados.length === 0) return { monto: 0, meses: [] };
  return { monto: r2(cerrados.reduce((s, m) => s + valor(m), 0) / cerrados.length), meses: cerrados.map((m) => m.mes) };
}

/** Lo que sale cada mes sin contar pagos de facturas de proveedores: planilla, gastos directos, impuestos. */
export const salidaRecurrente = (m: MesCaja) =>
  (m.categorias.planilla ?? 0) + (m.categorias.gastos ?? 0) + (m.categorias.impuestos ?? 0) + (m.categorias.otros_egresos ?? 0);

// ── Saldo en libros día a día ───────────────────────────────────────────────

/** [fecha, saldo al cierre de ese día], solo los días en que cambió; el primero es el saldo inicial. */
export type SerieDiaria = [string, number][];

/**
 * El saldo en libros de cada cuenta al cierre de cada día con movimiento.
 * Sirve para comparar un saldo subido del banco con lo que decían los libros
 * ESE día, no a fin de mes. Arranca el día anterior a `desde` con el saldo
 * inicial del libro mayor; una cuenta sin libro queda con su saldo actual.
 */
export function saldosDiarios(libros: LibroCuenta[], cuentas: CuentaBanco[], desde: string): Record<string, SerieDiaria> {
  const antes = sumarDias(desde, -1);
  const out: Record<string, SerieDiaria> = {};
  for (const c of cuentas) out[c.id] = [[antes, c.saldoLibros]];
  for (const l of libros) {
    const serie: SerieDiaria = [[antes, l.saldoInicial]];
    let saldo = l.saldoInicial;
    for (const m of [...l.movimientos].sort((a, b) => a.fecha.localeCompare(b.fecha))) {
      saldo = r2(saldo + m.monto);
      if (serie[serie.length - 1][0] === m.fecha) serie[serie.length - 1][1] = saldo;
      else serie.push([m.fecha, saldo]);
    }
    out[l.id] = serie;
  }
  return out;
}

/** El saldo de una serie al cierre de `fecha`: el último día con dato hasta esa fecha. */
export function saldoAl(serie: SerieDiaria | undefined, fecha: string): number | null {
  if (!serie?.length || serie[0][0] > fecha) return null;
  let lo = 0;
  let hi = serie.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (serie[mid][0] <= fecha) lo = mid;
    else hi = mid - 1;
  }
  return serie[lo][1];
}

export type PuntoSeguimiento = { fecha: string; banco: number; libros: number | null; diferencia: number | null };

/**
 * El registro de lo subido del banco, cada saldo junto a lo que decían los
 * libros ese mismo día. Si en un día se subió más de una vez, cuenta el último.
 */
export function seguimientoBanco(saldos: (SaldoBanco & { creado?: string })[], serie: SerieDiaria | undefined): PuntoSeguimiento[] {
  const porDia = new Map<string, SaldoBanco & { creado?: string }>();
  for (const s of saldos) {
    const ya = porDia.get(s.fecha);
    if (!ya || (s.creado ?? "") > (ya.creado ?? "")) porDia.set(s.fecha, s);
  }
  return [...porDia.values()]
    .sort((a, b) => a.fecha.localeCompare(b.fecha))
    .map((s) => {
      const libros = saldoAl(serie, s.fecha);
      return { fecha: s.fecha, banco: s.saldo, libros, diferencia: libros === null ? null : r2(s.saldo - libros) };
    });
}

// ── El banco, por cuenta ────────────────────────────────────────────────────

export type SaldoBanco = { id?: string; fecha: string; saldo: number; disponible: number | null; limite: number | null; archivo?: string | null };
export type Conciliacion = {
  id?: string;
  fechaCorte: string;
  saldoEstado: number;
  saldoConciliado: number | null;
  fuente: "quickbooks" | "reporte" | "manual";
};

/** Desde cuántos días un saldo del banco se marca como desactualizado. Se sigue usando: es lo último que dijo el banco. */
export const DIAS_BANCO_FRESCO = 7;

export type OrigenBanco = "captura" | "conciliacion";
/** Un saldo que dijo el banco en una fecha: una captura subida o el corte de una conciliación. */
export type PuntoBanco = { fecha: string; saldo: number; disponible: number | null; origen: OrigenBanco };

/**
 * Todo lo que se sabe del banco de una cuenta, del más viejo al más nuevo. Un
 * día con captura y conciliación: la captura. Varias capturas el mismo día: la
 * última que se subió.
 */
export function historiaBanco(saldos: (SaldoBanco & { creado?: string })[], conciliaciones: Conciliacion[] = []): PuntoBanco[] {
  const porDia = new Map<string, PuntoBanco & { creado: string }>();
  for (const c of conciliaciones) {
    porDia.set(c.fechaCorte, { fecha: c.fechaCorte, saldo: c.saldoEstado, disponible: null, origen: "conciliacion", creado: "" });
  }
  for (const s of saldos) {
    const ya = porDia.get(s.fecha);
    if (!ya || ya.origen === "conciliacion" || (s.creado ?? "") > ya.creado) {
      porDia.set(s.fecha, { fecha: s.fecha, saldo: s.saldo, disponible: s.disponible, origen: "captura", creado: s.creado ?? "" });
    }
  }
  return [...porDia.values()]
    .sort((a, b) => a.fecha.localeCompare(b.fecha))
    .map((p) => ({ fecha: p.fecha, saldo: p.saldo, disponible: p.disponible, origen: p.origen }));
}

/**
 * Lo que se puede usar de una cuenta con ese saldo. Con sobregiro y límite
 * conocido es SIEMPRE límite + saldo: el "disponible" del banco no sirve para
 * esto (Banco Aliado muestra ahí el mismo saldo, sin la línea). Sin límite, el
 * del banco vale solo si incluye una línea (es mayor que el saldo). En una
 * corriente, el del banco gana: descuenta lo retenido.
 */
export function disponibleDe(tipo: TipoCuenta, limite: number | null, saldo: number, delBanco: number | null): number {
  if (tipo === "sobregiro" && limite !== null) return r2(limite + saldo);
  if (delBanco !== null && (tipo !== "sobregiro" || delBanco > saldo)) return r2(delBanco);
  return r2(saldo);
}

export type VistaCuenta = {
  id: string;
  nombre: string;
  numero: string | null;
  tipo: TipoCuenta;
  visible: boolean;
  orden: number;
  limite: number | null;
  banco: SaldoBanco | null; // la última captura subida
  diasBanco: number | null;
  conciliacion: Conciliacion | null;
  diasConciliacion: number | null;
  /** El dato del banco que manda: la captura o la conciliación, lo más reciente. null = nunca se subió nada. */
  dato: PuntoBanco | null;
  diasDato: number | null;
  saldo: number | null; // según el banco
  disponible: number | null;
  usoLinea: number | null; // 0..1 (o más si se pasó del límite), solo con sobregiro y límite conocido
  /** QuickBooks. No entra en ningún total: es para el reporte aparte. */
  libros: number;
  diferencia: number | null; // banco − libros
};

export function vistaCuenta(
  c: CuentaBanco,
  cfg: ConfigCuenta,
  banco: SaldoBanco | null,
  conciliacion: Conciliacion | null,
  hoy: string,
): VistaCuenta {
  const historia = historiaBanco(banco ? [banco] : [], conciliacion ? [conciliacion] : []);
  const dato = historia[historia.length - 1] ?? null;
  const limite = cfg.limite ?? (cfg.tipo === "sobregiro" ? banco?.limite ?? null : null);
  const saldo = dato ? r2(dato.saldo) : null;
  return {
    id: c.id,
    nombre: c.nombre,
    numero: c.numero,
    tipo: cfg.tipo,
    visible: cfg.visible,
    orden: cfg.orden,
    limite,
    banco,
    diasBanco: banco ? Math.max(0, diasEntre(banco.fecha, hoy)) : null,
    conciliacion,
    diasConciliacion: conciliacion ? Math.max(0, diasEntre(conciliacion.fechaCorte, hoy)) : null,
    dato,
    diasDato: dato ? Math.max(0, diasEntre(dato.fecha, hoy)) : null,
    saldo,
    disponible: dato ? disponibleDe(cfg.tipo, limite, dato.saldo, dato.disponible) : null,
    usoLinea: saldo !== null && cfg.tipo === "sobregiro" && limite ? r2(Math.max(0, -saldo) / limite) : null,
    libros: c.saldoLibros,
    diferencia: saldo !== null ? r2(saldo - c.saldoLibros) : null,
  };
}

export type Liquidez = {
  efectivo: number; // suma de los saldos del banco de las operativas (un sobregiro resta)
  aFavor: number; // solo los saldos positivos
  disponible: number; // lo que se puede usar, con la línea de sobregiro libre
  linea: number; // límites de sobregiro sumados
  lineaUsada: number;
  reservas: number; // inversiones
  otras: number;
  sinLimite: string[]; // cuentas con sobregiro sin límite configurado
  operativas: number;
  conDato: number; // operativas con algún saldo del banco: las que entran en los totales
  sinDato: string[]; // operativas sin ningún saldo del banco: no suman
  viejas: { nombre: string; dias: number }[]; // con saldo de más de DIAS_BANCO_FRESCO días
  desde: string | null; // la fecha del saldo más viejo que entra en los totales
};

export function liquidez(cuentas: VistaCuenta[]): Liquidez {
  const l: Liquidez = {
    efectivo: 0,
    aFavor: 0,
    disponible: 0,
    linea: 0,
    lineaUsada: 0,
    reservas: 0,
    otras: 0,
    sinLimite: [],
    operativas: 0,
    conDato: 0,
    sinDato: [],
    viejas: [],
    desde: null,
  };
  for (const c of cuentas) {
    if (!c.visible) continue;
    if (c.tipo === "inversion") {
      l.reservas = r2(l.reservas + (c.saldo ?? 0));
      continue;
    }
    if (c.tipo === "otra") {
      l.otras = r2(l.otras + (c.saldo ?? 0));
      continue;
    }
    l.operativas++;
    if (c.saldo === null || c.disponible === null || !c.dato) {
      l.sinDato.push(c.nombre);
      continue;
    }
    l.conDato++;
    if ((c.diasDato ?? 0) > DIAS_BANCO_FRESCO) l.viejas.push({ nombre: c.nombre, dias: c.diasDato ?? 0 });
    if (l.desde === null || c.dato.fecha < l.desde) l.desde = c.dato.fecha;
    l.efectivo = r2(l.efectivo + c.saldo);
    l.aFavor = r2(l.aFavor + Math.max(0, c.saldo));
    l.disponible = r2(l.disponible + c.disponible);
    if (c.tipo === "sobregiro") {
      if (c.limite) l.linea = r2(l.linea + c.limite);
      else l.sinLimite.push(c.nombre);
      l.lineaUsada = r2(l.lineaUsada + Math.max(0, -c.saldo));
    }
  }
  return l;
}

export type PuntoEvolucion = { fecha: string; disponible: number; saldo: number };

/**
 * Lo disponible y el saldo sumados en cada fecha en que algún banco dijo algo,
 * arrastrando el último saldo conocido de las demás cuentas. Arranca el primer
 * día en que todas las cuentas con historia tienen un dato: antes, la suma
 * sería de solo una parte.
 */
export function evolucionBancos(
  cuentas: { id: string; tipo: TipoCuenta; limite: number | null }[],
  historias: Record<string, PuntoBanco[]>,
): PuntoEvolucion[] {
  const con = cuentas.filter((c) => (historias[c.id]?.length ?? 0) > 0);
  if (con.length === 0) return [];
  const arranque = con.map((c) => historias[c.id][0].fecha).sort().pop()!;
  const fechas = [...new Set(con.flatMap((c) => historias[c.id].map((p) => p.fecha)))].filter((f) => f >= arranque).sort();
  return fechas.map((fecha) => {
    let disponible = 0;
    let saldo = 0;
    for (const c of con) {
      const h = historias[c.id];
      let p = h[0];
      for (const x of h) if (x.fecha <= fecha) p = x;
      saldo += p.saldo;
      disponible += disponibleDe(c.tipo, c.limite, p.saldo, p.disponible);
    }
    return { fecha, disponible: r2(disponible), saldo: r2(saldo) };
  });
}

/** Meses que alcanza lo disponible al ritmo de salida de los últimos meses. */
export function mesesDeCobertura(disponible: number, salidaMensual: number): number | null {
  if (!(salidaMensual > 0)) return null;
  return Math.round((Math.max(0, disponible) / salidaMensual) * 10) / 10;
}

// ── Vencimientos ────────────────────────────────────────────────────────────

export type PorVencimiento = { vencido: number; d0_30: number; d31_60: number; d61_90: number; d90mas: number; total: number };

export function porVencimiento(items: Pendiente[], hoy: string): PorVencimiento {
  const v: PorVencimiento = { vencido: 0, d0_30: 0, d31_60: 0, d61_90: 0, d90mas: 0, total: 0 };
  for (const p of items) {
    const d = p.vence ? diasEntre(hoy, p.vence) : 0;
    const k: keyof PorVencimiento = d < 0 ? "vencido" : d <= 30 ? "d0_30" : d <= 60 ? "d31_60" : d <= 90 ? "d61_90" : "d90mas";
    v[k] = r2(v[k] + p.saldo);
    v.total = r2(v.total + p.saldo);
  }
  return v;
}

// ── Proyección de caja ──────────────────────────────────────────────────────

export type PuntoProyeccion = { dia: number; fecha: string; base: number; conCobranza: number };
export type HitoProyeccion = {
  dias: number;
  base: number;
  conCobranza: number;
  cobros: number; // facturas de clientes que vencen en la ventana
  cobranzaVencida: number; // lo vencido que entra si se cobra (solo en "con cobranza")
  pagos: number; // facturas de proveedores (vencidas incluidas)
  recurrente: number;
};
export type Proyeccion = {
  inicio: number;
  piso: number; // −línea: por debajo, ya no hay sobregiro que alcance
  puntos: PuntoProyeccion[];
  hitos: HitoProyeccion[];
  quiebre: { base: number | null; conCobranza: number | null }; // primer día bajo el piso
};

/** Días en que lo vencido (por cobrar o por pagar) se reparte: se supone que sale o entra en el primer mes. */
export const DIAS_PONERSE_AL_DIA = 30;

/**
 * Saldo de caja día a día por `dias` días, en dos escenarios:
 *  - base: entra solo lo que vence a futuro, en su fecha; lo vencido por
 *    cobrar no se da por cobrado;
 *  - con cobranza: además, lo vencido por cobrar entra repartido en 30 días.
 * En los dos, lo vencido por pagar sale repartido en 30 días, cada factura de
 * proveedor sale en su vencimiento y el gasto recurrente (planilla, gastos
 * directos, impuestos) sale parejo todos los días.
 */
export function proyectar(input: {
  hoy: string;
  inicio: number;
  piso: number;
  porCobrar: Pendiente[];
  porPagar: Pendiente[];
  recurrenteMensual: number;
  dias?: number;
  hitos?: number[];
}): Proyeccion {
  const dias = input.dias ?? 90;
  const cortes = input.hitos ?? [30, 60, 90];
  const cobros = new Array<number>(dias + 1).fill(0);
  const cobranza = new Array<number>(dias + 1).fill(0);
  const pagos = new Array<number>(dias + 1).fill(0);
  const repartir = (arr: number[], monto: number) => {
    const n = Math.min(DIAS_PONERSE_AL_DIA, dias);
    for (let d = 1; d <= n; d++) arr[d] += monto / n;
  };
  for (const p of input.porCobrar) {
    const d = p.vence ? diasEntre(input.hoy, p.vence) : 0;
    if (d < 0 || (d === 0 && !p.vence)) repartir(cobranza, p.saldo);
    else if (d <= dias) cobros[Math.max(1, d)] += p.saldo;
  }
  for (const p of input.porPagar) {
    const d = p.vence ? diasEntre(input.hoy, p.vence) : 0;
    if (d < 0) repartir(pagos, p.saldo);
    else if (d <= dias) pagos[Math.max(1, d)] += p.saldo;
  }
  const diario = (input.recurrenteMensual * 12) / 365;

  const puntos: PuntoProyeccion[] = [];
  const acum = { cobros: 0, cobranza: 0, pagos: 0, recurrente: 0 };
  const hitos: HitoProyeccion[] = [];
  const quiebre = { base: null as number | null, conCobranza: null as number | null };
  for (let d = 0; d <= dias; d++) {
    acum.cobros += cobros[d];
    acum.cobranza += cobranza[d];
    acum.pagos += pagos[d];
    if (d > 0) acum.recurrente += diario;
    const base = r2(input.inicio + acum.cobros - acum.pagos - acum.recurrente);
    const conCobranza = r2(base + acum.cobranza);
    puntos.push({ dia: d, fecha: sumarDias(input.hoy, d), base, conCobranza });
    if (quiebre.base === null && base < input.piso) quiebre.base = d;
    if (quiebre.conCobranza === null && conCobranza < input.piso) quiebre.conCobranza = d;
    if (cortes.includes(d)) {
      hitos.push({
        dias: d,
        base,
        conCobranza,
        cobros: r2(acum.cobros),
        cobranzaVencida: r2(acum.cobranza),
        pagos: r2(acum.pagos),
        recurrente: r2(acum.recurrente),
      });
    }
  }
  return { inicio: r2(input.inicio), piso: r2(input.piso), puntos, hitos, quiebre };
}

// ── La foto que guarda "Actualizar" ─────────────────────────────────────────

export type FotoFinanzas = {
  v: 1;
  hoy: string;
  desde: string;
  cuentas: CuentaBanco[];
  meses: MesCaja[];
  recientes: MovimientoCat[];
  cxp: AgingCxP | null;
  porPagar: Pendiente[] | null;
  porCobrar: Pendiente[] | null;
  conciliaciones: { herramienta: string | null; filas: ConciliacionLeida[]; error: string | null };
  errores: string[];
  /** Saldo en libros al cierre de cada día con movimiento, por cuenta (ver saldosDiarios). */
  diarios?: Record<string, SerieDiaria>;
};

const esFecha = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);

/** Lo guardado en fin_estado, validado: una foto rota o de otra versión es null, no un crash. */
export function normalizarFoto(raw: unknown): FotoFinanzas | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Partial<FotoFinanzas>;
  if (o.v !== 1 || !esFecha(o.hoy) || !esFecha(o.desde) || !Array.isArray(o.cuentas) || !Array.isArray(o.meses)) return null;
  const lista = <T,>(v: unknown): T[] | null => (Array.isArray(v) ? (v as T[]) : null);
  return {
    v: 1,
    hoy: o.hoy,
    desde: o.desde,
    cuentas: o.cuentas.filter((c) => c && typeof c.id === "string").map((c) => ({ ...c, saldoLibros: num(c.saldoLibros) })),
    meses: o.meses.filter((m) => m && esFecha(m.mes)),
    recientes: lista<MovimientoCat>(o.recientes) ?? [],
    cxp: o.cxp && typeof o.cxp === "object" ? o.cxp : null,
    porPagar: lista<Pendiente>(o.porPagar),
    porCobrar: lista<Pendiente>(o.porCobrar),
    conciliaciones: {
      herramienta: typeof o.conciliaciones?.herramienta === "string" ? o.conciliaciones.herramienta : null,
      filas: lista<ConciliacionLeida>(o.conciliaciones?.filas) ?? [],
      error: typeof o.conciliaciones?.error === "string" ? o.conciliaciones.error : null,
    },
    errores: lista<string>(o.errores)?.filter((e) => typeof e === "string") ?? [],
    diarios: o.diarios && typeof o.diarios === "object" ? o.diarios : undefined,
  };
}
