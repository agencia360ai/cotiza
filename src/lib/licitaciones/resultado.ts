import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { PcProponente } from "@/lib/panamacompra/client";
import type { TenderStatus } from "@/lib/pipeline/types";

// Qué hacer con una licitación propia cuando se conocen las propuestas: vale
// igual para PanamaCompra y para el Canal de Panamá, y lo usan tanto el botón
// "Check status" como la consulta automática del cron.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = SupabaseClient<any, any, any>;

export type CompetidoresAuto = { estatus: "ganada" | "no_ganada" | null; monto: number | null };
// Relanzamiento: el proceso quedó DESIERTO y se volvió a convocar con una fecha
// nueva (varias convocatorias con el mismo número).
export type Relanzada = { total: number; convocatoriaActiva: number | null; fechaNueva: string | null; fechaCambio: boolean };
export type CompetidoresData = {
  proponentes: PcProponente[];
  vistaUsada: string | null;
  abierta: boolean;
  at: string;
  auto: CompetidoresAuto | null;
  relanzada: Relanzada | null;
};

// La empresa PROPIA en el portal (modo single-org DICEC): así detectamos cuál
// de los proponentes somos nosotros. Override por env si algún día cambia.
const RE_EMPRESA_PROPIA = new RegExp(process.env.PANAMACOMPRA_EMPRESA_MATCH || "dicec", "i");

// Veredicto a partir del cuadro: ganamos si NUESTRA oferta salió adjudicada;
// perdimos solo si estamos en la lista SIN adjudicar y OTRO sí quedó adjudicado
// (mientras nadie esté adjudicado, el acto sigue en evaluación — no se toca el
// estatus). `montoPropio` es el PRECIO REAL con el que participó DICEC (su
// oferta), gane o pierda — es el número que el usuario quiere ver.
export function decidirResultado(proponentes: PcProponente[]): { ganamos: boolean; perdimos: boolean; montoPropio: number | null } {
  const propio = proponentes.find((p) => RE_EMPRESA_PROPIA.test(p.nombre));
  const rivalGano = proponentes.some((p) => !RE_EMPRESA_PROPIA.test(p.nombre) && p.extra === "Adjudicado");
  const ganamos = !!propio && propio.extra === "Adjudicado";
  return { ganamos, perdimos: !!propio && !ganamos && rivalGano, montoPropio: propio?.monto ?? null };
}

// Estados desde los que el veredicto puede ASCENDER el tender. Nunca degrada lo
// que el usuario avanzó a mano: una Orden de proceder no vuelve a Ganada, y una
// Ganada manual no baja a No ganada.
const ASCENDIBLES_A_GANADA: TenderStatus[] = ["por_participar", "por_partir", "presentada", "en_revision", "no_ganada"];
const ASCENDIBLES_A_NO_GANADA: TenderStatus[] = ["por_participar", "por_partir", "presentada", "en_revision"];

export async function aplicarResultadoAlTender(
  supabase: Db,
  orgId: string,
  tenderId: string,
  proponentes: PcProponente[],
): Promise<CompetidoresAuto | null> {
  const { ganamos, perdimos, montoPropio } = decidirResultado(proponentes);
  // Nada que aplicar si no estamos en el cuadro y no hubo veredicto.
  if (!ganamos && !perdimos && montoPropio === null) return null;
  const { data: t } = (await supabase
    .from("tenders")
    .select("status, amount_ref_usd")
    .eq("id", tenderId)
    .eq("org_id", orgId)
    .maybeSingle()) as { data: { status: TenderStatus; amount_ref_usd: number | null } | null };
  if (!t) return null;
  const patch: Record<string, unknown> = {};
  let estatus: CompetidoresAuto["estatus"] = null;
  if (ganamos && ASCENDIBLES_A_GANADA.includes(t.status)) {
    patch.status = "ganada";
    estatus = "ganada";
  } else if (perdimos && ASCENDIBLES_A_NO_GANADA.includes(t.status)) {
    patch.status = "no_ganada";
    estatus = "no_ganada";
  }
  // El monto pasa a ser el PRECIO REAL de la oferta de DICEC (gane, pierda o en
  // revisión): reemplaza al referencial del gobierno por lo que se ofertó.
  const montoActual = t.amount_ref_usd === null ? null : Number(t.amount_ref_usd);
  if (montoPropio !== null && montoActual !== montoPropio) patch.amount_ref_usd = montoPropio;
  if (Object.keys(patch).length === 0) return null;
  const { error } = await supabase.from("tenders").update(patch).eq("id", tenderId).eq("org_id", orgId);
  if (error) return null;
  return { estatus, monto: typeof patch.amount_ref_usd === "number" ? patch.amount_ref_usd : null };
}

