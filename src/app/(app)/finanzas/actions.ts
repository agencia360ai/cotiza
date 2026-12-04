"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { contextoFinanzas } from "@/lib/acceso";
import { hasQboConfig, QboTransportError } from "@/lib/quickbooks/mcp";
import { traerFotoFinanzas } from "@/lib/finanzas/qbo";
import { esTipoCuenta, tipoSugerido, type TipoCuenta } from "@/lib/finanzas/salud-core";
import { fechaLeida, sugerirCuenta, type LecturaConciliacion, type LecturaSaldo } from "@/lib/finanzas/lectura-core";
import { leerConciliacion, leerSaldoBanco } from "@/lib/ai/leer-banco";

type Ok<T = object> = { ok: true } & T;
type Fallo = { ok: false; error: string };

const BUCKET = "cotiza-finanzas";
const hoyPanama = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Panama" });
const mensaje = (e: unknown, def: string) => (e instanceof Error ? e.message : def);

// Un solo "Actualizar" a la vez por organización: el gateway no aguanta dos
// lecturas largas en paralelo.
const enCurso = new Map<string, Promise<Ok<{ errores: string[] }> | Fallo>>();

export async function actualizarFinanzas(): Promise<Ok<{ errores: string[] }> | Fallo> {
  const ctx = await contextoFinanzas();
  if ("error" in ctx) return { ok: false, error: ctx.error };
  if (!hasQboConfig()) return { ok: false, error: "QuickBooks no está configurado (falta QBO_MCP_URL)." };
  const ya = enCurso.get(ctx.orgId);
  if (ya) return ya;
  const p = (async (): Promise<Ok<{ errores: string[] }> | Fallo> => {
    const db = await createClient();
    let foto;
    try {
      foto = await traerFotoFinanzas(hoyPanama());
    } catch (e) {
      const base = mensaje(e, "No se pudo leer QuickBooks");
      return {
        ok: false,
        error: e instanceof QboTransportError ? `${base}. El servicio puede estar arrancando — prueba de nuevo en un minuto.` : base,
      };
    }
    const { error } = await db
      .from("fin_estado")
      .upsert({ org_id: ctx.orgId, actualizado: new Date().toISOString(), datos: foto }, { onConflict: "org_id" });
    if (error) return { ok: false, error: /fin_estado|does not exist|schema cache/i.test(error.message) ? "Falta correr la migración 0056." : error.message };

    // Cuentas nuevas: se crean con lo que se sugiere; las ya configuradas no se
    // tocan. Una vez elegidas las cuentas a la vista, una que aparezca después
    // en QuickBooks llega oculta: se muestra si alguien la elige.
    const { data: existentes } = await db.from("fin_cuentas").select("qbo_account_id").eq("org_id", ctx.orgId);
    const conocidas = new Set((existentes ?? []).map((c) => String((c as { qbo_account_id: unknown }).qbo_account_id)));
    const nuevas = foto.cuentas
      .filter((c) => !conocidas.has(c.id))
      .map((c, i) => ({
        org_id: ctx.orgId,
        qbo_account_id: c.id,
        nombre: c.nombre,
        tipo: tipoSugerido(c, foto.meses.map((m) => m.cierre[c.id]).filter((v): v is number => typeof v === "number")),
        orden: conocidas.size + i,
        visible: conocidas.size === 0,
      }));
    if (nuevas.length) await db.from("fin_cuentas").insert(nuevas);

    // Conciliaciones que trajo la herramienta del gateway, si existe.
    const filas = foto.conciliaciones.filas
      .filter((f) => f.cuentaId)
      .map((f) => ({
        org_id: ctx.orgId,
        qbo_account_id: f.cuentaId!,
        fecha_corte: f.fechaCorte,
        saldo_estado: f.saldoEstado,
        saldo_conciliado: f.saldoConciliado,
        fuente: "quickbooks",
      }));
    if (filas.length) await db.from("fin_conciliaciones").upsert(filas, { onConflict: "org_id,qbo_account_id,fecha_corte,fuente" });

    revalidatePath("/finanzas");
    return { ok: true, errores: foto.errores };
  })();
  enCurso.set(ctx.orgId, p);
  try {
    return await p;
  } finally {
    enCurso.delete(ctx.orgId);
  }
}

// ── Archivos: el navegador sube al bucket, el servidor lee ──────────────────

function rutaValida(path: string, orgId: string): boolean {
  return path.startsWith(`${orgId}/`) && !path.includes("..") && path.length < 500;
}

export type LecturaArchivo =
  | Ok<{ clase: "saldo"; cuentas: (LecturaSaldo & { sugerida: string | null })[]; notas: string | null }>
  | Ok<{ clase: "conciliacion"; lectura: LecturaConciliacion & { sugerida: string | null }; notas: string | null }>
  | Fallo;

/** La IA lee el archivo recién subido y propone; nada se guarda acá. */
export async function leerArchivoFinanzas(path: string, clase: "saldo" | "conciliacion", cuentas: { id: string; nombre: string }[]): Promise<LecturaArchivo> {
  const ctx = await contextoFinanzas();
  if ("error" in ctx) return { ok: false, error: ctx.error };
  if (!rutaValida(path, ctx.orgId)) return { ok: false, error: "Archivo inválido" };
  const db = await createClient();
  const { data, error } = await db.storage.from(BUCKET).download(path);
  if (error || !data) return { ok: false, error: error?.message ?? "No se pudo abrir el archivo" };
  const archivo = {
    nombre: path.split("/").pop() ?? "archivo",
    datos: Buffer.from(await data.arrayBuffer()),
    mime: data.type || (path.toLowerCase().endsWith(".pdf") ? "application/pdf" : "image/png"),
  };
  const lista = cuentas.map((c) => ({ id: c.id, nombre: c.nombre, numero: null, subtipo: null, saldoLibros: 0 }));
  try {
    if (clase === "saldo") {
      const r = await leerSaldoBanco(archivo);
      return { ok: true, clase, cuentas: r.cuentas.map((c) => ({ ...c, sugerida: sugerirCuenta(c, lista) })), notas: r.notas };
    }
    const r = await leerConciliacion(archivo);
    return { ok: true, clase, lectura: { ...r.lectura, sugerida: sugerirCuenta({ banco: r.lectura.cuenta }, lista) }, notas: r.notas };
  } catch (e) {
    return { ok: false, error: mensaje(e, "La IA no pudo leer el archivo") };
  }
}

/** Para ver el archivo original: un link que vence en 10 minutos. */
export async function linkArchivo(path: string): Promise<Ok<{ url: string }> | Fallo> {
  const ctx = await contextoFinanzas();
  if ("error" in ctx) return { ok: false, error: ctx.error };
  if (!rutaValida(path, ctx.orgId)) return { ok: false, error: "Archivo inválido" };
  const db = await createClient();
  const { data, error } = await db.storage.from(BUCKET).createSignedUrl(path, 600);
  if (error || !data) return { ok: false, error: error?.message ?? "No se pudo abrir el archivo" };
  return { ok: true, url: data.signedUrl };
}

const montoValido = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && Math.abs(v) < 1e11;

export async function guardarSaldoBanco(input: {
  cuenta: string;
  fecha: string;
  saldo: number;
  disponible: number | null;
  limite: number | null;
  guardarLimite: boolean;
  archivo: string | null;
  archivoNombre: string | null;
  lectura: unknown;
}): Promise<Ok | Fallo> {
  const ctx = await contextoFinanzas();
  if ("error" in ctx) return { ok: false, error: ctx.error };
  const fecha = fechaLeida(input.fecha);
  if (!input.cuenta) return { ok: false, error: "Elige la cuenta" };
  if (!fecha || fecha > hoyPanama()) return { ok: false, error: "Fecha inválida" };
  if (!montoValido(input.saldo)) return { ok: false, error: "Saldo inválido" };
  if (input.disponible !== null && !montoValido(input.disponible)) return { ok: false, error: "Disponible inválido" };
  if (input.limite !== null && (!montoValido(input.limite) || input.limite < 0)) return { ok: false, error: "Límite inválido" };
  if (input.archivo && !rutaValida(input.archivo, ctx.orgId)) return { ok: false, error: "Archivo inválido" };

  const db = await createClient();
  const { error } = await db.from("fin_saldos_banco").insert({
    org_id: ctx.orgId,
    qbo_account_id: input.cuenta,
    fecha,
    saldo: input.saldo,
    disponible: input.disponible,
    limite_sobregiro: input.limite,
    archivo_path: input.archivo,
    archivo_nombre: input.archivoNombre?.slice(0, 200) ?? null,
    lectura: input.lectura ?? null,
  });
  if (error) return { ok: false, error: error.message };
  if (input.guardarLimite && input.limite) {
    await db
      .from("fin_cuentas")
      .update({ tipo: "sobregiro", limite_sobregiro: input.limite })
      .eq("org_id", ctx.orgId)
      .eq("qbo_account_id", input.cuenta);
  }
  revalidatePath("/finanzas");
  return { ok: true };
}

export async function guardarConciliacion(input: {
  cuenta: string;
  fechaCorte: string;
  saldoEstado: number;
  saldoConciliado: number | null;
  fuente: "reporte" | "manual";
  archivo: string | null;
  archivoNombre: string | null;
  lectura: unknown;
}): Promise<Ok | Fallo> {
  const ctx = await contextoFinanzas();
  if ("error" in ctx) return { ok: false, error: ctx.error };
  const fecha = fechaLeida(input.fechaCorte);
  if (!input.cuenta) return { ok: false, error: "Elige la cuenta" };
  if (!fecha || fecha > hoyPanama()) return { ok: false, error: "Fecha de corte inválida" };
  if (!montoValido(input.saldoEstado)) return { ok: false, error: "Saldo del estado de cuenta inválido" };
  if (input.saldoConciliado !== null && !montoValido(input.saldoConciliado)) return { ok: false, error: "Saldo conciliado inválido" };
  if (input.archivo && !rutaValida(input.archivo, ctx.orgId)) return { ok: false, error: "Archivo inválido" };

  const db = await createClient();
  const { error } = await db.from("fin_conciliaciones").upsert(
    {
      org_id: ctx.orgId,
      qbo_account_id: input.cuenta,
      fecha_corte: fecha,
      saldo_estado: input.saldoEstado,
      saldo_conciliado: input.saldoConciliado,
      fuente: input.fuente === "reporte" ? "reporte" : "manual",
      archivo_path: input.archivo,
      archivo_nombre: input.archivoNombre?.slice(0, 200) ?? null,
      lectura: input.lectura ?? null,
    },
    { onConflict: "org_id,qbo_account_id,fecha_corte,fuente" },
  );
  if (error) return { ok: false, error: error.message };
  revalidatePath("/finanzas");
  return { ok: true };
}

export async function borrarRegistroFinanzas(clase: "saldo" | "conciliacion", id: string): Promise<Ok | Fallo> {
  const ctx = await contextoFinanzas();
  if ("error" in ctx) return { ok: false, error: ctx.error };
  const db = await createClient();
  const tabla = clase === "saldo" ? "fin_saldos_banco" : "fin_conciliaciones";
  const { data } = await db.from(tabla).select("archivo_path").eq("id", id).eq("org_id", ctx.orgId).maybeSingle();
  const { error } = await db.from(tabla).delete().eq("id", id).eq("org_id", ctx.orgId);
  if (error) return { ok: false, error: error.message };
  // Un archivo con varias cuentas queda en varias filas: se borra con la última.
  const path = (data as { archivo_path?: string | null } | null)?.archivo_path;
  if (path) {
    const [a, b] = await Promise.all([
      db.from("fin_saldos_banco").select("id", { count: "exact", head: true }).eq("archivo_path", path),
      db.from("fin_conciliaciones").select("id", { count: "exact", head: true }).eq("archivo_path", path),
    ]);
    if ((a.count ?? 0) + (b.count ?? 0) === 0) await db.storage.from(BUCKET).remove([path]).catch(() => {});
  }
  revalidatePath("/finanzas");
  return { ok: true };
}

/** Archivo que se subió y no se llegó a guardar (se canceló la confirmación). */
export async function descartarArchivoFinanzas(path: string): Promise<Ok | Fallo> {
  const ctx = await contextoFinanzas();
  if ("error" in ctx) return { ok: false, error: ctx.error };
  if (!rutaValida(path, ctx.orgId)) return { ok: false, error: "Archivo inválido" };
  const db = await createClient();
  await db.storage.from(BUCKET).remove([path]).catch(() => {});
  return { ok: true };
}

export async function configurarCuenta(
  cuenta: { id: string; nombre: string },
  cambios: { tipo?: TipoCuenta; limite?: number | null; visible?: boolean },
): Promise<Ok | Fallo> {
  const ctx = await contextoFinanzas();
  if ("error" in ctx) return { ok: false, error: ctx.error };
  if (cambios.tipo !== undefined && !esTipoCuenta(cambios.tipo)) return { ok: false, error: "Tipo inválido" };
  if (cambios.limite !== undefined && cambios.limite !== null && (!montoValido(cambios.limite) || cambios.limite < 0)) {
    return { ok: false, error: "Límite inválido" };
  }
  const db = await createClient();
  const fila: Record<string, unknown> = { org_id: ctx.orgId, qbo_account_id: cuenta.id, nombre: cuenta.nombre.slice(0, 200) };
  if (cambios.tipo !== undefined) fila.tipo = cambios.tipo;
  if (cambios.limite !== undefined) fila.limite_sobregiro = cambios.limite;
  if (cambios.visible !== undefined) fila.visible = cambios.visible;
  const { error } = await db.from("fin_cuentas").upsert(fila, { onConflict: "org_id,qbo_account_id" });
  if (error) return { ok: false, error: error.message };
  revalidatePath("/finanzas");
  return { ok: true };
}
