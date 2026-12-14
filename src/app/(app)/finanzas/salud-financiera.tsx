"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ArrowRight, BookOpen, CircleCheck, Clock3, Eye, EyeOff, FileCheck2, Landmark, Loader2, RefreshCw, TriangleAlert, Upload } from "lucide-react";
import { cn } from "@/lib/utils";
import type { DatosFinanzas } from "@/lib/finanzas/datos";
import { esOperativa, historiaBanco, liquidez, type Liquidez, type PuntoBanco, type VistaCuenta } from "@/lib/finanzas/salud-core";
import { balCompact } from "../proyectos/formato";
import { actualizarFinanzas } from "./actions";
import { MedidorSobregiro, OtrasCuentas, TarjetaCuenta, panel } from "./cuentas";
import { Evolucion } from "./evolucion";
import { enLista, fechaCorta, nombreCorto } from "./formato";
import { SubirArchivo, type ClaseSubida } from "./subir";
import { vistasDe } from "./vistas";

/**
 * El chequeo de salud: cuánto hay para usar, según los bancos. Todo sale de
 * las capturas de la banca en línea y de las conciliaciones que se suben; los
 * libros de QuickBooks están en su reporte aparte y acá no suman.
 */
export function SaludFinanciera({ datos, orgId, hoy }: { datos: DatosFinanzas; orgId: string; hoy: string }) {
  const router = useRouter();
  const [leyendo, startLeer] = useTransition();
  const [subiendo, setSubiendo] = useState<{ clase: ClaseSubida; cuenta: string | null } | null>(null);
  const [verOcultas, setVerOcultas] = useState(false);
  const foto = datos.foto;

  const vistas = useMemo(() => vistasDe(datos, hoy), [datos, hoy]);
  const liq = useMemo(() => liquidez(vistas), [vistas]);
  const visibles = vistas.filter((v) => v.visible);
  const ocultas = vistas.filter((v) => !v.visible);
  const operativas = visibles.filter((v) => esOperativa(v.tipo));
  const historias = useMemo(() => {
    const h: Record<string, PuntoBanco[]> = {};
    for (const v of vistas) h[v.id] = historiaBanco(datos.saldos[v.id] ?? [], datos.conciliaciones[v.id] ?? []);
    return h;
  }, [vistas, datos.saldos, datos.conciliaciones]);

  function leerCuentas() {
    startLeer(async () => {
      const r = await actualizarFinanzas();
      if (!r.ok) toast.error(r.error);
      else router.refresh();
    });
  }

  const cuentasLista = [...visibles, ...ocultas].map((v) => ({ id: v.id, nombre: v.nombre }));
  const lista = [...visibles, ...(verOcultas ? ocultas : [])];
  const bancos = lista.filter((v) => v.tipo === "corriente" || v.tipo === "sobregiro");
  const resto = lista.filter((v) => v.tipo !== "corriente" && v.tipo !== "sobregiro");
  const tarjeta = (v: VistaCuenta) => (
    <TarjetaCuenta
      key={v.id}
      v={v}
      hoy={hoy}
      saldos={datos.saldos[v.id] ?? []}
      conciliaciones={datos.conciliaciones[v.id] ?? []}
      onSubir={(clase) => setSubiendo({ clase, cuenta: v.id })}
    />
  );

  return (
    <>
      <header className="sticky top-0 z-20 border-b border-line bg-canvas/90 px-4 py-4 backdrop-blur md:px-8">
        <div className="mx-auto flex max-w-[1280px] flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-[21px] font-bold tracking-[-0.03em] text-slate-900">Salud financiera</h1>
            <p className="text-[13px] text-slate-500">Lo que hay para usar, según los bancos</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Link
              href="/finanzas/quickbooks"
              className="hidden min-h-10 items-center gap-2 rounded-xl px-3 text-[13px] font-semibold text-slate-600 transition-colors hover:bg-slate-200/60 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900 sm:inline-flex"
            >
              <BookOpen className="size-4" aria-hidden />
              Reporte de QuickBooks
            </Link>
            <button
              type="button"
              onClick={() => setSubiendo({ clase: "conciliacion", cuenta: null })}
              disabled={!foto}
              className="inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-xl border border-line bg-white px-3.5 text-[13px] font-semibold text-slate-700 shadow-sm transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900 disabled:cursor-default disabled:opacity-50"
            >
              <FileCheck2 className="size-4" aria-hidden />
              Conciliación
            </button>
            <button
              type="button"
              onClick={() => setSubiendo({ clase: "saldo", cuenta: null })}
              disabled={!foto}
              className="inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-xl bg-slate-900 px-4 text-[13px] font-semibold text-white shadow-sm transition-colors hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900 disabled:cursor-default disabled:opacity-50"
            >
              <Upload className="size-4" aria-hidden />
              Subir saldo del banco
            </button>
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-[1280px] space-y-8 px-4 py-6 md:px-8 md:py-8">
        {datos.falta ? (
          <div role="alert" className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-[13px] text-rose-900">
            <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
            <div>{datos.falta}</div>
          </div>
        ) : null}
        {!foto && !datos.falta ? <SinCuentas leyendo={leyendo} onLeer={leerCuentas} /> : null}

        {foto ? (
          <>
            <Resumen liq={liq} operativas={operativas} hoy={hoy} onSubir={() => setSubiendo({ clase: "saldo", cuenta: null })} />

            <section aria-labelledby="titulo-cuentas">
              <div className="mb-4 flex flex-wrap items-end justify-between gap-2">
                <div>
                  <h2 id="titulo-cuentas" className="text-[15px] font-semibold text-slate-900">
                    Cuentas
                  </h2>
                  <p className="mt-0.5 text-[12px] text-slate-500">Lo disponible de cada una sale del último saldo que dio el banco.</p>
                </div>
                {ocultas.length ? (
                  <button
                    type="button"
                    onClick={() => setVerOcultas((v) => !v)}
                    aria-pressed={verOcultas}
                    className="inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-[12px] font-semibold text-slate-600 transition-colors hover:bg-slate-200/60 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-slate-900"
                  >
                    {verOcultas ? <EyeOff className="size-4" aria-hidden /> : <Eye className="size-4" aria-hidden />}
                    {verOcultas ? "Esconder las otras cuentas" : `Otras cuentas (${ocultas.length})`}
                  </button>
                ) : null}
              </div>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">{bancos.map(tarjeta)}</div>
              {resto.length ? <OtrasCuentas cuentas={resto} hoy={hoy} render={tarjeta} /> : null}
            </section>

            <Evolucion cuentas={operativas} historias={historias} hoy={hoy} />

            <Link
              href="/finanzas/quickbooks"
              className={cn(
                panel,
                "group flex items-center gap-4 p-5 transition-colors hover:border-slate-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900",
              )}
            >
              <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-slate-600">
                <BookOpen className="size-5" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] font-semibold text-slate-900">Reporte de QuickBooks</span>
                <span className="mt-0.5 block text-[13px] text-slate-500">
                  Lo que dicen los libros, aparte: diferencias con el banco, mes a mes, por cobrar y por pagar, y la proyección a 90 días.
                </span>
              </span>
              <ArrowRight className="size-5 shrink-0 text-slate-400 transition-transform duration-200 group-hover:translate-x-0.5 group-hover:text-slate-700 motion-reduce:transition-none" aria-hidden />
            </Link>
          </>
        ) : null}
      </div>

      {subiendo ? (
        <SubirArchivo
          clase={subiendo.clase}
          cuentaInicial={subiendo.cuenta}
          orgId={orgId}
          cuentas={cuentasLista}
          hoy={hoy}
          onCerrar={(guardado) => {
            setSubiendo(null);
            if (guardado) router.refresh();
          }}
        />
      ) : null}
    </>
  );
}

// ── Resumen ─────────────────────────────────────────────────────────────────

function Resumen({ liq, operativas, hoy, onSubir }: { liq: Liquidez; operativas: VistaCuenta[]; hoy: string; onSubir: () => void }) {
  const libre = Math.max(0, Math.round((liq.linea - liq.lineaUsada) * 100) / 100);
  const enCuentas = Math.round((liq.disponible - libre) * 100) / 100;
  const hayDato = liq.conDato > 0;
  const uso = liq.linea > 0 ? liq.lineaUsada / liq.linea : null;

  return (
    <section aria-label="Resumen" className={cn(panel, "overflow-hidden")}>
      <div className="grid gap-8 p-6 sm:p-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:gap-0">
        <div className="lg:pr-10">
          <p className="text-[13px] font-medium text-slate-600">Disponible según los bancos</p>
          <p className={cn("mt-2 text-[48px] font-bold leading-none tracking-[-0.035em] sm:text-[56px]", !hayDato ? "text-slate-300" : liq.disponible < 0 ? "text-rose-600" : "text-slate-900")}>
            {hayDato ? balCompact(liq.disponible) : "—"}
          </p>
          {hayDato ? (
            <p className="mt-4 text-[13px] leading-relaxed text-slate-600">
              {liq.linea > 0 ? (
                <>
                  <span className="font-semibold text-slate-900">{balCompact(enCuentas)}</span> en cuentas +{" "}
                  <span className="font-semibold text-slate-900">{balCompact(libre)}</span> de sobregiro sin usar.
                </>
              ) : (
                <>Suma de lo que hay en {liq.conDato === 1 ? "la cuenta" : `las ${liq.conDato} cuentas`}.</>
              )}
              {liq.reservas > 0 ? <> Aparte hay {balCompact(liq.reservas)} en inversiones.</> : null}
            </p>
          ) : (
            <p className="mt-4 text-[13px] leading-relaxed text-slate-600">Sube el saldo de cada banco para ver cuánto hay para usar.</p>
          )}
        </div>

        <div className="lg:border-l lg:border-line lg:pl-10">
          {liq.linea > 0 && uso !== null ? (
            <div className="flex h-full flex-col justify-center">
              <MedidorSobregiro usado={liq.lineaUsada} linea={liq.linea} etiqueta="Uso de las líneas de sobregiro" grande />
              <p className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-slate-600">
                <EstadoLinea uso={uso} />
                <span>
                  Quedan <span className="font-semibold tabular-nums text-slate-900">{balCompact(libre)}</span> de línea.
                </span>
              </p>
              {liq.sinLimite.length ? (
                <p className="mt-2 text-[12px] font-medium text-amber-800">
                  Falta el límite de {enLista(liq.sinLimite.map(nombreCorto))}: se pone con el engranaje de la cuenta.
                </p>
              ) : null}
            </div>
          ) : (
            <PorCuenta operativas={operativas} sinLimite={liq.sinLimite} />
          )}
        </div>
      </div>
      <Estado liq={liq} hoy={hoy} onSubir={onSubir} />
    </section>
  );
}

function EstadoLinea({ uso }: { uso: number }) {
  const alto = uso >= 0.85;
  const medio = !alto && uso >= 0.6;
  const Icono = alto || medio ? TriangleAlert : CircleCheck;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] font-semibold",
        alto ? "bg-rose-50 text-rose-800" : medio ? "bg-amber-50 text-amber-900" : "bg-emerald-50 text-emerald-800",
      )}
    >
      <Icono className="size-3.5" aria-hidden />
      {alto ? "Casi al tope" : medio ? "Más de la mitad usada" : "Con margen"}
    </span>
  );
}

/** Sin líneas de sobregiro no hay medidor: lo disponible, cuenta por cuenta. */
function PorCuenta({ operativas, sinLimite }: { operativas: VistaCuenta[]; sinLimite: string[] }) {
  return (
    <div className="flex h-full flex-col justify-center">
      <p className="text-[13px] font-medium text-slate-600">Por cuenta</p>
      <ul className="mt-2 divide-y divide-slate-100">
        {operativas.map((v) => (
          <li key={v.id} className="flex items-center justify-between gap-3 py-2 text-[13px]">
            <span className="min-w-0 truncate text-slate-700">{nombreCorto(v.nombre)}</span>
            <span className={cn("shrink-0 font-semibold tabular-nums", v.disponible === null ? "text-slate-300" : v.disponible < 0 ? "text-rose-600" : "text-slate-900")}>
              {v.disponible === null ? "—" : balCompact(v.disponible)}
            </span>
          </li>
        ))}
      </ul>
      {sinLimite.length ? (
        <p className="mt-2 text-[12px] font-medium text-amber-800">
          Falta el límite de sobregiro de {enLista(sinLimite.map(nombreCorto))}: se pone con el engranaje de la cuenta.
        </p>
      ) : null}
    </div>
  );
}

/** De cuándo son los saldos que suman arriba. Un saldo viejo no se esconde: se dice. */
function Estado({ liq, hoy, onSubir }: { liq: Liquidez; hoy: string; onSubir: () => void }) {
  const anio = hoy.slice(0, 4);
  const falta = liq.sinDato.map(nombreCorto);
  const viejas = liq.viejas.map((v) => nombreCorto(v.nombre));
  const masVieja = liq.viejas.reduce((m, v) => Math.max(m, v.dias), 0);
  const tono = falta.length || viejas.length ? "aviso" : liq.desde === hoy ? "al-dia" : "neutro";
  if (liq.operativas === 0) return null;

  let texto: React.ReactNode;
  if (viejas.length) {
    texto = (
      <>
        <span className="font-semibold">
          {enLista(viejas)} {viejas.length === 1 ? "tiene" : "tienen"} saldo de hace {viejas.length === 1 || liq.viejas.every((v) => v.dias === masVieja) ? "" : "hasta "}
          {masVieja} días.
        </span>{" "}
        Lo disponible es el de esa fecha: sube una captura de hoy para ver el número real.
        {falta.length ? ` Y falta el saldo de ${enLista(falta)}.` : ""}
      </>
    );
  } else if (falta.length) {
    texto = (
      <>
        <span className="font-semibold">Falta el saldo de {enLista(falta)}.</span> Mientras tanto no {falta.length === 1 ? "entra" : "entran"} en el total.
      </>
    );
  } else if (liq.desde === hoy) {
    texto = <span className="font-semibold">Todos los saldos son de hoy.</span>;
  } else {
    texto = (
      <>
        <span className="font-semibold">Saldos de esta semana.</span> El más viejo es del {liq.desde ? fechaCorta(liq.desde, anio) : "—"}.
      </>
    );
  }
  const Icono = tono === "aviso" ? TriangleAlert : tono === "al-dia" ? CircleCheck : Clock3;

  return (
    <div
      role={tono === "aviso" ? "status" : undefined}
      className={cn(
        "flex flex-col gap-3 border-t px-6 py-3.5 text-[13px] sm:flex-row sm:items-center sm:px-8",
        tono === "aviso" ? "border-amber-200 bg-amber-50 text-amber-950" : tono === "al-dia" ? "border-emerald-100 bg-emerald-50/60 text-emerald-900" : "border-line bg-slate-50 text-slate-700",
      )}
    >
      <p className="flex min-w-0 flex-1 items-start gap-2.5 leading-relaxed">
        <Icono className="mt-[3px] size-4 shrink-0" aria-hidden />
        <span>{texto}</span>
      </p>
      {tono === "aviso" ? (
        <button
          type="button"
          onClick={onSubir}
          className="inline-flex min-h-10 shrink-0 cursor-pointer items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 text-[13px] font-semibold text-white transition-colors hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900"
        >
          <Upload className="size-4" aria-hidden />
          Subir saldos
        </button>
      ) : null}
    </div>
  );
}

function SinCuentas({ leyendo, onLeer }: { leyendo: boolean; onLeer: () => void }) {
  return (
    <div className={cn(panel, "flex flex-col items-center px-6 py-14 text-center")}>
      <div className="flex size-12 items-center justify-center rounded-2xl bg-slate-900 text-white">
        <Landmark className="size-6" aria-hidden />
      </div>
      <h2 className="mt-4 text-lg font-semibold text-slate-900">Primero, la lista de cuentas</h2>
      <p className="mt-1 max-w-md text-[13px] leading-relaxed text-slate-500">
        Los nombres de las cuentas de banco se traen una vez de QuickBooks. Después, todo lo de esta pantalla sale de los saldos del banco que se suban. Tarda alrededor de un
        minuto.
      </p>
      <button
        type="button"
        onClick={onLeer}
        disabled={leyendo}
        className="mt-5 inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-xl bg-slate-900 px-4 text-sm font-semibold text-white transition-colors hover:bg-slate-800 disabled:cursor-default disabled:opacity-60"
      >
        {leyendo ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <RefreshCw className="size-4" aria-hidden />}
        {leyendo ? "Trayendo las cuentas…" : "Traer las cuentas"}
      </button>
    </div>
  );
}
