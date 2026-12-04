"use client";

import { useMemo, useState } from "react";
import { ChartLine, Table2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { diasEntre, saldoAl, seguimientoBanco, sumarDias, type MesCaja, type SerieDiaria, type VistaCuenta } from "@/lib/finanzas/salud-core";
import type { SaldoGuardado } from "@/lib/finanzas/datos";
import { bal, balCompact } from "../proyectos/formato";
import { fmtEje, posicionTip } from "../proyectos/grafica-core";
import { useAncho } from "../proyectos/grafica-mensual";
import { escalaY, marcasRango } from "./escala";
import { fechaCorta } from "./formato";
import { COLOR } from "./graficas";

const H = 260;
const PAD_L = 56;
const PAD_R = 14;
const PAD_T = 18;
const PAD_B = 28;
const ANCHO_TIP = 210;
const LIBROS = "#64748B";

const corto = (nombre: string) => nombre.replace(/\s*-\s*cta\.?\s*corriente$/i, "").trim();

/** Libros por mes para una foto vieja sin saldos diarios: el cierre de cada mes en su último día. */
function serieMensual(meses: MesCaja[], id: string, hoy: string): SerieDiaria {
  return meses
    .filter((m) => m.cierre[id] !== undefined)
    .map((m) => {
      const [y, mm] = m.mes.split("-").map(Number);
      const fin = new Date(Date.UTC(y, mm, 0)).toISOString().slice(0, 10);
      return [m.parcial ? hoy : fin, m.cierre[id]] as [string, number];
    });
}

/**
 * Cada saldo que se sube del banco, en su fecha, al lado de lo que decían los
 * libros de QuickBooks ese mismo día. La distancia entre las dos líneas es lo
 * que el banco ya movió y QuickBooks todavía no tiene (o al revés).
 */
export function BancoVsLibros({
  cuentas,
  saldos,
  diarios,
  meses,
  hoy,
}: {
  cuentas: VistaCuenta[];
  saldos: Record<string, SaldoGuardado[]>;
  diarios: Record<string, SerieDiaria> | undefined;
  meses: MesCaja[];
  hoy: string;
}) {
  const inicial = cuentas.find((c) => (saldos[c.id]?.length ?? 0) > 0)?.id ?? cuentas[0]?.id ?? null;
  const [elegida, setElegida] = useState<string | null>(inicial);
  const [vista, setVista] = useState<"grafica" | "tabla">("grafica");
  const cuenta = cuentas.find((c) => c.id === elegida) ?? cuentas[0];
  const serie = useMemo(() => (cuenta ? diarios?.[cuenta.id] ?? serieMensual(meses, cuenta.id, hoy) : []), [cuenta, diarios, meses, hoy]);
  const puntos = useMemo(() => (cuenta ? seguimientoBanco(saldos[cuenta.id] ?? [], serie) : []), [cuenta, saldos, serie]);
  if (!cuenta) return null;
  const anio = hoy.slice(0, 4);

  return (
    <section aria-labelledby="titulo-seguimiento" className="rounded-card border border-line bg-surface p-4 shadow-[0_1px_2px_rgba(15,23,42,.04)] sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="titulo-seguimiento" className="text-sm font-semibold text-slate-900">
            Banco vs libros
          </h2>
          <p className="mt-0.5 text-[11px] text-slate-500">
            Cada saldo que se sube del banco queda guardado y aparece acá, al lado de lo que decían los libros de QuickBooks ese mismo día.
          </p>
        </div>
        <div className="inline-flex shrink-0 rounded-lg bg-slate-100 p-0.5" role="group" aria-label="Cómo ver los datos">
          {(
            [
              ["grafica", ChartLine, "Gráfica"],
              ["tabla", Table2, "Registro"],
            ] as const
          ).map(([v, Icono, nombre]) => (
            <button
              key={v}
              type="button"
              onClick={() => setVista(v)}
              aria-pressed={vista === v}
              className={cn(
                "inline-flex min-h-8 items-center gap-1 rounded-md px-2 text-[11px] font-semibold",
                vista === v ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-700",
              )}
            >
              <Icono className="size-3.5" />
              {nombre}
            </button>
          ))}
        </div>
      </div>

      <div className="mt-3 flex flex-wrap gap-1.5" role="group" aria-label="Cuenta">
        {cuentas.map((c) => (
          <button
            key={c.id}
            type="button"
            onClick={() => setElegida(c.id)}
            aria-pressed={c.id === cuenta.id}
            className={cn(
              "min-h-8 rounded-full px-3 text-[12px] font-semibold",
              c.id === cuenta.id ? "bg-slate-900 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200",
            )}
          >
            {corto(c.nombre)}
            <span className={cn("ml-1.5 tabular-nums", c.id === cuenta.id ? "text-slate-300" : "text-slate-400")}>{saldos[c.id]?.length ?? 0}</span>
          </button>
        ))}
      </div>

      <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-500">
        <span className="inline-flex items-center gap-1.5">
          <svg width="16" height="10" aria-hidden>
            <line x1="0" x2="16" y1="5" y2="5" stroke={COLOR.banco} strokeWidth="2" />
            <circle cx="8" cy="5" r="3.5" fill={COLOR.banco} stroke="#fff" strokeWidth="1.5" />
          </svg>
          Banco (lo subido)
        </span>
        <span className="inline-flex items-center gap-1.5">
          <svg width="16" height="10" aria-hidden>
            <path d="M0 7 H8 V3 H16" fill="none" stroke={LIBROS} strokeWidth="2" />
          </svg>
          Libros (QuickBooks)
        </span>
        {cuenta.tipo === "sobregiro" && cuenta.limite ? (
          <span className="inline-flex items-center gap-1.5">
            <svg width="16" height="10" aria-hidden>
              <line x1="0" x2="16" y1="5" y2="5" stroke={COLOR.piso} strokeWidth="1.5" strokeDasharray="4 3" />
            </svg>
            Límite de sobregiro
          </span>
        ) : null}
        {!diarios ? <span className="text-amber-700">Libros por mes: toca Actualizar para compararlos día a día.</span> : null}
      </div>

      {vista === "tabla" ? (
        <Registro puntos={puntos} anio={anio} />
      ) : (
        <Grafica key={cuenta.id} cuenta={cuenta} serie={serie} puntos={puntos} hoy={hoy} anio={anio} />
      )}

      {puntos.length === 0 ? (
        <p className="mt-2 rounded-lg bg-slate-50 px-3 py-2 text-[12px] text-slate-600">
          Todavía no se subió ningún saldo de {corto(cuenta.nombre)}. Cada uno que se suba con &ldquo;Saldo del banco&rdquo; queda en esta gráfica.
        </p>
      ) : null}
    </section>
  );
}

function Grafica({
  cuenta,
  serie,
  puntos,
  hoy,
  anio,
}: {
  cuenta: VistaCuenta;
  serie: SerieDiaria;
  puntos: ReturnType<typeof seguimientoBanco>;
  hoy: string;
  anio: string;
}) {
  const [caja, ancho] = useAncho();
  const [hover, setHover] = useState<{ fecha: string; punto: number | null } | null>(null);

  // Desde el primer saldo subido (o 30 días atrás, lo que sea antes), con tope de un año.
  const primero = puntos[0]?.fecha ?? hoy;
  const desde = [primero, sumarDias(hoy, -30)].sort()[0];
  const tope = sumarDias(hoy, -365);
  const inicio = desde < tope ? tope : desde;
  const dias = Math.max(1, diasEntre(inicio, hoy));
  const visibles = puntos.filter((p) => p.fecha >= inicio);
  const tramo: [string, number][] = [];
  const alInicio = saldoAl(serie, inicio);
  if (alInicio !== null) tramo.push([inicio, alInicio]);
  for (const [f, v] of serie) if (f > inicio && f <= hoy) tramo.push([f, v]);
  const alFinal = saldoAl(serie, hoy);
  if (alFinal !== null) tramo.push([hoy, alFinal]);

  const piso = cuenta.tipo === "sobregiro" && cuenta.limite ? -cuenta.limite : null;
  const valores = [...tramo.map((t) => t[1]), ...visibles.map((p) => p.banco), ...(piso !== null ? [piso] : [])];
  const marcas = marcasRango(Math.min(...valores, 0), Math.max(...valores, 0));
  const BASE = H - PAD_B;
  const y = escalaY(marcas, PAD_T, BASE);
  const ancho2 = Math.max(1, ancho - PAD_L - PAD_R);
  const x = (f: string) => PAD_L + (diasEntre(inicio, f) / dias) * ancho2;
  const fechaEn = (px: number) => sumarDias(inicio, Math.round(((px - PAD_L) / ancho2) * dias));

  let escalon = "";
  tramo.forEach(([f, v], i) => {
    escalon += i === 0 ? `M ${x(f).toFixed(1)} ${y(v).toFixed(1)}` : ` H ${x(f).toFixed(1)} V ${y(v).toFixed(1)}`;
  });
  const linea = visibles.map((p, i) => `${i ? "L" : "M"} ${x(p.fecha).toFixed(1)} ${y(p.banco).toFixed(1)}`).join(" ");
  const etiquetas = [0, 0.25, 0.5, 0.75, 1].map((t) => sumarDias(inicio, Math.round(t * dias)));

  function mover(clientX: number, rect: DOMRect) {
    const px = clientX - rect.left;
    let cerca: number | null = null;
    let mejor = 14;
    visibles.forEach((p, i) => {
      const d = Math.abs(x(p.fecha) - px);
      if (d < mejor) {
        mejor = d;
        cerca = i;
      }
    });
    const fecha = cerca !== null ? visibles[cerca].fecha : fechaEn(Math.max(PAD_L, Math.min(ancho - PAD_R, px)));
    setHover({ fecha, punto: cerca });
  }

  const p = hover?.punto != null ? visibles[hover.punto] : null;
  const librosHover = hover ? saldoAl(serie, hover.fecha) : null;

  return (
    <div ref={caja} className="relative mt-2" style={{ height: H }} onPointerLeave={(e) => e.pointerType === "mouse" && setHover(null)}>
      {ancho > 0 ? (
        <>
          <svg
            width={ancho}
            height={H}
            className="block touch-pan-y overflow-visible"
            role="img"
            aria-label={`${cuenta.nombre}: ${visibles.length} saldos del banco. ${visibles
              .map((q) => `${fechaCorta(q.fecha, anio)}: banco ${balCompact(q.banco)}${q.libros !== null ? `, libros ${balCompact(q.libros)}` : ""}`)
              .join(". ")}`}
            onPointerMove={(e) => mover(e.clientX, e.currentTarget.getBoundingClientRect())}
            onPointerDown={(e) => mover(e.clientX, e.currentTarget.getBoundingClientRect())}
          >
            {marcas.map((v) => (
              <g key={v}>
                <line x1={PAD_L} x2={ancho - PAD_R} y1={y(v)} y2={y(v)} stroke={v === 0 ? COLOR.cero : "#F1F5F9"} strokeWidth={v === 0 ? 1.5 : 1} />
                <text x={PAD_L - 8} y={y(v)} dy="0.32em" textAnchor="end" fontSize="11" fill="#94A3B8" className="tabular-nums">
                  {fmtEje(v)}
                </text>
              </g>
            ))}
            {etiquetas.map((f, i) => (
              <text key={f + i} x={x(f)} y={H - 8} textAnchor={i === 0 ? "start" : i === etiquetas.length - 1 ? "end" : "middle"} fontSize="11" fill="#64748B">
                {i === etiquetas.length - 1 ? "hoy" : fechaCorta(f, anio)}
              </text>
            ))}
            {piso !== null ? <line x1={PAD_L} x2={ancho - PAD_R} y1={y(piso)} y2={y(piso)} stroke={COLOR.piso} strokeWidth="1.5" strokeDasharray="5 4" /> : null}
            {hover ? <line x1={x(hover.fecha)} x2={x(hover.fecha)} y1={PAD_T - 6} y2={BASE} stroke="#CBD5E1" /> : null}
            <path d={escalon} fill="none" stroke={LIBROS} strokeWidth="2" strokeLinejoin="round" />
            {visibles.length > 1 ? <path d={linea} fill="none" stroke={COLOR.banco} strokeWidth="2" strokeLinejoin="round" /> : null}
            {visibles.map((q, i) => (
              <circle key={q.fecha} cx={x(q.fecha)} cy={y(q.banco)} r={hover?.punto === i ? 6 : 4.5} fill={COLOR.banco} stroke="#fff" strokeWidth="2" />
            ))}
          </svg>
          {hover ? (
            <div
              className="pointer-events-none absolute top-0 z-10 rounded-xl bg-slate-900 px-3 py-2.5 text-[11px] text-white shadow-xl ring-1 ring-white/10"
              style={{ left: posicionTip(x(hover.fecha), 6, ancho, ANCHO_TIP), width: ANCHO_TIP }}
            >
              <p className="mb-1 font-semibold">{hover.fecha === hoy ? "Hoy" : fechaCorta(hover.fecha, anio)}</p>
              {p ? (
                <p className="flex justify-between">
                  <span className="text-emerald-300">Banco</span>
                  <span className="font-semibold tabular-nums">{bal(p.banco)}</span>
                </p>
              ) : null}
              <p className="flex justify-between">
                <span className="text-slate-300">Libros ese día</span>
                <span className="tabular-nums">{librosHover !== null ? bal(librosHover) : "—"}</span>
              </p>
              {p && p.diferencia !== null ? (
                <p className="mt-1 flex justify-between border-t border-white/10 pt-1">
                  <span className="text-slate-300">Diferencia</span>
                  <span className={cn("font-semibold tabular-nums", p.diferencia < 0 ? "text-rose-300" : "text-emerald-300")}>
                    {p.diferencia > 0 ? "+" : ""}
                    {bal(p.diferencia)}
                  </span>
                </p>
              ) : null}
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

function Registro({ puntos, anio }: { puntos: ReturnType<typeof seguimientoBanco>; anio: string }) {
  if (!puntos.length) return null;
  return (
    <div className="mt-3 max-h-[320px] overflow-auto rounded-xl ring-1 ring-slate-100">
      <table className="w-full min-w-[440px] text-[12px] tabular-nums">
        <thead className="sticky top-0 bg-slate-50 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
          <tr>
            <th className="px-3 py-2 text-left">Fecha</th>
            <th className="px-3 py-2 text-right">Banco</th>
            <th className="px-3 py-2 text-right">Libros ese día</th>
            <th className="px-3 py-2 text-right">Diferencia</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {[...puntos].reverse().map((q) => (
            <tr key={q.fecha}>
              <td className="px-3 py-2 text-slate-600">{fechaCorta(q.fecha, anio)}</td>
              <td className={cn("px-3 py-2 text-right font-semibold", q.banco < 0 ? "text-rose-600" : "text-slate-900")}>{bal(q.banco)}</td>
              <td className="px-3 py-2 text-right text-slate-600">{q.libros !== null ? bal(q.libros) : "—"}</td>
              <td className={cn("px-3 py-2 text-right", q.diferencia === null ? "text-slate-300" : q.diferencia < 0 ? "text-rose-600" : "text-emerald-700")}>
                {q.diferencia === null ? "—" : `${q.diferencia > 0 ? "+" : ""}${bal(q.diferencia)}`}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
