import { test } from "node:test";
import assert from "node:assert/strict";
import {
  conciliacionesDe,
  cuentasBancoDe,
  parseAgingCxP,
  parseLibroMayor,
  porCobrarDe,
  porPagarDe,
  type CuentaBanco,
  type Pendiente,
} from "../src/lib/finanzas/reportes-core";
import {
  disponibleDe,
  evolucionBancos,
  historiaBanco,
  liquidez,
  mesesDeCobertura,
  normalizarFoto,
  porVencimiento,
  promedioMensual,
  proyectar,
  resumirMeses,
  salidaRecurrente,
  tipoSugerido,
  vistaCuenta,
  type ConfigCuenta,
} from "../src/lib/finanzas/salud-core";
import { fechaLeida, montoLeido, normalizarLecturaConciliacion, normalizarLecturaSaldo, sugerirCuenta } from "../src/lib/finanzas/lectura-core";

// ── Libro mayor con la forma exacta del gateway (QuickBooks en español) ──────

const COLS_GL = ["tx_date", "txn_type", "doc_num", "name", "memo", "split_acc", "subt_nat_amount", "rbal_nat_amount"].map((k, i) => ({
  ColTitle: k,
  ColType: i === 0 ? "Date" : i >= 6 ? "Money" : "String",
  MetaData: [{ Name: "ColKey", Value: k }],
}));
type Mov = [fecha: string, tipo: string, txn: string, monto: number, contra?: [string, string], nombre?: string, memo?: string];
const seccion = (id: string, nombre: string, inicial: number, movs: Mov[]) => ({
  type: "Section",
  Header: { ColData: [{ value: nombre, id }, ...Array(7).fill({ value: "" })] },
  Rows: {
    Row: [
      { type: "Data", ColData: [{ value: "Saldo inicial" }, ...Array(6).fill({ value: "" }), { value: inicial.toFixed(2) }] },
      ...movs.map(([fecha, tipo, txn, monto, contra, nombre, memo]) => ({
        type: "Data",
        ColData: [
          { value: fecha },
          { value: tipo, id: txn },
          { value: "" },
          { value: nombre ?? "", id: "" },
          { value: memo ?? "" },
          contra ? { value: contra[1], id: contra[0] } : { value: "-Dividir-", id: "" },
          { value: monto.toFixed(2) },
          { value: "" },
        ],
      })),
    ],
  },
  Summary: { ColData: [{ value: `Total para ${nombre}` }] },
});
const AR: [string, string] = ["72", "1401 Accounts Receivable (A/R)"];

const LIBRO = {
  Columns: { Column: COLS_GL },
  Rows: {
    Row: [
      seccion("85", "1206 Banistmo - Cta. Corriente", -5068.11, [
        ["2026-11-03", "Pago", "100", 20000, AR, "Cliente A"],
        ["2026-11-05", "Pago de factura (Cheque)", "101", -12000, ["75", "2102 Cuentas por pagar comerciales"], "Proveedor X"],
        ["2026-11-11", "Asiento del diario", "6419", -30000, undefined, "", "tr|asferencia de cuentas"],
        ["2026-11-28", "Asiento del diario", "102", -8000, ["128", "2801 Salarios por Pagar"], "", "Planilla 2da quincena"],
        ["2026-12-02", "Gastos", "103", -1500, undefined, "AC DEPOT"],
      ]),
      seccion("87", "1209 Banco General - Cta. Corriente", 35632.28, [
        ["2026-11-10", "Pago", "6597", 1648.33, AR, "Cerveceria"],
        ["2026-11-11", "Asiento del diario", "6419", 30000, undefined, "", "tr|asferencia de cuentas"],
        ["2026-11-25", "Pago", "6595", 296, AR, "Ana Patricia"],
      ]),
    ],
  },
};

const CUENTAS: CuentaBanco[] = cuentasBancoDe([
  { Id: "84", Name: "Banco Aliado - Cta. Corriente", AccountType: "Bank", AccountSubType: "Checking", AcctNum: "1204", CurrentBalance: 1742.89 },
  { Id: "85", Name: "Banistmo - Cta. Corriente", AccountType: "Bank", AccountSubType: "Checking", AcctNum: "1206", CurrentBalance: -36568.11 },
  { Id: "87", Name: "Banco General - Cta. Corriente", AccountType: "Bank", AccountSubType: "Checking", AcctNum: "1209", CurrentBalance: 67576.61 },
  { Id: "1150040007", Name: "Banco Aliado-Plazo Fijo", AccountType: "Bank", AccountSubType: "Checking", AcctNum: "1222", CurrentBalance: 140000 },
  { Id: "83", Name: "Caja Chica - Campo", AccountType: "Bank", AccountSubType: "CashOnHand", AcctNum: "1102", CurrentBalance: 457.94 },
  { Id: "99", Name: "Cerrada", AccountType: "Bank", Active: false, CurrentBalance: 5 },
  { Id: "72", Name: "Accounts Receivable (A/R)", AccountType: "Accounts Receivable", CurrentBalance: 1 },
]);

test("cuentasBancoDe: solo bancos activos, en el orden del plan de cuentas", () => {
  assert.deepEqual(CUENTAS.map((c) => c.id), ["83", "84", "85", "87", "1150040007"]);
  assert.equal(CUENTAS.find((c) => c.id === "85")!.saldoLibros, -36568.11);
});

test("parseLibroMayor: saldo inicial y movimientos por cuenta, con la contrapartida", () => {
  const l = parseLibroMayor(LIBRO);
  assert.equal(l.length, 2);
  assert.equal(l[0].id, "85");
  assert.equal(l[0].saldoInicial, -5068.11);
  assert.equal(l[0].movimientos.length, 5);
  assert.deepEqual(
    { fecha: l[0].movimientos[0].fecha, tipo: l[0].movimientos[0].tipo, monto: l[0].movimientos[0].monto, contraId: l[0].movimientos[0].contraId },
    { fecha: "2026-11-03", tipo: "Pago", monto: 20000, contraId: "72" },
  );
  assert.equal(l[1].saldoInicial, 35632.28);
});

test("resumirMeses: la transferencia entre cuentas propias no es entrada ni salida", () => {
  const { meses, movimientos } = resumirMeses(parseLibroMayor(LIBRO), CUENTAS, "2026-11-01", "2026-12-04");
  assert.deepEqual(meses.map((m) => m.mes), ["2026-11-01", "2026-12-01"]);
  const nov = meses[0];
  assert.equal(nov.parcial, false);
  assert.equal(nov.entradas, 20000 + 1648.33 + 296);
  assert.equal(nov.salidas, 12000 + 8000);
  assert.equal(nov.internas, 30000);
  assert.equal(nov.categorias.cobros, 21944.33);
  assert.equal(nov.categorias.proveedores, 12000);
  assert.equal(nov.categorias.planilla, 8000);
  assert.equal(nov.cierre["85"], -5068.11 + 20000 - 12000 - 30000 - 8000);
  assert.equal(nov.cierre["87"], 67576.61);
  assert.equal(nov.cierre["84"], 1742.89, "sin libro: queda su saldo en libros");
  assert.equal(meses[1].parcial, true);
  assert.equal(meses[1].categorias.gastos, 1500);
  assert.equal(movimientos.filter((m) => m.categoria === "interna").length, 2);
});

test("resumirMeses: un mes sin movimientos aparece igual, con el cierre del anterior", () => {
  const { meses } = resumirMeses(parseLibroMayor(LIBRO), CUENTAS, "2026-10-01", "2026-12-04");
  assert.equal(meses[0].mes, "2026-10-01");
  assert.equal(meses[0].entradas, 0);
  assert.equal(meses[0].cierre["87"], 35632.28);
});

test("promedioMensual y salidaRecurrente: solo meses cerrados, sin pagos de facturas", () => {
  const { meses } = resumirMeses(parseLibroMayor(LIBRO), CUENTAS, "2026-11-01", "2026-12-04");
  const p = promedioMensual(meses, salidaRecurrente);
  assert.deepEqual(p, { monto: 8000, meses: ["2026-11-01"] });
  assert.equal(promedioMensual(meses, (m) => m.salidas).monto, 20000);
});

test("tipoSugerido: inversión, caja y sobregiro por nombre y saldos", () => {
  const por = (id: string) => CUENTAS.find((c) => c.id === id)!;
  assert.equal(tipoSugerido(por("1150040007")), "inversion");
  assert.equal(tipoSugerido(por("83")), "caja");
  assert.equal(tipoSugerido(por("85")), "sobregiro");
  assert.equal(tipoSugerido(por("84"), [-1595.61, 1742.89]), "sobregiro", "estuvo negativa en un cierre");
  assert.equal(tipoSugerido(por("87"), [17678.44]), "corriente");
  assert.equal(tipoSugerido({ id: "29", nombre: "Cash and cash equivalents", numero: null, subtipo: "Checking", saldoLibros: 1 }), "otra");
});

const cfg = (tipo: ConfigCuenta["tipo"], limite: number | null = null): ConfigCuenta => ({ tipo, limite, visible: true, orden: 0 });

test("vistaCuenta: manda el banco, aunque el saldo sea viejo; los libros nunca", () => {
  const banistmo = CUENTAS.find((c) => c.id === "85")!;
  const v = vistaCuenta(banistmo, cfg("sobregiro", 100000), { fecha: "2026-12-03", saldo: -52000, disponible: null, limite: null }, null, "2026-12-04");
  assert.equal(v.dato?.origen, "captura");
  assert.equal(v.saldo, -52000);
  assert.equal(v.disponible, 48000);
  assert.equal(v.usoLinea, 0.52);
  assert.equal(v.diasDato, 1);
  assert.equal(v.diferencia, -52000 - -36568.11, "la diferencia con libros queda para el reporte de QuickBooks");

  // Antes, con más de 7 días caía a libros (−36,568) y mostraba un disponible que no existía.
  const viejo = vistaCuenta(banistmo, cfg("sobregiro", 100000), { fecha: "2026-11-01", saldo: -52000, disponible: null, limite: null }, null, "2026-12-04");
  assert.equal(viejo.saldo, -52000);
  assert.equal(viejo.disponible, 48000);
  assert.equal(viejo.diasDato, 33);
  assert.equal(viejo.libros, -36568.11);
});

test("vistaCuenta: sin nada del banco no hay saldo ni disponible (no se inventa con libros)", () => {
  const banistmo = CUENTAS.find((c) => c.id === "85")!;
  const v = vistaCuenta(banistmo, cfg("sobregiro", 100000), null, null, "2026-12-04");
  assert.equal(v.dato, null);
  assert.equal(v.saldo, null);
  assert.equal(v.disponible, null);
  assert.equal(v.usoLinea, null);
  assert.equal(v.diferencia, null);
  assert.equal(v.libros, -36568.11);
});

test("vistaCuenta: entre la captura y la conciliación, lo más reciente; el mismo día, la captura", () => {
  const general = CUENTAS.find((c) => c.id === "87")!;
  const conc = (fechaCorte: string, saldoEstado: number) => ({ fechaCorte, saldoEstado, saldoConciliado: null, fuente: "reporte" as const });
  const soloConc = vistaCuenta(general, cfg("corriente"), null, conc("2026-11-30", 9000), "2026-12-04");
  assert.deepEqual(soloConc.dato, { fecha: "2026-11-30", saldo: 9000, disponible: null, origen: "conciliacion" });
  assert.equal(soloConc.disponible, 9000);
  assert.equal(soloConc.diasDato, 4);

  const capturaNueva = vistaCuenta(general, cfg("corriente"), { fecha: "2026-12-03", saldo: 7000, disponible: 6800, limite: null }, conc("2026-11-30", 9000), "2026-12-04");
  assert.equal(capturaNueva.dato?.origen, "captura");
  assert.equal(capturaNueva.disponible, 6800);

  const concNueva = vistaCuenta(general, cfg("corriente"), { fecha: "2026-11-20", saldo: 7000, disponible: 6800, limite: null }, conc("2026-11-30", 9000), "2026-12-04");
  assert.equal(concNueva.dato?.origen, "conciliacion");
  assert.equal(concNueva.saldo, 9000);

  const mismoDia = vistaCuenta(general, cfg("corriente"), { fecha: "2026-11-30", saldo: 7000, disponible: null, limite: null }, conc("2026-11-30", 9000), "2026-12-04");
  assert.equal(mismoDia.dato?.origen, "captura");
});

test("vistaCuenta: con sobregiro, lo disponible es límite + saldo, diga lo que diga el banco", () => {
  const banistmo = CUENTAS.find((c) => c.id === "85")!;
  const v = vistaCuenta(banistmo, cfg("sobregiro"), { fecha: "2026-12-04", saldo: -40000, disponible: 59000, limite: 100000 }, null, "2026-12-04");
  assert.equal(v.limite, 100000, "el límite leído sirve si no hay configurado");
  assert.equal(v.disponible, 60000);
  assert.equal(v.usoLinea, 0.4);

  // Banco Aliado: la captura trae como "disponible" el mismo saldo, sin la línea.
  const aliado = CUENTAS.find((c) => c.id === "84")!;
  const a = vistaCuenta(aliado, cfg("sobregiro", 75000), { fecha: "2026-12-04", saldo: 5133.96, disponible: 5133.96, limite: null }, null, "2026-12-04");
  assert.equal(a.disponible, 80133.96);
  assert.equal(a.usoLinea, 0);
});

test("vistaCuenta: sin límite, el disponible del banco vale solo si trae una línea", () => {
  const aliado = CUENTAS.find((c) => c.id === "84")!;
  const sinLinea = vistaCuenta(aliado, cfg("sobregiro"), { fecha: "2026-12-04", saldo: 5133.96, disponible: 5133.96, limite: null }, null, "2026-12-04");
  assert.equal(sinLinea.disponible, 5133.96);
  const conLinea = vistaCuenta(aliado, cfg("sobregiro"), { fecha: "2026-12-04", saldo: -1000, disponible: 69000, limite: null }, null, "2026-12-04");
  assert.equal(conLinea.disponible, 69000);
  const general = CUENTAS.find((c) => c.id === "87")!;
  const retenido = vistaCuenta(general, cfg("corriente"), { fecha: "2026-12-04", saldo: 69120.55, disponible: 68000, limite: null }, null, "2026-12-04");
  assert.equal(retenido.disponible, 68000, "en una corriente, el disponible del banco descuenta lo retenido");
  assert.equal(disponibleDe("corriente", null, 500, null), 500);
});

test("liquidez: los saldos reales de Dicec dan lo que queda, no lo que dicen los libros", () => {
  // 14 dic 2026: Banistmo y Aliado con captura del 4 dic, Banco General de hoy.
  const hoy = "2026-12-14";
  const por = (id: string) => CUENTAS.find((c) => c.id === id)!;
  const captura = (fecha: string, saldo: number, disponible: number | null = null) => ({ fecha, saldo, disponible, limite: null });
  const vistas = [
    vistaCuenta(por("85"), cfg("sobregiro", 250000), captura("2026-12-04", -212862.83, 37137.17), null, hoy),
    vistaCuenta(por("87"), cfg("corriente"), captura("2026-12-14", 6064.4, 6064.4), null, hoy),
    vistaCuenta(por("84"), cfg("sobregiro", 76600), captura("2026-12-04", -71465.51, 5133.96), null, hoy),
  ];
  const l = liquidez(vistas);
  assert.equal(l.disponible, 48336.06);
  assert.equal(l.efectivo, -278263.94);
  assert.equal(l.aFavor, 6064.4);
  assert.equal(l.linea, 326600);
  assert.equal(l.lineaUsada, 284328.34);
  assert.equal(l.conDato, 3);
  assert.deepEqual(l.sinDato, []);
  assert.deepEqual(l.viejas, [
    { nombre: "Banistmo - Cta. Corriente", dias: 10 },
    { nombre: "Banco Aliado - Cta. Corriente", dias: 10 },
  ]);
  assert.equal(l.desde, "2026-12-04");
});

test("liquidez: una cuenta sin saldo del banco no suma y se avisa; inversiones aparte", () => {
  const hoy = "2026-12-04";
  const por = (id: string) => CUENTAS.find((c) => c.id === id)!;
  const captura = (saldo: number) => ({ fecha: hoy, saldo, disponible: null, limite: null });
  const vistas = [
    vistaCuenta(por("87"), cfg("corriente"), captura(67000), null, hoy),
    vistaCuenta(por("85"), cfg("sobregiro", 100000), null, null, hoy),
    vistaCuenta(por("84"), cfg("sobregiro"), captura(-2000), null, hoy),
    vistaCuenta(por("1150040007"), cfg("inversion"), captura(140000), null, hoy),
    vistaCuenta(por("83"), cfg("caja"), null, null, hoy),
    { ...vistaCuenta(por("87"), cfg("corriente"), captura(999), null, hoy), visible: false },
  ];
  const l = liquidez(vistas);
  assert.equal(l.efectivo, 65000);
  assert.equal(l.disponible, 65000, "sin límite, del sobregiro solo cuenta el saldo");
  assert.equal(l.linea, 0, "la línea de una cuenta sin saldo del banco no se da por libre");
  assert.equal(l.lineaUsada, 2000);
  assert.equal(l.reservas, 140000);
  assert.deepEqual(l.sinLimite, ["Banco Aliado - Cta. Corriente"]);
  assert.equal(l.operativas, 4);
  assert.equal(l.conDato, 2);
  assert.deepEqual(l.sinDato, ["Banistmo - Cta. Corriente", por("83").nombre]);
  assert.deepEqual(l.viejas, []);
});

test("historiaBanco: capturas y cortes en orden; el mismo día gana la captura más nueva", () => {
  const h = historiaBanco(
    [
      { fecha: "2026-12-14", saldo: 6064.4, disponible: 6064.4, limite: null, creado: "2026-12-14T15:00:00Z" },
      { fecha: "2026-12-04", saldo: 4000, disponible: null, limite: null, creado: "2026-12-04T10:00:00Z" },
      { fecha: "2026-12-04", saldo: 4387.71, disponible: 4387.71, limite: null, creado: "2026-12-04T18:00:00Z" },
    ],
    [
      { fechaCorte: "2026-11-30", saldoEstado: 3900, saldoConciliado: 3900, fuente: "reporte" },
      { fechaCorte: "2026-12-04", saldoEstado: 1, saldoConciliado: null, fuente: "manual" },
    ],
  );
  assert.deepEqual(h, [
    { fecha: "2026-11-30", saldo: 3900, disponible: null, origen: "conciliacion" },
    { fecha: "2026-12-04", saldo: 4387.71, disponible: 4387.71, origen: "captura" },
    { fecha: "2026-12-14", saldo: 6064.4, disponible: 6064.4, origen: "captura" },
  ]);
  assert.deepEqual(historiaBanco([], []), []);
});

test("evolucionBancos: suma lo disponible arrastrando el último saldo de cada cuenta", () => {
  const p = (fecha: string, saldo: number) => ({ fecha, saldo, disponible: null, origen: "captura" as const });
  const cuentas = [
    { id: "85", tipo: "sobregiro" as const, limite: 250000 },
    { id: "87", tipo: "corriente" as const, limite: null },
    { id: "84", tipo: "sobregiro" as const, limite: 76600 },
    { id: "83", tipo: "caja" as const, limite: null },
  ];
  const e = evolucionBancos(cuentas, {
    "85": [p("2026-12-04", -212862.83)],
    "87": [p("2026-12-01", 3000), p("2026-12-04", 4387.71), p("2026-12-14", 6064.4)],
    "84": [p("2026-12-04", -71465.51)],
  });
  assert.deepEqual(e, [
    { fecha: "2026-12-04", disponible: 46659.37, saldo: -279940.63 },
    { fecha: "2026-12-14", disponible: 48336.06, saldo: -278263.94 },
  ]);
  assert.deepEqual(evolucionBancos(cuentas, {}), []);
});

test("mesesDeCobertura", () => {
  assert.equal(mesesDeCobertura(90000, 30000), 3);
  assert.equal(mesesDeCobertura(-5000, 30000), 0);
  assert.equal(mesesDeCobertura(90000, 0), null);
});

// ── Facturas abiertas, vencimientos y proyección ────────────────────────────

const pend = (id: string, vence: string, saldo: number): Pendiente => ({ id, doc: id, nombre: id, fecha: vence, vence, saldo });

test("porPagarDe / porCobrarDe: solo con saldo; las EST y las fechadas a futuro no son por cobrar", () => {
  const pagar = porPagarDe([
    { Id: "1", DocNumber: "A", TxnDate: "2026-11-01", DueDate: "2026-12-01", Balance: 100, VendorRef: { value: "5", name: "Friolin" } },
    { Id: "2", TxnDate: "2026-11-01", Balance: 0, VendorRef: { name: "Pagada" } },
    { Id: "1", TxnDate: "2026-11-01", Balance: 100, VendorRef: { name: "Repetida" } },
  ]);
  assert.deepEqual(pagar, [{ id: "1", doc: "A", nombre: "Friolin", fecha: "2026-11-01", vence: "2026-12-01", saldo: 100 }]);
  const cobrar = porCobrarDe(
    [
      { Id: "10", DocNumber: "0090", TxnDate: "2026-11-01", DueDate: "2026-12-01", Balance: 500, CustomerRef: { name: "Nestlé" } },
      { Id: "11", DocNumber: "ESTDC26-23", TxnDate: "2026-11-01", Balance: 9000, CustomerRef: { name: "Est" } },
      { Id: "12", DocNumber: "P26-1", TxnDate: "2026-12-20", Balance: 9000, CustomerRef: { name: "Futura" } },
    ],
    "2026-12-04",
  );
  assert.deepEqual(cobrar.map((c) => c.id), ["10"]);
});

test("porVencimiento: tramos desde hoy", () => {
  const v = porVencimiento([pend("a", "2026-11-01", 10), pend("b", "2026-12-04", 20), pend("c", "2027-01-20", 30), pend("d", "2027-04-01", 40)], "2026-12-04");
  assert.deepEqual(v, { vencido: 10, d0_30: 20, d31_60: 30, d61_90: 0, d90mas: 40, total: 100 });
});

test("proyectar: vencimientos en su fecha, lo vencido repartido en 30 días, gasto parejo", () => {
  const p = proyectar({
    hoy: "2026-12-04",
    inicio: 10000,
    piso: -100000,
    porCobrar: [pend("c1", "2026-12-14", 5000), pend("vencida", "2026-10-01", 3000)],
    porPagar: [pend("p1", "2026-12-24", 4000), pend("pvencida", "2026-11-01", 6000)],
    recurrenteMensual: 36500 / 12,
  });
  assert.equal(p.puntos.length, 91);
  assert.equal(p.puntos[0].base, 10000);
  const h30 = p.hitos.find((h) => h.dias === 30)!;
  assert.equal(h30.cobros, 5000);
  assert.equal(h30.pagos, 10000);
  assert.equal(h30.cobranzaVencida, 3000);
  assert.equal(h30.recurrente, 3000);
  assert.equal(h30.base, 10000 + 5000 - 10000 - 3000);
  assert.equal(h30.conCobranza, h30.base + 3000);
  assert.deepEqual(p.hitos.map((h) => h.dias), [30, 60, 90]);
  assert.deepEqual(p.quiebre, { base: null, conCobranza: null });
});

test("proyectar: marca el día en que se acaba la línea de sobregiro", () => {
  const p = proyectar({ hoy: "2026-12-04", inicio: -90000, piso: -100000, porCobrar: [], porPagar: [pend("p", "2026-12-10", 20000)], recurrenteMensual: 0 });
  assert.equal(p.quiebre.base, 6);
});

// ── Antigüedad de cuentas por pagar ──────────────────────────────────────────

test("parseAgingCxP: proveedores y total general por tramo", () => {
  const cols = [
    { ColTitle: "", ColType: "Vendor" },
    ...["current", "0", "1", "2", "3", "total"].map((k) => ({ ColTitle: k, ColType: "Money", MetaData: [{ Name: "ColKey", Value: k }] })),
  ];
  const fila = (n: string, id: string, v: string[]) => ({ ColData: [{ value: n, id }, ...v.map((value) => ({ value }))] });
  const a = parseAgingCxP({
    Columns: { Column: cols },
    Rows: {
      Row: [
        fila("ASSA", "397", ["238.75", "", "", "", "1816.84", "2055.59"]),
        fila("Garcia", "444", ["", "400.00", "", "", "", "400.00"]),
        { group: "GrandTotal", type: "Section", Summary: { ColData: [{ value: "TOTAL" }, ...["238.75", "400.00", "", "", "1816.84", "2455.59"].map((value) => ({ value }))] } },
      ],
    },
  });
  assert.ok(a);
  assert.deepEqual(a.tramos, { corriente: 238.75, d1_30: 400, d31_60: 0, d61_90: 0, d91: 1816.84, total: 2455.59 });
  assert.equal(a.proveedores[0].nombre, "ASSA");
  assert.equal(a.proveedores[0].d91, 1816.84);
});

// ── Conciliaciones desde una herramienta desconocida ─────────────────────────

test("conciliacionesDe: reconoce fecha de corte y saldo final, con su cuenta", () => {
  const filas = conciliacionesDe({
    reconciliations: [
      { account: { value: "85", name: "Banistmo" }, statementEndingDate: "2026-10-31", statementEndingBalance: "-5068.11", clearedBalance: -5068.11 },
      { accountId: "87", statement_date: "2026-09-30", ending_balance: 24404.8 },
      { nota: "sin datos" },
    ],
  });
  assert.deepEqual(filas, [
    { cuentaId: "85", cuentaNombre: "Banistmo", fechaCorte: "2026-10-31", saldoEstado: -5068.11, saldoConciliado: -5068.11 },
    { cuentaId: "87", cuentaNombre: null, fechaCorte: "2026-09-30", saldoEstado: 24404.8, saldoConciliado: null },
  ]);
  assert.deepEqual(conciliacionesDe("texto"), []);
});

// ── Lo que lee la IA ─────────────────────────────────────────────────────────

test("montoLeido y fechaLeida: formatos de banco", () => {
  assert.equal(montoLeido("B/. 1,234.56"), 1234.56);
  assert.equal(montoLeido("(1,234.56)"), -1234.56);
  assert.equal(montoLeido("-52.000,10"), -52000.1);
  assert.equal(montoLeido("B/. -69,262.84"), -69262.84);
  assert.equal(montoLeido(""), null);
  assert.equal(montoLeido("n/a"), null);
  assert.equal(fechaLeida("04/12/2026"), "2026-12-04", "día/mes/año");
  assert.equal(fechaLeida("2026-12-04T10:00:00"), "2026-12-04");
  assert.equal(fechaLeida("31/02/2026"), null);
});

test("normalizarLecturaSaldo: deduce el límite de sobregiro de saldo y disponible", () => {
  const l = normalizarLecturaSaldo({ banco: "Banistmo", fecha: "2026-12-04", saldo: "-40,000.00", disponible: "60,000.00" });
  assert.equal(l.limite, 100000);
  assert.equal(l.saldo, -40000);
  assert.equal(normalizarLecturaSaldo({ saldo: 100, disponible: 100 }).limite, null, "cuenta normal: sin línea");
});

test("normalizarLecturaConciliacion", () => {
  assert.deepEqual(normalizarLecturaConciliacion({ cuenta: "Banistmo", fecha_corte: "31/10/2026", saldo_estado: "-5,068.11", saldo_conciliado: null, pendientes: "1,200" }), {
    cuenta: "Banistmo",
    fechaCorte: "2026-10-31",
    saldoEstado: -5068.11,
    saldoConciliado: null,
    pendientes: 1200,
  });
});

test("sugerirCuenta: por nombre del banco; ante la duda, ninguna", () => {
  assert.equal(sugerirCuenta({ banco: "Banco General, S.A." }, CUENTAS), "87");
  assert.equal(sugerirCuenta({ banco: "BANISTMO" }, CUENTAS), "85");
  assert.equal(sugerirCuenta({ banco: "Banco Aliado", nombre: "Cuenta corriente" }, CUENTAS), "84");
  assert.equal(sugerirCuenta({ banco: "Banco Aliado", nombre: "Plazo fijo" }, CUENTAS), "1150040007");
  assert.equal(sugerirCuenta({ banco: "Caja de Ahorros" }, CUENTAS), null);
  assert.equal(sugerirCuenta({ banco: null }, CUENTAS), null);
});

// ── La foto guardada ─────────────────────────────────────────────────────────

test("normalizarFoto: rechaza lo roto y completa lo que falta", () => {
  assert.equal(normalizarFoto(null), null);
  assert.equal(normalizarFoto({ v: 2 }), null);
  const f = normalizarFoto({ v: 1, hoy: "2026-12-04", desde: "2026-01-01", cuentas: [{ id: "85", nombre: "B", saldoLibros: "-5" }], meses: [] });
  assert.ok(f);
  assert.equal(f.cuentas[0].saldoLibros, -5);
  assert.deepEqual(f.conciliaciones, { herramienta: null, filas: [], error: null });
  assert.equal(f.porPagar, null);
});

// ── Escala con negativos ─────────────────────────────────────────────────────

import { escalaY, marcasRango } from "../src/app/(app)/finanzas/escala";

test("marcasRango: cubre negativos y siempre pasa por cero", () => {
  assert.deepEqual(marcasRango(-69262, 68754), [-100000, -50000, 0, 50000, 100000]);
  assert.deepEqual(marcasRango(1200, 9000), [0, 2500, 5000, 7500, 10000]);
  assert.deepEqual(marcasRango(-900, -100), [-1000, -750, -500, -250, 0]);
  assert.deepEqual(marcasRango(0, 0), [0, 1]);
  const y = escalaY([-100, 0, 100], 0, 200);
  assert.equal(y(0), 100);
  assert.equal(y(100), 0);
  assert.equal(y(-100), 200);
});

import { soloCuentas } from "../src/lib/finanzas/salud-core";

test("soloCuentas: el flujo de las cuentas que cuentan, sin las puente", () => {
  const { meses } = resumirMeses(parseLibroMayor(LIBRO), CUENTAS, "2026-11-01", "2026-12-04");
  const general = soloCuentas(meses, new Set(["87"]));
  assert.equal(general[0].entradas, 1648.33 + 296);
  assert.equal(general[0].salidas, 0);
  assert.equal(general[0].internas, 30000);
  assert.equal(general[0].cierre["85"], meses[0].cierre["85"], "los cierres no cambian");
  const viejo = soloCuentas([{ ...meses[0], flujo: undefined }], new Set(["87"]));
  assert.equal(viejo[0].entradas, meses[0].entradas, "foto sin flujo por cuenta: queda igual");
});

test("tipoSugerido: la Caja General es puente, no caja", () => {
  assert.equal(tipoSugerido({ id: "1", nombre: "Caja General", numero: "1103", subtipo: "Checking", saldoLibros: 119.96 }), "otra");
  assert.equal(tipoSugerido({ id: "2", nombre: "Caja Menuda - Oficina", numero: "1101", subtipo: "Checking", saldoLibros: 100 }), "caja");
});

// ── Banco vs libros: el registro de lo subido ────────────────────────────────

import { saldoAl, saldosDiarios, seguimientoBanco } from "../src/lib/finanzas/salud-core";

test("saldosDiarios: el saldo en libros al cierre de cada día con movimiento", () => {
  const d = saldosDiarios(parseLibroMayor(LIBRO), CUENTAS, "2026-11-01");
  assert.deepEqual(d["87"], [
    ["2026-10-31", 35632.28],
    ["2026-11-10", 37280.61],
    ["2026-11-11", 67280.61],
    ["2026-11-25", 67576.61],
  ]);
  assert.deepEqual(d["84"], [["2026-10-31", 1742.89]], "sin libro: su saldo actual");
  assert.equal(saldoAl(d["87"], "2026-11-12"), 67280.61);
  assert.equal(saldoAl(d["87"], "2026-11-11"), 67280.61);
  assert.equal(saldoAl(d["87"], "2026-10-15"), null, "antes de la serie no se inventa");
  assert.equal(saldoAl(d["87"], "2026-12-04"), 67576.61);
});

test("seguimientoBanco: cada saldo subido junto a los libros de ese día; el último del día gana", () => {
  const d = saldosDiarios(parseLibroMayor(LIBRO), CUENTAS, "2026-11-01");
  const p = seguimientoBanco(
    [
      { fecha: "2026-11-20", saldo: 68000, disponible: null, limite: null, creado: "2026-11-20T10:00:00Z" },
      { fecha: "2026-11-12", saldo: 66000, disponible: null, limite: null, creado: "2026-11-12T10:00:00Z" },
      { fecha: "2026-11-12", saldo: 67300, disponible: null, limite: null, creado: "2026-11-12T15:00:00Z" },
    ],
    d["87"],
  );
  assert.deepEqual(p, [
    { fecha: "2026-11-12", banco: 67300, libros: 67280.61, diferencia: 19.39 },
    { fecha: "2026-11-20", banco: 68000, libros: 67280.61, diferencia: 719.39 },
  ]);
});
