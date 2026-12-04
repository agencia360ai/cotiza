import "server-only";
import { createClient } from "@/lib/supabase/server";
import { esTipoCuenta, normalizarFoto, type Conciliacion, type ConfigCuenta, type FotoFinanzas, type SaldoBanco } from "./salud-core";

export type SaldoGuardado = SaldoBanco & { id: string; archivo: string | null; archivoNombre: string | null; creado: string };
export type ConciliacionGuardada = Conciliacion & { id: string; archivo: string | null; archivoNombre: string | null; creado: string };

export type DatosFinanzas = {
  foto: FotoFinanzas | null;
  actualizado: string | null;
  config: Record<string, ConfigCuenta>;
  saldos: Record<string, SaldoGuardado[]>; // por cuenta, el más reciente primero
  conciliaciones: Record<string, ConciliacionGuardada[]>; // por cuenta, la de corte más reciente primero
  falta: string | null; // migración pendiente u otro error al leer
};

const n = (v: unknown): number | null => (v === null || v === undefined || v === "" ? null : Number.isFinite(Number(v)) ? Number(v) : null);

/**
 * Todo lo que muestra la página, leído de la base con la sesión de quien la
 * abre: RLS (0056) deja ver solo a quien tiene el permiso. Abrir la página no
 * consulta QuickBooks; eso lo hace "Actualizar".
 */
export async function cargarFinanzas(orgId: string): Promise<DatosFinanzas> {
  const db = await createClient();
  const vacio: DatosFinanzas = { foto: null, actualizado: null, config: {}, saldos: {}, conciliaciones: {}, falta: null };

  const [estado, cuentas, saldos, conc] = await Promise.all([
    db.from("fin_estado").select("actualizado, datos").eq("org_id", orgId).maybeSingle(),
    db.from("fin_cuentas").select("qbo_account_id, tipo, limite_sobregiro, visible, orden").eq("org_id", orgId),
    db
      .from("fin_saldos_banco")
      .select("id, qbo_account_id, fecha, saldo, disponible, limite_sobregiro, archivo_path, archivo_nombre, created_at")
      .eq("org_id", orgId)
      .order("fecha", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(400),
    db
      .from("fin_conciliaciones")
      .select("id, qbo_account_id, fecha_corte, saldo_estado, saldo_conciliado, fuente, archivo_path, archivo_nombre, created_at")
      .eq("org_id", orgId)
      .order("fecha_corte", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(400),
  ]);
  const error = estado.error ?? cuentas.error ?? saldos.error ?? conc.error;
  if (error) {
    const falta = /does not exist|schema cache|could not find|fin_/i.test(error.message ?? "")
      ? "Falta correr la migración 0056 (Salud financiera) en Supabase."
      : error.message;
    return { ...vacio, falta };
  }

  const config: DatosFinanzas["config"] = {};
  for (const c of (cuentas.data ?? []) as Record<string, unknown>[]) {
    config[String(c.qbo_account_id)] = {
      tipo: esTipoCuenta(c.tipo) ? c.tipo : "corriente",
      limite: n(c.limite_sobregiro),
      visible: c.visible !== false,
      orden: Number(c.orden) || 0,
    };
  }

  const porCuenta: DatosFinanzas["saldos"] = {};
  for (const s of (saldos.data ?? []) as Record<string, unknown>[]) {
    const k = String(s.qbo_account_id);
    (porCuenta[k] ??= []).push({
      id: String(s.id),
      fecha: String(s.fecha),
      saldo: Number(s.saldo),
      disponible: n(s.disponible),
      limite: n(s.limite_sobregiro),
      archivo: (s.archivo_path as string | null) ?? null,
      archivoNombre: (s.archivo_nombre as string | null) ?? null,
      creado: String(s.created_at),
    });
  }

  const concPorCuenta: DatosFinanzas["conciliaciones"] = {};
  for (const c of (conc.data ?? []) as Record<string, unknown>[]) {
    const k = String(c.qbo_account_id);
    const fuente = c.fuente === "quickbooks" || c.fuente === "reporte" ? c.fuente : "manual";
    (concPorCuenta[k] ??= []).push({
      id: String(c.id),
      fechaCorte: String(c.fecha_corte),
      saldoEstado: Number(c.saldo_estado),
      saldoConciliado: n(c.saldo_conciliado),
      fuente,
      archivo: (c.archivo_path as string | null) ?? null,
      archivoNombre: (c.archivo_nombre as string | null) ?? null,
      creado: String(c.created_at),
    });
  }

  const fila = estado.data as { actualizado?: string; datos?: unknown } | null;
  return {
    foto: normalizarFoto(fila?.datos),
    actualizado: fila?.actualizado ?? null,
    config,
    saldos: porCuenta,
    conciliaciones: concPorCuenta,
    falta: null,
  };
}
