"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ArrowLeft, BookOpen, Info, Loader2, RefreshCw, TriangleAlert } from "lucide-react";
import { cn } from "@/lib/utils";
import type { DatosFinanzas } from "@/lib/finanzas/datos";
import {
  esOperativa,
  liquidez,
  mesesDeCobertura,
  porVencimiento,
  promedioMensual,
  proyectar,
  salidaRecurrente,
  soloCuentas,
  type FotoFinanzas,
  type VistaCuenta,
} from "@/lib/finanzas/salud-core";
import { bal, balCompact } from "../proyectos/formato";
import { actualizarFinanzas } from "./actions";
import { panel } from "./cuentas";
import { enLista, fechaCorta, mesLargo, nombreCorto } from "./formato";
import { GraficaFlujo, GraficaSaldos } from "./graficas";
import { Movimientos } from "./movimientos";
import { GraficaProyeccion } from "./proyeccion";
import { BancoVsLibros } from "./seguimiento";
import { Vencimientos } from "./vencimientos";
import { vistasDe } from "./vistas";

/**
 * Lo que dicen los libros de QuickBooks, aparte del chequeo de salud: acá sí
 * se comparan con el banco, y de acá salen lo por cobrar, lo por pagar y la
 * proyección.
 */
export function ReporteQuickBooks({ datos, hoy }: { datos: DatosFinanzas; hoy: string }) {
  const router = useRouter();
  const [actualizando, startActualizar] = useTransition();
  const [rango, setRango] = useState<6 | 12>(6);
  const foto = datos.foto;

  const vistas = useMemo(() => vistasDe(datos, hoy), [datos, hoy]);
  const liq = useMemo(() => liquidez(vistas), [vistas]);
  const cuentas = useMemo(() => vistas.filter((v) => v.visible && esOperativa(v.tipo)), [vistas]);
  const operativas = useMemo(() => new Set(cuentas.map((v) => v.id)), [cuentas]);
  // El flujo es el de las cuentas que cuentan: una cuenta puente (Caja General)
  // mueve mucho sin ser plata que entra o sale.
  const meses = useMemo(() => (foto ? soloCuentas(foto.meses, operativas) : []), [foto, operativas]);
  const salidas = useMemo(() => promedioMensual(meses, (m) => m.salidas), [meses]);
  const recurrente = useMemo(() => promedioMensual(meses, salidaRecurrente), [meses]);
  // La proyección arranca de lo que hay en el banco, no de los libros.
  const proyeccion = useMemo(
    () =>
      foto && liq.conDato > 0
        ? proyectar({
            hoy,
            inicio: liq.efectivo,
            piso: -liq.linea,
            porCobrar: foto.porCobrar ?? [],
            porPagar: foto.porPagar ?? [],
            recurrenteMensual: recurrente.monto,
          })
        : null,
    [foto, hoy, liq.conDato, liq.efectivo, liq.linea, recurrente.monto],
  );

  function actualizar() {
    startActualizar(async () => {
      const r = await actualizarFinanzas();
      if (!r.ok) {
        toast.error(r.error);
        return;
      }
      if (r.errores.length) toast.warning(`Actualizado, con ${r.errores.length} aviso${r.errores.length === 1 ? "" : "s"}: ${r.errores[0]}`);
      else toast.success("Libros actualizados desde QuickBooks");
      router.refresh();
    });
  }

  return (
    <>
      <header className="sticky top-0 z-20 border-b border-line bg-canvas/90 px-4 py-4 backdrop-blur md:px-8">
        <div className="mx-auto flex max-w-[1280px] flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <Link
              href="/finanzas"
              className="-ml-1 inline-flex min-h-8 items-center gap-1 rounded-md px-1 text-[12px] font-semibold text-slate-500 transition-colors hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-slate-900"
            >
              <ArrowLeft className="size-3.5" aria-hidden />
              Salud financiera
            </Link>
            <h1 className="text-[21px] font-bold tracking-[-0.03em] text-slate-900">Reporte de QuickBooks</h1>
            <p className="text-[13px] text-slate-500">
              {datos.actualizado
                ? `Libros leídos el ${new Date(datos.actualizado).toLocaleString("es-PA", { timeZone: "America/Panama", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}`
                : "Lo que dicen los libros"}
            </p>
          </div>
          <button
            type="button"
            onClick={actualizar}
            disabled={actualizando || !!datos.falta}
            className="inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-xl bg-slate-900 px-4 text-[13px] font-semibold text-white shadow-sm transition-colors hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900 disabled:cursor-default disabled:opacity-60"
          >
            {actualizando ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <RefreshCw className="size-4" aria-hidden />}
            {actualizando ? "Leyendo QuickBooks…" : "Actualizar"}
          </button>
        </div>
      </header>

      <div className="mx-auto max-w-[1280px] space-y-8 px-4 py-6 md:px-8 md:py-8">
        {datos.falta ? (
          <div role="alert" className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-[13px] text-rose-900">
            <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
            <div>{datos.falta}</div>
          </div>
        ) : null}

        {!foto && !datos.falta ? (
          <div className={cn(panel, "flex flex-col items-center px-6 py-14 text-center")}>
            <div className="flex size-12 items-center justify-center rounded-2xl bg-slate-900 text-white">
              <BookOpen className="size-6" aria-hidden />
            </div>
            <h2 className="mt-4 text-lg font-semibold text-slate-900">Todavía no se leyó QuickBooks</h2>
            <p className="mt-1 max-w-md text-[13px] leading-relaxed text-slate-500">
              Actualizar trae las cuentas de banco, sus movimientos de los últimos 12 meses y las facturas abiertas de clientes y proveedores. Tarda alrededor de un minuto.
            </p>
          </div>
        ) : null}

        {foto ? (
          <>
            <p className="flex items-start gap-2.5 rounded-xl border border-line bg-white px-4 py-3 text-[13px] leading-relaxed text-slate-600">
              <Info className="mt-0.5 size-4 shrink-0 text-slate-400" aria-hidden />
              <span>
                Esto es lo que tiene registrado QuickBooks, y puede no coincidir con el banco. El chequeo de{" "}
                <Link href="/finanzas" className="font-semibold text-blue-700 hover:underline">
                  Salud financiera
                </Link>{" "}
                usa solo los saldos del banco; nada de este reporte suma allá.
              </span>
            </p>

            <Indicadores foto={foto} cuentas={cuentas} disponible={liq.conDato > 0 ? liq.disponible : null} salidas={salidas} hoy={hoy} />

            <LibrosContraBanco cuentas={cuentas} fotoHoy={foto.hoy} hoy={hoy} />

            <BancoVsLibros cuentas={cuentas} saldos={datos.saldos} diarios={foto.diarios} meses={foto.meses} hoy={hoy} />

            <section aria-labelledby="titulo-meses">
              <div className="mb-4 flex flex-wrap items-end justify-between gap-2">
                <div>
                  <h2 id="titulo-meses" className="text-[15px] font-semibold text-slate-900">
                    Mes a mes en libros
                  </h2>
                  <p className="mt-0.5 text-[12px] text-slate-500">Lo que QuickBooks registró en las cuentas a la vista.</p>
                </div>
                <div className="inline-flex rounded-lg bg-slate-100 p-0.5" role="group" aria-label="Meses a mostrar">
                  {([6, 12] as const).map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => setRango(n)}
                      aria-pressed={rango === n}
                      className={cn(
                        "min-h-9 cursor-pointer rounded-md px-3 text-[12px] font-semibold transition-colors",
                        rango === n ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-700",
                      )}
                    >
                      {n} meses
                    </button>
                  ))}
                </div>
              </div>
              <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
                <GraficaFlujo meses={meses.slice(-rango)} />
                <GraficaSaldos
                  meses={meses.slice(-rango)}
                  cuentas={vistas}
                  operativas={operativas}
                  piso={-liq.linea}
                  hoy={hoy}
                  hoyBanco={liq.conDato > 0 ? liq.efectivo : null}
                />
              </div>
            </section>

            <Vencimientos foto={foto} hoy={hoy} />

            {proyeccion ? (
              <>
                {liq.sinDato.length ? (
                  <p role="status" className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-[13px] leading-relaxed text-amber-950">
                    <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
                    <span>
                      Falta el saldo del banco de {enLista(liq.sinDato.map(nombreCorto))}: la proyección arranca sin {liq.sinDato.length === 1 ? "esa cuenta" : "esas cuentas"}.
                    </span>
                  </p>
                ) : null}
                <GraficaProyeccion
                  p={proyeccion}
                  hoy={hoy}
                  linea={liq.linea}
                  recurrente={recurrente}
                  sinCobrar={foto.porCobrar === null}
                  sinPagar={foto.porPagar === null}
                />
              </>
            ) : (
              <p className={cn(panel, "px-5 py-4 text-[13px] leading-relaxed text-slate-600")}>
                <span className="font-semibold text-slate-900">Proyección de caja a 90 días.</span> Arranca de lo que hay en los bancos: sube el saldo de al menos una cuenta en{" "}
                <Link href="/finanzas" className="font-semibold text-blue-700 hover:underline">
                  Salud financiera
                </Link>{" "}
                para verla.
              </p>
            )}

            <Movimientos movimientos={foto.recientes.filter((m) => operativas.has(m.cuenta))} cuentas={foto.cuentas} />

            <Notas foto={foto} />
          </>
        ) : null}
      </div>
    </>
  );
}

// ── Indicadores ─────────────────────────────────────────────────────────────

function Tile({ titulo, valor, tono, children }: { titulo: string; valor: string; tono?: "rose"; children: React.ReactNode }) {
  return (
    <div className={cn(panel, "flex flex-col p-5")}>
      <p className="text-[13px] font-medium text-slate-600">{titulo}</p>
      <p className={cn("mt-2 text-[26px] font-bold leading-none tracking-[-0.025em]", tono === "rose" ? "text-rose-600" : "text-slate-900")}>{valor}</p>
      <p className="mt-2.5 text-[12px] leading-relaxed text-slate-500">{children}</p>
    </div>
  );
}

function Indicadores({
  foto,
  cuentas,
  disponible,
  salidas,
  hoy,
}: {
  foto: FotoFinanzas;
  cuentas: VistaCuenta[];
  disponible: number | null;
  salidas: { monto: number; meses: string[] };
  hoy: string;
}) {
  const libros = Math.round(cuentas.reduce((s, c) => s + c.libros, 0) * 100) / 100;
  const cobrar = foto.porCobrar ? porVencimiento(foto.porCobrar, hoy) : null;
  const pagar = foto.porPagar ? porVencimiento(foto.porPagar, hoy) : null;
  const cobertura = disponible === null ? null : mesesDeCobertura(disponible, salidas.monto);
  return (
    <section aria-label="Resumen de libros" className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
      <Tile titulo="Saldo en libros" valor={balCompact(libros)} tono={libros < 0 ? "rose" : undefined}>
        Suma de las cuentas a la vista, según QuickBooks al {fechaCorta(foto.hoy, hoy.slice(0, 4))}.
      </Tile>
      <Tile titulo="Por cobrar" valor={cobrar ? balCompact(cobrar.total) : "—"}>
        {cobrar ? (
          cobrar.vencido > 0 ? (
            <>
              <span className="font-semibold text-rose-700">{balCompact(cobrar.vencido)} vencidos</span> de {foto.porCobrar!.length} facturas de clientes.
            </>
          ) : (
            `${foto.porCobrar!.length} facturas de clientes, nada vencido.`
          )
        ) : (
          "No se pudo leer en el último Actualizar."
        )}
      </Tile>
      <Tile titulo="Por pagar" valor={pagar ? balCompact(pagar.total) : "—"}>
        {pagar ? (
          pagar.vencido > 0 ? (
            <>
              <span className="font-semibold text-rose-700">{balCompact(pagar.vencido)} vencidos</span> de {foto.porPagar!.length} facturas de proveedores.
            </>
          ) : (
            `${foto.porPagar!.length} facturas de proveedores, nada vencido.`
          )
        ) : (
          "No se pudo leer en el último Actualizar."
        )}
      </Tile>
      <Tile titulo="Cobertura" valor={cobertura === null ? "—" : `${cobertura.toLocaleString("es-PA")} ${cobertura === 1 ? "mes" : "meses"}`}>
        {salidas.meses.length
          ? `Lo disponible en bancos, al ritmo de salida de ${balCompact(salidas.monto)} al mes (promedio de ${salidas.meses.map(mesLargo).join(", ")}).`
          : "Hace falta al menos un mes cerrado de movimientos."}
      </Tile>
    </section>
  );
}

/** Cada cuenta: lo que dice QuickBooks al lado de lo que dijo el banco, y la diferencia. */
function LibrosContraBanco({ cuentas, fotoHoy, hoy }: { cuentas: VistaCuenta[]; fotoHoy: string; hoy: string }) {
  const anio = hoy.slice(0, 4);
  const conBanco = cuentas.filter((c) => c.saldo !== null);
  const totalLibros = cuentas.reduce((s, c) => s + c.libros, 0);
  const totalBanco = conBanco.reduce((s, c) => s + (c.saldo ?? 0), 0);
  const totalDif = conBanco.reduce((s, c) => s + (c.diferencia ?? 0), 0);
  return (
    <section aria-labelledby="titulo-libros" className={panel}>
      <div className="px-5 pb-3 pt-5 sm:px-6">
        <h2 id="titulo-libros" className="text-[15px] font-semibold text-slate-900">
          Libros contra banco
        </h2>
        <p className="mt-0.5 text-[12px] text-slate-500">
          La diferencia son movimientos que el banco ya hizo y QuickBooks todavía no tiene registrados, o al revés.
        </p>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[560px] text-[13px] tabular-nums">
          <thead className="border-y border-slate-100 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            <tr>
              <th scope="col" className="px-5 py-2.5 text-left sm:px-6">
                Cuenta
              </th>
              <th scope="col" className="px-4 py-2.5 text-right">
                Libros ({fechaCorta(fotoHoy, anio)})
              </th>
              <th scope="col" className="px-4 py-2.5 text-right">
                Banco
              </th>
              <th scope="col" className="px-5 py-2.5 text-right sm:px-6">
                Diferencia
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {cuentas.map((c) => (
              <tr key={c.id}>
                <th scope="row" className="px-5 py-3 text-left font-medium text-slate-800 sm:px-6">
                  {nombreCorto(c.nombre)}
                </th>
                <td className={cn("px-4 py-3 text-right", c.libros < 0 ? "text-rose-600" : "text-slate-700")}>{bal(c.libros)}</td>
                <td className="px-4 py-3 text-right">
                  {c.saldo !== null && c.dato ? (
                    <>
                      <span className={cn("font-semibold", c.saldo < 0 ? "text-rose-600" : "text-slate-900")}>{bal(c.saldo)}</span>
                      <span className="ml-1.5 text-[12px] text-slate-500">{fechaCorta(c.dato.fecha, anio)}</span>
                    </>
                  ) : (
                    <span className="text-slate-400">Sin saldo subido</span>
                  )}
                </td>
                <td className={cn("px-5 py-3 text-right font-semibold sm:px-6", c.diferencia === null ? "text-slate-300" : Math.abs(c.diferencia) < 0.01 ? "text-slate-500" : "text-slate-900")}>
                  {c.diferencia === null ? "—" : `${c.diferencia > 0 ? "+" : ""}${bal(c.diferencia)}`}
                </td>
              </tr>
            ))}
          </tbody>
          {cuentas.length > 1 ? (
            <tfoot className="border-t border-slate-200 bg-slate-50/60 font-semibold">
              <tr>
                <th scope="row" className="px-5 py-3 text-left text-slate-900 sm:px-6">
                  Total
                </th>
                <td className={cn("px-4 py-3 text-right", totalLibros < 0 ? "text-rose-600" : "text-slate-900")}>{bal(totalLibros)}</td>
                <td className={cn("px-4 py-3 text-right", totalBanco < 0 ? "text-rose-600" : "text-slate-900")}>{conBanco.length ? bal(totalBanco) : "—"}</td>
                <td className="px-5 py-3 text-right text-slate-900 sm:px-6">{conBanco.length ? `${totalDif > 0 ? "+" : ""}${bal(totalDif)}` : "—"}</td>
              </tr>
            </tfoot>
          ) : null}
        </table>
      </div>
      {conBanco.length < cuentas.length && conBanco.length > 0 ? (
        <p className="px-5 py-3 text-[12px] text-slate-500 sm:px-6">El total del banco y la diferencia solo suman las cuentas con saldo subido.</p>
      ) : null}
    </section>
  );
}

function Notas({ foto }: { foto: FotoFinanzas }) {
  const c = foto.conciliaciones;
  return (
    <section aria-label="Notas" className="space-y-1.5 text-[12px] leading-relaxed text-slate-500">
      <p>
        {c.herramienta
          ? c.error
            ? `Conciliaciones de QuickBooks (${c.herramienta}): ${c.error}. Mientras tanto, súbelas como reporte o a mano.`
            : `Conciliaciones de QuickBooks (${c.herramienta}): ${c.filas.length} leídas en el último Actualizar.`
          : "El conector de QuickBooks no trae conciliaciones: se suben en Salud financiera con el botón Conciliación (el PDF del reporte o a mano)."}
      </p>
      <p>
        Libros: saldos y movimientos de QuickBooks desde {fechaCorta(foto.desde)}. Las transferencias entre cuentas propias no cuentan como entrada ni salida.
      </p>
      {foto.errores.map((e) => (
        <p key={e} className="text-amber-800">
          {e}
        </p>
      ))}
    </section>
  );
}
