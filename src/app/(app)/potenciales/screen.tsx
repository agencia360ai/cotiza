"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  AlarmClock,
  Gavel,
  Plus,
  Search,
  X,
  Loader2,
  Check,
  CheckCircle2,
  Clock,
  DollarSign,
  TrendingUp,
  AlertTriangle,
  ArrowUpRight,
  Trash2,
  ExternalLink,
  ChevronDown,
  MessageCircle,
  Mail,
  FolderOpen,
  Upload,
  MapPin,
  Sparkles,
  Link2,
  CloudUpload,
  Landmark,
  Undo2,
  Archive,
  ArchiveRestore,
  FilePlus2,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { MonthlyBarChart, RubroDonut, type MonthPoint, type DonutSlice } from "@/components/inicio/charts";
import {
  RUBROS,
  QUOTE_STATUS_LABEL,
  QUOTE_STATUS_COLOR,
  TENDER_STATUS_LABEL,
  TENDER_STATUS_COLOR,
  MODALIDAD_LABEL,
  formatMoneyExact,
  type QuoteRow,
  type TenderRow,
  type QuoteStatus,
  type TenderStatus,
  type Rubro,
  type Modalidad,
} from "@/lib/pipeline/types";
import type { ProjectOption } from "@/lib/pipeline/queries";
import {
  updateQuote,
  createQuote,
  deleteQuote,
  updateTender,
  createManualTender,
  setTenderStatus,
  setTenderArchived,
  setTenderProjectNo,
  listMyTenders,
} from "./actions";
import { DropboxImportDialog } from "./dropbox-import";
import { SubirPdfDialog } from "./subir-pdf";
import { ProximoNumero } from "./proximo-numero";
import { getProximoNumero } from "./dropbox-actions";
import { GovTendersBoard, CompetidoresCard, HistorialCanalCard } from "./gov-tenders";
import {
  listGovTenders,
  getGovTenderForTender,
  setSubmissionDocEstado,
  analyzeGovTenderDocs,
  bajarPliegosCanal,
  analyzeSubmissionDocs,
  resolveSubmissionDoc,
  saveSubmissionPlan,
  buscarInfoTender,
  type GovForTender,
  type BuscarInfoResultado,
} from "./gov-actions";
import type { SubmissionDoc, SubmissionDocEstado } from "@/lib/panamacompra/submit-docs";
import {
  setQuoteProjectNo,
  dismissSeguimiento,
  restoreSeguimiento,
} from "./qbo-send-actions";
import { groupRevisions, parseRev } from "@/lib/pipeline/revisions";
import { CotizadorDialog, type RevisionEnEdicion } from "./cotizador";
import { publishQuote, getQuoteLetter, createQuoteSharedLink, type QuoteLetterBundle } from "./cotizador-actions";
import { EngineerLinkDialog } from "./engineer-link";
import { SortTh, toggleSort, compareVals, type SortState } from "@/components/ui/sortable";

const RUBRO_KEYS = Object.keys(RUBROS) as Rubro[];
type ClientOpt = { id: string; name: string; locations: { id: string; name: string }[] };

type QSortKey = "quote_number" | "client_name" | "amount_usd" | "status" | "sent_date" | "qbo_project_no";
type TSortKey = "objeto" | "entity" | "acto_number" | "amount_ref_usd" | "status" | "modalidad" | "delivery_date";
const QUOTE_STATUSES: QuoteStatus[] = ["borrador", "enviada", "aprobada", "rechazada"];
const TENDER_STATUSES: TenderStatus[] = ["por_participar", "presentada", "en_revision", "por_partir", "no_ganada", "ganada", "orden_proceder"];
// Orden del flujo, con la RAMIFICACIÓN tras la revisión:
// Por participar → Participada → En revisión → (No ganada | Ganada → Orden de proceder).
// "por_partir" es legacy (Participada) y se muestra solo si una fila ya lo tiene.
const TENDER_STATUS_PICKER: TenderStatus[] = ["por_participar", "presentada", "en_revision", "no_ganada", "ganada", "orden_proceder", "por_cobrar", "cobrado"];
const MODALIDADES: Modalidad[] = ["licitacion_publica", "compra_menor", "contratacion_menor", "otro"];
const MODALIDAD_SHORT: Record<Modalidad, string> = {
  licitacion_publica: "LP",
  compra_menor: "CM",
  contratacion_menor: "CM contr.",
  otro: "Otro",
};

// ── Código de modalidad de PanamaCompra ──────────────────────────────────────
// El número de acto lo lleva en el penúltimo segmento:
//   2026-1-10-01-06-CL-048370  →  CL
// Sale de ahí y no del enum `modalidad`, que solo tiene cuatro valores y manda
// a "Otro" todo lo que no encaja — una cotización en línea tiene su propio
// código (CL) y aparecía en la tabla como "Otro".
const RE_CODIGO_ACTO = /-([A-Z]{2,3})-\d+\s*$/;
const CODIGO_LABEL: Record<string, string> = {
  LP: "Licitación pública",
  LA: "Licitación abreviada",
  LV: "Licitación por mejor valor",
  CM: "Compra menor",
  CL: "Cotización en línea",
  CD: "Contratación directa",
  SB: "Subasta de bienes públicos",
  CP: "Convenio marco",
  ACP: "Canal de Panamá",
};
// Fallback cuando el acto no trae código (cargas manuales, actos sin formato).
const CODIGO_DE_MODALIDAD: Record<Modalidad, string | null> = {
  licitacion_publica: "LP",
  compra_menor: "CM",
  contratacion_menor: "CM",
  otro: null,
};

function codigoModalidad(x: { acto_number: string | null; modalidad: Modalidad | null }): string | null {
  // Las del Canal de Panamá llegan como "ACP-215013" (ver lib/acp).
  if (/^ACP-\d+$/i.test(x.acto_number?.trim() ?? "")) return "ACP";
  const m = x.acto_number?.toUpperCase().match(RE_CODIGO_ACTO);
  if (m) return m[1];
  return x.modalidad ? CODIGO_DE_MODALIDAD[x.modalidad] : null;
}

// El código es el dato de PanamaCompra; el enum solo dice cómo lo clasificamos.
// Si difieren, el tooltip muestra los dos en vez de esconder el desacuerdo.
function tituloModalidad(x: { acto_number: string | null; modalidad: Modalidad | null }): string | undefined {
  const cod = codigoModalidad(x);
  const delCodigo = cod ? CODIGO_LABEL[cod] : undefined;
  const delEnum = x.modalidad ? MODALIDAD_LABEL[x.modalidad] : undefined;
  if (delCodigo && delEnum && delCodigo !== delEnum) return `${delCodigo} · clasificada como ${delEnum}`;
  return delCodigo ?? delEnum;
}

// Fecha LOCAL de Panamá (UTC-5): toISOString() es UTC y después de las 7pm
// local ya devuelve "mañana" — corría follow-ups un día antes.
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Panama" });
function fmtDate(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso + "T00:00:00").toLocaleDateString("es-PA", { day: "2-digit", month: "short", year: "2-digit" });
}

// ── Antigüedad de enviadas (aging) ────────────────────────────────────────────
// Bandas: fresca ≤7 d (gris) · 8–20 d (ámbar) · ≥21 d (rojo = entra a
// "Seguimiento pendiente" hasta que se apruebe/rechace o se descarte).
const STALE_DAYS = 21;

function daysSince(iso: string | null): number | null {
  if (!iso) return null;
  const d = Math.floor((+new Date(today() + "T00:00:00") - +new Date(iso + "T00:00:00")) / 86400000);
  return d >= 0 ? d : 0;
}

// `neutral`: la cotización ya tuvo resolución (aprobada/rechazada/convertida) —
// se muestra la antigüedad informativa sin colores de urgencia, que quedan
// reservados para enviadas esperando respuesta.
function AgingChip({ days, compact, neutral }: { days: number; compact?: boolean; neutral?: boolean }) {
  const cls =
    !neutral && days >= STALE_DAYS
      ? "bg-rose-50 text-rose-700 ring-rose-600/20"
      : !neutral && days >= 8
        ? "bg-amber-50 text-amber-700 ring-amber-600/20"
        : "bg-slate-100 text-slate-500 ring-slate-200";
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 whitespace-nowrap rounded-full font-semibold ring-1 ring-inset tabular-nums",
        compact ? "px-1.5 py-0.5 text-[10px]" : "px-2 py-0.5 text-[11px]",
        cls,
      )}
      title={`Enviada hace ${days} día${days === 1 ? "" : "s"}${neutral ? "" : " sin respuesta"}`}
    >
      <Clock className="size-3" />
      {days === 0 ? "hoy" : compact ? `${days} d` : `hace ${days} d`}
    </span>
  );
}
// Sugerir tipo de proyecto desde el rubro de la cotización.
function waLink(phone: string | null): string | null {
  if (!phone) return null;
  const t = phone.trim();
  // Acepta un link wa.me / whatsapp pegado tal cual.
  if (/wa\.me|whatsapp/i.test(t)) {
    return t.startsWith("http") ? t : `https://${t.replace(/^\/+/, "")}`;
  }
  // O un número en cualquier formato (+507 6123-4567, 507..., etc.) → wa.me/<dígitos>
  const digits = t.replace(/\D/g, "");
  return digits ? `https://wa.me/${digits}` : null;
}

// Revisiones: lógica compartida con Inicio (una sola fuente de verdad para que
// los KPIs de ambas pantallas cuadren). Ver src/lib/pipeline/revisions.ts.
type QuoteGroup = { main: QuoteRow; older: QuoteRow[]; dupCount: number };


// La lista de proyectos la necesitan componentes anidados en las dos pestañas;
// por contexto en vez de enhebrarla por props nivel a nivel.
const ProjectOptionsCtx = React.createContext<ProjectOption[]>([]);
const useProjectOptions = () => React.useContext(ProjectOptionsCtx);

export function PotencialesScreen({
  quotes: quotesProp,
  clients,
  projectOptions = [],
  initialQuery = "",
}: {
  quotes: QuoteRow[];
  clients: ClientOpt[];
  projectOptions?: ProjectOption[];
  initialQuery?: string;
}) {
  const [quotes, setQuotes] = useState<QuoteRow[]>(quotesProp);

  return (
    <ProjectOptionsCtx.Provider value={projectOptions}>
    <div className="min-h-full bg-slate-50/70">
    <div className="max-w-[1400px] px-4 py-6 md:px-8">
      <header className="mb-6">
        <h1 className="text-[21px] font-bold tracking-[-0.03em] text-slate-900">Cotizaciones</h1>
        <p className="text-xs text-slate-500">Lo que se cotizó y todavía no es negocio</p>
      </header>

      <CotizacionesTab quotes={quotes} setQuotes={setQuotes} clients={clients} initialQuery={initialQuery} />
    </div>
    </div>
    </ProjectOptionsCtx.Provider>
  );
}

// ════════════════════════════════════ COTIZACIONES ════════════════════════════

function CotizacionesTab({
  quotes,
  setQuotes,
  clients,
  initialQuery = "",
}: {
  quotes: QuoteRow[];
  setQuotes: React.Dispatch<React.SetStateAction<QuoteRow[]>>;
  clients: ClientOpt[];
  initialQuery?: string;
}) {
  const years = useMemo(
    () => Array.from(new Set(quotes.map((q) => q.year).filter((y): y is number => !!y))).sort((a, b) => b - a),
    [quotes],
  );
  const [year, setYear] = useState<number | "all">(initialQuery ? "all" : years[0] ?? "all");
  const [estado, setEstado] = useState<QuoteStatus | "all">("all");
  // Multi-select de rubros: vacío = todos. Se puede escoger varios.
  const [rubros, setRubros] = useState<Set<Rubro>>(new Set());
  const toggleRubro = (r: Rubro) =>
    setRubros((prev) => {
      const n = new Set(prev);
      if (n.has(r)) n.delete(r);
      else n.add(r);
      return n;
    });
  const [q, setQ] = useState(initialQuery);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [soloSinCliente, setSoloSinCliente] = useState(false);
  const [sort, setSort] = useState<SortState<QSortKey>>({ key: "sent_date", dir: "desc" });
  const [editing, setEditing] = useState<QuoteRow | null>(null);
  const [creating, setCreating] = useState(false);
  const [dismissing, setDismissing] = useState<QuoteRow | null>(null);
  const [showDescartadas, setShowDescartadas] = useState(false);
  const [verTodasSeg, setVerTodasSeg] = useState(false);
  const [showDropbox, setShowDropbox] = useState(false);
  const [showSubirPdf, setShowSubirPdf] = useState(false);
  const [revisando, setRevisando] = useState<QuoteRow | null>(null);
  const [editandoRevision, setEditandoRevision] = useState<RevisionEnEdicion | null>(null);
  // Sube cada vez que se crea una cotización: el próximo número cambió.
  const [numeroVersion, setNumeroVersion] = useState(0);
  const numeroUsado = () => setNumeroVersion((v) => v + 1);
  const [showCotizador, setShowCotizador] = useState(false);
  const [showEngineerLink, setShowEngineerLink] = useState(false);
  const [editingLetter, setEditingLetter] = useState<QuoteLetterBundle | null>(null);

  // Agrupar revisiones: solo la vigente cuenta; las anteriores van colapsadas.
  // Los borradores se agrupan aparte (cada uno su propio grupo) para que un
  // borrador con nº de revisión no gane como "vigente" y esconda —de la tabla y
  // de los KPIs— la revisión publicada real que va debajo.
  const groups = useMemo(() => {
    const publicadas = quotes.filter((x) => x.status !== "borrador");
    const borradores = quotes.filter((x) => x.status === "borrador");
    return [...groupRevisions(publicadas), ...borradores.map((main) => ({ main, older: [], dupCount: 0 }))];
  }, [quotes]);

  const passesFilters = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return ({ main: x, older }: QuoteGroup): boolean => {
      if (year !== "all" && x.year !== year) return false;
      if (estado !== "all" && x.status !== estado) return false;
      if (rubros.size > 0 && (!x.rubro || !rubros.has(x.rubro))) return false;
      if (from && (!x.sent_date || x.sent_date < from)) return false;
      if (to && (!x.sent_date || x.sent_date > to)) return false;
      if (needle) {
        const hay = [x, ...older]
          .map((r) => `${r.quote_number} ${r.client_name ?? ""} ${r.client_std_name ?? ""} ${r.description ?? ""} ${r.qbo_project_no ?? ""}`)
          .join(" ")
          .toLowerCase();
        if (!hay.includes(needle)) return false;
      }
      return true;
    };
  }, [year, estado, rubros, q, from, to]);

  const filtered = useMemo(
    () => groups.filter((g) => passesFilters(g) && (!soloSinCliente || !g.main.client_id)),
    [groups, passesFilters, soloSinCliente],
  );

  const sorted = useMemo(() => {
    const arr = [...filtered];
    arr.sort((a, b) => compareVals(a.main[sort.key], b.main[sort.key], sort.dir));
    return arr;
  }, [filtered, sort]);

  const [verGraficas, setVerGraficas] = useState(false);
  useEffect(() => {
    setVerGraficas(localStorage.getItem("cotiza:verGraficas") === "1");
  }, []);
  function toggleGraficas() {
    setVerGraficas((v) => {
      localStorage.setItem("cotiza:verGraficas", v ? "0" : "1");
      return !v;
    });
  }

  // Series del año para las gráficas: solo lo vigente (sin borradores y sin
  // revisiones viejas), igual que los KPIs de arriba.
  const series = useMemo(() => {
    const meses: MonthPoint[] = Array.from({ length: 12 }, (_, m) => ({ month: m, monto: 0, count: 0 }));
    const porRubro = new Map<string, number>();
    for (const { main: x } of filtered) {
      if (x.sent_date) {
        const m = Number(x.sent_date.slice(5, 7)) - 1;
        if (m >= 0 && m < 12) {
          meses[m].monto += x.amount_usd ?? 0;
          meses[m].count += 1;
        }
      }
      if (x.rubro) porRubro.set(x.rubro, (porRubro.get(x.rubro) ?? 0) + 1);
    }
    const slices: DonutSlice[] = (["DC", "DM", "DS", "DV"] as const).map((k) => ({
      key: k,
      label: RUBROS[k].label,
      color: RUBROS[k].color,
      value: porRubro.get(k) ?? 0,
    }));
    return { meses, slices };
  }, [filtered]);

  const kpis = useMemo(() => {
    let enviadaMonto = 0;
    let aprobadaCount = 0;
    let aprobadaMonto = 0;
    let rechazadaCount = 0;
    let porCobrar = 0;
    for (const { main: x } of filtered) {
      const m = x.amount_usd ?? 0;
      if (x.status === "enviada") enviadaMonto += m;
      else if (x.status === "aprobada") {
        aprobadaCount += 1;
        aprobadaMonto += m;
        if (x.invoice_status === "pendiente") porCobrar += 1;
      } else if (x.status === "rechazada") rechazadaCount += 1;
    }
    const decididas = aprobadaCount + rechazadaCount;
    const cierre = decididas > 0 ? Math.round((aprobadaCount / decididas) * 100) : 0;
    return { enviadaMonto, aprobadaCount, aprobadaMonto, rechazadaCount, porCobrar, cierre };
  }, [filtered]);

  // Cuenta dentro de los filtros activos (lo que vas a ver al tocar el chip);
  // la global sirve para avisar si hay más escondidas en otro año/filtro.
  const sinClienteCount = useMemo(
    () => groups.filter((g) => passesFilters(g) && !g.main.client_id).length,
    [groups, passesFilters],
  );
  const sinClienteGlobal = useMemo(() => groups.filter((g) => !g.main.client_id).length, [groups]);
  const olderTotal = useMemo(() => groups.reduce((a, g) => a + g.older.length, 0), [groups]);
  const dupTotal = useMemo(() => groups.reduce((a, g) => a + g.dupCount, 0), [groups]);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  function toggleExpand(id: string) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function applyLocal(updated: QuoteRow) {
    setQuotes((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
  }

  // Action points de seguimiento: enviadas VIGENTES con ≥21 días sin respuesta y
  // sin descartar. Global (ignora los filtros de vista): es una lista de tareas,
  // no una vista. Las descartadas quedan consultables con su motivo.
  const seguimiento = useMemo(() => {
    const pend: { q: QuoteRow; days: number }[] = [];
    const descartadas: QuoteRow[] = [];
    for (const g of groups) {
      const x = g.main;
      if (x.status !== "enviada") continue;
      if (x.seguimiento_descartado_at) {
        descartadas.push(x);
        continue;
      }
      const d = daysSince(x.sent_date);
      if (d !== null && d >= STALE_DAYS) pend.push({ q: x, days: d });
    }
    pend.sort((a, b) => b.days - a.days);
    return { pend, descartadas };
  }, [groups]);

  return (
    <>
      <section className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        <Kpi label="En juego" value={formatMoneyExact(kpis.enviadaMonto)} sub="enviadas sin cerrar" icon={Clock} accent="#F59E0B" />
        <Kpi label="Aprobadas" value={String(kpis.aprobadaCount)} sub={formatMoneyExact(kpis.aprobadaMonto)} icon={CheckCircle2} accent="#10B981" />
        <Kpi label="Por cobrar" value={String(kpis.porCobrar)} sub="aprobadas sin pago" icon={DollarSign} accent="#2563EB" />
        <Kpi label="Tasa de cierre" value={`${kpis.cierre}%`} sub={`${kpis.rechazadaCount} rechazadas`} icon={TrendingUp} accent="#6366F1" />
        {/* Seguimiento es el único KPI accionable de la fila: no describe el
            año, dice a cuántos clientes hay que escribirles hoy. */}
        <Kpi
          label="Seguimiento"
          value={String(seguimiento.pend.length)}
          sub={seguimiento.pend.length > 0 ? "enviadas sin respuesta" : "nada pendiente"}
          icon={AlarmClock}
          accent={seguimiento.pend.length > 0 ? "#B45309" : "#64748B"}
        />
      </section>

      {/* Filtros */}
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <SegMulti
          options={[{ k: "all", label: "Todos" }, ...years.map((y) => ({ k: String(y), label: String(y) }))]}
          value={year === "all" ? "all" : String(year)}
          onChange={(k) => setYear(k === "all" ? "all" : Number(k))}
        />
        <Dropdown
          label="Estado"
          value={estado}
          onChange={(v) => setEstado(v as QuoteStatus | "all")}
          options={[{ v: "all", label: "Todos" }, ...QUOTE_STATUSES.map((s) => ({ v: s, label: QUOTE_STATUS_LABEL[s] }))]}
        />
        {/* Rubros multi-select: "Todos" (vacío) + un chip por rubro, se
            seleccionan/deseleccionan varios. */}
        <div className="flex flex-wrap items-center gap-1">
          <button
            type="button"
            onClick={() => setRubros(new Set())}
            className={cn(
              "rounded-full px-2.5 py-1.5 text-xs font-semibold transition-colors",
              rubros.size === 0 ? "bg-slate-900 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200",
            )}
          >
            Todos
          </button>
          {RUBRO_KEYS.map((r) => {
            const on = rubros.has(r);
            const c = RUBROS[r];
            return (
              <button
                key={r}
                type="button"
                onClick={() => toggleRubro(r)}
                className={cn(
                  "inline-flex items-center gap-1 rounded-full px-2.5 py-1.5 text-xs font-semibold ring-1 ring-inset transition-colors",
                  on ? "text-white" : "bg-white text-slate-600 ring-slate-200 hover:bg-slate-50",
                )}
                style={on ? { backgroundColor: c.color, borderColor: c.color } : undefined}
                title={c.label}
              >
                {on ? <Check className="size-3" /> : null}
                {c.label}
              </button>
            );
          })}
        </div>
        <div className="relative min-w-[180px] flex-1">
          <Search className="absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Buscar nº, cliente, descripción…"
            className="w-full rounded-lg border border-slate-200 py-2 pl-8 pr-3 text-sm focus:border-slate-400 focus:outline-none"
          />
        </div>
        <button
          type="button"
          onClick={() => setShowDropbox(true)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
          title="Importar cotizaciones desde la carpeta de Dropbox"
        >
          <FolderOpen className="size-4 text-blue-600" />
          <span className="hidden sm:inline">Dropbox</span>
        </button>
        <button
          type="button"
          onClick={() => setShowEngineerLink(true)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-violet-200 bg-white px-2.5 py-2 text-sm font-semibold text-violet-700 hover:bg-violet-50"
          title="Link del cotizador para ingenieros (sin login)"
        >
          <Link2 className="size-4" />
          <span className="hidden lg:inline">Link ingenieros</span>
        </button>
        <button
          type="button"
          onClick={() => setShowSubirPdf(true)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
          title="Subir una cotización hecha a mano (PDF): va a Dropbox tal cual y queda creada acá"
          aria-label="Subir PDF"
        >
          <Upload className="size-4 text-blue-600" />
          <span className="hidden sm:inline">Subir PDF</span>
        </button>
        <button
          type="button"
          onClick={() => setCreating(true)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
          title="Crear una cotización manualmente (formulario)"
        >
          <Plus className="size-4" />
          <span className="hidden sm:inline">Manual</span>
        </button>
        <button
          type="button"
          onClick={() => setShowCotizador(true)}
          className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-violet-600 to-indigo-600 px-4 py-2 text-sm font-bold text-white shadow-md shadow-violet-600/25 transition-all hover:from-violet-700 hover:to-indigo-700 hover:shadow-lg"
          title="Generar una cotización con IA: texto, voz o foto"
        >
          <Sparkles className="size-4" />
          Crear cotización
        </button>
        <ProximoNumero version={numeroVersion} />
      </div>

      {/* Rango de fechas (por fecha de envío) */}
      <div className="mb-3 flex flex-wrap items-center gap-2 text-xs text-slate-500">
        <span className="font-semibold uppercase tracking-wider">Envío</span>
        <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="rounded-lg border border-slate-200 px-2 py-1.5 text-sm focus:border-slate-400 focus:outline-none" />
        <span>→</span>
        <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="rounded-lg border border-slate-200 px-2 py-1.5 text-sm focus:border-slate-400 focus:outline-none" />
        {(from || to) ? (
          <button type="button" onClick={() => { setFrom(""); setTo(""); }} className="inline-flex items-center gap-1 rounded-md px-2 py-1 font-semibold text-slate-500 hover:bg-slate-100">
            <X className="size-3" /> Limpiar
          </button>
        ) : null}
        <span className="mx-1 h-4 w-px bg-slate-200" />
        <button
          type="button"
          onClick={() => setSoloSinCliente((v) => !v)}
          className={cn(
            "inline-flex items-center gap-1 rounded-md px-2 py-1 font-semibold",
            soloSinCliente ? "bg-amber-100 text-amber-700" : "text-slate-500 hover:bg-slate-100",
          )}
          title="Mostrar solo cotizaciones sin cliente estandarizado"
        >
          Sin cliente{sinClienteCount > 0 ? ` (${sinClienteCount})` : ""}
        </button>
      </div>

      <p className="mb-2 text-xs text-muted-foreground">
        {filtered.length} de {groups.length} cotizaciones vigentes
        {olderTotal > 0 ? <span className="text-slate-400"> · {olderTotal} versiones anteriores (colapsadas)</span> : null}
        {dupTotal > 0 ? <span className="font-medium text-amber-600"> · {dupTotal} posible{dupTotal === 1 ? "" : "s"} duplicado{dupTotal === 1 ? "" : "s"}</span> : null}
      </p>

      <div className="overflow-hidden rounded-2xl border border-slate-100 bg-white shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-100 text-left text-xs uppercase tracking-wider text-slate-500">
                <SortTh label="Nº" k="quote_number" sort={sort} onSort={(k) => setSort((s) => toggleSort(s, k))} />
                <SortTh label="Cliente" k="client_name" sort={sort} onSort={(k) => setSort((s) => toggleSort(s, k))} />
                <th className="hidden px-3 py-2.5 font-semibold 2xl:table-cell">Sucursal</th>
                <th className="hidden px-3 py-2.5 font-semibold xl:table-cell">Descripción</th>
                <th className="px-3 py-2.5 font-semibold">Rubro</th>
                <SortTh label="Monto" k="amount_usd" sort={sort} onSort={(k) => setSort((s) => toggleSort(s, k, "desc"))} align="right" className="text-right" />
                <SortTh label="Estado" k="status" sort={sort} onSort={(k) => setSort((s) => toggleSort(s, k))} />
                <SortTh label="Fecha de envío" k="sent_date" sort={sort} onSort={(k) => setSort((s) => toggleSort(s, k, "desc"))} />
                <SortTh label="Proyecto" k="qbo_project_no" sort={sort} onSort={(k) => setSort((s) => toggleSort(s, k))} />
                <th className="px-3 py-2.5"></th>
              </tr>
            </thead>
            <tbody>
              {sorted.length === 0 ? (
                <tr>
                  <td colSpan={10} className="px-3 py-12 text-center text-sm text-muted-foreground">
                    Sin cotizaciones con estos filtros.
                    {soloSinCliente && sinClienteGlobal > 0 ? (
                      <span className="mt-1 block text-xs text-amber-600">
                        Hay {sinClienteGlobal} sin cliente en otros años/filtros — prueba con &ldquo;Todos&rdquo; en el año.
                      </span>
                    ) : null}
                  </td>
                </tr>
              ) : (
                sorted.map((g) => {
                  const x = g.main;
                  const overdue = x.status === "enviada" && x.follow_up_date && x.follow_up_date < today();
                  const rev = parseRev(x.quote_number).rev;
                  const isOpen = expanded.has(x.id);
                  return (
                    <React.Fragment key={x.id}>
                    <tr
                      onClick={() => setEditing(x)}
                      className="cursor-pointer border-b border-slate-50 last:border-0 hover:bg-slate-50/60"
                    >
                      {/* Nº en una línea y los chips debajo: en línea inflaban la
                          columna ~80px y empujaban Fecha de envío fuera de la tarjeta. */}
                      <td className="whitespace-nowrap px-3 py-2.5 font-medium text-slate-900">
                        <div>{x.quote_number}</div>
                        {rev > 0 || g.older.length > 0 ? (
                          <div className="mt-0.5 flex items-center gap-1">
                            {rev > 0 ? (
                              <span className="rounded-full bg-blue-50 px-1.5 py-0.5 text-[10px] font-semibold text-blue-700 ring-1 ring-inset ring-blue-600/20">
                                Rev {rev}
                              </span>
                            ) : null}
                            {g.older.length > 0 ? (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  toggleExpand(x.id);
                                }}
                                className={cn(
                                  "inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[10px] font-semibold ring-1 ring-inset",
                                  g.dupCount > 0
                                    ? "bg-amber-50 text-amber-700 ring-amber-600/20 hover:bg-amber-100"
                                    : "bg-slate-100 text-slate-500 ring-slate-200 hover:bg-slate-200",
                                )}
                                title={g.dupCount > 0 ? "Incluye posibles duplicados" : "Ver versiones anteriores"}
                              >
                                <ChevronDown className={cn("size-3 transition-transform", isOpen && "rotate-180")} />
                                {g.older.length}
                              </button>
                            ) : null}
                          </div>
                        ) : null}
                      </td>
                      <td className="max-w-[160px] px-3 py-2.5">
                        <div className="truncate text-slate-700">{x.client_std_name ?? x.client_name ?? "—"}</div>
                        {!x.client_id && x.client_name ? (
                          <span className="text-[10px] font-medium text-amber-600">sin estandarizar</span>
                        ) : null}
                      </td>
                      <td className="hidden max-w-[120px] truncate px-3 py-2.5 text-slate-500 2xl:table-cell" title={x.location_name ?? undefined}>
                        {x.location_name ? (
                          <span className="inline-flex items-center gap-1">
                            <MapPin className="size-3 text-slate-400" />
                            {x.location_name}
                          </span>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td className="hidden max-w-[190px] truncate px-3 py-2.5 text-slate-500 xl:table-cell" title={x.description ?? undefined}>
                        {x.description ?? "—"}
                      </td>
                      <td className="px-3 py-2.5">{x.rubro ? <RubroChip rubro={x.rubro} /> : "—"}</td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums text-slate-700">
                        {x.amount_usd === null ? "—" : formatMoneyExact(x.amount_usd)}
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="flex items-center gap-1.5">
                          <StatusChip color={QUOTE_STATUS_COLOR[x.status]} label={QUOTE_STATUS_LABEL[x.status]} />
                          {overdue ? <AlertTriangle className="size-3.5 text-amber-500" /> : null}
                          {x.converted_project_id ? (
                            <span title="Convertida a proyecto">
                              <ArrowUpRight className="size-3.5 text-emerald-600" />
                            </span>
                          ) : null}
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-xs text-slate-500">
                        <div>{fmtDate(x.sent_date)}</div>
                        {daysSince(x.sent_date) !== null ? (
                          <div className="mt-0.5">
                            <AgingChip days={daysSince(x.sent_date)!} compact neutral={x.status !== "enviada"} />
                          </div>
                        ) : null}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5" onClick={(e) => e.stopPropagation()}>
                        <ProjectNoCell
                          value={x.qbo_project_no}
                          onSave={async (v) => {
                            const r = await setQuoteProjectNo(x.id, v);
                            if ("error" in r) return r.error;
                            setQuotes((prev) => prev.map((q) => (q.id === x.id ? { ...q, qbo_project_no: v } : q)));
                            return null;
                          }}
                        />
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        <div className="flex items-center justify-end gap-1">
                          {waLink(x.contact_phone) ? (
                            <a
                              href={waLink(x.contact_phone)!}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={(e) => e.stopPropagation()}
                              className="flex size-7 items-center justify-center rounded-md text-emerald-600 hover:bg-emerald-50"
                              title={`WhatsApp${x.contact_name ? ` · ${x.contact_name}` : ""}`}
                            >
                              <MessageCircle className="size-4" />
                            </a>
                          ) : x.contact_email ? (
                            <a
                              href={`mailto:${x.contact_email}`}
                              onClick={(e) => e.stopPropagation()}
                              className="flex size-7 items-center justify-center rounded-md text-blue-600 hover:bg-blue-50"
                              title={`Email${x.contact_name ? ` · ${x.contact_name}` : ""}`}
                            >
                              <Mail className="size-4" />
                            </a>
                          ) : null}
                          {x.qbo_job_id ? (
                            <span
                              className="inline-flex items-center gap-1 rounded-md bg-emerald-50 px-1.5 py-1 text-xs font-semibold text-emerald-700 ring-1 ring-inset ring-emerald-600/20"
                              title={`En QBO desde ${x.qbo_sent_at ? fmtDate(x.qbo_sent_at.slice(0, 10)) : "—"}`}
                            >
                              <CheckCircle2 className="size-3.5" /> QBO
                            </span>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                    {isOpen
                      ? g.older.map((o) => {
                          const oRev = parseRev(o.quote_number).rev;
                          const isDup = oRev === rev;
                          return (
                            <tr
                              key={o.id}
                              onClick={() => setEditing(o)}
                              className="cursor-pointer border-b border-slate-50 bg-slate-50/40 text-slate-400 last:border-0 hover:bg-slate-100/60"
                            >
                              <td className="whitespace-nowrap px-3 py-2 pl-8 text-xs">
                                <span className="inline-flex items-center gap-1.5">
                                  {o.quote_number}
                                  <span
                                    className={cn(
                                      "rounded-full px-1.5 py-0.5 text-[10px] font-semibold ring-1 ring-inset",
                                      isDup ? "bg-amber-50 text-amber-700 ring-amber-600/20" : "bg-slate-100 text-slate-500 ring-slate-200",
                                    )}
                                  >
                                    {isDup ? "posible duplicado" : "reemplazada"}
                                  </span>
                                </span>
                              </td>
                              <td className="max-w-[160px] truncate px-3 py-2 text-xs">{o.client_std_name ?? o.client_name ?? "—"}</td>
                              <td className="hidden max-w-[120px] truncate px-3 py-2 text-xs 2xl:table-cell">{o.location_name ?? "—"}</td>
                              <td className="hidden max-w-[190px] truncate px-3 py-2 text-xs xl:table-cell">{o.description ?? "—"}</td>
                              <td className="px-3 py-2 text-xs">{o.rubro ?? "—"}</td>
                              <td className="whitespace-nowrap px-3 py-2 text-right text-xs tabular-nums">
                                {o.amount_usd === null ? "—" : formatMoneyExact(o.amount_usd)}
                              </td>
                              <td className="px-3 py-2 text-xs">{QUOTE_STATUS_LABEL[o.status]}</td>
                              <td className="whitespace-nowrap px-3 py-2 text-xs">{fmtDate(o.sent_date)}</td>
                              <td className="px-3 py-2"></td>
                            </tr>
                          );
                        })
                      : null}
                    </React.Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {editing ? (
        <QuoteDrawer
          quote={editing}
          clients={clients}
          onEditLetter={(b) => {
            setEditing(null);
            setEditingLetter(b);
          }}
          onRevision={() => {
            setRevisando(editing);
            setEditing(null);
          }}
          onClose={() => setEditing(null)}
          onSaved={(u) => {
            applyLocal(u);
            setEditing(null);
          }}
          onDeleted={(id) => {
            setQuotes((prev) => prev.filter((x) => x.id !== id));
            setEditing(null);
          }}
        />
      ) : null}

      {creating ? (
        <NewQuoteDrawer
          defaultYear={year === "all" ? new Date().getFullYear() : year}
          onClose={() => setCreating(false)}
          onCreated={(row) => {
            setQuotes((prev) => [row, ...prev]);
            setCreating(false);
            numeroUsado();
          }}
        />
      ) : null}

      {showSubirPdf ? (
        <SubirPdfDialog
          onClose={() => setShowSubirPdf(false)}
          onCreated={(row) => {
            setQuotes((prev) => [row, ...prev]);
            numeroUsado();
          }}
        />
      ) : null}

      {revisando ? (
        <SubirPdfDialog
          revisionDe={revisando}
          onClose={() => setRevisando(null)}
          onCreated={(row) => setQuotes((prev) => [row, ...prev])}
          onEditar={(r) => {
            setRevisando(null);
            setEditandoRevision(r);
          }}
        />
      ) : null}

      {editandoRevision ? (
        <CotizadorDialog
          revision={editandoRevision}
          onClose={() => setEditandoRevision(null)}
          onCreated={(row) => setQuotes((prev) => [row, ...prev])}
          onUpdated={(row) => setQuotes((prev) => prev.map((x) => (x.id === row.id ? row : x)))}
        />
      ) : null}

      {dismissing ? (
        <DescartarSeguimientoDialog
          quote={dismissing}
          onClose={() => setDismissing(null)}
          onDone={(at, motivo) => {
            applyLocal({ ...dismissing, seguimiento_descartado_at: at, seguimiento_descartado_motivo: motivo });
            setDismissing(null);
          }}
        />
      ) : null}

      {showDropbox ? (
        <DropboxImportDialog
          onClose={() => setShowDropbox(false)}
          onImported={(rows) => {
            setQuotes((prev) => {
              const existing = new Set(prev.map((x) => x.id));
              const fresh = rows.filter((r) => !existing.has(r.id));
              return [...fresh, ...prev];
            });
          }}
        />
      ) : null}

      {showCotizador ? (
        <CotizadorDialog
          onClose={() => setShowCotizador(false)}
          onCreated={(row) => {
            setQuotes((prev) => [row, ...prev]);
            numeroUsado();
          }}
          onUpdated={(row) => setQuotes((prev) => prev.map((x) => (x.id === row.id ? row : x)))}
        />
      ) : null}

      {showEngineerLink ? <EngineerLinkDialog onClose={() => setShowEngineerLink(false)} /> : null}

      {editingLetter ? (
        <CotizadorDialog
          initial={editingLetter}
          onClose={() => setEditingLetter(null)}
          onCreated={(row) => setQuotes((prev) => [row, ...prev])}
          onUpdated={(row) => setQuotes((prev) => prev.map((x) => (x.id === row.id ? row : x)))}
        />
      ) : null}

      {/* Gráficas: contexto del año, no la tarea del día. Por eso van al final
          y arrancan ocultas — quien las quiere, las fija y quedan. */}
      <section className="mb-4">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-card border border-line bg-surface px-4 py-2.5 shadow-[0_1px_2px_rgba(15,23,42,.04)]">
          <h2 className="text-[13px] font-bold text-slate-900">Gráficas del año</h2>
          <button
            type="button"
            onClick={toggleGraficas}
            aria-expanded={verGraficas}
            className="cursor-pointer rounded-lg border border-line px-2.5 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50"
          >
            {verGraficas ? "Ocultar gráficas" : "Mostrar gráficas"}
          </button>
        </div>
        {verGraficas ? (
          <div className="mt-3 grid gap-3 lg:grid-cols-3">
            <div className="rounded-card border border-line bg-surface p-5 shadow-[0_1px_2px_rgba(15,23,42,.04)] lg:col-span-2">
              <h3 className="mb-3 text-[13px] font-bold text-slate-900">Enviado por mes</h3>
              <MonthlyBarChart data={series.meses} year={year === "all" ? new Date().getFullYear() : year} />
            </div>
            <div className="rounded-card border border-line bg-surface p-5 shadow-[0_1px_2px_rgba(15,23,42,.04)]">
              <h3 className="mb-3 text-[13px] font-bold text-slate-900">Por rubro</h3>
              <RubroDonut slices={series.slices} title="Distribución por rubro" />
            </div>
          </div>
        ) : null}
      </section>

      {/* Seguimiento pendiente: enviadas viejas que piden acción */}
      {seguimiento.pend.length > 0 || seguimiento.descartadas.length > 0 ? (
        <section className="mb-4 rounded-2xl border border-amber-200/70 bg-amber-50/50 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="flex size-9 items-center justify-center rounded-xl bg-amber-100 text-amber-700">
                <AlarmClock className="size-4" />
              </span>
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Seguimiento pendiente
                  {seguimiento.pend.length > 0 ? (
                    <span className="ml-2 rounded-full bg-amber-600 px-2 py-0.5 text-[11px] font-bold text-white tabular-nums">
                      {seguimiento.pend.length}
                    </span>
                  ) : null}
                </h3>
                <p className="text-[11px] text-slate-500">
                  Enviadas hace más de {STALE_DAYS} días sin respuesta — dales seguimiento o descártalas con un motivo.
                </p>
              </div>
            </div>
            {seguimiento.descartadas.length > 0 ? (
              <button
                type="button"
                onClick={() => setShowDescartadas((v) => !v)}
                className="text-xs font-semibold text-slate-500 hover:text-slate-700"
              >
                {showDescartadas ? "Ocultar descartadas" : `Descartadas (${seguimiento.descartadas.length})`}
              </button>
            ) : null}
          </div>

          {seguimiento.pend.length > 0 ? (
            <ul
              className={cn(
                "mt-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-3",
                // Expandida: scroll interno para que 40 tarjetas no se coman la página.
                verTodasSeg && "max-h-[26rem] overflow-y-auto pr-1",
              )}
            >
              {(verTodasSeg ? seguimiento.pend : seguimiento.pend.slice(0, 6)).map(({ q: x, days }) => (
                <li
                  key={x.id}
                  className="flex items-center justify-between gap-2 rounded-xl border border-amber-100 bg-white px-3 py-2.5 shadow-sm"
                >
                  <button type="button" onClick={() => setEditing(x)} className="min-w-0 flex-1 cursor-pointer text-left">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-bold tabular-nums text-slate-700">{x.quote_number}</span>
                      <AgingChip days={days} compact />
                    </div>
                    <p className="mt-0.5 truncate text-xs text-slate-600">
                      {x.client_std_name ?? x.client_name ?? "—"}
                      <span className="ml-1.5 font-semibold text-slate-800">
                        {x.amount_usd !== null ? formatMoneyExact(x.amount_usd) : ""}
                      </span>
                    </p>
                  </button>
                  <div className="flex shrink-0 items-center gap-0.5">
                    {waLink(x.contact_phone) ? (
                      <a
                        href={waLink(x.contact_phone)!}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex size-7 items-center justify-center rounded-md text-emerald-600 hover:bg-emerald-50"
                        title="Dar seguimiento por WhatsApp"
                      >
                        <MessageCircle className="size-4" />
                      </a>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => setDismissing(x)}
                      className="flex size-7 items-center justify-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-slate-600"
                      title="Descartar del seguimiento (con motivo)"
                    >
                      <X className="size-4" />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-2 text-xs text-slate-500">Nada pendiente — todas las enviadas viejas están descartadas o resueltas.</p>
          )}
          {seguimiento.pend.length > 6 ? (
            <button
              type="button"
              onClick={() => setVerTodasSeg((v) => !v)}
              className="mt-2 inline-flex cursor-pointer items-center gap-1 rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-amber-700 ring-1 ring-inset ring-amber-600/20 transition-colors hover:bg-amber-100"
            >
              {verTodasSeg ? (
                <>Ver menos</>
              ) : (
                <>
                  Ver las {seguimiento.pend.length}
                  <ChevronDown className="size-3.5" />
                </>
              )}
            </button>
          ) : null}

          {showDescartadas && seguimiento.descartadas.length > 0 ? (
            <ul className="mt-3 space-y-1.5 border-t border-amber-100 pt-3">
              {seguimiento.descartadas.map((x) => (
                <li key={x.id} className="flex items-center justify-between gap-2 rounded-lg bg-white/70 px-3 py-2">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold tabular-nums text-slate-500">
                      {x.quote_number} <span className="font-normal">· {x.client_std_name ?? x.client_name ?? "—"}</span>
                    </p>
                    <p className="truncate text-[11px] italic text-slate-400">
                      {x.seguimiento_descartado_motivo || "sin motivo"}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        const r = await restoreSeguimiento(x.id);
                        if (!("error" in r)) {
                          applyLocal({ ...x, seguimiento_descartado_at: null, seguimiento_descartado_motivo: null });
                        }
                      } catch {
                        /* reintenta con otro click */
                      }
                    }}
                    className="inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold text-slate-500 hover:bg-slate-100 hover:text-slate-700"
                  >
                    <Undo2 className="size-3.5" /> Restaurar
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </section>
      ) : null}

    </>
  );
}

function QuoteDrawer({
  quote,
  clients,
  onClose,
  onSaved,
  onDeleted,
  onEditLetter,
  onRevision,
}: {
  quote: QuoteRow;
  clients: ClientOpt[];
  onClose: () => void;
  onSaved: (q: QuoteRow) => void;
  onDeleted: (id: string) => void;
  onEditLetter?: (b: QuoteLetterBundle) => void;
  onRevision?: () => void;
}) {
  const proyectosQbo = useProjectOptions();
  const [f, setF] = useState<QuoteRow>(quote);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pubBusy, setPubBusy] = useState(false);
  const [pubErr, setPubErr] = useState<string | null>(null);

  function set<K extends keyof QuoteRow>(k: K, v: QuoteRow[K]) {
    setF((prev) => ({ ...prev, [k]: v }));
  }
  const clientLocs = clients.find((c) => c.id === f.client_id)?.locations ?? [];

  async function publicar() {
    if (saving || pubBusy) return; // no publicar mientras un guardado está en vuelo (y viceversa)
    setPubBusy(true);
    setPubErr(null);
    try {
      const r = await publishQuote(quote.id);
      if ("error" in r) {
        setPubErr(r.error);
        return;
      }
      // Fila optimista desde `quote` (lo PERSISTIDO), no desde `f` (ediciones
      // sin guardar): publicar no guarda el formulario — mostrarlo como
      // guardado desincronizaba la tabla de la base.
      onSaved({ ...quote, status: "enviada", dropbox_shared_url: r.data.url, dropbox_path: r.data.path });
    } catch (e) {
      setPubErr(e instanceof Error ? e.message : "Se cortó la publicación — reintenta");
    } finally {
      setPubBusy(false);
    }
  }

  async function crearLink() {
    if (saving || pubBusy) return;
    setPubBusy(true);
    setPubErr(null);
    try {
      const r = await createQuoteSharedLink(quote.id);
      if ("error" in r) {
        setPubErr(r.error);
        return;
      }
      onSaved({ ...quote, dropbox_shared_url: r.data.url });
    } catch (e) {
      setPubErr(e instanceof Error ? e.message : "No se pudo crear el link — reintenta");
    } finally {
      setPubBusy(false);
    }
  }

  async function editarCarta() {
    if (saving || pubBusy) return;
    setPubBusy(true);
    setPubErr(null);
    try {
      const r = await getQuoteLetter(quote.id);
      if ("error" in r) {
        setPubErr(r.error);
        return;
      }
      onEditLetter?.(r.data);
    } catch (e) {
      setPubErr(e instanceof Error ? e.message : "No se pudo abrir la carta — reintenta");
    } finally {
      setPubBusy(false);
    }
  }

  // Persistir el formulario. Devuelve true si guardó (para encadenar el envío
  // a QBO sin duplicar la lógica).
  async function doSave(): Promise<boolean> {
    setError(null);
    try {
      const r = await updateQuote(quote.id, {
        quote_number: f.quote_number,
        sent_date: f.sent_date,
        amount_usd: f.amount_usd,
        status: f.status,
        payment_status: f.payment_status,
        invoice_status: f.invoice_status,
        client_name: f.client_name,
        client_id: f.client_id,
        location_id: f.location_id,
        contact_name: f.contact_name,
        contact_phone: f.contact_phone,
        contact_email: f.contact_email,
        description: f.description,
        notes: f.notes,
        rubro: f.rubro,
        follow_up_date: f.follow_up_date,
        rejection_reason: f.rejection_reason,
        qbo_project_no: f.qbo_project_no,
      });
      if ("error" in r) {
        setError(r.error);
        return false;
      }
      // Guardó, pero algo secundario falló (p. ej. el correo de aprobación).
      // Se muestra sin bloquear: el dato quedó bien.
      if (r.warning) setError(r.warning);
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Se cortó el guardado — reintenta");
      return false;
    }
  }

  async function save() {
    if (saving || pubBusy) return; // guardar durante un publish podía revertir "enviada" a "borrador"
    setSaving(true);
    try {
      if (await doSave()) onSaved(f);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Drawer title={`Cotización ${quote.quote_number}`} onClose={onClose}>
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <a
            href={`/carta/${quote.id}`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <ExternalLink className="size-3.5" /> Ver carta
          </a>
          {f.status === "borrador" ? (
            <>
              <button
                type="button"
                onClick={editarCarta}
                disabled={pubBusy || saving}
                className="inline-flex items-center gap-1.5 rounded-lg border border-violet-200 bg-violet-50 px-3 py-1.5 text-xs font-semibold text-violet-700 hover:bg-violet-100 disabled:opacity-50"
                title="Abrir la carta en el cotizador para terminarla (renglones, precios, condiciones)"
              >
                <Sparkles className="size-3.5" /> Editar carta
              </button>
              <button
                type="button"
                onClick={publicar}
                disabled={pubBusy || saving}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                title="Genera el PDF con membrete y lo sube a la carpeta de cartas en Dropbox"
              >
                {pubBusy ? <Loader2 className="size-3.5 animate-spin" /> : <CloudUpload className="size-3.5" />}
                Publicar PDF a Dropbox
              </button>
            </>
          ) : null}
          {quote.status !== "borrador" && onRevision ? (
            <button
              type="button"
              onClick={onRevision}
              disabled={pubBusy || saving}
              className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-100 disabled:opacity-50"
              title="Editarla acá o subir el PDF de la revisión: queda como la REV que sigue, con el mismo cliente"
            >
              <FilePlus2 className="size-3.5" /> Nueva revisión
            </button>
          ) : null}
          {!f.dropbox_shared_url && f.dropbox_path ? (
            <button
              type="button"
              onClick={crearLink}
              disabled={pubBusy || saving}
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-100 disabled:opacity-50"
              title="El PDF ya está en Dropbox — crear el link compartido para WhatsApp/Email"
            >
              {pubBusy ? <Loader2 className="size-3.5 animate-spin" /> : <Link2 className="size-3.5" />}
              Crear link
            </button>
          ) : null}
          {f.dropbox_shared_url ? (
            <>
              <a
                href={`https://wa.me/?text=${encodeURIComponent(`Cotización ${f.quote_number} - ${f.client_std_name ?? f.client_name ?? ""}: ${f.dropbox_shared_url}`)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 rounded-lg bg-emerald-100 px-2.5 py-1.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-200"
                title="Compartir el PDF por WhatsApp"
              >
                <MessageCircle className="size-3.5" /> WhatsApp
              </a>
              <a
                href={`mailto:?subject=${encodeURIComponent(`Cotización ${f.quote_number}`)}&body=${encodeURIComponent(`Cotización ${f.quote_number} - ${f.client_std_name ?? f.client_name ?? ""}: ${f.dropbox_shared_url}`)}`}
                className="inline-flex items-center gap-1 rounded-lg bg-blue-100 px-2.5 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-200"
                title="Compartir el PDF por Email"
              >
                <Mail className="size-3.5" /> Email
              </a>
              <a
                href={f.dropbox_shared_url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50"
              >
                PDF
              </a>
            </>
          ) : null}
        </div>
        {pubErr ? <p className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{pubErr}</p> : null}
        <Field label="Número" hint="editable — acomódalo como quieras">
          <input className={inputCls} value={f.quote_number} onChange={(e) => set("quote_number", e.target.value)} placeholder="COT DC 26-108" />
        </Field>
        <Field label="Cliente" hint="texto original + cliente estandarizado">
          <input
            className={inputCls}
            value={f.client_name ?? ""}
            onChange={(e) => set("client_name", e.target.value || null)}
            placeholder="Nombre tal como vino"
          />
          <select
            className={cn(inputCls, "mt-1.5")}
            value={f.client_id ?? ""}
            onChange={(e) => {
              const id = e.target.value || null;
              const name = id ? clients.find((c) => c.id === id)?.name ?? null : null;
              setF((prev) => ({ ...prev, client_id: id, client_std_name: name, location_id: null, location_name: null }));
            }}
          >
            <option value="">— Sin cliente estandarizado —</option>
            {clients.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </Field>
        {f.client_id && clientLocs.length > 0 ? (
          <Field label="Sucursal / lugar">
            <select
              className={inputCls}
              value={f.location_id ?? ""}
              onChange={(e) => {
                const id = e.target.value || null;
                const name = id ? clientLocs.find((l) => l.id === id)?.name ?? null : null;
                setF((prev) => ({ ...prev, location_id: id, location_name: name }));
              }}
            >
              <option value="">— Sin sucursal —</option>
              {clientLocs.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </Field>
        ) : null}

        {/* Contacto para seguimiento */}
        <div className="rounded-xl border border-slate-200 bg-slate-50/50 p-3">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">Contacto</span>
            <div className="flex items-center gap-1.5">
              {waLink(f.contact_phone) ? (
                <a
                  href={waLink(f.contact_phone)!}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 rounded-md bg-emerald-100 px-2 py-1 text-xs font-semibold text-emerald-700 hover:bg-emerald-200"
                  title="Abrir WhatsApp"
                >
                  <MessageCircle className="size-3.5" /> WhatsApp
                </a>
              ) : null}
              {f.contact_email ? (
                <a
                  href={`mailto:${f.contact_email}`}
                  className="inline-flex items-center gap-1 rounded-md bg-blue-100 px-2 py-1 text-xs font-semibold text-blue-700 hover:bg-blue-200"
                  title="Enviar email"
                >
                  <Mail className="size-3.5" /> Email
                </a>
              ) : null}
            </div>
          </div>
          <div className="space-y-2">
            <input
              className={inputCls}
              placeholder="Persona de contacto"
              value={f.contact_name ?? ""}
              onChange={(e) => set("contact_name", e.target.value || null)}
            />
            <div className="grid grid-cols-2 gap-2">
              <input
                className={inputCls}
                placeholder="WhatsApp: 507... o wa.me/507..."
                value={f.contact_phone ?? ""}
                onChange={(e) => set("contact_phone", e.target.value || null)}
              />
              <input
                type="email"
                className={inputCls}
                placeholder="Email"
                value={f.contact_email ?? ""}
                onChange={(e) => set("contact_email", e.target.value || null)}
              />
            </div>
          </div>
        </div>

        <Field label="Descripción">
          <textarea
            rows={3}
            className={inputCls}
            value={f.description ?? ""}
            onChange={(e) => set("description", e.target.value || null)}
          />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Monto (B/.)">
            <input
              type="number"
              step="0.01"
              className={inputCls}
              value={f.amount_usd ?? ""}
              onChange={(e) => set("amount_usd", e.target.value === "" ? null : Number(e.target.value))}
            />
          </Field>
          <Field label="Rubro">
            <select className={inputCls} value={f.rubro ?? ""} onChange={(e) => set("rubro", (e.target.value || null) as Rubro | null)}>
              <option value="">—</option>
              {RUBRO_KEYS.map((r) => (
                <option key={r} value={r}>
                  {RUBROS[r].label}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Estado">
            <select className={inputCls} value={f.status} onChange={(e) => set("status", e.target.value as QuoteStatus)}>
              {QUOTE_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {QUOTE_STATUS_LABEL[s]}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Fecha de envío">
            <input type="date" className={inputCls} value={f.sent_date ?? ""} onChange={(e) => set("sent_date", e.target.value || null)} />
            {daysSince(f.sent_date) !== null ? (
              <span className="mt-1.5 block">
                <AgingChip days={daysSince(f.sent_date)!} neutral={f.status !== "enviada"} />
              </span>
            ) : null}
          </Field>
        </div>

        <Field label="Nº de proyecto" hint="Elige de los proyectos de QuickBooks (o escríbelo si aún no aparece).">
          <ProjectPicker
            value={f.qbo_project_no}
            options={proyectosQbo}
            onChange={(v) => set("qbo_project_no", v)}
          />
        </Field>

        {f.status === "enviada" ? (
          <Field label="Seguimiento (fecha)" hint="Cuándo dar el próximo toque al cliente.">
            <input type="date" className={inputCls} value={f.follow_up_date ?? ""} onChange={(e) => set("follow_up_date", e.target.value || null)} />
          </Field>
        ) : null}

        {f.status === "rechazada" ? (
          <Field label="Motivo de rechazo">
            <textarea
              rows={2}
              className={inputCls}
              placeholder="¿Por qué no se cerró?"
              value={f.rejection_reason ?? ""}
              onChange={(e) => set("rejection_reason", e.target.value || null)}
            />
          </Field>
        ) : null}

        {f.status === "aprobada" ? (
          <div className="grid grid-cols-2 gap-3">
            <Field label="Pago">
              <select className={inputCls} value={f.payment_status ?? ""} onChange={(e) => set("payment_status", (e.target.value || null) as "facturado" | null)}>
                <option value="">—</option>
                <option value="facturado">Facturado</option>
              </select>
            </Field>
            <Field label="Factura">
              <select className={inputCls} value={f.invoice_status ?? ""} onChange={(e) => set("invoice_status", (e.target.value || null) as "pendiente" | "cancelada" | null)}>
                <option value="">—</option>
                <option value="pendiente">Pendiente (por cobrar)</option>
                <option value="cancelada">Cancelada (cobrada)</option>
              </select>
            </Field>
          </div>
        ) : null}

        <Field label="Observaciones">
          <textarea rows={2} className={inputCls} value={f.notes ?? ""} onChange={(e) => set("notes", e.target.value || null)} />
        </Field>

        <div className="flex flex-wrap items-center gap-2">
          {f.qbo_job_id ? (
            <span className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-700 ring-1 ring-inset ring-emerald-600/20">
              <CheckCircle2 className="size-4" />
              En QBO{f.qbo_sent_at ? ` · ${fmtDate(f.qbo_sent_at.slice(0, 10))}` : ""}
            </span>
          ) : null}
          {f.converted_project_id ? (
            <Link
              href={`/proyectos/${f.converted_project_id}`}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-700 hover:bg-emerald-100"
            >
              <ArrowUpRight className="size-4" />
              Ver proyecto vinculado
            </Link>
          ) : null}
        </div>

        {error ? <p className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{error}</p> : null}

        <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
          <button
            type="button"
            onClick={save}
            disabled={saving || pubBusy}
            className={cn(
              "inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold disabled:opacity-50",
              // Primario cuando no hay botón de enviar (ya en QBO o rechazada).
              f.qbo_job_id || f.status === "rechazada"
                ? "bg-slate-900 text-white hover:bg-slate-800"
                : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-50",
            )}
          >
            {saving ? <Loader2 className="size-4 animate-spin" /> : null}
            Guardar
          </button>
          <button
            type="button"
            onClick={onClose}
            disabled={saving || pubBusy}
            className="rounded-lg px-3 py-2 text-sm text-slate-500 hover:bg-slate-100 disabled:opacity-50"
          >
            Cancelar
          </button>
          <button
            type="button"
            disabled={saving || pubBusy}
            onClick={async () => {
              if (!confirm(`¿Eliminar la cotización ${quote.quote_number}?`)) return;
              setSaving(true);
              setError(null);
              try {
                const r = await deleteQuote(quote.id);
                // Fallo visible: antes un error se tragaba y el drawer quedaba
                // ahí sin explicación.
                if ("error" in r) setError(r.error);
                else onDeleted(quote.id);
              } catch (e) {
                setError(e instanceof Error ? e.message : "No se pudo eliminar — reintenta");
              } finally {
                setSaving(false);
              }
            }}
            className="ml-auto inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm text-red-600 hover:bg-red-50 disabled:opacity-50"
          >
            <Trash2 className="size-4" />
            Eliminar
          </button>
        </div>
      </div>
    </Drawer>
  );
}

function NewQuoteDrawer({
  defaultYear,
  onClose,
  onCreated,
}: {
  defaultYear: number;
  onClose: () => void;
  onCreated: (row: QuoteRow) => void;
}) {
  const [quoteNumber, setQuoteNumber] = useState("");
  // Arranca con el próximo número de la carpeta de Dropbox; si la persona ya
  // empezó a escribir otro, no se lo pisa.
  useEffect(() => {
    let vivo = true;
    void getProximoNumero().then((r) => {
      if (vivo && "ok" in r) setQuoteNumber((actual) => actual || r.data.siguiente);
    });
    return () => {
      vivo = false;
    };
  }, []);
  const [client, setClient] = useState("");
  const [contactName, setContactName] = useState("");
  const [contactPhone, setContactPhone] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [description, setDescription] = useState("");
  const [amount, setAmount] = useState("");
  const [rubro, setRubro] = useState<Rubro | "">("");
  const [status, setStatus] = useState<QuoteStatus>("enviada");
  const [sentDate, setSentDate] = useState(today());
  const [followUp, setFollowUp] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    if (!quoteNumber.trim()) {
      setError("El número es obligatorio");
      return;
    }
    setSaving(true);
    setError(null);
    // Año desde la FECHA de envío (no el filtro de año activo): filtrando 2025
    // y creando con fecha de hoy, la fila quedaba en el año equivocado.
    const year = sentDate ? Number(sentDate.slice(0, 4)) || defaultYear : defaultYear;
    // Mayúsculas: los imports y el cotizador normalizan a upper — sin esto un
    // número tipeado en minúscula nunca matchea el aviso de duplicados.
    const numero = quoteNumber.trim().toUpperCase();
    try {
      const r = await createQuote({
        quote_number: numero,
        year,
        sent_date: sentDate || null,
        amount_usd: amount === "" ? null : Number(amount),
        status,
        client_name: client || null,
        contact_name: contactName || null,
        contact_phone: contactPhone || null,
        contact_email: contactEmail || null,
        description: description || null,
        rubro: rubro || null,
        follow_up_date: status === "enviada" ? followUp || null : null,
      });
      if ("error" in r) {
        setError(r.error);
        return;
      }
      onCreated({
        id: r.data.id,
        quote_number: numero,
        year,
      sent_date: sentDate || null,
      amount_usd: amount === "" ? null : Number(amount),
      status,
      payment_status: null,
      invoice_status: null,
      client_name: client || null,
      client_id: r.data.client_id,
      client_std_name: r.data.client_std_name,
      location_id: r.data.location_id,
      location_name: r.data.location_name,
      dropbox_shared_url: null,
      dropbox_path: null,
      contact_name: contactName || null,
      contact_phone: contactPhone || null,
      contact_email: contactEmail || null,
      description: description || null,
      notes: null,
      rubro: rubro || null,
      progress: 0,
      follow_up_date: status === "enviada" ? followUp || null : null,
      rejection_reason: null,
      converted_project_id: null,
      qbo_job_id: null,
      qbo_sent_at: null,
      qbo_project_no: null,
      seguimiento_descartado_at: null,
      seguimiento_descartado_motivo: null,
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Se cortó el guardado — reintenta");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Drawer title="Nueva cotización" onClose={onClose}>
      <div className="space-y-3">
        <Field label="Número *">
          <input className={inputCls} placeholder="COT DC 26-108" value={quoteNumber} onChange={(e) => setQuoteNumber(e.target.value)} />
        </Field>
        <Field label="Cliente">
          <input className={inputCls} value={client} onChange={(e) => setClient(e.target.value)} />
        </Field>
        <div className="rounded-xl border border-slate-200 bg-slate-50/50 p-3">
          <span className="mb-2 block text-xs font-semibold uppercase tracking-wider text-slate-500">Contacto (opcional)</span>
          <div className="space-y-2">
            <input className={inputCls} placeholder="Persona de contacto" value={contactName} onChange={(e) => setContactName(e.target.value)} />
            <div className="grid grid-cols-2 gap-2">
              <input className={inputCls} placeholder="WhatsApp" value={contactPhone} onChange={(e) => setContactPhone(e.target.value)} />
              <input type="email" className={inputCls} placeholder="Email" value={contactEmail} onChange={(e) => setContactEmail(e.target.value)} />
            </div>
          </div>
        </div>
        <Field label="Descripción">
          <textarea rows={3} className={inputCls} value={description} onChange={(e) => setDescription(e.target.value)} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Monto (B/.)">
            <input type="number" step="0.01" className={inputCls} value={amount} onChange={(e) => setAmount(e.target.value)} />
          </Field>
          <Field label="Rubro">
            <select className={inputCls} value={rubro} onChange={(e) => setRubro(e.target.value as Rubro | "")}>
              <option value="">—</option>
              {RUBRO_KEYS.map((r) => (
                <option key={r} value={r}>
                  {RUBROS[r].label}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Estado">
            <select className={inputCls} value={status} onChange={(e) => setStatus(e.target.value as QuoteStatus)}>
              {QUOTE_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {QUOTE_STATUS_LABEL[s]}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Fecha de envío">
            <input type="date" className={inputCls} value={sentDate} onChange={(e) => setSentDate(e.target.value)} />
          </Field>
        </div>
        {status === "enviada" ? (
          <Field label="Seguimiento (fecha)">
            <input type="date" className={inputCls} value={followUp} onChange={(e) => setFollowUp(e.target.value)} />
          </Field>
        ) : null}
        {error ? <p className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{error}</p> : null}
        <div className="flex items-center gap-2 border-t border-slate-100 pt-3">
          <button
            type="button"
            onClick={submit}
            disabled={saving}
            className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
          >
            {saving ? <Loader2 className="size-4 animate-spin" /> : null}
            Crear cotización
          </button>
          <button type="button" onClick={onClose} className="rounded-lg px-3 py-2 text-sm text-slate-600 hover:bg-slate-100">
            Cancelar
          </button>
        </div>
      </div>
    </Drawer>
  );
}


// ── Buscador de proyectos de QBO ─────────────────────────────────────────────
// El <datalist> nativo solo matchea por el PREFIJO del valor, así que no dejaba
// ubicar un proyecto por cliente o por descripción. Esto filtra por cualquier
// palabra del número, el nombre o el cliente, y deja escribir libre un número
// que todavía no esté sincronizado.
const normTxt = (t: string) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

function ProjectPicker({
  value,
  options,
  onChange,
  onCommit,
  autoFocus,
  compact,
}: {
  value: string | null;
  options: ProjectOption[];
  onChange: (v: string | null) => void;
  onCommit?: () => void;
  autoFocus?: boolean;
  compact?: boolean;
}) {
  const [abierto, setAbierto] = useState(false);
  const [activo, setActivo] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  // El menú va en position:fixed para que la tabla (que scrollea horizontal) no
  // lo recorte; se ancla al input al abrir.
  const [pos, setPos] = useState<{ left: number; top: number; width: number } | null>(null);

  const texto = value ?? "";
  const filtradas = useMemo(() => {
    const terminos = normTxt(texto).split(/\s+/).filter(Boolean);
    const base =
      terminos.length === 0
        ? options
        : options.filter((o) => {
            const heno = normTxt(`${o.numero} ${o.etiqueta}`);
            return terminos.every((t) => heno.includes(t));
          });
    return base.slice(0, 60);
  }, [options, texto]);

  function abrir() {
    const r = inputRef.current?.getBoundingClientRect();
    if (r) setPos({ left: r.left, top: r.bottom + 4, width: Math.max(r.width, 280) });
    setActivo(0);
    setAbierto(true);
  }
  function cerrar() {
    setAbierto(false);
    setPos(null);
  }
  function elegir(o: ProjectOption) {
    onChange(o.numero);
    cerrar();
    onCommit?.();
  }

  // Un menú fijo se despega si la página scrollea: mejor cerrarlo.
  useEffect(() => {
    if (!abierto) return;
    const h = () => cerrar();
    window.addEventListener("scroll", h, true);
    window.addEventListener("resize", h);
    return () => {
      window.removeEventListener("scroll", h, true);
      window.removeEventListener("resize", h);
    };
  }, [abierto]);

  return (
    <>
      <input
        ref={inputRef}
        autoFocus={autoFocus}
        value={texto}
        placeholder="Busca por número, obra o cliente…"
        onFocus={abrir}
        onChange={(e) => {
          onChange(e.target.value ? e.target.value.toUpperCase() : null);
          if (!abierto) abrir();
          setActivo(0);
        }}
        onBlur={() => {
          cerrar();
          onCommit?.();
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            cerrar();
            return;
          }
          if (!abierto || filtradas.length === 0) return;
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setActivo((i) => Math.min(i + 1, filtradas.length - 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActivo((i) => Math.max(i - 1, 0));
          } else if (e.key === "Enter") {
            e.preventDefault();
            elegir(filtradas[activo]);
          }
        }}
        className={cn(
          compact
            ? "w-40 rounded-md border border-slate-300 px-1.5 py-1 text-xs uppercase outline-none focus:border-slate-900"
            : inputCls,
        )}
      />
      {abierto && pos && filtradas.length > 0 ? (
        <div
          style={{ left: pos.left, top: pos.top, width: pos.width }}
          className="fixed z-50 max-h-72 overflow-y-auto rounded-lg border border-slate-200 bg-white py-1 shadow-xl"
        >
          {filtradas.map((o, i) => (
            <button
              key={o.numero}
              type="button"
              // mousedown antes que blur: sin esto el menú se cierra antes del clic.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => elegir(o)}
              onMouseEnter={() => setActivo(i)}
              className={cn(
                "block w-full px-2.5 py-1.5 text-left text-xs",
                i === activo ? "bg-slate-100" : "hover:bg-slate-50",
              )}
            >
              <span className="font-mono font-semibold text-slate-800">{o.numero}</span>
              {o.etiqueta ? <span className="ml-1.5 text-slate-500">{o.etiqueta}</span> : null}
            </button>
          ))}
        </div>
      ) : null}
    </>
  );
}

// Número corto editable in situ (proyecto en la cotización). Vacío = sin
// asignar. Guarda al salir del campo o con Enter.
function ProjectNoCell({ value, onSave }: { value: string | null; onSave: (v: string | null) => Promise<string | null> }) {
  const opciones = useProjectOptions();
  const [editando, setEditando] = useState(false);
  const [txt, setTxt] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function guardar() {
    const limpio = txt.trim() ? txt.trim().toUpperCase() : null;
    setEditando(false);
    if (limpio === (value ?? null)) return;
    setBusy(true);
    setErr(await onSave(limpio));
    setBusy(false);
  }

  if (editando) {
    return <ProjectPicker autoFocus compact value={txt || null} options={opciones} onChange={(v) => setTxt(v ?? "")} onCommit={() => void guardar()} />;
  }
  return (
    <button
      type="button"
      onClick={() => {
        setTxt(value ?? "");
        setEditando(true);
      }}
      disabled={busy}
      title={err ?? (value ? "Clic para editar" : "Clic para asignar el número del proyecto")}
      className={cn(
        "rounded-md px-1.5 py-1 font-mono text-xs hover:bg-slate-100",
        err ? "text-red-600" : value ? "font-semibold text-slate-700" : "text-slate-300",
      )}
    >
      {busy ? "…" : (value ?? "—")}
    </button>
  );
}

// Descartar una enviada vieja del seguimiento, dejando el motivo registrado.
function DescartarSeguimientoDialog({
  quote,
  onClose,
  onDone,
}: {
  quote: QuoteRow;
  onClose: () => void;
  onDone: (at: string, motivo: string | null) => void;
}) {
  const [motivo, setMotivo] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function confirmar() {
    if (busy) return;
    setBusy(true);
    setErr(null);
    try {
      const r = await dismissSeguimiento(quote.id, motivo);
      if ("error" in r) {
        setErr(r.error);
        return;
      }
      onDone(r.data.at, motivo.trim() || null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "No se pudo descartar — reintenta");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title="Descartar del seguimiento" onClose={onClose}>
      <p className="mb-3 text-sm text-slate-600">
        <strong>{quote.quote_number}</strong> · {quote.client_std_name ?? quote.client_name ?? "—"} deja de aparecer en los
        action points. La cotización sigue como enviada.
      </p>
      <Field label="Motivo (queda registrado)">
        <input
          className={inputCls}
          placeholder="Ej: cliente pospuso a 2027, presupuesto congelado…"
          value={motivo}
          onChange={(e) => setMotivo(e.target.value)}
          autoFocus
        />
      </Field>
      {err ? <p className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{err}</p> : null}
      <div className="mt-3 flex items-center gap-2">
        <button
          type="button"
          onClick={confirmar}
          disabled={busy}
          className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
        >
          {busy ? <Loader2 className="size-4 animate-spin" /> : <X className="size-4" />}
          Descartar
        </button>
        <button type="button" onClick={onClose} disabled={busy} className="rounded-lg px-3 py-2 text-sm text-slate-600 hover:bg-slate-100 disabled:opacity-50">
          Cancelar
        </button>
      </div>
    </Modal>
  );
}

// ════════════════════════════════════ LICITACIONES ════════════════════════════

export function LicitacionesTab({
  tenders,
  setTenders,
  clients,
  vigilancia,
}: {
  tenders: TenderRow[];
  setTenders: React.Dispatch<React.SetStateAction<TenderRow[]>>;
  clients: ClientOpt[];
  // Se recibe ya construido desde /licitaciones: este archivo no debe saber
  // nada de la vigilancia, solo dónde va.
  vigilancia?: React.ReactNode;
}) {
  const [vista, setVista] = useState<"mias" | "gobierno">("mias");
  const [estatus, setEstatus] = useState<TenderStatus | "all">("all");
  const [modalidad, setModalidad] = useState<Modalidad | "all">("all");
  const [q, setQ] = useState("");
  const [from, setFrom] = useState(""); // rango por fecha de participación
  const [to, setTo] = useState("");
  const [sort, setSort] = useState<SortState<TSortKey>>({ key: "amount_ref_usd", dir: "desc" });
  const [editing, setEditing] = useState<TenderRow | null>(null);
  const [creating, setCreating] = useState(false);
  const [verArchivadas, setVerArchivadas] = useState(false);
  // El cambio de estatus era mudo cuando fallaba: la fila volvía a su valor
  // anterior sin decir por qué. Y con el aviso de orden de proceder hay un
  // segundo caso que contar — se guardó, pero el correo no salió.
  const [rowMsg, setRowMsg] = useState<string | null>(null);

  const archivadasCount = useMemo(() => tenders.filter((t) => t.archived_at).length, [tenders]);
  const activasCount = tenders.length - archivadasCount;

  // Cambio rápido de estatus desde la fila (optimista + revierte si falla).
  async function changeTenderStatus(t: TenderRow, next: TenderStatus) {
    setTenders((prev) => prev.map((x) => (x.id === t.id ? { ...x, status: next } : x)));
    const revertir = () => setTenders((prev) => prev.map((x) => (x.id === t.id ? { ...x, status: t.status } : x)));
    setRowMsg(null);
    try {
      const r = await setTenderStatus(t.id, next);
      if ("error" in r) {
        revertir();
        setRowMsg(r.error);
      } else if (r.warning) {
        setRowMsg(r.warning);
      }
    } catch (e) {
      revertir();
      setRowMsg(e instanceof Error ? e.message : "No se pudo cambiar el estatus — reintenta");
    }
  }

  // Archivar / desarchivar desde la fila (optimista + revierte si falla).
  async function toggleArchivar(t: TenderRow) {
    const nuevo = t.archived_at ? null : new Date().toISOString();
    setTenders((prev) => prev.map((x) => (x.id === t.id ? { ...x, archived_at: nuevo } : x)));
    try {
      const r = await setTenderArchived(t.id, !t.archived_at);
      if ("error" in r) setTenders((prev) => prev.map((x) => (x.id === t.id ? { ...x, archived_at: t.archived_at } : x)));
    } catch {
      setTenders((prev) => prev.map((x) => (x.id === t.id ? { ...x, archived_at: t.archived_at } : x)));
    }
  }

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const arr = tenders.filter((x) => {
      if (!verArchivadas && x.archived_at) return false; // archivadas ocultas por defecto
      if (estatus !== "all" && x.status !== estatus) return false;
      if (modalidad !== "all" && x.modalidad !== modalidad) return false;
      // Rango por fecha de participación (delivery_date). Recortar a YYYY-MM-DD:
      // la fecha puede traer hora y "…T15:30" > "…" rompería el límite superior.
      const d = x.delivery_date ? x.delivery_date.slice(0, 10) : null;
      if (from && (!d || d < from)) return false;
      if (to && (!d || d > to)) return false;
      if (needle) {
        const hay = `${x.acto_number ?? ""} ${x.entity ?? ""} ${x.client_std_name ?? ""} ${x.objeto ?? ""}`.toLowerCase();
        if (!hay.includes(needle)) return false;
      }
      return true;
    });
    // "Tipo" ordena por el código que se muestra (CL, CM, LP), no por el enum:
    // ordenar por `modalidad` mandaba todas las CL al grupo "otro" y la columna
    // quedaba visiblemente desordenada.
    const val = (r: TenderRow) => (sort.key === "modalidad" ? codigoModalidad(r) : r[sort.key]);
    arr.sort((a, b) => compareVals(val(a), val(b), sort.dir));
    return arr;
  }, [tenders, estatus, modalidad, q, from, to, sort, verArchivadas]);

  const kpis = useMemo(() => {
    let vivas = 0;
    let ganadas = 0;
    let montoGanadas = 0;
    let montoRef = 0;
    for (const x of filtered) {
      montoRef += x.amount_ref_usd ?? 0;
      if (x.status === "ganada") {
        ganadas += 1;
        montoGanadas += x.amount_ref_usd ?? 0;
      } else if (
        x.status === "por_participar" ||
        x.status === "presentada" ||
        x.status === "en_revision" ||
        x.status === "por_partir"
      )
        vivas += 1;
    }
    return { vivas, ganadas, montoGanadas, montoRef };
  }, [filtered]);

  // Analítica del pipeline por etapa (sobre lo FILTRADO — respeta modalidad/búsqueda).
  // Participadas agrupa presentada + el legacy por_partir.
  const analitica = useMemo(() => {
    const grupos: { key: string; label: string; color: string; estados: TenderStatus[] }[] = [
      { key: "por_participar", label: "Por participar", color: TENDER_STATUS_COLOR.por_participar, estados: ["por_participar"] },
      { key: "participadas", label: "Participadas", color: TENDER_STATUS_COLOR.presentada, estados: ["presentada", "por_partir"] },
      { key: "en_revision", label: "En revisión", color: TENDER_STATUS_COLOR.en_revision, estados: ["en_revision"] },
      { key: "ganada", label: "Ganadas", color: TENDER_STATUS_COLOR.ganada, estados: ["ganada"] },
      { key: "orden_proceder", label: "Orden de proceder", color: TENDER_STATUS_COLOR.orden_proceder, estados: ["orden_proceder"] },
      { key: "por_cobrar", label: "Por cobrar", color: TENDER_STATUS_COLOR.por_cobrar, estados: ["por_cobrar"] },
      { key: "cobrado", label: "Cobrado", color: TENDER_STATUS_COLOR.cobrado, estados: ["cobrado"] },
      { key: "no_ganada", label: "Perdidas", color: TENDER_STATUS_COLOR.no_ganada, estados: ["no_ganada"] },
    ];
    return grupos.map((g) => {
      const rows = filtered.filter((t) => g.estados.includes(t.status));
      const monto = rows.reduce((s, t) => s + (t.amount_ref_usd ?? 0), 0);
      const porMod = new Map<Modalidad, number>();
      for (const t of rows) if (t.modalidad) porMod.set(t.modalidad, (porMod.get(t.modalidad) ?? 0) + 1);
      const tipos = Array.from(porMod.entries())
        .sort((a, b) => b[1] - a[1])
        .map(([m, n]) => `${n} ${MODALIDAD_SHORT[m]}`);
      return { ...g, count: rows.length, monto, tipos };
    });
  }, [filtered]);

  // Conteo para el badge del tab gobierno (lee de la base; el board lo refresca).
  const [govBadge, setGovBadge] = useState<number | null>(null);
  useEffect(() => {
    void listGovTenders().then((r) => {
      if ("error" in r) return;
      const now = Date.now();
      setGovBadge(r.data.rows.filter((x) => x.relevante === true && (!x.fecha_cierre || +new Date(x.fecha_cierre) >= now)).length);
    });
  }, []);

  const tabs = [
    { k: "mias" as const, label: "Mis licitaciones", icon: Gavel, badge: activasCount },
    { k: "gobierno" as const, label: "Potenciales del gobierno", icon: Landmark, badge: govBadge },
  ];
  const toggle = (
    <div className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white p-1 text-sm font-semibold shadow-sm">
      {tabs.map(({ k, label, icon: Icon, badge }) => (
        <button
          key={k}
          type="button"
          onClick={() => setVista(k)}
          className={cn(
            "inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 transition-colors",
            vista === k ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100",
          )}
        >
          <Icon className="size-4" />
          {label}
          {badge !== null ? (
            <span
              className={cn(
                "rounded-full px-1.5 py-0.5 text-[10px] font-bold tabular-nums",
                vista === k ? "bg-white/20 text-white" : k === "gobierno" && badge > 0 ? "bg-emerald-100 text-emerald-700" : "bg-slate-100 text-slate-500",
              )}
            >
              {badge}
            </span>
          ) : null}
        </button>
      ))}
    </div>
  );

  if (vista === "gobierno") {
    return (
      <>
        <div className="mb-4">{toggle}</div>
        <GovTendersBoard
          onStats={setGovBadge}
          onParticipated={async () => {
            setVista("mias"); // migró: mostrar a dónde fue
            const r = await listMyTenders();
            if (!("error" in r)) setTenders(r.data);
          }}
        />
      </>
    );
  }

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        {toggle}
        <button
          type="button"
          onClick={() => setCreating(true)}
          className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-slate-800"
          title="Agregar una licitación a mano (ya participaste, no vino de PanamaCompra)"
        >
          <Plus className="size-4" /> Agregar licitación
        </button>
      </div>
      <section className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="Vivas" value={String(kpis.vivas)} sub="presentadas / en revisión" icon={Clock} accent="#2563EB" />
        <Kpi label="Ganadas" value={String(kpis.ganadas)} sub={formatMoneyExact(kpis.montoGanadas)} icon={CheckCircle2} accent="#10B981" />
        <Kpi label="Registradas" value={String(filtered.length)} sub={`${formatMoneyExact(kpis.montoRef)} ref.`} icon={Gavel} accent="#6366F1" />
        <Kpi label="Monto referencial" value={formatMoneyExact(kpis.montoRef)} sub="suma filtrada" icon={DollarSign} accent="#F59E0B" />
      </section>

      {/* Analítica del pipeline por etapa (respeta los filtros de modalidad/búsqueda). */}
      <section className="mb-6">
        <p className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-400">Analítica por etapa</p>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4 2xl:grid-cols-8">
          {analitica.map((g) => (
            <div key={g.key} className="rounded-2xl border border-slate-100 bg-white p-3 shadow-sm">
              <div className="flex items-center gap-1.5">
                <span className="size-2 rounded-full" style={{ backgroundColor: g.color }} />
                <p className="truncate text-[11px] font-semibold text-slate-500">{g.label}</p>
              </div>
              <p className="mt-1 text-2xl font-bold tabular-nums text-slate-900">{g.count}</p>
              <p className="text-[11px] font-semibold tabular-nums" style={{ color: g.color }}>
                {formatMoneyExact(g.monto)}
              </p>
              {g.tipos.length > 0 ? (
                <p className="mt-1 truncate text-[10px] text-slate-400" title={g.tipos.join(" · ")}>
                  {g.tipos.join(" · ")}
                </p>
              ) : (
                <p className="mt-1 text-[10px] text-slate-300">—</p>
              )}
            </div>
          ))}
        </div>
      </section>

      {vigilancia}

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Dropdown
          label="Estatus"
          value={estatus}
          onChange={(v) => setEstatus(v as TenderStatus | "all")}
          options={[{ v: "all", label: "Todos" }, ...TENDER_STATUSES.map((s) => ({ v: s, label: TENDER_STATUS_LABEL[s] }))]}
        />
        <Dropdown
          label="Modalidad"
          value={modalidad}
          onChange={(v) => setModalidad(v as Modalidad | "all")}
          options={[{ v: "all", label: "Todas" }, ...MODALIDADES.map((m) => ({ v: m, label: MODALIDAD_LABEL[m] }))]}
        />
        <div className="relative min-w-[180px] flex-1">
          <Search className="absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Buscar acto, entidad, objeto…"
            className="w-full rounded-lg border border-slate-200 py-2 pl-8 pr-3 text-sm focus:border-slate-400 focus:outline-none"
          />
        </div>
        {archivadasCount > 0 || verArchivadas ? (
          <button
            type="button"
            onClick={() => setVerArchivadas((v) => !v)}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-sm font-semibold transition-colors",
              verArchivadas ? "border-slate-900 bg-slate-900 text-white" : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50",
            )}
            title="Mostrar u ocultar las licitaciones archivadas"
          >
            <Archive className="size-4" /> Archivadas{archivadasCount > 0 ? ` (${archivadasCount})` : ""}
          </button>
        ) : null}
      </div>

      {/* Rango de fechas (por fecha de participación) */}
      <div className="mb-3 flex flex-wrap items-center gap-2 text-xs text-slate-500">
        <span className="font-semibold uppercase tracking-wider">Participación</span>
        <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="rounded-lg border border-slate-200 px-2 py-1.5 text-sm focus:border-slate-400 focus:outline-none" />
        <span>→</span>
        <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="rounded-lg border border-slate-200 px-2 py-1.5 text-sm focus:border-slate-400 focus:outline-none" />
        {from || to ? (
          <button type="button" onClick={() => { setFrom(""); setTo(""); }} className="inline-flex items-center gap-1 rounded-md px-2 py-1 font-semibold text-slate-500 hover:bg-slate-100">
            <X className="size-3" /> Limpiar
          </button>
        ) : null}
      </div>

      <p className="mb-2 text-xs text-muted-foreground">
        {filtered.length} de {verArchivadas ? tenders.length : activasCount} licitaciones
        {archivadasCount > 0 && !verArchivadas ? <span className="text-slate-400"> · {archivadasCount} archivada{archivadasCount === 1 ? "" : "s"} oculta{archivadasCount === 1 ? "" : "s"}</span> : null}
      </p>

      {rowMsg ? (
        <div className="mb-2 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
          <span className="flex-1">{rowMsg}</span>
          <button type="button" onClick={() => setRowMsg(null)} className="cursor-pointer font-semibold text-amber-700 hover:text-amber-900">
            Cerrar
          </button>
        </div>
      ) : null}

      <div className="overflow-hidden rounded-2xl border border-slate-100 bg-white shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-100 text-left text-xs uppercase tracking-wider text-slate-500">
                <SortTh label="Licitación" k="objeto" sort={sort} onSort={(k) => setSort((s) => toggleSort(s, k))} />
                <SortTh label="Acto" k="acto_number" sort={sort} onSort={(k) => setSort((s) => toggleSort(s, k))} />
                <SortTh label="Tipo" k="modalidad" sort={sort} onSort={(k) => setSort((s) => toggleSort(s, k))} />
                <SortTh label="Participación" k="delivery_date" sort={sort} onSort={(k) => setSort((s) => toggleSort(s, k, "desc"))} />
                <SortTh label="Ref. ($)" k="amount_ref_usd" sort={sort} onSort={(k) => setSort((s) => toggleSort(s, k, "desc"))} align="right" className="text-right" />
                <SortTh label="Estatus" k="status" sort={sort} onSort={(k) => setSort((s) => toggleSort(s, k))} />
                <th className="px-3 py-2.5 font-semibold">Proyecto</th>
                <th className="hidden px-3 py-2.5 font-semibold sm:table-cell">Rubro</th>
                <th className="px-3 py-2.5"></th>
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-3 py-12 text-center text-sm text-muted-foreground">
                    Sin licitaciones con estos filtros.
                  </td>
                </tr>
              ) : (
                filtered.map((x) => (
                  <tr
                    key={x.id}
                    onClick={() => setEditing(x)}
                    className={cn(
                      "cursor-pointer border-b border-slate-50 last:border-0 hover:bg-slate-50/60",
                      x.archived_at && "bg-slate-50/40 opacity-60",
                    )}
                  >
                    <td className="max-w-[320px] px-3 py-2.5">
                      {/* El título manda: "Suministro de aires acondicionados" dice
                          qué es la licitación; la entidad se repite entre decenas de
                          filas. Cuando no hay título, la entidad sube a primera línea
                          para no dejar la celda en un guion. */}
                      <div className="flex items-center gap-1.5">
                        <span className="truncate font-medium text-slate-900" title={x.objeto ?? x.entity ?? undefined}>
                          {x.objeto?.trim() || x.client_std_name || x.entity || "—"}
                        </span>
                        {x.archived_at ? (
                          <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-500">
                            <Archive className="size-2.5" /> Archivada
                          </span>
                        ) : null}
                      </div>
                      <div className="mt-0.5 flex items-center gap-1.5">
                        {x.objeto?.trim() && (x.client_std_name || x.entity) ? (
                          <span className="truncate text-[11px] text-slate-500">{x.client_std_name ?? x.entity}</span>
                        ) : null}
                        {!x.client_id && x.entity ? (
                          <span className="shrink-0 text-[10px] font-medium text-amber-600">sin estandarizar</span>
                        ) : null}
                      </div>
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 font-mono text-xs text-slate-500" title={x.acto_number ?? undefined}>{x.acto_number ?? "—"}</td>
                    <td className="whitespace-nowrap px-3 py-2.5">
                      {codigoModalidad(x) ? (
                        <span
                          className="inline-flex items-center rounded px-1.5 py-0.5 font-mono text-[11px] font-semibold text-slate-600 ring-1 ring-inset ring-slate-200"
                          title={tituloModalidad(x)}
                        >
                          {codigoModalidad(x)}
                        </span>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-slate-600">{x.delivery_date ? fmtDate(x.delivery_date.slice(0, 10)) : "—"}</td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums text-slate-700">
                      {x.amount_ref_usd === null ? "—" : formatMoneyExact(x.amount_ref_usd)}
                    </td>
                    <td className="px-3 py-2.5" onClick={(e) => e.stopPropagation()}>
                      <div className="flex items-center gap-1.5">
                        <select
                          value={x.status}
                          onChange={(e) => changeTenderStatus(x, e.target.value as TenderStatus)}
                          aria-label="Cambiar estatus"
                          className="cursor-pointer rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-slate-900/10"
                          style={{ color: TENDER_STATUS_COLOR[x.status] }}
                        >
                          {(TENDER_STATUS_PICKER.includes(x.status) ? TENDER_STATUS_PICKER : [x.status, ...TENDER_STATUS_PICKER]).map((s) => (
                            <option key={s} value={s} className="text-slate-900">
                              {TENDER_STATUS_LABEL[s]}
                            </option>
                          ))}
                        </select>
                        {x.qbo_job_id ? (
                          <span
                            className="inline-flex items-center gap-1 rounded-md bg-emerald-50 px-1.5 py-1 text-[10px] font-semibold text-emerald-700 ring-1 ring-inset ring-emerald-600/20"
                            title="Proyecto creado en QBO"
                          >
                            <CheckCircle2 className="size-3" /> QBO
                          </span>
                        ) : null}
                      </div>
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5" onClick={(e) => e.stopPropagation()}>
                      <ProjectNoCell
                        value={x.qbo_project_no}
                        onSave={async (v) => {
                          const r = await setTenderProjectNo(x.id, v);
                          if ("error" in r) return r.error;
                          setTenders((prev) => prev.map((t) => (t.id === x.id ? { ...t, qbo_project_no: v } : t)));
                          return null;
                        }}
                      />
                    </td>
                    <td className="hidden px-3 py-2.5 sm:table-cell">{x.rubro ? <RubroChip rubro={x.rubro} /> : "—"}</td>
                    <td className="px-3 py-2.5 text-right" onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        onClick={() => toggleArchivar(x)}
                        className="inline-flex size-7 items-center justify-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                        title={x.archived_at ? "Desarchivar (volver a la lista)" : "Archivar (esconder de la lista)"}
                      >
                        {x.archived_at ? <ArchiveRestore className="size-4" /> : <Archive className="size-4" />}
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {editing ? (
        <TenderDrawer
          tender={editing}
          clients={clients}
          onClose={() => setEditing(null)}
          onSaved={(u, warning) => {
            setTenders((prev) => prev.map((x) => (x.id === u.id ? u : x)));
            setEditing(null);
            setRowMsg(warning);
          }}
          onAutoUpdated={(id, patch) => setTenders((prev) => prev.map((x) => (x.id === id ? { ...x, ...patch } : x)))}
        />
      ) : null}

      {creating ? (
        <NewTenderDrawer
          clients={clients}
          onClose={() => setCreating(false)}
          onCreated={(t) => {
            setTenders((prev) => [t, ...prev]);
            setCreating(false);
          }}
        />
      ) : null}

    </>
  );
}

// Opciones de estado del checklist (editables por el usuario).
const SOMETER_ESTADO_OPTS: { v: SubmissionDocEstado; label: string; cls: string }[] = [
  { v: "copiado", label: "✓ Copiado / conseguido", cls: "text-emerald-700" },
  { v: "por_renovar", label: "⚠ Verificar / renovar", cls: "text-amber-700" },
  { v: "por_hacer", label: "✍ Hacer a la medida", cls: "text-indigo-700" },
  { v: "falta", label: "✗ Falta", cls: "text-rose-700" },
  { v: "pendiente", label: "· Pendiente", cls: "text-slate-500" },
];
const SOMETER_ESTADO_CLS: Record<SubmissionDocEstado, string> = {
  copiado: "text-emerald-700",
  por_renovar: "text-amber-700",
  por_hacer: "text-indigo-700",
  falta: "text-rose-700",
  pendiente: "text-slate-500",
};

// Panel de análisis IA + checklist interactivo para una licitación propia que
// vino de PanamaCompra (busca su gov_tender ligado). El equipo sube los PDFs a
// la carpeta de Dropbox y desde acá corre el análisis y arma el checklist,
// cambiando el estado de cada rubro a mano.
// Estados en los que la licitación todavía se está PREPARANDO/presentando: solo
// ahí tienen sentido el análisis IA del pliego y el checklist de documentos.
// Después de participada (en revisión, ganada, orden de proceder, no ganada)
// esos bloques se esconden — ya no hay nada que preparar.
const STATUS_EN_PREPARACION: TenderStatus[] = ["por_participar", "por_partir", "presentada"];

// Cambios que el server puede aplicar al tender sin pasar por Guardar (Check
// status, Buscar información): se propagan al form del drawer y a la tabla.
type TenderAutoPatch = Partial<Pick<TenderRow, "status" | "amount_ref_usd" | "delivery_date" | "folder_url" | "objeto" | "entity" | "modalidad">>;

// Para licitaciones SIN vínculo al gobierno (actos viejos que el escaneo nunca
// capturó): busca el proceso POR NÚMERO en PanamaCompra — la fuente real de la
// FECHA del acto — y la carpeta "Acto #<número>" en Dropbox; rellena lo que falte.
function BuscarInfoCard({
  tenderId,
  onAuto,
  onVinculada,
}: {
  tenderId: string;
  onAuto?: (patch: TenderAutoPatch) => void;
  onVinculada: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<BuscarInfoResultado | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function buscar() {
    setBusy(true);
    setError(null);
    try {
      const r = await buscarInfoTender(tenderId);
      if ("error" in r) {
        setError(r.error);
        return;
      }
      setRes(r.data);
      const a = r.data.aplicado;
      const patch: TenderAutoPatch = {};
      if (typeof a.delivery_date === "string") patch.delivery_date = a.delivery_date;
      if (typeof a.amount_ref_usd === "number") patch.amount_ref_usd = a.amount_ref_usd;
      if (typeof a.folder_url === "string") patch.folder_url = a.folder_url;
      if (typeof a.objeto === "string") patch.objeto = a.objeto;
      if (typeof a.entity === "string") patch.entity = a.entity;
      if (typeof a.modalidad === "string") patch.modalidad = a.modalidad as Modalidad;
      if (a.status === "ganada" || a.status === "no_ganada") patch.status = a.status;
      if (Object.keys(patch).length > 0) onAuto?.(patch);
      if (r.data.pc === "vinculada") onVinculada();
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo buscar");
    } finally {
      setBusy(false);
    }
  }

  const PC_TXT: Record<BuscarInfoResultado["pc"], string> = {
    vinculada: "✓ Vinculada a PanamaCompra — fecha e información del acto cargadas.",
    ya_vinculada: "Ya estaba vinculada a PanamaCompra.",
    ocupada: "Ese número de acto ya está vinculado a otra licitación.",
    no_encontrada: "PanamaCompra no devolvió el acto por número (quedó el detalle en los logs para afinarlo).",
    sin_config: "Faltan credenciales de PanamaCompra en Vercel.",
  };

  return (
    <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/60 p-3.5">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="text-xs font-bold uppercase tracking-wide text-slate-500">Sin vínculo con PanamaCompra</p>
          <p className="mt-0.5 text-[11px] text-slate-400">Busca el acto por número (fecha, monto) y su carpeta en Dropbox.</p>
        </div>
        <button
          type="button"
          onClick={buscar}
          disabled={busy}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-slate-800 disabled:opacity-50"
        >
          {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Search className="size-3.5" />}
          {busy ? "Buscando…" : "Buscar información"}
        </button>
      </div>
      {error ? <p className="mt-2 rounded-lg bg-red-50 px-2.5 py-1.5 text-[11px] text-red-700 ring-1 ring-inset ring-red-600/20">{error}</p> : null}
      {res ? (
        <div className="mt-2 space-y-1 text-[11px] text-slate-600">
          <p>{PC_TXT[res.pc]}</p>
          {typeof res.aplicado.delivery_date === "string" ? (
            <p>
              ✓ Fecha de participación: {res.aplicado.delivery_date}
              {res.pc !== "vinculada" && res.pc !== "ya_vinculada" ? (
                <span className="text-slate-400"> (aprox., del archivo más antiguo en Dropbox)</span>
              ) : null}
            </p>
          ) : null}
          {res.auto?.estatus === "ganada" ? (
            <p className="font-semibold text-emerald-700">✓ Adjudicada a DICEC — marcada Ganada.</p>
          ) : res.auto?.estatus === "no_ganada" ? (
            <p className="font-semibold text-rose-700">Adjudicada a otro oferente — marcada No ganada.</p>
          ) : null}
          {typeof res.aplicado.amount_ref_usd === "number" ? <p>✓ Precio real de la oferta cargado.</p> : null}
          <p>{res.carpeta ? "✓ Carpeta de Dropbox enlazada." : "No encontré la carpeta del acto en Dropbox."}</p>
        </div>
      ) : null}
    </div>
  );
}

function GovLicitacionPanel({
  tenderId,
  actoNumber,
  status,
  onAuto,
}: {
  tenderId: string;
  actoNumber: string | null;
  status: TenderStatus;
  onAuto?: (patch: TenderAutoPatch) => void;
}) {
  const [gov, setGov] = useState<GovForTender | null | "loading">("loading");
  const [nonce, setNonce] = useState(0);
  const [analyzeBusy, setAnalyzeBusy] = useState(false);
  const [someterBusy, setSometerBusy] = useState(false);
  const [prog, setProg] = useState<{ done: number; total: number; current: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [pliegosBusy, setPliegosBusy] = useState(false);
  const [pliegosMsg, setPliegosMsg] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    void getGovTenderForTender(tenderId).then((r) => {
      if (!alive) return;
      if ("error" in r) {
        setErr(r.error);
        setGov(null);
      } else setGov(r.data);
    });
    return () => {
      alive = false;
    };
  }, [tenderId, nonce]);

  if (gov === "loading") return <div className="h-16 animate-pulse rounded-xl bg-slate-100" />;
  if (!gov)
    // Tender sin proceso del gobierno vinculado: ofrecer la búsqueda por número.
    return actoNumber ? (
      <BuscarInfoCard
        tenderId={tenderId}
        onAuto={onAuto}
        onVinculada={() => {
          setGov("loading");
          setNonce((n) => n + 1);
        }}
      />
    ) : null;

  const g = gov; // narrow

  async function bajarPliegos() {
    setPliegosBusy(true);
    setErr(null);
    setPliegosMsg(null);
    try {
      const r = await bajarPliegosCanal(g.govId);
      if ("error" in r) setErr(r.error);
      else {
        const s = r.data.subidos;
        const anexos = s.filter((n) => n.startsWith("Anexo ")).length;
        const lineas = s.filter((n) => n.startsWith("Informacion adicional por linea/")).length;
        const partes = [
          `${s.length - anexos - lineas} del pliego`,
          anexos ? `${anexos} anexo${anexos === 1 ? "" : "s"}` : null,
          lineas ? `la información adicional de ${lineas} línea${lineas === 1 ? "" : "s"} (subcarpeta "Informacion adicional por linea")` : null,
        ].filter(Boolean);
        const sinTiempo = r.data.omitidos.filter((o) => o.endsWith("(no alcanzó el tiempo)")).length;
        const noPublica = r.data.omitidos.filter((o) => !o.endsWith("(no alcanzó el tiempo)")).map((o) => o.split("/").pop());
        setPliegosMsg(
          `${s.length} archivos en la carpeta: ${partes.join(", ")}.` +
            (noPublica.length ? ` El Canal no publica: ${noPublica.join(", ")}.` : "") +
            (sinTiempo ? ` Faltaron ${sinTiempo} por tiempo: vuelve a tocar el botón.` : ""),
        );
        if (r.data.folderUrl && !g.dropboxFolderUrl) setGov({ ...g, dropboxFolderUrl: r.data.folderUrl });
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Se cortó la descarga — reintenta");
    } finally {
      setPliegosBusy(false);
    }
  }

  async function analizar() {
    setAnalyzeBusy(true);
    setErr(null);
    try {
      const r = await analyzeGovTenderDocs(g.govId);
      if ("error" in r) setErr(r.error);
      else setGov({ ...g, docAnalisis: r.data.analisis });
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Se cortó el análisis — reintenta");
    } finally {
      setAnalyzeBusy(false);
    }
  }

  async function preparar() {
    setSometerBusy(true);
    setErr(null);
    setProg({ done: 0, total: 0, current: "" });
    try {
      const a = await analyzeSubmissionDocs(g.govId);
      if ("error" in a) {
        setErr(a.error);
        return;
      }
      const at0 = new Date().toISOString();
      let working: SubmissionDoc[] = a.data.documentos.map((d) => ({ ...d }));
      const put = (docs: SubmissionDoc[]) =>
        setGov((prev) =>
          prev && prev !== "loading" ? { ...prev, docsSometer: { resumen: a.data.resumen, someterPath: a.data.someterPath, documentos: docs, at: at0 } } : prev,
        );
      put(working);
      for (let i = 0; i < working.length; i++) {
        setProg({ done: i, total: working.length, current: working[i].nombre });
        if (working[i].reutilizable) {
          const res = await resolveSubmissionDoc(g.govId, working[i]);
          if (!("error" in res)) working = working.map((w, j) => (j === i ? res.data : w));
        } else {
          working = working.map((w, j) => (j === i ? { ...w, estado: "por_hacer" as const } : w));
        }
        put(working);
      }
      const saved = await saveSubmissionPlan(g.govId, a.data.resumen, working);
      if (!("error" in saved)) put(saved.data.plan.documentos);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Se cortó la preparación — reintenta");
    } finally {
      setSometerBusy(false);
      setProg(null);
    }
  }

  async function cambiarEstado(index: number, estado: SubmissionDocEstado) {
    if (!g.docsSometer) return;
    const prevPlan = g.docsSometer;
    const nuevo = { ...prevPlan, documentos: prevPlan.documentos.map((d, i) => (i === index ? { ...d, estado } : d)) };
    setGov({ ...g, docsSometer: nuevo });
    try {
      const r = await setSubmissionDocEstado(g.govId, index, estado);
      if ("error" in r) {
        setGov((prev) => (prev && prev !== "loading" ? { ...prev, docsSometer: prevPlan } : prev));
        setErr(r.error);
      }
    } catch {
      setGov((prev) => (prev && prev !== "loading" ? { ...prev, docsSometer: prevPlan } : prev));
    }
  }

  const plan = g.docsSometer;
  const a = g.docAnalisis;
  const pct = prog && prog.total > 0 ? Math.round((prog.done / prog.total) * 100) : 0;
  const enPreparacion = STATUS_EN_PREPARACION.includes(status);
  // Las del Canal de Panamá no vienen de PanamaCompra: los pliegos no se bajan
  // solos al participar y las propuestas se publican en el sitio del Canal.
  const canal = g.fuente === "canal";
  const errTexto =
    canal && err && /no tiene documentos|sube los documentos|baja primero/i.test(err)
      ? "La carpeta todavía no tiene los pliegos del Canal: toca «Bajar pliegos a la carpeta» y vuelve a intentar."
      : err;

  return (
    <div className="space-y-3 rounded-xl border border-indigo-100 bg-indigo-50/30 p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-bold uppercase tracking-wide text-indigo-700">
          {enPreparacion ? "Análisis y checklist del pliego" : canal ? "Licitación del Canal de Panamá" : "Licitación en PanamaCompra"}
        </p>
        {g.dropboxFolderUrl ? (
          <a href={g.dropboxFolderUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-600 hover:underline">
            <ExternalLink className="size-3" /> Carpeta Dropbox
          </a>
        ) : enPreparacion ? (
          <span className="text-[11px] text-amber-600">Crea la carpeta desde el board del gobierno.</span>
        ) : null}
      </div>
      {errTexto ? <p className="rounded-lg bg-red-50 px-2.5 py-1.5 text-[11px] text-red-700">{errTexto}</p> : null}

      {enPreparacion ? (
        <>
      {canal ? (
        <div className="rounded-lg bg-white p-2.5 ring-1 ring-inset ring-sky-100">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500">Pliegos del Canal</span>
            <div className="flex items-center gap-1.5">
              {g.url ? (
                <a
                  href={g.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold text-sky-700 hover:bg-sky-50"
                >
                  <ExternalLink className="size-3" /> Ver en el Canal
                </a>
              ) : null}
              <button
                type="button"
                onClick={bajarPliegos}
                disabled={pliegosBusy}
                className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-sky-700 disabled:opacity-50"
              >
                {pliegosBusy ? <Loader2 className="size-3 animate-spin" /> : null}
                {pliegosBusy ? "Bajando del Canal…" : "Bajar pliegos a la carpeta"}
              </button>
            </div>
          </div>
          {pliegosMsg ? (
            <p className="mt-1.5 text-[11px] text-emerald-700">{pliegosMsg}</p>
          ) : (
            <p className="mt-1.5 text-[11px] text-slate-500">
              Baja del Canal la impresión de la licitación, el pliego de cargos (Partes 1 y 2, 3 y 4), las cláusulas y la información
              adicional de cada línea a la carpeta de Dropbox. Después funcionan el análisis y el checklist de abajo.
            </p>
          )}
        </div>
      ) : null}
      {/* Análisis IA */}
      <div className="rounded-lg bg-white p-2.5 ring-1 ring-inset ring-slate-100">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500">Análisis (IA)</span>
          <button
            type="button"
            onClick={analizar}
            disabled={analyzeBusy}
            className="inline-flex items-center gap-1.5 rounded-lg bg-violet-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-violet-700 disabled:opacity-50"
          >
            {analyzeBusy ? <Loader2 className="size-3 animate-spin" /> : null}
            {analyzeBusy ? "Leyendo PDFs…" : a ? "Re-analizar" : "Analizar documentos"}
          </button>
        </div>
        {a ? (
          <div className="mt-2 space-y-1.5 text-xs text-slate-600">
            <p>{a.resumen}</p>
            {a.plazo ? <p><span className="font-semibold text-slate-700">Plazo:</span> {a.plazo}</p> : null}
            {a.garantias ? <p><span className="font-semibold text-slate-700">Garantías:</span> {a.garantias}</p> : null}
          </div>
        ) : (
          <p className="mt-1.5 text-[11px] text-slate-400">Sube los PDFs del pliego a la carpeta y la IA extrae requisitos, plazos y garantías.</p>
        )}
      </div>

      {/* Checklist interactivo */}
      <div className="rounded-lg bg-white p-2.5 ring-1 ring-inset ring-slate-100">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500">Documentos a someter</span>
          <button
            type="button"
            onClick={preparar}
            disabled={someterBusy}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            {someterBusy ? <Loader2 className="size-3 animate-spin" /> : null}
            {someterBusy ? "Preparando…" : plan ? "Actualizar checklist" : "Preparar checklist"}
          </button>
        </div>
        {prog ? (
          <div className="mt-2">
            <div className="mb-1 flex items-center justify-between text-[11px] text-slate-500">
              <span className="truncate">{prog.total > 0 ? `${Math.min(prog.done + 1, prog.total)} de ${prog.total}` : "Leyendo el pliego…"} · {prog.current}</span>
              <span className="tabular-nums">{pct}%</span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-emerald-100">
              <div className="h-full rounded-full bg-emerald-500 transition-all" style={{ width: `${pct}%` }} />
            </div>
          </div>
        ) : null}
        {plan ? (
          <ul className="mt-2 space-y-1">
            {plan.documentos.map((d, i) => (
              <li key={i} className="flex items-center justify-between gap-2 rounded-md bg-slate-50 px-2 py-1.5">
                <div className="min-w-0">
                  <p className="truncate text-xs font-medium text-slate-800">{d.nombre}</p>
                  {d.copiadoDe ? <p className="truncate text-[10px] text-slate-400">de: {d.copiadoDe}</p> : null}
                </div>
                <select
                  value={d.estado}
                  onChange={(e) => cambiarEstado(i, e.target.value as SubmissionDocEstado)}
                  aria-label={`Estado de ${d.nombre}`}
                  className={cn("shrink-0 cursor-pointer rounded-md border border-slate-200 bg-white px-1.5 py-1 text-[11px] font-semibold focus:outline-none", SOMETER_ESTADO_CLS[d.estado])}
                >
                  {SOMETER_ESTADO_OPTS.map((o) => (
                    <option key={o.v} value={o.v} className="text-slate-900">
                      {o.label}
                    </option>
                  ))}
                </select>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-1.5 text-[11px] text-slate-400">
            &ldquo;Preparar checklist&rdquo; lee los PDFs, arma la lista de documentos a presentar y copia de licitaciones pasadas lo reutilizable.
          </p>
        )}
      </div>
        </>
      ) : null}

      {/* Check status: competidores + resultado automático (tras el acto). */}
      <CompetidoresCard govId={g.govId} initial={g.competidores} onAuto={onAuto} canal={canal} />
      {canal ? <HistorialCanalCard /> : null}
    </div>
  );
}

// Alta MANUAL de una licitación a Mis Licitaciones (procesos donde ya se
// participó y no vinieron de PanamaCompra). A diferencia del drawer de edición,
// acá SÍ se capturan entidad/objeto/acto/modalidad.
function NewTenderDrawer({
  clients,
  onClose,
  onCreated,
}: {
  clients: ClientOpt[];
  onClose: () => void;
  onCreated: (t: TenderRow) => void;
}) {
  const [f, setF] = useState({
    acto_number: "",
    entity: "",
    objeto: "",
    modalidad: "" as Modalidad | "",
    status: "presentada" as TenderStatus,
    amount_ref_usd: null as number | null,
    delivery_date: null as string | null,
    rubro: null as Rubro | null,
    folder_url: "",
    notes: "",
    client_id: null as string | null,
    execution_status: "",
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  function set<K extends keyof typeof f>(k: K, v: (typeof f)[K]) {
    setF((prev) => ({ ...prev, [k]: v }));
  }

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const r = await createManualTender({
        acto_number: f.acto_number || null,
        entity: f.entity || null,
        objeto: f.objeto || null,
        modalidad: f.modalidad || null,
        status: f.status,
        amount_ref_usd: f.amount_ref_usd,
        delivery_date: f.delivery_date,
        rubro: f.rubro,
        folder_url: f.folder_url || null,
        notes: f.notes || null,
        client_id: f.client_id,
        execution_status: f.execution_status || null,
      });
      if ("error" in r) {
        setError(r.error);
        return;
      }
      const clientName = f.client_id ? clients.find((c) => c.id === f.client_id)?.name ?? null : null;
      // Construir la fila para prepender sin recargar todo.
      const row: TenderRow = {
        id: r.data.id,
        acto_number: f.acto_number || null,
        year: f.delivery_date ? Number(f.delivery_date.slice(0, 4)) : new Date().getFullYear(),
        modalidad: f.modalidad || null,
        entity: f.entity || null,
        client_id: f.client_id,
        client_std_name: clientName,
        location_id: null,
        location_name: null,
        location_text: null,
        objeto: f.objeto || null,
        status: f.status,
        execution_status: f.execution_status || null,
        amount_ref_usd: f.amount_ref_usd,
        delivery_date: f.delivery_date,
        notes: f.notes || null,
        folder_url: f.folder_url || null,
        rubro: f.rubro,
        progress: 0,
        converted_project_id: null,
        qbo_job_id: null,
        qbo_sent_at: null,
        qbo_project_no: null,
        archived_at: null,
      };
      onCreated(row);
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo crear la licitación");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Drawer title="Agregar licitación" onClose={onClose}>
      <div className="space-y-3">
        <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-500">
          Para licitaciones donde ya participaste y no vinieron de PanamaCompra. Con al menos la entidad o el objeto basta.
        </p>
        <Field label="Entidad contratante" hint="quién licita (ej. Caja de Seguro Social)">
          <input className={inputCls} value={f.entity} onChange={(e) => set("entity", e.target.value)} />
        </Field>
        <Field label="Objeto">
          <textarea rows={2} className={inputCls} value={f.objeto} onChange={(e) => set("objeto", e.target.value)} placeholder="Qué se licita…" />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Nº de acto" hint="opcional">
            <input className={inputCls} value={f.acto_number} onChange={(e) => set("acto_number", e.target.value)} />
          </Field>
          <Field label="Modalidad">
            <select className={inputCls} value={f.modalidad} onChange={(e) => set("modalidad", e.target.value as Modalidad | "")}>
              <option value="">—</option>
              {MODALIDADES.map((m) => (
                <option key={m} value={m}>
                  {MODALIDAD_LABEL[m]}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <Field label="Cliente" hint="entidad estandarizada (opcional)">
          <select
            className={inputCls}
            value={f.client_id ?? ""}
            onChange={(e) => set("client_id", e.target.value || null)}
          >
            <option value="">— Sin cliente estandarizado —</option>
            {clients.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Estatus">
            <select className={inputCls} value={f.status} onChange={(e) => set("status", e.target.value as TenderStatus)}>
              {TENDER_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {TENDER_STATUS_LABEL[s]}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Rubro">
            <select className={inputCls} value={f.rubro ?? ""} onChange={(e) => set("rubro", (e.target.value || null) as Rubro | null)}>
              <option value="">—</option>
              {RUBRO_KEYS.map((r) => (
                <option key={r} value={r}>
                  {RUBROS[r].label}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Monto referencial">
            <input
              type="number"
              step="0.01"
              className={inputCls}
              value={f.amount_ref_usd ?? ""}
              onChange={(e) => set("amount_ref_usd", e.target.value === "" ? null : Number(e.target.value))}
            />
          </Field>
          <Field label="Fecha (entrega / cierre)">
            <input type="date" className={inputCls} value={f.delivery_date ?? ""} onChange={(e) => set("delivery_date", e.target.value || null)} />
          </Field>
        </div>
        <Field label="Estatus de ejecución" hint="OC en espera, Terminado, En ejecución…">
          <input className={inputCls} value={f.execution_status} onChange={(e) => set("execution_status", e.target.value)} />
        </Field>
        <Field label="Carpeta (Dropbox)">
          <input className={inputCls} placeholder="https://…" value={f.folder_url} onChange={(e) => set("folder_url", e.target.value)} />
        </Field>
        <Field label="Comentarios">
          <textarea rows={2} className={inputCls} value={f.notes} onChange={(e) => set("notes", e.target.value)} />
        </Field>
        {error ? <p className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{error}</p> : null}
        <div className="flex items-center gap-2 border-t border-slate-100 pt-3">
          <button
            type="button"
            onClick={save}
            disabled={saving}
            className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
          >
            {saving ? <Loader2 className="size-4 animate-spin" /> : null}
            Agregar
          </button>
          <button type="button" onClick={onClose} className="rounded-lg px-3 py-2 text-sm text-slate-600 hover:bg-slate-100">
            Cancelar
          </button>
        </div>
      </div>
    </Drawer>
  );
}

function TenderDrawer({
  tender,
  clients,
  onClose,
  onSaved,
  onAutoUpdated,
}: {
  tender: TenderRow;
  clients: ClientOpt[];
  onClose: () => void;
  onSaved: (t: TenderRow, warning: string | null) => void;
  // "Check status" / "Buscar información" pueden cambiar campos en el server sin
  // pasar por Guardar: esto avisa al padre para que la tabla refleje el cambio.
  onAutoUpdated?: (id: string, patch: TenderAutoPatch) => void;
}) {
  const proyectosQbo = useProjectOptions();
  const [f, setF] = useState<TenderRow>(tender);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function set<K extends keyof TenderRow>(k: K, v: TenderRow[K]) {
    setF((prev) => ({ ...prev, [k]: v }));
  }
  const tenderLocs = clients.find((c) => c.id === f.client_id)?.locations ?? [];

  async function save() {
    setSaving(true);
    setError(null);
    const r = await updateTender(tender.id, {
      status: f.status,
      execution_status: f.execution_status,
      amount_ref_usd: f.amount_ref_usd,
      delivery_date: f.delivery_date,
      notes: f.notes,
      folder_url: f.folder_url,
      rubro: f.rubro,
      client_id: f.client_id,
      location_id: f.location_id,
      qbo_project_no: f.qbo_project_no,
    });
    setSaving(false);
    if ("error" in r) {
      setError(r.error);
      return;
    }
    // El guardado SÍ ocurrió, así que la fila se actualiza y el drawer cierra;
    // el aviso (p. ej. "el correo de orden de proceder no salió") sube al padre,
    // que lo muestra sobre la tabla. Dejarlo acá se perdería al cerrar.
    onSaved(f, r.warning ?? null);
  }

  async function archivar() {
    const archived = !f.archived_at;
    setError(null);
    const r = await setTenderArchived(tender.id, archived);
    if ("error" in r) {
      setError(r.error);
      return;
    }
    onSaved({ ...f, archived_at: archived ? new Date().toISOString() : null }, null);
  }

  return (
    <Drawer title={f.entity ?? "Licitación"} onClose={onClose}>
      <div className="space-y-3">
        {f.objeto ? <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">{f.objeto}</p> : null}
        {f.acto_number ? <p className="text-xs text-slate-400">Acto: {f.acto_number}</p> : null}

        {/* Análisis IA + checklist + Check status (si vino de PanamaCompra),
            o "Buscar información" por número de acto si no está vinculada. */}
        <GovLicitacionPanel
          tenderId={tender.id}
          actoNumber={f.acto_number}
          status={f.status}
          onAuto={(p) => {
            setF((prev) => ({ ...prev, ...p }));
            onAutoUpdated?.(tender.id, p);
          }}
        />
        <Field label="Cliente" hint="entidad estandarizada">
          <select
            className={inputCls}
            value={f.client_id ?? ""}
            onChange={(e) => {
              const id = e.target.value || null;
              const name = id ? clients.find((c) => c.id === id)?.name ?? null : null;
              setF((prev) => ({ ...prev, client_id: id, client_std_name: name, location_id: null, location_name: null }));
            }}
          >
            <option value="">— Sin cliente estandarizado —</option>
            {clients.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </Field>
        {f.client_id && tenderLocs.length > 0 ? (
          <Field label="Sucursal / lugar">
            <select
              className={inputCls}
              value={f.location_id ?? ""}
              onChange={(e) => {
                const id = e.target.value || null;
                const name = id ? tenderLocs.find((l) => l.id === id)?.name ?? null : null;
                setF((prev) => ({ ...prev, location_id: id, location_name: name }));
              }}
            >
              <option value="">— Sin sucursal —</option>
              {tenderLocs.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </Field>
        ) : null}
        <div className="grid grid-cols-2 gap-3">
          <Field label="Estatus">
            <select className={inputCls} value={f.status} onChange={(e) => set("status", e.target.value as TenderStatus)}>
              {TENDER_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {TENDER_STATUS_LABEL[s]}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Rubro">
            <select className={inputCls} value={f.rubro ?? ""} onChange={(e) => set("rubro", (e.target.value || null) as Rubro | null)}>
              <option value="">—</option>
              {RUBRO_KEYS.map((r) => (
                <option key={r} value={r}>
                  {RUBROS[r].label}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Monto referencial">
            <input
              type="number"
              step="0.01"
              className={inputCls}
              value={f.amount_ref_usd ?? ""}
              onChange={(e) => set("amount_ref_usd", e.target.value === "" ? null : Number(e.target.value))}
            />
          </Field>
          <Field label="Fecha de entrega">
            <input type="date" className={inputCls} value={f.delivery_date ?? ""} onChange={(e) => set("delivery_date", e.target.value || null)} />
          </Field>
        </div>
        <Field label="Nº de proyecto" hint="Elige de los proyectos de QuickBooks (o escríbelo si aún no aparece).">
          <ProjectPicker value={f.qbo_project_no} options={proyectosQbo} onChange={(v) => set("qbo_project_no", v)} />
        </Field>
        <Field label="Estatus de ejecución" hint="OC en espera, Terminado, En ejecución…">
          <input className={inputCls} value={f.execution_status ?? ""} onChange={(e) => set("execution_status", e.target.value || null)} />
        </Field>
        <Field label="Carpeta (Dropbox)">
          <input className={inputCls} placeholder="https://…" value={f.folder_url ?? ""} onChange={(e) => set("folder_url", e.target.value || null)} />
        </Field>
        {f.folder_url ? (
          <a href={f.folder_url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:underline">
            <ExternalLink className="size-3.5" /> Abrir carpeta
          </a>
        ) : null}
        <Field label="Comentarios">
          <textarea rows={2} className={inputCls} value={f.notes ?? ""} onChange={(e) => set("notes", e.target.value || null)} />
        </Field>
        {error ? <p className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{error}</p> : null}
        <div className="flex items-center gap-2 border-t border-slate-100 pt-3">
          <button
            type="button"
            onClick={save}
            disabled={saving}
            className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
          >
            {saving ? <Loader2 className="size-4 animate-spin" /> : null}
            Guardar
          </button>
          <button type="button" onClick={onClose} className="rounded-lg px-3 py-2 text-sm text-slate-600 hover:bg-slate-100">
            Cancelar
          </button>
          <button
            type="button"
            onClick={archivar}
            className="ml-auto inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-50"
            title={f.archived_at ? "Volver a la lista" : "Esconder de la lista sin borrarla"}
          >
            {f.archived_at ? <><ArchiveRestore className="size-4" /> Desarchivar</> : <><Archive className="size-4" /> Archivar</>}
          </button>
        </div>
      </div>
    </Drawer>
  );
}

// ════════════════════════════════════ UI helpers ════════════════════════════

const inputCls =
  "w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-slate-400 focus:outline-none";

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-semibold uppercase tracking-wider text-slate-500">{label}</span>
      {children}
      {hint ? <span className="mt-1 block text-xs text-slate-400">{hint}</span> : null}
    </label>
  );
}

function Drawer({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/30" onClick={onClose}>
      <div
        className="h-full w-full max-w-md overflow-y-auto bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="sticky top-0 flex items-center justify-between border-b border-slate-100 bg-white px-5 py-4">
          <h3 className="truncate text-base font-semibold text-slate-900">{title}</h3>
          <button type="button" onClick={onClose} className="flex size-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100" aria-label="Cerrar">
            <X className="size-5" />
          </button>
        </header>
        <div className="p-5">{children}</div>
      </div>
    </div>
  );
}

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={onClose}>
      <div className="w-full max-w-lg rounded-2xl bg-white p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <header className="mb-3 flex items-center justify-between">
          <h3 className="text-base font-semibold text-slate-900">{title}</h3>
          <button type="button" onClick={onClose} className="flex size-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100" aria-label="Cerrar">
            <X className="size-5" />
          </button>
        </header>
        {children}
      </div>
    </div>
  );
}


function Kpi({
  label,
  value,
  sub,
  icon: Icon,
  accent,
}: {
  label: string;
  value: string;
  sub: string;
  icon: React.ComponentType<{ className?: string }>;
  accent: string;
}) {
  return (
    <div className="rounded-2xl border border-slate-100 bg-white p-4 shadow-sm sm:p-5">
      <div className="flex items-start gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-xl" style={{ backgroundColor: `${accent}17`, color: accent }}>
          <Icon className="size-5" />
        </span>
        <div className="min-w-0">
          <p className="truncate text-xs font-medium text-slate-500">{label}</p>
          <p className="mt-0.5 truncate text-xl font-bold tracking-tight text-slate-900 tabular-nums sm:text-2xl">{value}</p>
        </div>
      </div>
      <p className="mt-2 truncate text-[11px] text-slate-500">{sub}</p>
    </div>
  );
}

function StatusChip({ color, label }: { color: string; label: string }) {
  return (
    <span
      className="inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold"
      style={{ backgroundColor: `${color}1f`, color }}
    >
      <span className="size-1.5 rounded-full" style={{ backgroundColor: color }} />
      {label}
    </span>
  );
}

function RubroChip({ rubro }: { rubro: Rubro }) {
  const r = RUBROS[rubro];
  return (
    <span className="inline-flex items-center rounded-md px-1.5 py-0.5 text-[11px] font-semibold" style={{ backgroundColor: r.soft, color: r.color }}>
      {r.label}
    </span>
  );
}

function SegMulti({ options, value, onChange }: { options: { k: string; label: string }[]; value: string; onChange: (k: string) => void }) {
  return (
    <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5">
      {options.map((o) => (
        <button
          key={o.k}
          type="button"
          onClick={() => onChange(o.k)}
          className={cn(
            "rounded-md px-2.5 py-1.5 text-xs font-semibold transition-colors",
            value === o.k ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-700",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

function Dropdown({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: { v: string; label: string }[];
}) {
  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      title={label}
      className="rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-sm text-slate-700 focus:border-slate-400 focus:outline-none"
    >
      {options.map((o) => (
        <option key={o.v} value={o.v}>
          {label}: {o.label}
        </option>
      ))}
    </select>
  );
}
