"use client";

import { useState } from "react";
import { AlertTriangle } from "lucide-react";
import { cn } from "@/lib/utils";
import { DIAS_PONERSE_AL_DIA, type Proyeccion } from "@/lib/finanzas/salud-core";
import { balCompact } from "../proyectos/formato";
import { fmtEje, posicionTip } from "../proyectos/grafica-core";
import { useAncho } from "../proyectos/grafica-mensual";
import { escalaY, marcasRango } from "./escala";
import { fechaCorta, mesLargo } from "./formato";
import { COLOR } from "./graficas";

const H = 280;
const PAD_L = 56;
const PAD_R = 14;
const PAD_T = 18;
const PAD_B = 28;
const ANCHO_TIP = 210;
const BASE_COLOR = "#0F172A";
const COBRANZA = COLOR.entrada;

export function GraficaProyeccion({
  p,
  hoy,
  linea,
  recurrente,
  sinCobrar,
  sinPagar,
}: {
  p: Proyeccion;
  hoy: string;
  linea: number;
  recurrente: { monto: number; meses: string[] };
  sinCobrar: boolean;
  sinPagar: boolean;
}) {
  const [caja, ancho] = useAncho();
  const [hover, setHover] = useState<number | null>(null);
  const anio = hoy.slice(0, 4);
  const quiebre = p.quiebre.base;

  return (
    <section aria-labelledby="titulo-proyeccion" className="rounded-card border border-line bg-surface p-4 shadow-[0_1px_2px_rgba(15,23,42,.04)] sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 id="titulo-proyeccion" className="text-sm font-semibold text-slate-900">
            Proyección de caja a 90 días
          </h2>
          <p className="mt-0.5 max-w-3xl text-[11px] text-slate-500">
            Parte de lo que hay en los bancos ({balCompact(p.inicio)}, según los saldos subidos). Suma las facturas de clientes en su vencimiento y resta las de
            proveedores en el suyo, más el gasto recurrente de {balCompact(recurrente.monto)}/mes.
          </p>
        </div>
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-500">
          <Raya color={BASE_COLOR} nombre="Base" />
          <Raya color={COBRANZA} nombre="Si se cobra lo vencido" punteada />
          {linea > 0 ? <Raya color={COLOR.piso} nombre="Fin de la línea de sobregiro" punteada fina /> : null}
        </div>
      </div>

      {quiebre !== null ? (
        <p role="alert" className="mt-3 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[12px] text-rose-900">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
          <span>
            Al ritmo actual, {linea > 0 ? "la línea de sobregiro se acaba" : "la caja queda en negativo"} cerca del{" "}
            <strong>{fechaCorta(p.puntos[quiebre].fecha, anio)}</strong> (en {quiebre} días)
            {p.quiebre.conCobranza === null ? ". Cobrando lo vencido, no llega a pasar en estos 90 días." : "."}
          </span>
        </p>
      ) : null}

      <div ref={caja} className="relative mt-3" style={{ height: H }} onPointerLeave={(e) => e.pointerType === "mouse" && setHover(null)}>
        {ancho > 0 ? <Plano p={p} ancho={ancho} hover={hover} setHover={setHover} anio={anio} /> : null}
      </div>

      <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
        {p.hitos.map((h) => (
          <div key={h.dias} className="rounded-xl bg-slate-50 p-3">
            <p className="flex items-baseline justify-between text-[11px] font-semibold uppercase tracking-[0.08em] text-slate-500">
              <span>{h.dias} días</span>
              <span className="normal-case tracking-normal">{fechaCorta(p.puntos[h.dias].fecha, anio)}</span>
            </p>
            <p className={cn("mt-1 text-[22px] font-bold tabular-nums tracking-[-0.02em]", h.base < p.piso ? "text-rose-600" : h.base < 0 ? "text-amber-700" : "text-slate-900")}>
              {balCompact(h.base)}
            </p>
            <p className="text-[11px] text-slate-500">
              Cobrando lo vencido: <span className="font-semibold tabular-nums text-emerald-700">{balCompact(h.conCobranza)}</span>
            </p>
            <dl className="mt-2 space-y-0.5 border-t border-slate-200/70 pt-2 text-[11px] tabular-nums">
              <Fila n="Cobros que vencen" v={h.cobros} signo="+" />
              <Fila n="Facturas de proveedores" v={h.pagos} signo="−" />
              <Fila n="Gasto recurrente" v={h.recurrente} signo="−" />
            </dl>
          </div>
        ))}
      </div>

      <ul className="mt-3 list-disc space-y-0.5 pl-4 text-[11px] text-slate-500">
        <li>
          Lo vencido por pagar sale repartido en los próximos {DIAS_PONERSE_AL_DIA} días; lo vencido por cobrar solo entra en la línea verde.
        </li>
        <li>
          Gasto recurrente: planilla, gastos directos e impuestos, promedio de {recurrente.meses.length ? recurrente.meses.map(mesLargo).join(", ") : "—"}.
          Las compras que todavía no son factura en QuickBooks no están.
        </li>
        <li>Las EST y facturas fechadas a futuro (lo por facturar de los proyectos) no se cuentan como cobro.</li>
        {sinCobrar ? <li className="text-amber-700">No se pudieron leer las facturas de clientes: la proyección no suma cobros.</li> : null}
        {sinPagar ? <li className="text-amber-700">No se pudieron leer las facturas de proveedores: la proyección no resta pagos.</li> : null}
      </ul>
    </section>
  );
}

function Fila({ n, v, signo }: { n: string; v: number; signo: string }) {
  return (
    <div className="flex justify-between gap-2">
      <dt className="text-slate-500">{n}</dt>
      <dd className="font-medium text-slate-700">
        {v ? signo : ""}
        {balCompact(v)}
      </dd>
    </div>
  );
}

function Raya({ color, nombre, punteada, fina }: { color: string; nombre: string; punteada?: boolean; fina?: boolean }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <svg width="16" height="8" aria-hidden className="shrink-0">
        <line x1="0" x2="16" y1="4" y2="4" stroke={color} strokeWidth={fina ? 1.5 : 2} strokeDasharray={punteada ? "4 3" : undefined} />
      </svg>
      {nombre}
    </span>
  );
}

function Plano({ p, ancho, hover, setHover, anio }: { p: Proyeccion; ancho: number; hover: number | null; setHover: (d: number | null) => void; anio: string }) {
  const BASE = H - PAD_B;
  const valores = p.puntos.flatMap((x) => [x.base, x.conCobranza]);
  const marcas = marcasRango(Math.min(...valores, p.piso < 0 ? p.piso : 0), Math.max(...valores));
  const y = escalaY(marcas, PAD_T, BASE);
  const n = p.puntos.length - 1;
  const x = (d: number) => PAD_L + (d / n) * (ancho - PAD_L - PAD_R);
  const camino = (k: "base" | "conCobranza") => p.puntos.map((pt, i) => `${i ? "L" : "M"} ${x(pt.dia).toFixed(1)} ${y(pt[k]).toFixed(1)}`).join(" ");
  const pt = hover !== null ? p.puntos[hover] : null;

  return (
    <>
      <svg
        width={ancho}
        height={H}
        className="block touch-pan-y overflow-visible"
        role="img"
        aria-label={`Proyección de caja. ${p.hitos.map((h) => `A ${h.dias} días: ${balCompact(h.base)}; cobrando lo vencido ${balCompact(h.conCobranza)}`).join(". ")}`}
        onPointerMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          const d = Math.round(((e.clientX - r.left - PAD_L) / (ancho - PAD_L - PAD_R)) * n);
          setHover(Math.max(0, Math.min(n, d)));
        }}
        onPointerDown={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          const d = Math.round(((e.clientX - r.left - PAD_L) / (ancho - PAD_L - PAD_R)) * n);
          setHover(Math.max(0, Math.min(n, d)));
        }}
      >
        {marcas.map((v) => (
          <g key={v}>
            <line x1={PAD_L} x2={ancho - PAD_R} y1={y(v)} y2={y(v)} stroke={v === 0 ? COLOR.cero : "#F1F5F9"} strokeWidth={v === 0 ? 1.5 : 1} />
            <text x={PAD_L - 8} y={y(v)} dy="0.32em" textAnchor="end" fontSize="11" fill="#94A3B8" className="tabular-nums">
              {fmtEje(v)}
            </text>
          </g>
        ))}
        {p.hitos.map((h) => (
          <g key={h.dias}>
            <line x1={x(h.dias)} x2={x(h.dias)} y1={PAD_T} y2={BASE} stroke="#E2E8F0" strokeDasharray="2 3" />
            <text x={x(h.dias)} y={H - 8} textAnchor={h.dias === n ? "end" : "middle"} fontSize="11" fill="#64748B">
              {h.dias} d
            </text>
          </g>
        ))}
        <text x={x(0)} y={H - 8} textAnchor="start" fontSize="11" fill="#64748B">
          hoy
        </text>
        {p.piso < 0 ? <line x1={PAD_L} x2={ancho - PAD_R} y1={y(p.piso)} y2={y(p.piso)} stroke={COLOR.piso} strokeWidth="1.5" strokeDasharray="5 4" /> : null}
        <path d={camino("conCobranza")} fill="none" stroke={COBRANZA} strokeWidth="2" strokeDasharray="6 4" strokeLinejoin="round" />
        <path d={camino("base")} fill="none" stroke={BASE_COLOR} strokeWidth="2" strokeLinejoin="round" />
        {pt ? (
          <>
            <line x1={x(pt.dia)} x2={x(pt.dia)} y1={PAD_T} y2={BASE} stroke="#94A3B8" />
            <circle cx={x(pt.dia)} cy={y(pt.conCobranza)} r="4" fill={COBRANZA} stroke="#fff" strokeWidth="2" />
            <circle cx={x(pt.dia)} cy={y(pt.base)} r="4" fill={BASE_COLOR} stroke="#fff" strokeWidth="2" />
          </>
        ) : null}
      </svg>
      {pt ? (
        <div className="pointer-events-none absolute top-0 z-10 rounded-xl bg-slate-900 px-3 py-2.5 text-[11px] text-white shadow-xl ring-1 ring-white/10" style={{ left: posicionTip(x(pt.dia), 6, ancho, ANCHO_TIP), width: ANCHO_TIP }}>
          <p className="mb-1 font-semibold">
            {fechaCorta(pt.fecha, anio)} · {pt.dia === 0 ? "hoy" : `en ${pt.dia} días`}
          </p>
          <p className="flex justify-between">
            <span className="text-slate-300">Base</span>
            <span className={cn("font-semibold tabular-nums", pt.base < 0 ? "text-rose-300" : "text-white")}>{balCompact(pt.base)}</span>
          </p>
          <p className="flex justify-between">
            <span className="text-slate-300">Cobrando lo vencido</span>
            <span className="font-semibold tabular-nums text-emerald-300">{balCompact(pt.conCobranza)}</span>
          </p>
          {p.piso < 0 ? (
            <p className="mt-1 border-t border-white/10 pt-1 text-slate-400">
              Línea libre: <span className="tabular-nums text-slate-200">{balCompact(Math.max(0, pt.base - p.piso))}</span>
            </p>
          ) : null}
        </div>
      ) : null}
    </>
  );
}
