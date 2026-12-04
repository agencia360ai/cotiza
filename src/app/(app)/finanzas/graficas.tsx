"use client";

import { useState } from "react";
import { ChartColumn, Table2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { CATEGORIAS, type Categoria, type MesCaja, type VistaCuenta } from "@/lib/finanzas/salud-core";
import { balCompact } from "../proyectos/formato";
import { barra, etiquetaCada, fmtEje, posicionTip } from "../proyectos/grafica-core";
import { Muestra, useAncho } from "../proyectos/grafica-mensual";
import { marcasRango, escalaY } from "./escala";
import { mesCorto, mesLargo } from "./formato";

// Verde y rosa son los de "entró" y "salió" en toda la app (Proyectos usa el
// mismo par para cobrado y gasto: ΔE 8.3 deutan en el validador). Siempre van
// con su leyenda y su posición fija en el par, nunca solo el color.
export const COLOR = { entrada: "#059669", salida: "#F43F5E", saldo: "#0F172A", piso: "#F43F5E", cero: "#CBD5E1", banco: "#059669" };

const H = 260;
const PAD_L = 52;
const PAD_R = 10;
const PAD_T = 20;
const PAD_B = 28;
const ANCHO_TIP = 220;

const panel = "rounded-card border border-line bg-surface p-4 shadow-[0_1px_2px_rgba(15,23,42,.04)] sm:p-5";

type Vista = "grafica" | "tabla";

function Alternar({ vista, setVista }: { vista: Vista; setVista: (v: Vista) => void }) {
  return (
    <div className="inline-flex shrink-0 rounded-lg bg-slate-100 p-0.5" role="group" aria-label="Cómo ver los datos">
      {(
        [
          ["grafica", ChartColumn, "Gráfica"],
          ["tabla", Table2, "Tabla"],
        ] as const
      ).map(([v, Icono, nombre]) => (
        <button
          key={v}
          type="button"
          onClick={() => setVista(v)}
          aria-pressed={vista === v}
          title={nombre}
          className={cn(
            "inline-flex min-h-8 items-center gap-1 rounded-md px-2 text-[11px] font-semibold transition-colors",
            vista === v ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-700",
          )}
        >
          <Icono className="size-3.5" />
          <span className="hidden sm:inline">{nombre}</span>
        </button>
      ))}
    </div>
  );
}

function Leyenda({ color, nombre, valor, raya }: { color: string; nombre: string; valor?: string; raya?: "linea" | "punteada" }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-slate-500">
      {raya ? (
        <svg width="14" height="8" aria-hidden className="shrink-0">
          <line x1="0" x2="14" y1="4" y2="4" stroke={color} strokeWidth="2" strokeDasharray={raya === "punteada" ? "3 2" : undefined} />
        </svg>
      ) : (
        <Muestra color={color} />
      )}
      {nombre}
      {valor ? <span className="font-semibold tabular-nums text-slate-900">{valor}</span> : null}
    </span>
  );
}

// ── Entradas y salidas por mes ──────────────────────────────────────────────

const ENTRADAS: Categoria[] = ["cobros", "otros_ingresos"];
const SALIDAS: Categoria[] = ["proveedores", "planilla", "gastos", "impuestos", "otros_egresos"];

export function GraficaFlujo({ meses }: { meses: MesCaja[] }) {
  const [caja, ancho] = useAncho();
  const [hoverIdx, setHover] = useState<number | null>(null);
  const [vista, setVista] = useState<Vista>("grafica");
  const hover = hoverIdx !== null && hoverIdx < meses.length ? hoverIdx : null;
  const entradas = meses.reduce((s, m) => s + m.entradas, 0);
  const salidas = meses.reduce((s, m) => s + m.salidas, 0);
  const titulo = "Entradas y salidas por mes";

  return (
    <div className={panel}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-slate-900">{titulo}</h3>
          <p className="mt-0.5 text-[11px] text-slate-500">Lo que entró y salió de bancos y caja, según los libros. Sin transferencias entre cuentas propias.</p>
        </div>
        <Alternar vista={vista} setVista={setVista} />
      </div>
      <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[11px]">
        <Leyenda color={COLOR.entrada} nombre="Entradas" valor={balCompact(entradas)} />
        <Leyenda color={COLOR.salida} nombre="Salidas" valor={balCompact(salidas)} />
        <span className="text-slate-500">
          Neto <span className={cn("font-semibold tabular-nums", entradas - salidas < 0 ? "text-rose-600" : "text-emerald-700")}>{balCompact(entradas - salidas)}</span>
        </span>
      </div>
      {vista === "tabla" ? (
        <TablaFlujo meses={meses} />
      ) : (
        <div ref={caja} className="relative mt-2" style={{ height: H }} onPointerLeave={(e) => e.pointerType === "mouse" && setHover(null)}>
          {ancho > 0 ? <PlanoFlujo meses={meses} ancho={ancho} hover={hover} setHover={setHover} titulo={titulo} /> : null}
        </div>
      )}
    </div>
  );
}

function PlanoFlujo({
  meses,
  ancho,
  hover,
  setHover,
  titulo,
}: {
  meses: MesCaja[];
  ancho: number;
  hover: number | null;
  setHover: (i: number | null) => void;
  titulo: string;
}) {
  const BASE = H - PAD_B;
  const marcas = marcasRango(0, Math.max(...meses.map((m) => Math.max(m.entradas, m.salidas))));
  const y = escalaY(marcas, PAD_T, BASE);
  const slot = (ancho - PAD_L - PAD_R) / Math.max(1, meses.length);
  const barW = Math.max(3, Math.min(18, slot * 0.3));
  const gap = barW < 5 ? 1 : 2;
  const grupoW = barW * 2 + gap;
  const centro = (i: number) => PAD_L + slot * i + slot / 2;
  const cadaN = etiquetaCada(meses.length, slot, 40);

  return (
    <>
      <svg
        width={ancho}
        height={H}
        className="block overflow-visible"
        role="img"
        aria-label={`${titulo}. ${meses.map((m) => `${mesLargo(m.mes)}: entradas ${balCompact(m.entradas)}, salidas ${balCompact(m.salidas)}`).join(". ")}`}
      >
        {marcas.map((v, k) => (
          <g key={v}>
            <line x1={PAD_L} x2={ancho - PAD_R} y1={y(v)} y2={y(v)} stroke={k === 0 ? "#E2E8F0" : "#F1F5F9"} />
            <text x={PAD_L - 8} y={y(v)} dy="0.32em" textAnchor="end" fontSize="11" fill="#94A3B8" className="tabular-nums">
              {fmtEje(v)}
            </text>
          </g>
        ))}
        {meses.map((m, i) => {
          const cx = centro(i);
          const xE = cx - grupoW / 2;
          const activo = hover === i;
          const conEtiqueta = i % cadaN === 0 || i === meses.length - 1;
          return (
            <g
              key={m.mes}
              tabIndex={0}
              role="img"
              aria-label={`${mesLargo(m.mes)}: entradas ${balCompact(m.entradas)}, salidas ${balCompact(m.salidas)}`}
              onPointerEnter={() => setHover(i)}
              onPointerDown={() => setHover(i)}
              onFocus={() => setHover(i)}
              onBlur={() => setHover(null)}
              className="outline-none"
            >
              <rect x={PAD_L + slot * i} y={0} width={slot} height={BASE} fill="transparent" />
              {activo ? <rect x={cx - Math.max(grupoW / 2 + 8, slot * 0.36)} y={PAD_T - 12} width={Math.max(grupoW + 16, slot * 0.72)} height={BASE - PAD_T + 12} rx="8" fill="#F1F5F9" /> : null}
              <g className="barra-crece pointer-events-none" style={{ animationDelay: `${Math.min(i, 24) * 22}ms` }} opacity={m.parcial ? 0.55 : 1}>
                {m.entradas > 0 ? <path d={barra(xE, barW, Math.min(y(m.entradas), BASE - 3), BASE, true)} fill={COLOR.entrada} /> : null}
                {m.salidas > 0 ? <path d={barra(xE + barW + gap, barW, Math.min(y(m.salidas), BASE - 3), BASE, true)} fill={COLOR.salida} /> : null}
              </g>
              {conEtiqueta ? (
                <text x={cx} y={H - 8} textAnchor="middle" fontSize="11" fill={activo ? "#0F172A" : "#64748B"} fontWeight={activo ? 600 : 400} className="pointer-events-none">
                  {mesCorto(m.mes)}
                </text>
              ) : null}
            </g>
          );
        })}
      </svg>
      {hover !== null ? <TipFlujo m={meses[hover]} cx={centro(hover)} mitad={grupoW / 2} ancho={ancho} /> : null}
    </>
  );
}

function TipFlujo({ m, cx, mitad, ancho }: { m: MesCaja; cx: number; mitad: number; ancho: number }) {
  const fila = (c: Categoria) =>
    m.categorias[c] ? (
      <p key={c} className="flex justify-between gap-2 pl-4 text-slate-300">
        <span>{CATEGORIAS[c].label}</span>
        <span className="tabular-nums">{balCompact(m.categorias[c]!)}</span>
      </p>
    ) : null;
  return (
    <div className="pointer-events-none absolute top-0 z-10 rounded-xl bg-slate-900 px-3 py-2.5 text-[11px] text-white shadow-xl ring-1 ring-white/10" style={{ left: posicionTip(cx, mitad, ancho, ANCHO_TIP), width: ANCHO_TIP }}>
      <p className="mb-1.5 flex justify-between font-semibold capitalize">
        <span>
          {mesLargo(m.mes)} {m.mes.slice(0, 4)}
        </span>
        {m.parcial ? <span className="text-[10px] font-medium normal-case text-slate-400">en curso</span> : null}
      </p>
      <p className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5">
          <Muestra color={COLOR.entrada} />
          Entradas
        </span>
        <span className="font-semibold tabular-nums">{balCompact(m.entradas)}</span>
      </p>
      {ENTRADAS.map(fila)}
      <p className="mt-1 flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5">
          <Muestra color={COLOR.salida} />
          Salidas
        </span>
        <span className="font-semibold tabular-nums">{balCompact(m.salidas)}</span>
      </p>
      {SALIDAS.map(fila)}
      <p className="mt-1.5 flex justify-between border-t border-white/10 pt-1.5">
        <span className="text-slate-300">Neto</span>
        <span className={cn("font-semibold tabular-nums", m.neto < 0 ? "text-rose-300" : "text-emerald-300")}>{balCompact(m.neto)}</span>
      </p>
      {m.internas > 0 ? <p className="mt-1 text-[10px] text-slate-400">Además, {balCompact(m.internas)} movidos entre cuentas propias.</p> : null}
    </div>
  );
}

function TablaFlujo({ meses }: { meses: MesCaja[] }) {
  return (
    <div className="mt-3 max-h-[300px] overflow-auto rounded-xl ring-1 ring-slate-100">
      <table className="w-full min-w-[520px] text-[12px]">
        <thead className="sticky top-0 bg-slate-50 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
          <tr>
            <th className="px-3 py-2 text-left">Mes</th>
            <th className="px-3 py-2 text-right">Entradas</th>
            <th className="px-3 py-2 text-right">Cobros</th>
            <th className="px-3 py-2 text-right">Salidas</th>
            <th className="px-3 py-2 text-right">Proveedores</th>
            <th className="px-3 py-2 text-right">Planilla</th>
            <th className="px-3 py-2 text-right">Neto</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100 tabular-nums">
          {meses.map((m) => (
            <tr key={m.mes} className={cn(m.parcial && "text-slate-400")}>
              <td className="px-3 py-2 capitalize text-slate-600">
                {mesLargo(m.mes)} {m.mes.slice(2, 4)}
                {m.parcial ? <span className="ml-1 text-[10px] normal-case">en curso</span> : null}
              </td>
              <td className="px-3 py-2 text-right text-emerald-700">{balCompact(m.entradas)}</td>
              <td className="px-3 py-2 text-right">{balCompact(m.categorias.cobros ?? 0)}</td>
              <td className="px-3 py-2 text-right text-rose-600">{balCompact(m.salidas)}</td>
              <td className="px-3 py-2 text-right">{balCompact(m.categorias.proveedores ?? 0)}</td>
              <td className="px-3 py-2 text-right">{balCompact(m.categorias.planilla ?? 0)}</td>
              <td className={cn("px-3 py-2 text-right font-semibold", m.neto < 0 ? "text-rose-600" : "text-slate-900")}>{balCompact(m.neto)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ── Saldo al cierre de cada mes ─────────────────────────────────────────────

export function GraficaSaldos({
  meses,
  cuentas,
  operativas,
  piso,
  hoy,
  hoyBanco,
}: {
  meses: MesCaja[];
  cuentas: VistaCuenta[];
  operativas: Set<string>;
  piso: number;
  hoy: string;
  /** El efectivo de hoy con los saldos subidos del banco, si alguna cuenta los tiene. */
  hoyBanco: number | null;
}) {
  const [caja, ancho] = useAncho();
  const [hoverIdx, setHover] = useState<number | null>(null);
  const [vista, setVista] = useState<Vista>("grafica");
  const serie = meses.map((m) => ({
    mes: m.mes,
    parcial: m.parcial,
    total: Math.round(Object.entries(m.cierre).reduce((s, [id, v]) => (operativas.has(id) ? s + v : s), 0) * 100) / 100,
    porCuenta: cuentas
      .filter((c) => operativas.has(c.id) && m.cierre[c.id] !== undefined)
      .map((c) => ({ nombre: c.nombre, saldo: m.cierre[c.id] }))
      .sort((a, b) => b.saldo - a.saldo),
  }));
  const hover = hoverIdx !== null && hoverIdx < serie.length ? hoverIdx : null;
  const titulo = "Efectivo neto al cierre de cada mes";

  return (
    <div className={panel}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-slate-900">{titulo}</h3>
          <p className="mt-0.5 text-[11px] text-slate-500">Bancos y caja sumados, en libros. Bajo cero es sobregiro; la raya roja es donde se acaba la línea.</p>
        </div>
        <Alternar vista={vista} setVista={setVista} />
      </div>
      <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[11px]">
        <Leyenda color={COLOR.saldo} nombre="En libros" raya="linea" valor={serie.length ? balCompact(serie[serie.length - 1].total) : undefined} />
        {hoyBanco !== null ? (
          <span className="inline-flex items-center gap-1.5 text-slate-500">
            <svg width="10" height="10" aria-hidden className="shrink-0">
              <circle cx="5" cy="5" r="3.5" fill="#fff" stroke={COLOR.banco} strokeWidth="2" />
            </svg>
            Hoy con lo del banco
            <span className="font-semibold tabular-nums text-slate-900">{balCompact(hoyBanco)}</span>
          </span>
        ) : null}
        {piso < 0 ? <Leyenda color={COLOR.piso} nombre="Límite de sobregiro" raya="punteada" valor={balCompact(piso)} /> : null}
      </div>
      {vista === "tabla" ? (
        <div className="mt-3 max-h-[300px] overflow-auto rounded-xl ring-1 ring-slate-100">
          <table className="w-full text-[12px] tabular-nums">
            <thead className="sticky top-0 bg-slate-50 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-3 py-2 text-left">Cierre</th>
                <th className="px-3 py-2 text-right">Efectivo neto</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {serie.map((s) => (
                <tr key={s.mes}>
                  <td className="px-3 py-2 capitalize text-slate-600">{s.parcial ? `hoy (${hoy})` : `${mesLargo(s.mes)} ${s.mes.slice(2, 4)}`}</td>
                  <td className={cn("px-3 py-2 text-right font-semibold", s.total < 0 ? "text-rose-600" : "text-slate-900")}>{balCompact(s.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div ref={caja} className="relative mt-2" style={{ height: H }} onPointerLeave={(e) => e.pointerType === "mouse" && setHover(null)}>
          {ancho > 0 && serie.length ? (
            <PlanoSaldos serie={serie} piso={piso} ancho={ancho} hover={hover} setHover={setHover} titulo={titulo} hoyBanco={hoyBanco} />
          ) : null}
        </div>
      )}
    </div>
  );
}

type PuntoSaldo = { mes: string; parcial: boolean; total: number; porCuenta: { nombre: string; saldo: number }[] };

function PlanoSaldos({
  serie,
  piso,
  ancho,
  hover,
  setHover,
  titulo,
  hoyBanco,
}: {
  serie: PuntoSaldo[];
  piso: number;
  ancho: number;
  hover: number | null;
  setHover: (i: number | null) => void;
  titulo: string;
  hoyBanco: number | null;
}) {
  const BASE = H - PAD_B;
  const banco = hoyBanco !== null && serie[serie.length - 1]?.parcial ? hoyBanco : null;
  const valores = [...serie.map((s) => s.total), ...(banco !== null ? [banco] : [])];
  const marcas = marcasRango(Math.min(...valores, piso < 0 ? piso : 0), Math.max(...valores));
  const y = escalaY(marcas, PAD_T, BASE);
  const slot = (ancho - PAD_L - PAD_R) / serie.length;
  const x = (i: number) => PAD_L + slot * i + slot / 2;
  const d = serie.map((s, i) => `${i ? "L" : "M"} ${x(i).toFixed(1)} ${y(s.total).toFixed(1)}`).join(" ");
  const cadaN = etiquetaCada(serie.length, slot, 40);
  const ultimo = serie.length - 1;
  return (
    <>
      <svg width={ancho} height={H} className="block overflow-visible" role="img" aria-label={`${titulo}. ${serie.map((s) => `${mesLargo(s.mes)}: ${balCompact(s.total)}`).join(". ")}`}>
        {marcas.map((v) => (
          <g key={v}>
            <line x1={PAD_L} x2={ancho - PAD_R} y1={y(v)} y2={y(v)} stroke={v === 0 ? COLOR.cero : "#F1F5F9"} strokeWidth={v === 0 ? 1.5 : 1} />
            <text x={PAD_L - 8} y={y(v)} dy="0.32em" textAnchor="end" fontSize="11" fill="#94A3B8" className="tabular-nums">
              {fmtEje(v)}
            </text>
          </g>
        ))}
        {piso < 0 ? <line x1={PAD_L} x2={ancho - PAD_R} y1={y(piso)} y2={y(piso)} stroke={COLOR.piso} strokeWidth="1.5" strokeDasharray="5 4" /> : null}
        {hover !== null ? <line x1={x(hover)} x2={x(hover)} y1={PAD_T - 8} y2={BASE} stroke="#CBD5E1" /> : null}
        <path d={d} fill="none" stroke={COLOR.saldo} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
        {serie.map((s, i) => (
          <g key={s.mes}>
            <circle
              cx={x(i)}
              cy={y(s.total)}
              r={hover === i ? 5 : 4}
              fill={s.total < 0 ? COLOR.salida : COLOR.saldo}
              stroke="#fff"
              strokeWidth="2"
            />
            <rect
              x={PAD_L + slot * i}
              y={0}
              width={slot}
              height={BASE}
              fill="transparent"
              tabIndex={0}
              role="img"
              aria-label={`${mesLargo(s.mes)}: ${balCompact(s.total)}`}
              onPointerEnter={() => setHover(i)}
              onPointerDown={() => setHover(i)}
              onFocus={() => setHover(i)}
              onBlur={() => setHover(null)}
              className="outline-none"
            />
            {i % cadaN === 0 || i === ultimo ? (
              <text x={x(i)} y={H - 8} textAnchor="middle" fontSize="11" fill={hover === i ? "#0F172A" : "#64748B"} fontWeight={hover === i ? 600 : 400} className="pointer-events-none">
                {s.parcial ? "hoy" : mesCorto(s.mes)}
              </text>
            ) : null}
          </g>
        ))}
        {banco !== null ? <circle cx={x(ultimo)} cy={y(banco)} r="5" fill="#fff" stroke={COLOR.banco} strokeWidth="2.5" className="pointer-events-none" /> : null}
        {hover === null ? (
          <text x={Math.min(x(ultimo), ancho - PAD_R - 30)} y={Math.min(y(serie[ultimo].total), banco !== null ? y(banco) : Infinity) - 10} textAnchor="middle" fontSize="11" fontWeight="600" fill="#475569" className="pointer-events-none tabular-nums">
            {balCompact(serie[ultimo].total)}
          </text>
        ) : null}
      </svg>
      {hover !== null ? (
        <div className="pointer-events-none absolute top-0 z-10 rounded-xl bg-slate-900 px-3 py-2.5 text-[11px] text-white shadow-xl ring-1 ring-white/10" style={{ left: posicionTip(x(hover), 6, ancho, ANCHO_TIP), width: ANCHO_TIP }}>
          <p className="mb-1.5 flex justify-between font-semibold capitalize">
            <span>{serie[hover].parcial ? "Hoy, en libros" : `Cierre de ${mesLargo(serie[hover].mes)}`}</span>
            <span className={cn("tabular-nums", serie[hover].total < 0 ? "text-rose-300" : "text-white")}>{balCompact(serie[hover].total)}</span>
          </p>
          {serie[hover].parcial && banco !== null ? (
            <p className="mb-1 flex justify-between text-emerald-300">
              <span>Con lo del banco</span>
              <span className="tabular-nums">{balCompact(banco)}</span>
            </p>
          ) : null}
          {serie[hover].porCuenta.map((c) => (
            <p key={c.nombre} className="flex justify-between gap-2 text-slate-300">
              <span className="truncate">{c.nombre}</span>
              <span className={cn("shrink-0 tabular-nums", c.saldo < 0 ? "text-rose-300" : "text-slate-100")}>{balCompact(c.saldo)}</span>
            </p>
          ))}
        </div>
      ) : null}
    </>
  );
}
