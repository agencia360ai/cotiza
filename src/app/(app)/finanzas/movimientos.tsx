"use client";

import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";
import { CATEGORIAS, type Categoria, type MovimientoCat } from "@/lib/finanzas/salud-core";
import type { CuentaBanco } from "@/lib/finanzas/reportes-core";
import { bal } from "../proyectos/formato";
import { fechaCorta } from "./formato";

type Filtro = "todo" | "entradas" | "salidas" | "internas";

/** Los últimos movimientos en libros de las cuentas a la vista, para revisar de dónde sale un número. */
export function Movimientos({ movimientos, cuentas }: { movimientos: MovimientoCat[]; cuentas: CuentaBanco[] }) {
  const [abierto, setAbierto] = useState(false);
  const [filtro, setFiltro] = useState<Filtro>("todo");
  if (!movimientos.length) return null;
  const nombre = new Map(cuentas.map((c) => [c.id, c.nombre]));
  const visibles = movimientos.filter((m) =>
    filtro === "todo" ? true : filtro === "internas" ? m.categoria === "interna" : m.categoria !== "interna" && (filtro === "entradas" ? m.monto > 0 : m.monto < 0),
  );
  const anio = new Date().getFullYear().toString();

  return (
    <section aria-labelledby="titulo-movs" className="rounded-card border border-line bg-surface shadow-[0_1px_2px_rgba(15,23,42,.04)]">
      <button
        type="button"
        onClick={() => setAbierto((a) => !a)}
        aria-expanded={abierto}
        className="flex min-h-12 w-full items-center gap-2 px-4 py-3 text-left sm:px-5"
      >
        <ChevronDown className={cn("size-4 text-slate-400 transition-transform", abierto && "rotate-180")} />
        <h2 id="titulo-movs" className="text-sm font-semibold text-slate-900">
          Últimos movimientos en libros
        </h2>
        <span className="text-[11px] text-slate-500">({movimientos.length})</span>
      </button>
      {abierto ? (
        <div className="border-t border-slate-100 px-4 pb-4 sm:px-5">
          <div className="flex flex-wrap gap-1.5 py-3" role="group" aria-label="Filtrar movimientos">
            {(
              [
                ["todo", "Todos"],
                ["entradas", "Entradas"],
                ["salidas", "Salidas"],
                ["internas", "Entre cuentas"],
              ] as const
            ).map(([k, t]) => (
              <button
                key={k}
                type="button"
                onClick={() => setFiltro(k)}
                aria-pressed={filtro === k}
                className={cn(
                  "min-h-8 rounded-full px-3 text-[12px] font-semibold",
                  filtro === k ? "bg-slate-900 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200",
                )}
              >
                {t}
              </button>
            ))}
          </div>
          <div className="max-h-[420px] overflow-auto rounded-xl ring-1 ring-slate-100">
            <table className="w-full min-w-[640px] text-[12px]">
              <thead className="sticky top-0 bg-slate-50 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-3 py-2 text-left">Fecha</th>
                  <th className="px-3 py-2 text-left">Cuenta</th>
                  <th className="px-3 py-2 text-left">Detalle</th>
                  <th className="px-3 py-2 text-left">Tipo</th>
                  <th className="px-3 py-2 text-right">Monto</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {visibles.map((m, i) => (
                  <tr key={`${m.cuenta}-${m.txn ?? i}-${i}`} className="hover:bg-slate-50/70">
                    <td className="whitespace-nowrap px-3 py-2 text-slate-500">{fechaCorta(m.fecha, anio)}</td>
                    <td className="max-w-[160px] truncate px-3 py-2 text-slate-600" title={nombre.get(m.cuenta)}>
                      {nombre.get(m.cuenta) ?? m.cuenta}
                    </td>
                    <td className="max-w-[280px] truncate px-3 py-2 text-slate-700" title={[m.nombre, m.memo].filter(Boolean).join(" · ")}>
                      {m.nombre || m.memo || m.tipo}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2 text-slate-500">{CATEGORIAS[m.categoria as Categoria]?.label ?? m.tipo}</td>
                    <td className={cn("whitespace-nowrap px-3 py-2 text-right font-semibold tabular-nums", m.monto < 0 ? "text-rose-600" : "text-emerald-700")}>
                      {bal(m.monto)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
    </section>
  );
}
