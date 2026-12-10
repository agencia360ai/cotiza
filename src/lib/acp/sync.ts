import "server-only";
import { clasificarPendientes, type Db } from "@/lib/panamacompra/sync";
import { hasDropboxConfig, uploadFile } from "@/lib/dropbox/client";
import { createAdminClient, hasAdminCredentials } from "@/lib/supabase/admin";
import { aplicarResultadoAlTender, type CompetidoresAuto, type CompetidoresData } from "@/lib/licitaciones/resultado";
import type { PcProponente } from "@/lib/panamacompra/client";
import { leerActaResumen } from "@/lib/ai/leer-acta-acp";
import {
  CATEGORIAS_DICEC,
  SLI_BASE,
  cambiosAcp,
  cruzarActa,
  detalleParaLicitaciones,
  esLineaDicec,
  numeroLicitaciones,
  resumirHistorial,
  tocaConsultarPropuestas,
  type HistorialCanal,
  type ItemAcp,
} from "./sli-core";
import { AcpBloqueado, bajarDocumentosAcp, detalleAcp, listarAbiertas, propuestasAcp } from "./sli";

// Licitaciones del Canal de Panamá (SLI) dentro de Licitaciones, junto a las de
// PanamaCompra: misma tabla (gov_tenders) con tipo 'canal_panama', mismo filtro
// de relevancia. Se traen TODAS las abiertas —el título solo no siempre dice si
// es del rubro— pero el detalle se baja solo de las relevantes.

export const TIPO_CANAL = "canal_panama";
const ENTIDAD = "Autoridad del Canal de Panamá";
/** Cuántos detalles se bajan por corrida: el resto va en la próxima. */
const DETALLES_POR_CORRIDA = 20;

export type StatsAcp = {
  total: number;
  nuevos: number;
  relevantes: number;
  conDetalle: number;
  completo: boolean;
  enmiendas: number;
  competidores: number;
};
/** Cuántas licitaciones con enmienda nueva vuelven a bajar sus pliegos por corrida. */
const REBAJAS_POR_CORRIDA = 3;

const faltaColumna = (e: { message?: string; code?: string } | null | undefined) =>
  !!e && (e.code === "42703" || /does not exist|could not find|schema cache/i.test(e.message ?? ""));

export async function syncAcpTenders(db: Db, orgId: string, opts: { deadlineTs: number }): Promise<{ ok: true; data: StatsAcp } | { error: string }> {
  const vencido = () => Date.now() > opts.deadlineTs;
  try {
    const listado = await listarAbiertas({ deadlineTs: opts.deadlineTs, categorias: CATEGORIAS_DICEC });
    const nowIso = new Date().toISOString();

    const { data: previas } = (await db
      .from("gov_tenders")
      .select("num_proceso, raw, converted_tender_id, dropbox_folder_path")
      .eq("org_id", orgId)
      .eq("tipo", TIPO_CANAL)) as {
      data: { num_proceso: string; raw: Partial<ItemAcp> | null; converted_tender_id: string | null; dropbox_folder_path: string | null }[] | null;
    };
    const conocidas = new Set((previas ?? []).map((p) => p.num_proceso));
    const previaDe = new Map((previas ?? []).map((p) => [p.num_proceso, p]));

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

    // Enmiendas y cierres movidos en las que ya están en Mis licitaciones.
    const enmiendas = await avisarCambios(db, orgId, listado.items, previaDe, opts.deadlineTs);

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
        enmiendas,
        competidores: 0,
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

type Previa = { raw: Partial<ItemAcp> | null; converted_tender_id: string | null; dropbox_folder_path: string | null };

/**
 * Compara cada licitación del Canal que está en Mis licitaciones con su lectura
 * anterior. Si hay enmienda nueva o se movió el cierre: queda el aviso en la
 * licitación (lo muestra el panel de vigilancia), un evento en la bitácora y,
 * con enmienda, los pliegos se vuelven a bajar a la carpeta.
 */
async function avisarCambios(db: Db, orgId: string, items: ItemAcp[], previaDe: Map<string, Previa>, limite: number): Promise<number> {
  const vencido = () => Date.now() > limite;
  // La bitácora la escribe el sistema (service role): RLS solo deja leerla.
  const sistema: Db = hasAdminCredentials() ? (createAdminClient() as unknown as Db) : db;
  const ahora = new Date().toISOString();
  let avisos = 0;
  let rebajas = 0;
  for (const it of items) {
    const previa = previaDe.get(numeroLicitaciones(it.numero));
    if (!previa?.converted_tender_id) continue;
    const cambios = cambiosAcp(previa.raw ? { enmienda: previa.raw.enmienda ?? null, cierre: previa.raw.cierre ?? null } : null, {
      enmienda: it.enmienda,
      cierre: it.cierre,
    });
    const tenderId = previa.converted_tender_id;
    const patch: Record<string, unknown> = { pc_checked_at: ahora };
    if (cambios.length) {
      avisos++;
      await sistema
        .from("tender_pc_events")
        .insert(cambios.map((c) => ({ org_id: orgId, tender_id: tenderId, campo: c.campo, antes: c.antes, despues: c.despues, resumen: c.resumen })));
      patch.pc_changed_at = ahora;
      patch.pc_cambio = cambios[0].resumen;
      patch.pc_visto_at = null;
      if (it.cierre && cambios.some((c) => c.campo === "fechaCierre")) {
        patch.delivery_date = new Date(it.cierre).toLocaleDateString("en-CA", { timeZone: "America/Panama" });
      }
      // Pliegos nuevos a la carpeta: es lo que hay que releer con la enmienda.
      if (
        cambios.some((c) => c.campo === "enmienda") &&
        previa.dropbox_folder_path &&
        it.headerId &&
        hasDropboxConfig() &&
        rebajas < REBAJAS_POR_CORRIDA &&
        !vencido()
      ) {
        rebajas++;
        try {
          const carpeta = previa.dropbox_folder_path;
          await bajarDocumentosAcp(
            it.detalle,
            it.numero,
            it.headerId,
            async (nombre, bytes) => {
              await uploadFile(`${carpeta}/${nombre}`, bytes, { overwrite: true });
            },
            { deadlineTs: limite },
          );
        } catch {
          /* el aviso queda igual; los pliegos se pueden bajar a mano */
        }
      }
    }
    await sistema.from("tenders").update(patch).eq("id", tenderId).eq("org_id", orgId);
  }
  return avisos;
}

// ── Competidores (acta-cuadro resumen) ──────────────────────────────────────

type FilaCanal = { raw: unknown; fecha_cierre: string | null; converted_tender_id: string | null; dropbox_folder_path?: string | null };

/**
 * Las propuestas de una licitación del Canal: la lista exacta sale de
 * ObtenerACR y los montos, del acta-cuadro resumen (PDF) leída con IA; se
 * cruzan por número de propuesta. Si DICEC está adjudicada, la licitación de
 * Mis licitaciones se marca Ganada. El acta queda en la carpeta de Dropbox.
 */
export async function consultarCompetidoresCanal(
  db: Db,
  orgId: string,
  govId: string,
  g: FilaCanal,
): Promise<{ ok: true; data: CompetidoresData } | { error: string }> {
  const raw = (g.raw ?? {}) as { detalle?: unknown; numero?: unknown; headerId?: unknown };
  if (typeof raw.detalle !== "string" || typeof raw.numero !== "string" || typeof raw.headerId !== "string") {
    return { error: "A esta licitación del Canal le faltan datos para consultarla; toca Actualizar en Potenciales del gobierno." };
  }
  const abierta = !!g.fecha_cierre && +new Date(g.fecha_cierre) > Date.now();
  try {
    const { lista, acta, estatus } = await propuestasAcp(raw.detalle, raw.numero, raw.headerId);
    let proponentes: PcProponente[] = lista.map((p) => ({ nombre: p.nombre, monto: null, extra: null }));
    if (acta) {
      try {
        proponentes = cruzarActa(lista, await leerActaResumen(acta));
      } catch {
        /* sin montos: la lista igual sirve */
      }
      if (g.dropbox_folder_path && hasDropboxConfig()) {
        await uploadFile(`${g.dropbox_folder_path}/Acta-cuadro resumen.pdf`, acta, { overwrite: true }).catch(() => null);
      }
    }
    let auto: CompetidoresAuto | null = null;
    if (g.converted_tender_id && proponentes.length > 0) {
      auto = await aplicarResultadoAlTender(db, orgId, g.converted_tender_id, proponentes);
    }
    const data: CompetidoresData = {
      proponentes,
      vistaUsada: `Canal de Panamá · acta-cuadro resumen${estatus ? ` · ${estatus}` : ""}`,
      abierta,
      at: new Date().toISOString(),
      auto,
      relanzada: null,
    };
    if (proponentes.length > 0) {
      await db.from("gov_tenders").update({ competidores: data }).eq("id", govId).eq("org_id", orgId);
    }
    return { ok: true, data };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "No se pudieron consultar las propuestas en el Canal" };
  }
}

/** Cuántos días después del cierre se sigue mirando una licitación del Canal. */
const DIAS_SEGUIMIENTO = 45;

const lineaDicec = (f: { titulo: string | null; raw: unknown; converted_tender_id: string | null }) =>
  esLineaDicec({
    titulo: f.titulo,
    categoriaDicec: (f.raw as { categoriaDicec?: string | null } | null)?.categoriaDicec ?? null,
    enMisLicitaciones: !!f.converted_tender_id,
  });

/**
 * "Check status" automático: las del Canal de la línea de Dicec (o las que
 * están en Mis licitaciones) que ya cerraron y todavía no tienen propuestas; y
 * las de Mis licitaciones sin adjudicar, cada pocos días, hasta que se adjudiquen.
 */
export async function competidoresCanalPendientes(db: Db, orgId: string, opts: { deadlineTs: number; max: number }): Promise<number> {
  const ahora = Date.now();
  const desde = new Date(ahora - DIAS_SEGUIMIENTO * 86400000).toISOString();
  const { data } = (await db
    .from("gov_tenders")
    .select("id, titulo, raw, fecha_cierre, converted_tender_id, dropbox_folder_path, competidores, relevante")
    .eq("org_id", orgId)
    .eq("tipo", TIPO_CANAL)
    .lt("fecha_cierre", new Date(ahora).toISOString())
    .gte("fecha_cierre", desde)
    .or("relevante.eq.true,converted_tender_id.not.is.null")
    .order("fecha_cierre", { ascending: false })
    .limit(60)) as { data: (FilaCanal & { id: string; titulo: string | null; competidores: CompetidoresData | null })[] | null };
  const toca = (data ?? []).filter((f) => lineaDicec(f) && tocaConsultarPropuestas(f, ahora));
  let hechas = 0;
  for (const f of toca.slice(0, opts.max)) {
    if (Date.now() > opts.deadlineTs) break;
    const r = await consultarCompetidoresCanal(db, orgId, f.id, f);
    if ("ok" in r) hechas++;
    else if (/firewall/i.test(r.error)) break;
  }
  return hechas;
}

/**
 * Historial de propuestas de las del Canal de la línea de Dicec, para cotizar
 * las abiertas. Solo esa línea: así los "frecuentes" son competidores reales.
 */
export async function historialCanal(db: Db, orgId: string): Promise<HistorialCanal> {
  const { data } = (await db
    .from("gov_tenders")
    .select("num_proceso, titulo, fecha_cierre, competidores, raw, converted_tender_id")
    .eq("org_id", orgId)
    .eq("tipo", TIPO_CANAL)
    .not("competidores", "is", null)
    .order("fecha_cierre", { ascending: false })
    .limit(200)) as {
    data:
      | { num_proceso: string; titulo: string | null; fecha_cierre: string | null; competidores: CompetidoresData | null; raw: unknown; converted_tender_id: string | null }[]
      | null;
  };
  return resumirHistorial(
    (data ?? [])
      .filter(lineaDicec)
      .map((r) => ({ numero: r.num_proceso, titulo: r.titulo, cierre: r.fecha_cierre, proponentes: r.competidores?.proponentes ?? [] })),
  );
}
