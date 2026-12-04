import "server-only";
import { listQboTools, withQboSession, extractJson, type QboTool, type QboToolResult } from "@/lib/quickbooks/mcp";
import { extractEntities, reporteDe } from "@/lib/quickbooks/parse";
import {
  conciliacionesDe,
  cuentasBancoDe,
  parseAgingCxP,
  parseLibroMayor,
  porCobrarDe,
  porPagarDe,
  type ConciliacionLeida,
  type CuentaBanco,
  type LibroCuenta,
} from "./reportes-core";
import { mesesAtras, resumirMeses, saldosDiarios, type FotoFinanzas } from "./salud-core";

const HERRAMIENTAS = {
  cuentas: /^(search|find|query)_?accounts$/i,
  mayor: /general_?ledger/i,
  cxp: /aged_?payables/i,
  compras: /^(search|find|query)_?bills$/i,
  ventas: /^(search|find|query)_?invoices$/i,
  conciliaciones: /reconcil/i,
};

/** Cuántos movimientos recientes se guardan para mostrar (el resto queda en los totales por mes). */
const RECIENTES = 200;

const mensaje = (e: unknown) => (e instanceof Error ? e.message : String(e));
const errorDe = (r: QboToolResult): string | null => {
  if (!r.isError) return null;
  const t = (r.content ?? []).map((c) => c.text ?? "").join(" ").trim();
  return t.slice(0, 200) || "la herramienta devolvió un error";
};

/**
 * Lo que espera una herramienta que no conocemos: los argumentos van dentro de
 * `params` si su esquema lo pide así (como todas las de este gateway).
 */
function argumentos(tool: QboTool, params: Record<string, unknown>): Record<string, unknown> {
  const props = (tool.inputSchema as { properties?: Record<string, unknown> } | undefined)?.properties ?? {};
  return "params" in props || Object.keys(props).length === 0 ? { params } : params;
}

/** Los nombres de parámetro de cuenta que acepte la herramienta de conciliaciones, si tiene alguno. */
function paramDeCuenta(tool: QboTool): string | null {
  const schema = tool.inputSchema as { properties?: Record<string, { properties?: Record<string, unknown> }> } | undefined;
  const props = { ...(schema?.properties ?? {}), ...(schema?.properties?.params?.properties ?? {}) };
  return Object.keys(props).find((k) => /^(account(_?id)?|cuenta(_?id)?)$/i.test(k)) ?? null;
}

/**
 * La foto de QuickBooks para Salud financiera. Las cuentas son obligatorias;
 * lo demás, si falla, queda anotado en `errores` y la foto sale igual con lo
 * que se pudo leer. Todo secuencial sobre una sola sesión: el gateway se
 * cuelga con llamadas en paralelo.
 */
export async function traerFotoFinanzas(hoy: string): Promise<FotoFinanzas> {
  const tools = await listQboTools();
  const buscar = (re: RegExp) => tools.find((t) => re.test(t.name)) ?? null;
  const t = {
    cuentas: buscar(HERRAMIENTAS.cuentas),
    mayor: buscar(HERRAMIENTAS.mayor),
    cxp: buscar(HERRAMIENTAS.cxp),
    compras: buscar(HERRAMIENTAS.compras),
    ventas: buscar(HERRAMIENTAS.ventas),
    conciliaciones: buscar(HERRAMIENTAS.conciliaciones),
  };
  if (!t.cuentas) throw new Error("El gateway de QuickBooks no tiene la herramienta para listar cuentas");
  const desde = mesesAtras(hoy, 11);
  const errores: string[] = [];

  return withQboSession(async (call) => {
    const rc = await call(t.cuentas!.name, argumentos(t.cuentas!, { criteria: [{ field: "AccountType", value: "Bank", operator: "=" }] }));
    const err = errorDe(rc);
    if (err) throw new Error(`QuickBooks no devolvió las cuentas de banco: ${err}`);
    const cuentas: CuentaBanco[] = cuentasBancoDe(extractEntities(rc, "Account"));
    if (cuentas.length === 0) throw new Error("QuickBooks no devolvió ninguna cuenta de banco");

    // Libro mayor por cuenta: si una falla, las demás igual salen.
    const libros: LibroCuenta[] = [];
    if (t.mayor) {
      for (const c of cuentas) {
        try {
          const r = await call(t.mayor.name, argumentos(t.mayor, { account: c.id, start_date: desde, end_date: hoy, accounting_method: "Accrual" }));
          const e = errorDe(r);
          if (e) {
            errores.push(`Libro mayor de ${c.nombre}: ${e}`);
            continue;
          }
          libros.push(...parseLibroMayor(reporteDe(r)).filter((l) => l.id === c.id));
        } catch (e) {
          errores.push(`Libro mayor de ${c.nombre}: ${mensaje(e)}`);
        }
      }
    } else {
      errores.push("El gateway no tiene la herramienta del libro mayor: no hay movimientos por mes");
    }

    let cxp: FotoFinanzas["cxp"] = null;
    if (t.cxp) {
      try {
        const r = await call(t.cxp.name, argumentos(t.cxp, { report_date: hoy }));
        cxp = errorDe(r) ? null : parseAgingCxP(reporteDe(r));
        if (!cxp) errores.push("No se pudo leer la antigüedad de cuentas por pagar");
      } catch (e) {
        errores.push(`Cuentas por pagar: ${mensaje(e)}`);
      }
    }

    let porPagar: FotoFinanzas["porPagar"] = null;
    if (t.compras) {
      try {
        const r = await call(t.compras.name, argumentos(t.compras, { criteria: [{ field: "Balance", value: "0", operator: ">" }], fetchAll: true }));
        const e = errorDe(r);
        if (e) errores.push(`Facturas de proveedores: ${e}`);
        else porPagar = porPagarDe(extractEntities(r, "Bill"));
      } catch (e) {
        errores.push(`Facturas de proveedores: ${mensaje(e)}`);
      }
    }

    let porCobrar: FotoFinanzas["porCobrar"] = null;
    if (t.ventas) {
      try {
        const r = await call(
          t.ventas.name,
          argumentos(t.ventas, { criteria: [{ field: "Balance", value: "0", operator: ">" }, { field: "fetchAll", value: true }] }),
        );
        const e = errorDe(r);
        if (e) errores.push(`Facturas de clientes: ${e}`);
        else porCobrar = porCobrarDe(extractEntities(r, "Invoice"), hoy);
      } catch (e) {
        errores.push(`Facturas de clientes: ${mensaje(e)}`);
      }
    }

    const conciliaciones: FotoFinanzas["conciliaciones"] = { herramienta: t.conciliaciones?.name ?? null, filas: [], error: null };
    if (t.conciliaciones) {
      const tool = t.conciliaciones;
      const porCuenta = paramDeCuenta(tool);
      const leidas: ConciliacionLeida[] = [];
      try {
        const pedidos = porCuenta ? cuentas.map((c) => ({ [porCuenta]: c.id, _cuenta: c.id })) : [{ _cuenta: null }];
        for (const { _cuenta, ...p } of pedidos) {
          const r = await call(tool.name, argumentos(tool, p));
          const e = errorDe(r);
          if (e) {
            conciliaciones.error = e;
            continue;
          }
          const json = extractJson(r);
          const datos = typeof json === "string" ? (() => { try { return JSON.parse(json.slice(json.indexOf("{"))); } catch { return null; } })() : json;
          for (const f of conciliacionesDe(datos)) leidas.push({ ...f, cuentaId: f.cuentaId ?? (_cuenta as string | null) });
        }
      } catch (e) {
        conciliaciones.error = mensaje(e);
      }
      conciliaciones.filas = leidas.map((f) => ({ ...f, cuentaId: idDeCuenta(f, cuentas) }));
    }

    const { meses, movimientos } = resumirMeses(libros, cuentas, desde, hoy);
    return {
      v: 1 as const,
      hoy,
      desde,
      cuentas,
      meses,
      recientes: movimientos.slice(-RECIENTES).reverse(),
      cxp,
      porPagar,
      porCobrar,
      conciliaciones,
      errores,
      diarios: saldosDiarios(libros, cuentas, desde),
    };
  });
}

/** La cuenta de una conciliación leída: por id si es de las nuestras, si no por nombre. */
function idDeCuenta(f: ConciliacionLeida, cuentas: CuentaBanco[]): string | null {
  if (f.cuentaId && cuentas.some((c) => c.id === f.cuentaId)) return f.cuentaId;
  const n = (f.cuentaNombre ?? "").toLowerCase().trim();
  if (!n) return null;
  const c = cuentas.find((x) => x.nombre.toLowerCase() === n) ?? cuentas.find((x) => x.nombre.toLowerCase().includes(n) || n.includes(x.nombre.toLowerCase()));
  return c?.id ?? null;
}
