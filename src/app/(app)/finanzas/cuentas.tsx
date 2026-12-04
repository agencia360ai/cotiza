"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { BookOpen, ChevronDown, ExternalLink, FileCheck2, Landmark, Loader2, Settings2, Trash2, Upload } from "lucide-react";
import { cn } from "@/lib/utils";
import { TIPOS_CUENTA, type TipoCuenta, type VistaCuenta } from "@/lib/finanzas/salud-core";
import type { ConciliacionGuardada, SaldoGuardado } from "@/lib/finanzas/datos";
import { bal, balCompact } from "../proyectos/formato";
import { borrarRegistroFinanzas, configurarCuenta, linkArchivo } from "./actions";
import { edad, fechaCorta, mesCorto, tonoConciliacion } from "./formato";
import type { ClaseSubida } from "./subir";

const ETIQUETA_TIPO: Record<TipoCuenta, string> = {
  corriente: "Corriente",
  sobregiro: "Sobregiro",
  caja: "Caja",
  inversion: "Inversión",
  otra: "Puente",
};

export function TarjetaCuenta({
  v,
  hoy,
  fotoHoy,
  cierres,
  saldos,
  conciliaciones,
  onSubir,
}: {
  v: VistaCuenta;
  hoy: string;
  fotoHoy: string;
  cierres: { mes: string; saldo: number | null }[];
  saldos: SaldoGuardado[];
  conciliaciones: ConciliacionGuardada[];
  onSubir: (clase: ClaseSubida) => void;
}) {
  const [editando, setEditando] = useState(false);
  const [historial, setHistorial] = useState(false);
  const anio = hoy.slice(0, 4);
  const tonoConc = tonoConciliacion(v.diasConciliacion);

  return (
    <article
      aria-labelledby={`cuenta-${v.id}`}
      className={cn("flex flex-col rounded-card border border-line bg-surface p-4 shadow-[0_1px_2px_rgba(15,23,42,.04)]", !v.visible && "opacity-60")}
    >
      <header className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <h3 id={`cuenta-${v.id}`} className="truncate text-[14px] font-semibold text-slate-900" title={v.nombre}>
            {v.nombre}
          </h3>
          <p className="mt-0.5 flex items-center gap-1.5 text-[11px] text-slate-500">
            <span className="rounded-md bg-slate-100 px-1.5 py-px font-semibold text-slate-600">{ETIQUETA_TIPO[v.tipo]}</span>
            {v.numero ? <span>Cuenta contable {v.numero}</span> : null}
            {!v.visible ? <span>· oculta</span> : null}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setEditando((e) => !e)}
          aria-expanded={editando}
          aria-label={`Configurar ${v.nombre}`}
          className="-mr-1 -mt-1 flex size-9 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
        >
          <Settings2 className="size-4" />
        </button>
      </header>

      {editando ? <Configurar v={v} onListo={() => setEditando(false)} /> : null}

      <div className="mt-3 flex items-end justify-between gap-3">
        {/* Lo grande es lo disponible: lo que hay a mano. El saldo va abajo,
            chico; en una cuenta con sobregiro, negativo no es "sin plata". */}
        <div>
          <p className="text-[11px] text-slate-500">Disponible</p>
          <p className={cn("text-[24px] font-bold leading-tight tracking-[-0.02em] tabular-nums", v.disponible < 0 ? "text-rose-600" : "text-slate-900")}>
            {bal(v.disponible)}
          </p>
          <p className="text-[11px] text-slate-500">
            Saldo <span className={cn("font-semibold tabular-nums", v.hoy < 0 ? "text-rose-600" : "text-slate-700")}>{bal(v.hoy)}</span>
          </p>
        </div>
        <span
          className={cn(
            "mb-1 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold",
            v.fuente === "banco" ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-600",
          )}
        >
          {v.fuente === "banco" ? <Landmark className="size-3" /> : <BookOpen className="size-3" />}
          {v.fuente === "banco" ? `Banco · ${edad(v.diasBanco)}` : "Libros"}
        </span>
      </div>

      {v.tipo === "sobregiro" ? <Linea v={v} /> : null}

      <dl className="mt-3 divide-y divide-slate-100 rounded-xl bg-slate-50/70 px-3 text-[12px]">
        <Capa
          icono={<Landmark className="size-3.5" />}
          nombre="Banco"
          valor={v.banco ? bal(v.banco.saldo) : null}
          detalle={v.banco ? `${fechaCorta(v.banco.fecha, anio)} · ${edad(v.diasBanco)}` : "Sin saldo subido"}
          tono={v.banco ? (v.fuente === "banco" ? "ok" : "vieja") : null}
          accion={{ texto: v.banco ? "Actualizar" : "Subir", onClick: () => onSubir("saldo") }}
        />
        <Capa
          icono={<FileCheck2 className="size-3.5" />}
          nombre="Conciliado"
          valor={v.conciliacion ? bal(v.conciliacion.saldoEstado) : null}
          detalle={
            v.conciliacion
              ? `corte ${fechaCorta(v.conciliacion.fechaCorte, anio)} · ${edad(v.diasConciliacion)}`
              : "Sin conciliación registrada"
          }
          tono={tonoConc}
          accion={{ texto: v.conciliacion ? "Nueva" : "Subir", onClick: () => onSubir("conciliacion") }}
        />
        <Capa icono={<BookOpen className="size-3.5" />} nombre="Libros" valor={bal(v.libros)} detalle={`QuickBooks al ${fechaCorta(fotoHoy, anio)}`} tono={null} />
      </dl>

      {v.diferencia !== null && Math.abs(v.diferencia) >= 0.01 ? (
        <p className="mt-2 text-[11px] text-slate-500">
          El banco tiene{" "}
          <span className={cn("font-semibold tabular-nums", v.diferencia > 0 ? "text-emerald-700" : "text-rose-600")}>
            {v.diferencia > 0 ? "+" : ""}
            {bal(v.diferencia)}
          </span>{" "}
          respecto a libros: movimientos que QuickBooks todavía no tiene (o al revés).
        </p>
      ) : null}

      <Tendencia cierres={cierres} limite={v.tipo === "sobregiro" ? v.limite : null} nombre={v.nombre} hoy={hoy} />

      {saldos.length || conciliaciones.length ? (
        <div className="mt-2 border-t border-slate-100 pt-2">
          <button
            type="button"
            onClick={() => setHistorial((h) => !h)}
            aria-expanded={historial}
            className="inline-flex min-h-8 items-center gap-1 text-[12px] font-semibold text-slate-600 hover:text-slate-900"
          >
            <ChevronDown className={cn("size-3.5 transition-transform", historial && "rotate-180")} />
            Historial ({saldos.length + conciliaciones.length})
          </button>
          {historial ? <Historial saldos={saldos} conciliaciones={conciliaciones} anio={anio} /> : null}
        </div>
      ) : null}
    </article>
  );
}

/** Caja, inversiones y cuentas puente: una fila cada una; al tocarla se abre su tarjeta. */
export function OtrasCuentas({ cuentas, render }: { cuentas: VistaCuenta[]; render: (v: VistaCuenta) => React.ReactNode }) {
  const [abierta, setAbierta] = useState<string | null>(null);
  return (
    <div className="mt-3 rounded-card border border-line bg-surface shadow-[0_1px_2px_rgba(15,23,42,.04)]">
      <div className="px-4 pb-1 pt-3">
        <h3 className="text-[13px] font-semibold text-slate-900">Caja, inversiones y cuentas puente</h3>
        <p className="text-[11px] text-slate-500">La caja suma en lo disponible; las inversiones y las cuentas puente, no.</p>
      </div>
      <ul className="divide-y divide-slate-100">
        {cuentas.map((v) => (
          <li key={v.id}>
            <button
              type="button"
              onClick={() => setAbierta((a) => (a === v.id ? null : v.id))}
              aria-expanded={abierta === v.id}
              className={cn("flex min-h-12 w-full items-center gap-2 px-4 py-2 text-left hover:bg-slate-50/70", !v.visible && "opacity-60")}
            >
              <ChevronDown className={cn("size-3.5 shrink-0 text-slate-400 transition-transform", abierta === v.id && "rotate-180")} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-medium text-slate-800">{v.nombre}</span>
                <span className="text-[11px] text-slate-500">
                  {ETIQUETA_TIPO[v.tipo]}
                  {v.fuente === "banco" ? ` · banco ${edad(v.diasBanco)}` : " · libros"}
                  {!v.visible ? " · oculta" : ""}
                </span>
              </span>
              <span className={cn("shrink-0 text-[13px] font-semibold tabular-nums", v.disponible < 0 ? "text-rose-600" : "text-slate-900")}>{bal(v.disponible)}</span>
            </button>
            {abierta === v.id ? <div className="px-3 pb-3">{render(v)}</div> : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Capa({
  icono,
  nombre,
  valor,
  detalle,
  tono,
  accion,
}: {
  icono: React.ReactNode;
  nombre: string;
  valor: string | null;
  detalle: string;
  tono: "ok" | "vieja" | "muy-vieja" | null;
  accion?: { texto: string; onClick: () => void };
}) {
  return (
    <div className="flex items-center gap-2 py-2">
      <dt className="flex w-[92px] shrink-0 items-center gap-1.5 font-medium text-slate-600">
        <span className="text-slate-400">{icono}</span>
        {nombre}
      </dt>
      <dd className="min-w-0 flex-1">
        <p className={cn("font-semibold tabular-nums", valor ? "text-slate-900" : "text-slate-400")}>{valor ?? "—"}</p>
        <p
          className={cn(
            "truncate text-[11px]",
            tono === "muy-vieja" ? "font-semibold text-rose-600" : tono === "vieja" ? "font-semibold text-amber-700" : "text-slate-500",
          )}
        >
          {detalle}
        </p>
      </dd>
      {accion ? (
        <button
          type="button"
          onClick={accion.onClick}
          className="inline-flex min-h-8 shrink-0 items-center gap-1 rounded-lg px-2 text-[11px] font-semibold text-blue-600 hover:bg-blue-50"
        >
          <Upload className="size-3" />
          {accion.texto}
        </button>
      ) : null}
    </div>
  );
}

function Linea({ v }: { v: VistaCuenta }) {
  if (!v.limite) {
    return <p className="mt-2 rounded-lg bg-amber-50 px-2.5 py-1.5 text-[11px] font-semibold text-amber-800">Falta el límite de sobregiro: tócale el engranaje.</p>;
  }
  const uso = v.usoLinea ?? 0;
  const tono = uso >= 0.85 ? "bg-rose-500" : uso >= 0.6 ? "bg-amber-500" : "bg-emerald-500";
  return (
    <div className="mt-2">
      <div className="flex justify-between text-[11px] text-slate-500">
        <span>
          Línea {balCompact(v.limite)} · usada <span className="font-semibold text-slate-700">{Math.round(uso * 100)}%</span>
        </span>
        <span>
          Usado <span className="font-semibold tabular-nums text-slate-700">{balCompact(Math.max(0, -v.hoy))}</span>
        </span>
      </div>
      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-100" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(uso * 100)} aria-label={`Uso del sobregiro de ${v.nombre}`}>
        <div className={cn("h-full rounded-full", tono)} style={{ width: `${Math.min(100, uso * 100)}%` }} />
      </div>
    </div>
  );
}

/**
 * Saldo en libros al cierre de cada mes: una línea chica con el cero marcado.
 * En una cuenta con sobregiro, el límite va como piso punteado.
 */
function Tendencia({ cierres, limite, nombre, hoy }: { cierres: { mes: string; saldo: number | null }[]; limite: number | null; nombre: string; hoy: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const puntos = cierres.filter((c): c is { mes: string; saldo: number } => c.saldo !== null);
  if (puntos.length < 2) return null;
  const W = 300;
  const H = 52;
  const valores = [...puntos.map((p) => p.saldo), 0, ...(limite ? [-limite] : [])];
  const lo = Math.min(...valores);
  const hi = Math.max(...valores);
  const y = (s: number) => 4 + (1 - (s - lo) / (hi - lo || 1)) * (H - 8);
  const x = (i: number) => (i / (puntos.length - 1)) * W;
  const d = puntos.map((p, i) => `${i ? "L" : "M"} ${x(i).toFixed(1)} ${y(p.saldo).toFixed(1)}`).join(" ");
  const h = hover !== null ? puntos[hover] : puntos[puntos.length - 1];
  const esMesHoy = puntos[puntos.length - 1].mes === `${hoy.slice(0, 7)}-01`;
  return (
    <div className="mt-3">
      <div className="flex justify-between text-[11px] text-slate-500">
        <span>Cierre de mes en libros</span>
        <span>
          {hover === null || hover === puntos.length - 1 ? (esMesHoy ? "hoy" : mesCorto(h.mes)) : mesCorto(h.mes)}: <span className={cn("font-semibold tabular-nums", h.saldo < 0 ? "text-rose-600" : "text-slate-800")}>{balCompact(h.saldo)}</span>
        </span>
      </div>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="none"
        className="mt-1 h-[52px] w-full overflow-visible"
        role="img"
        aria-label={`${nombre}, saldo al cierre de cada mes: ${puntos.map((p) => `${mesCorto(p.mes)} ${balCompact(p.saldo)}`).join(", ")}`}
        onPointerLeave={() => setHover(null)}
        onPointerMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setHover(Math.max(0, Math.min(puntos.length - 1, Math.round(((e.clientX - r.left) / r.width) * (puntos.length - 1)))));
        }}
      >
        <line x1="0" x2={W} y1={y(0)} y2={y(0)} stroke="#CBD5E1" strokeWidth="1" vectorEffect="non-scaling-stroke" />
        {limite ? <line x1="0" x2={W} y1={y(-limite)} y2={y(-limite)} stroke="#F43F5E" strokeWidth="1" strokeDasharray="3 3" vectorEffect="non-scaling-stroke" /> : null}
        <path d={d} fill="none" stroke="#0F172A" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
        {hover !== null ? <line x1={x(hover)} x2={x(hover)} y1="0" y2={H} stroke="#94A3B8" strokeWidth="1" vectorEffect="non-scaling-stroke" /> : null}
      </svg>
    </div>
  );
}

function Historial({ saldos, conciliaciones, anio }: { saldos: SaldoGuardado[]; conciliaciones: ConciliacionGuardada[]; anio: string }) {
  const router = useRouter();
  const [pend, start] = useTransition();
  const [borrando, setBorrando] = useState<string | null>(null);
  const filas = [
    ...saldos.map((s) => ({ id: s.id, clase: "saldo" as const, fecha: s.fecha, texto: "Banco", monto: s.saldo, archivo: s.archivo, nombre: s.archivoNombre, borrable: true })),
    ...conciliaciones.map((c) => ({
      id: c.id,
      clase: "conciliacion" as const,
      fecha: c.fechaCorte,
      texto: c.fuente === "quickbooks" ? "Conciliación (QuickBooks)" : c.fuente === "reporte" ? "Conciliación (reporte)" : "Conciliación (a mano)",
      monto: c.saldoEstado,
      archivo: c.archivo,
      nombre: c.archivoNombre,
      // Las de QuickBooks vuelven a aparecer con cada Actualizar: borrarlas no sirve.
      borrable: c.fuente !== "quickbooks",
    })),
  ].sort((a, b) => b.fecha.localeCompare(a.fecha));

  function abrir(path: string) {
    start(async () => {
      const r = await linkArchivo(path);
      if (r.ok) window.open(r.url, "_blank", "noopener");
      else toast.error(r.error);
    });
  }
  function borrar(f: (typeof filas)[number]) {
    if (!confirm(`¿Borrar el registro de ${f.texto.toLowerCase()} del ${fechaCorta(f.fecha, anio)}?`)) return;
    setBorrando(f.id);
    start(async () => {
      const r = await borrarRegistroFinanzas(f.clase, f.id);
      setBorrando(null);
      if (!r.ok) toast.error(r.error);
      else router.refresh();
    });
  }

  return (
    <ul className="mt-1 max-h-56 divide-y divide-slate-100 overflow-auto text-[12px]">
      {filas.map((f) => (
        <li key={`${f.clase}-${f.id}`} className="flex items-center gap-2 py-1.5">
          <span className="w-14 shrink-0 text-slate-500">{fechaCorta(f.fecha, anio)}</span>
          <span className="min-w-0 flex-1 truncate text-slate-600">{f.texto}</span>
          <span className={cn("shrink-0 font-semibold tabular-nums", f.monto < 0 ? "text-rose-600" : "text-slate-800")}>{bal(f.monto)}</span>
          {f.archivo ? (
            <button
              type="button"
              onClick={() => abrir(f.archivo!)}
              disabled={pend}
              title={f.nombre ?? "Ver archivo"}
              aria-label={`Ver archivo ${f.nombre ?? ""}`}
              className="flex size-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            >
              <ExternalLink className="size-3.5" />
            </button>
          ) : null}
          {f.borrable ? (
            <button
              type="button"
              onClick={() => borrar(f)}
              disabled={pend}
              aria-label="Borrar registro"
              className="flex size-8 items-center justify-center rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-600"
            >
              {borrando === f.id ? <Loader2 className="size-3.5 animate-spin" /> : <Trash2 className="size-3.5" />}
            </button>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

function Configurar({ v, onListo }: { v: VistaCuenta; onListo: () => void }) {
  const router = useRouter();
  const [tipo, setTipo] = useState<TipoCuenta>(v.tipo);
  const [limite, setLimite] = useState(v.limite ? String(v.limite) : "");
  const [visible, setVisible] = useState(v.visible);
  const [pend, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function guardar() {
    const n = limite.trim() ? Number(limite.replace(/[^0-9.]/g, "")) : null;
    if (tipo === "sobregiro" && n !== null && !(n >= 0)) {
      setError("Límite inválido");
      return;
    }
    setError(null);
    start(async () => {
      const r = await configurarCuenta({ id: v.id, nombre: v.nombre }, { tipo, limite: tipo === "sobregiro" ? n : null, visible });
      if (!r.ok) {
        setError(r.error);
        return;
      }
      onListo();
      router.refresh();
    });
  }

  return (
    <div className="mt-3 space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-[12px]">
      <fieldset>
        <legend className="mb-1.5 font-semibold text-slate-700">Cómo se lee esta cuenta</legend>
        <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
          {TIPOS_CUENTA.map((t) => (
            <label
              key={t.id}
              title={t.ayuda}
              className={cn(
                "flex min-h-9 cursor-pointer items-center gap-1.5 rounded-lg border px-2 font-medium",
                tipo === t.id ? "border-slate-900 bg-white text-slate-900" : "border-slate-200 bg-white/60 text-slate-600 hover:border-slate-300",
              )}
            >
              <input type="radio" name={`tipo-${v.id}`} value={t.id} checked={tipo === t.id} onChange={() => setTipo(t.id)} className="accent-slate-900" />
              {t.label}
            </label>
          ))}
        </div>
        <p className="mt-1 text-[11px] text-slate-500">{TIPOS_CUENTA.find((t) => t.id === tipo)?.ayuda}</p>
      </fieldset>
      {tipo === "sobregiro" ? (
        <label className="block">
          <span className="font-semibold text-slate-700">Límite del sobregiro</span>
          <input
            inputMode="decimal"
            value={limite}
            onChange={(e) => setLimite(e.target.value)}
            placeholder="100000"
            className="mt-1 block w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-[13px] tabular-nums outline-none focus:border-slate-900"
          />
        </label>
      ) : null}
      <label className="flex min-h-8 items-center gap-2 font-medium text-slate-700">
        <input type="checkbox" checked={visible} onChange={(e) => setVisible(e.target.checked)} className="size-4 accent-slate-900" />
        Mostrar y sumar esta cuenta
      </label>
      {error ? <p className="text-rose-600">{error}</p> : null}
      <div className="flex gap-2">
        <button
          type="button"
          onClick={guardar}
          disabled={pend}
          className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-slate-900 px-3 font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
        >
          {pend ? <Loader2 className="size-3.5 animate-spin" /> : null}
          Guardar
        </button>
        <button type="button" onClick={onListo} className="min-h-9 rounded-lg px-3 font-semibold text-slate-600 hover:bg-slate-100">
          Cancelar
        </button>
      </div>
    </div>
  );
}
