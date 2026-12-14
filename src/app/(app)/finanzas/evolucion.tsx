"use client";

import { useMemo, useState } from "react";
import { ChartLine, Table2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { diasEntre, disponibleDe, evolucionBancos, sumarDias, type PuntoBanco, type VistaCuenta } from "@/lib/finanzas/salud-core";
import { bal, balCompact } from "../proyectos/formato";
import { fmtEje, posicionTip } from "../proyectos/grafica-core";
import { useAncho } from "../proyectos/grafica-mensual";
import { panel } from "./cuentas";
import { escalaY, marcasRango } from "./escala";
import { fechaCorta, nombreCorto } from "./formato";

const H = 260;
const PAD_L = 56;
const PAD_R = 16;
const PAD_T = 24;
const PAD_B = 28;
const ANCHO_TIP = 200;
const TINTA = "#0F172A";

type Punto = { fecha: string; disponible: number; saldo: number; origen?: PuntoBanco["origen"] };

/**
 * Cómo se movió lo disponible según los bancos: un punto por cada saldo que
 * se subió. Solo banco; la comparación con los libros está en el reporte de
 * QuickBooks.
 */
export function Evolucion({ cuentas, historias, hoy }: { cuentas: VistaCuenta[]; historias: Record<string, PuntoBanco[]>; hoy: string }) {
  const [elegida, setElegida] = useState<string>("total");
  const [vista, setVista] = useState<"grafica" | "tabla">("grafica");
  const anio = hoy.slice(0, 4);
  const total = useMemo(() => evolucionBancos(cuentas, historias), [cuentas, historias]);
  const cuenta = cuentas.find((c) => c.id === elegida) ?? null;
  const puntos = useMemo<Punto[]>(() => {
    if (!cuenta) return total;
    return (historias[cuenta.id] ?? []).map((p) => ({
      fecha: p.fecha,
      saldo: p.saldo,
      disponible: disponibleDe(cuenta.tipo, cuenta.limite, p.saldo, p.disponible),
      origen: p.origen,
    }));
  }, [cuenta, historias, total]);
  if (cuentas.length === 0) return null;
  const nombre = cuenta ? nombreCorto(cuenta.nombre) : "todos los bancos";

  return (
    <section aria-labelledby="titulo-evolucion" className={cn(panel, "p-5 sm:p-6")}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="titulo-evolucion" className="text-[15px] font-semibold text-slate-900">
            Cómo se ha movido lo disponible
          </h2>
          <p className="mt-0.5 text-[12px] text-slate-500">Un punto por cada saldo que se sube. Mientras más seguido se suban, más fiel la línea.</p>
        </div>
        <div className="inline-flex shrink-0 rounded-lg bg-slate-100 p-0.5" role="group" aria-label="Cómo ver los datos">
          {(
            [
              ["grafica", ChartLine, "Gráfica"],
              ["tabla", Table2, "Tabla"],
            ] as const
          ).map(([v, Icono, texto]) => (
            <button
              key={v}
              type="button"
              onClick={() => setVista(v)}
              aria-pressed={vista === v}
              className={cn(
                "inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-md px-2.5 text-[12px] font-semibold transition-colors",
                vista === v ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-700",
              )}
            >
              <Icono className="size-3.5" aria-hidden />
              {texto}
            </button>
          ))}
        </div>
      </div>

      <div className="mt-4 flex flex-wrap gap-1.5" role="group" aria-label="Qué cuenta ver">
        <Opcion activa={!cuenta} onClick={() => setElegida("total")}>
          Todos los bancos
        </Opcion>
        {cuentas.map((c) => (
          <Opcion key={c.id} activa={c.id === cuenta?.id} onClick={() => setElegida(c.id)}>
            {nombreCorto(c.nombre)}
          </Opcion>
        ))}
      </div>

      {puntos.length === 0 ? (
        <p className="mt-4 rounded-xl bg-slate-50 px-4 py-6 text-center text-[13px] text-slate-600">
          {cuenta
            ? `Todavía no se subió ningún saldo de ${nombre}.`
            : "Todavía no hay saldos subidos. Con el primero empieza la gráfica."}
        </p>
      ) : vista === "tabla" ? (
        <Tabla puntos={puntos} anio={anio} conOrigen={!!cuenta} />
      ) : (
        <>
          <Grafica key={elegida} puntos={puntos} hoy={hoy} anio={anio} nombre={nombre} />
          {puntos.length === 1 ? (
            <p className="mt-2 text-[12px] text-slate-500">Hay un solo saldo guardado. Con el próximo que se suba se empieza a ver la línea.</p>
          ) : null}
        </>
      )}
    </section>
  );
}

function Opcion({ activa, onClick, children }: { activa: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={activa}
      className={cn(
        "min-h-9 cursor-pointer rounded-full px-3.5 text-[12px] font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900",
        activa ? "bg-slate-900 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200",
      )}
    >
      {children}
    </button>
  );
}

function Grafica({ puntos, hoy, anio, nombre }: { puntos: Punto[]; hoy: string; anio: string; nombre: string }) {
  const [caja, ancho] = useAncho();
  const [hover, setHover] = useState<number | null>(null);

  // Desde el primer saldo (o dos semanas atrás, para que un punto solo no quede pegado al borde), con tope de un año.
  const tope = sumarDias(hoy, -365);
  const visibles = puntos.filter((p) => p.fecha >= tope);
  const primero = visibles[0]?.fecha ?? hoy;
  const inicio = [primero, sumarDias(hoy, -14)].sort()[0];
  const dias = Math.max(1, diasEntre(inicio, hoy));
  const marcas = marcasRango(Math.min(...visibles.map((p) => p.disponible), 0), Math.max(...visibles.map((p) => p.disponible), 0));
  const BASE = H - PAD_B;
  const y = escalaY(marcas, PAD_T, BASE);
  const plano = Math.max(1, ancho - PAD_L - PAD_R);
  const x = (f: string) => PAD_L + (diasEntre(inicio, f) / dias) * plano;
  const linea = visibles.map((p, i) => `${i ? "L" : "M"} ${x(p.fecha).toFixed(1)} ${y(p.disponible).toFixed(1)}`).join(" ");
  const ultimo = visibles[visibles.length - 1];
  const fechas = [0, 0.5, 1].map((t) => sumarDias(inicio, Math.round(t * dias)));

  function mover(clientX: number, rect: DOMRect) {
    const px = clientX - rect.left;
    let cerca = 0;
    visibles.forEach((p, i) => {
      if (Math.abs(x(p.fecha) - px) < Math.abs(x(visibles[cerca].fecha) - px)) cerca = i;
    });
    setHover(cerca);
  }

  const p = hover !== null && hover < visibles.length ? visibles[hover] : null;

  return (
    <div ref={caja} className="relative mt-3" style={{ height: H }} onPointerLeave={(e) => e.pointerType === "mouse" && setHover(null)}>
      {ancho > 0 && ultimo ? (
        <>
          <svg
            width={ancho}
            height={H}
            className="block touch-pan-y overflow-visible"
            role="img"
            aria-label={`Disponible en ${nombre}: ${visibles.map((q) => `${fechaCorta(q.fecha, anio)}, ${balCompact(q.disponible)}`).join("; ")}`}
            onPointerMove={(e) => mover(e.clientX, e.currentTarget.getBoundingClientRect())}
            onPointerDown={(e) => mover(e.clientX, e.currentTarget.getBoundingClientRect())}
          >
            {marcas.map((v) => (
              <g key={v}>
                <line x1={PAD_L} x2={ancho - PAD_R} y1={y(v)} y2={y(v)} stroke={v === 0 ? "#CBD5E1" : "#F1F5F9"} strokeWidth={v === 0 ? 1.5 : 1} />
                <text x={PAD_L - 8} y={y(v)} dy="0.32em" textAnchor="end" fontSize="11" fill="#64748B" className="tabular-nums">
                  {fmtEje(v)}
                </text>
              </g>
            ))}
            {fechas.map((f, i) => (
              <text key={f + i} x={x(f)} y={H - 8} textAnchor={i === 0 ? "start" : i === fechas.length - 1 ? "end" : "middle"} fontSize="11" fill="#64748B">
                {i === fechas.length - 1 ? "hoy" : fechaCorta(f, anio)}
              </text>
            ))}
            {/* Del último saldo a hoy no hay dato: la raya solo dice "lo último que se supo". */}
            {ultimo.fecha < hoy ? (
              <line x1={x(ultimo.fecha)} x2={x(hoy)} y1={y(ultimo.disponible)} y2={y(ultimo.disponible)} stroke="#94A3B8" strokeWidth="1.5" strokeDasharray="3 4" />
            ) : null}
            {p ? <line x1={x(p.fecha)} x2={x(p.fecha)} y1={PAD_T - 8} y2={BASE} stroke="#CBD5E1" /> : null}
            {visibles.length > 1 ? <path d={linea} fill="none" stroke={TINTA} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" /> : null}
            {visibles.map((q, i) => (
              <circle key={q.fecha} cx={x(q.fecha)} cy={y(q.disponible)} r={hover === i ? 6 : 4.5} fill={q.disponible < 0 ? "#E11D48" : TINTA} stroke="#fff" strokeWidth="2" />
            ))}
            {p === null ? (
              <text
                x={Math.max(PAD_L + 30, Math.min(x(ultimo.fecha), ancho - PAD_R - 34))}
                y={y(ultimo.disponible) - 12}
                textAnchor="middle"
                fontSize="12"
                fontWeight="600"
                fill="#0F172A"
                className="pointer-events-none tabular-nums"
              >
                {balCompact(ultimo.disponible)}
              </text>
            ) : null}
          </svg>
          {p ? (
            <div
              className="pointer-events-none absolute top-0 z-10 rounded-xl bg-slate-900 px-3 py-2.5 text-[12px] text-white shadow-xl ring-1 ring-white/10"
              style={{ left: posicionTip(x(p.fecha), 6, ancho, ANCHO_TIP), width: ANCHO_TIP }}
            >
              <p className="mb-1 font-semibold">{p.fecha === hoy ? "Hoy" : fechaCorta(p.fecha, anio)}</p>
              <p className="flex justify-between gap-2">
                <span className="text-slate-300">Disponible</span>
                <span className="font-semibold tabular-nums">{bal(p.disponible)}</span>
              </p>
              <p className="flex justify-between gap-2">
                <span className="text-slate-300">Saldo en el banco</span>
                <span className={cn("tabular-nums", p.saldo < 0 ? "text-rose-300" : "text-slate-100")}>{bal(p.saldo)}</span>
              </p>
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

function Tabla({ puntos, anio, conOrigen }: { puntos: Punto[]; anio: string; conOrigen: boolean }) {
  return (
    <div className="mt-4 max-h-[320px] overflow-auto rounded-xl ring-1 ring-slate-100">
      <table className="w-full min-w-[420px] text-[13px] tabular-nums">
        <thead className="sticky top-0 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
          <tr>
            <th scope="col" className="px-4 py-2.5 text-left">
              Fecha
            </th>
            {conOrigen ? (
              <th scope="col" className="px-4 py-2.5 text-left">
                De dónde
              </th>
            ) : null}
            <th scope="col" className="px-4 py-2.5 text-right">
              Saldo en el banco
            </th>
            <th scope="col" className="px-4 py-2.5 text-right">
              Disponible
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {[...puntos].reverse().map((q) => (
            <tr key={q.fecha}>
              <td className="px-4 py-2.5 text-slate-600">{fechaCorta(q.fecha, anio)}</td>
              {conOrigen ? <td className="px-4 py-2.5 text-slate-600">{q.origen === "conciliacion" ? "Conciliación" : "Captura"}</td> : null}
              <td className={cn("px-4 py-2.5 text-right", q.saldo < 0 ? "text-rose-600" : "text-slate-700")}>{bal(q.saldo)}</td>
              <td className={cn("px-4 py-2.5 text-right font-semibold", q.disponible < 0 ? "text-rose-600" : "text-slate-900")}>{bal(q.disponible)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
