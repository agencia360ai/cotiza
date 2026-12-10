import "server-only";
import { clasificarPendientes, type Db } from "@/lib/panamacompra/sync";
import { CATEGORIAS_DICEC, SLI_BASE, detalleParaLicitaciones, numeroLicitaciones } from "./sli-core";
import { AcpBloqueado, detalleAcp, listarAbiertas } from "./sli";

// Licitaciones del Canal de Panamá (SLI) dentro de Licitaciones, junto a las de
// PanamaCompra: misma tabla (gov_tenders) con tipo 'canal_panama', mismo filtro
// de relevancia. Se traen TODAS las abiertas —el título solo no siempre dice si
// es del rubro— pero el detalle se baja solo de las relevantes.

export const TIPO_CANAL = "canal_panama";
const ENTIDAD = "Autoridad del Canal de Panamá";
/** Cuántos detalles se bajan por corrida: el resto va en la próxima. */
const DETALLES_POR_CORRIDA = 20;

export type StatsAcp = { total: number; nuevos: number; relevantes: number; conDetalle: number; completo: boolean };

const faltaColumna = (e: { message?: string; code?: string } | null | undefined) =>
  !!e && (e.code === "42703" || /does not exist|could not find|schema cache/i.test(e.message ?? ""));

export async function syncAcpTenders(db: Db, orgId: string, opts: { deadlineTs: number }): Promise<{ ok: true; data: StatsAcp } | { error: string }> {
  const vencido = () => Date.now() > opts.deadlineTs;
  try {
    const listado = await listarAbiertas({ deadlineTs: opts.deadlineTs, categorias: CATEGORIAS_DICEC });
    const nowIso = new Date().toISOString();

    const { data: previas } = (await db
      .from("gov_tenders")
      .select("num_proceso")
      .eq("org_id", orgId)
      .eq("tipo", TIPO_CANAL)) as { data: { num_proceso: string }[] | null };
    const conocidas = new Set((previas ?? []).map((p) => p.num_proceso));

    const base = listado.items.map((it) => ({
      org_id: orgId,
      num_proceso: numeroLicitaciones(it.numero),
      titulo: it.titulo || null,
      entidad: it.unidad ? `${ENTIDAD} · ${it.unidad}` : ENTIDAD,
      fecha_cierre: it.cierre,
      tipo: TIPO_CANAL,
      url: `${SLI_BASE}${it.detalle}`,
      raw: { fuente: "acp", ...it, categoriaDicec: listado.porCategoria.get(it.numero) ?? null },
      seen_at: nowIso,
    }));
    // El Canal no publica precio de referencia: precio_checked evita que el
    // backfill de precios de PanamaCompra las intente.
    const filas = base.map((f) => ({ ...f, precio_checked: true }));
    if (filas.length) {
      let { error } = await db.from("gov_tenders").upsert(filas, { onConflict: "org_id,num_proceso" });
      if (faltaColumna(error)) ({ error } = await db.from("gov_tenders").upsert(base, { onConflict: "org_id,num_proceso" }));
      if (error) return { error: error.message };
    }

    // Las de una categoría del rubro (Refrigeration) son de Dicec aunque el
    // título no lo diga ("ADQUISICIÓN DE REPUESTOS…").
    const porCategoria = [...listado.porCategoria].map(([n, cat]) => ({ num: numeroLicitaciones(n), cat }));
    for (let i = 0; i < porCategoria.length; i += 20) {
      await Promise.all(
        porCategoria.slice(i, i + 20).map((p) =>
          db
            .from("gov_tenders")
            .update({ relevante: true, relevancia_motivo: `Categoría del Canal: ${p.cat}` })
            .eq("org_id", orgId)
            .eq("num_proceso", p.num),
        ),
      );
    }

    const relevantes = (await clasificarPendientes(db, orgId, nowIso, vencido, opts.deadlineTs)) + porCategoria.length;

    // Detalle de las relevantes abiertas que todavía no lo tienen.
    let conDetalle = 0;
    if (!vencido()) {
      const { data: sinDetalle } = (await db
        .from("gov_tenders")
        .select("id, raw")
        .eq("org_id", orgId)
        .eq("tipo", TIPO_CANAL)
        .eq("relevante", true)
        .is("detalle", null)
        .gte("fecha_cierre", nowIso)
        .order("fecha_cierre", { ascending: true })
        .limit(DETALLES_POR_CORRIDA)) as { data: { id: string; raw: { detalle?: string } | null }[] | null };
      for (const f of sinDetalle ?? []) {
        if (vencido() || !f.raw?.detalle) break;
        try {
          const d = await detalleAcp(listado.sesion, f.raw.detalle);
          await db.from("gov_tenders").update({ detalle: detalleParaLicitaciones(d, new Date().toISOString()) }).eq("id", f.id).eq("org_id", orgId);
          conDetalle++;
        } catch (e) {
          if (e instanceof AcpBloqueado) break;
          /* un detalle que falla se reintenta en la próxima corrida */
        }
      }
    }

    return {
      ok: true,
      data: {
        total: filas.length,
        nuevos: filas.filter((f) => !conocidas.has(f.num_proceso)).length,
        relevantes,
        conDetalle,
        completo: listado.completo,
      },
    };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "No se pudo leer el SLI del Canal" };
  }
}

/** El detalle de una sola licitación del Canal, para el botón "Cargar detalle". */
export async function detalleAcpParaLicitaciones(ruta: string) {
  return detalleParaLicitaciones(await detalleAcp(null, ruta), new Date().toISOString());
}
