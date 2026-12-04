"use client";

import { useState } from "react";
import { ArrowDownLeft, ArrowUpRight, ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";
import { porVencimiento, diasEntre, type FotoFinanzas, type PorVencimiento } from "@/lib/finanzas/salud-core";
import type { Pendiente } from "@/lib/finanzas/reportes-core";
import { bal, balCompact } from "../proyectos/formato";
import { faltan, fechaCorta } from "./formato";

const TRAMOS: { k: keyof Omit<PorVencimiento, "total">; label: string }[] = [
  { k: "vencido", label: "Vencido" },
  { k: "d0_30", label: "Vence en 30 días" },
  { k: "d31_60", label: "31 a 60 días" },
  { k: "d61_90", label: "61 a 90 días" },
  { k: "d90mas", label: "Más de 90 días" },
];

/**
 * Lo que hay que pagar y lo que nos deben, por vencimiento y con los mismos
 * tramos de los dos lados, para leerlos uno contra el otro.
 */
export function Vencimientos({ foto, hoy }: { foto: FotoFinanzas; hoy: string }) {
  const totalAging = foto.cxp?.tramos.total ?? null;
  const pagar = foto.porPagar ? porVencimiento(foto.porPagar, hoy) : null;
  const otros = totalAging !== null && pagar ? Math.round((totalAging - pagar.total) * 100) / 100 : null;
  return (
    <section aria-label="Por pagar y por cobrar" className="grid grid-cols-1 gap-3 lg:grid-cols-2">
      <Lado
        titulo="Por pagar"
        subtitulo="Facturas de proveedores con saldo en QuickBooks"
        icono={<ArrowUpRight className="size-4" />}
        tono="salida"
        items={foto.porPagar}
        hoy={hoy}
        nota={
          otros !== null && Math.abs(otros) >= 1
            ? `El reporte de cuentas por pagar de QuickBooks suma ${balCompact(totalAging!)}: ${balCompact(otros)} no son facturas de proveedor (asientos de diario, anticipos) y no entran en la proyección.`
            : null
        }
      />
      <Lado
        titulo="Por cobrar"
        subtitulo="Facturas de clientes con saldo, sin EST ni las fechadas a futuro"
        icono={<ArrowDownLeft className="size-4" />}
        tono="entrada"
        items={foto.porCobrar}
        hoy={hoy}
        nota={null}
      />
    </section>
  );
}

function Lado({
  titulo,
  subtitulo,
  icono,
  tono,
  items,
  hoy,
  nota,
}: {
  titulo: string;
  subtitulo: string;
  icono: React.ReactNode;
  tono: "entrada" | "salida";
  items: Pendiente[] | null;
  hoy: string;
  nota: string | null;
}) {
  const [abierto, setAbierto] = useState(false);
  if (!items) {
    return (
      <div className="rounded-card border border-line bg-surface p-5 text-sm text-slate-500">
        <h2 className="font-semibold text-slate-900">{titulo}</h2>
        <p className="mt-1">No se pudo leer de QuickBooks en el último Actualizar.</p>
      </div>
    );
  }
  const v = porVencimiento(items, hoy);
  const max = Math.max(1, ...TRAMOS.map((t) => v[t.k]));
  const porNombre = new Map<string, { total: number; vencido: number; n: number }>();
  for (const p of items) {
    const x = porNombre.get(p.nombre) ?? { total: 0, vencido: 0, n: 0 };
    x.total += p.saldo;
    x.n++;
    if (p.vence && p.vence < hoy) x.vencido += p.saldo;
    porNombre.set(p.nombre, x);
  }
  const top = [...porNombre.entries()].sort((a, b) => b[1].total - a[1].total).slice(0, 6);
  const proximos = items.filter((p) => p.vence && p.vence >= hoy).slice(0, 8);
  const anio = hoy.slice(0, 4);

  return (
    <div className="rounded-card border border-line bg-surface p-4 shadow-[0_1px_2px_rgba(15,23,42,.04)] sm:p-5">
      <div className="flex items-start gap-3">
        <span className={cn("flex size-9 shrink-0 items-center justify-center rounded-xl", tono === "entrada" ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-600")}>
          {icono}
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold text-slate-900">{titulo}</h2>
          <p className="text-[11px] text-slate-500">{subtitulo}</p>
        </div>
        <div className="text-right">
          <p className="text-[20px] font-bold tabular-nums tracking-[-0.02em] text-slate-900">{balCompact(v.total)}</p>
          <p className="text-[11px] text-slate-500">{items.length} facturas</p>
        </div>
      </div>

      <ul className="mt-4 space-y-2">
        {TRAMOS.map((t) => (
          <li key={t.k} className="grid grid-cols-[112px_1fr_88px] items-center gap-2 text-[12px]">
            <span className={cn(t.k === "vencido" && v.vencido > 0 ? "font-semibold text-rose-700" : "text-slate-600")}>{t.label}</span>
            <span className="h-2.5 overflow-hidden rounded-full bg-slate-100" aria-hidden>
              <span
                className={cn("block h-full rounded-full", t.k === "vencido" ? "bg-rose-500" : "bg-slate-400")}
                style={{ width: `${(v[t.k] / max) * 100}%`, minWidth: v[t.k] > 0 ? 4 : 0 }}
              />
            </span>
            <span className={cn("text-right font-semibold tabular-nums", v[t.k] > 0 ? "text-slate-900" : "text-slate-300")}>{balCompact(v[t.k])}</span>
          </li>
        ))}
      </ul>

      {top.length ? (
        <div className="mt-4">
          <p className="mb-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-slate-500">{tono === "salida" ? "A quién se le debe más" : "Quién debe más"}</p>
          <ul className="divide-y divide-slate-100 text-[12px]">
            {top.map(([nombre, x]) => (
              <li key={nombre} className="flex items-center gap-2 py-1.5">
                <span className="min-w-0 flex-1 truncate text-slate-700" title={nombre}>
                  {nombre}
                </span>
                {x.vencido > 0 ? <span className="shrink-0 text-[11px] font-semibold text-rose-600">{balCompact(x.vencido)} vencido</span> : null}
                <span className="w-24 shrink-0 text-right font-semibold tabular-nums text-slate-900">{balCompact(x.total)}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {proximos.length ? (
        <div className="mt-3 border-t border-slate-100 pt-2">
          <button
            type="button"
            onClick={() => setAbierto((a) => !a)}
            aria-expanded={abierto}
            className="inline-flex min-h-8 items-center gap-1 text-[12px] font-semibold text-slate-600 hover:text-slate-900"
          >
            <ChevronDown className={cn("size-3.5 transition-transform", abierto && "rotate-180")} />
            Próximos vencimientos
          </button>
          {abierto ? (
            <ul className="mt-1 divide-y divide-slate-100 text-[12px]">
              {proximos.map((p) => (
                <li key={p.id} className="flex items-center gap-2 py-1.5">
                  <span className="w-14 shrink-0 text-slate-500">{fechaCorta(p.vence!, anio)}</span>
                  <span className="min-w-0 flex-1 truncate text-slate-700">
                    {p.nombre}
                    {p.doc ? <span className="text-slate-400"> · {p.doc}</span> : null}
                  </span>
                  <span className="shrink-0 text-[11px] text-slate-400">{faltan(diasEntre(hoy, p.vence!))}</span>
                  <span className="w-24 shrink-0 text-right font-semibold tabular-nums text-slate-900">{bal(p.saldo)}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      {nota ? <p className="mt-3 text-[11px] text-slate-500">{nota}</p> : null}
    </div>
  );
}
