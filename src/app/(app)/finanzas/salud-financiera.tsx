"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { AlertTriangle, FileCheck2, Landmark, Loader2, RefreshCw, Upload } from "lucide-react";
import { cn } from "@/lib/utils";
import type { DatosFinanzas } from "@/lib/finanzas/datos";
import {
  liquidez,
  mesesDeCobertura,
  promedioMensual,
  proyectar,
  salidaRecurrente,
  soloCuentas,
  tipoSugerido,
  vistaCuenta,
  esOperativa,
  type ConfigCuenta,
  type VistaCuenta,
} from "@/lib/finanzas/salud-core";
import { balCompact } from "../proyectos/formato";
import { actualizarFinanzas } from "./actions";
import { OtrasCuentas, TarjetaCuenta } from "./cuentas";
import { GraficaFlujo, GraficaSaldos } from "./graficas";
import { GraficaProyeccion } from "./proyeccion";
import { Vencimientos } from "./vencimientos";
import { SubirArchivo, type ClaseSubida } from "./subir";
import { Movimientos } from "./movimientos";
import { BancoVsLibros } from "./seguimiento";
import { fechaCorta, mesLargo } from "./formato";

const panel = "rounded-card border border-line bg-surface shadow-[0_1px_2px_rgba(15,23,42,.04)]";

export function SaludFinanciera({ datos, orgId, hoy }: { datos: DatosFinanzas; orgId: string; hoy: string }) {
  const router = useRouter();
  const [actualizando, startActualizar] = useTransition();
  const [subiendo, setSubiendo] = useState<{ clase: ClaseSubida; cuenta: string | null } | null>(null);
  const [verOcultas, setVerOcultas] = useState(false);
  const [rango, setRango] = useState<6 | 12>(6);
  const foto = datos.foto;

  const vistas = useMemo<VistaCuenta[]>(() => {
    if (!foto) return [];
    return foto.cuentas
      .map((c, i) => {
        const cierres = foto.meses.map((m) => m.cierre[c.id]).filter((v): v is number => typeof v === "number");
        const cfg: ConfigCuenta = datos.config[c.id] ?? { tipo: tipoSugerido(c, cierres), limite: null, visible: true, orden: i };
        return vistaCuenta(c, cfg, datos.saldos[c.id]?.[0] ?? null, datos.conciliaciones[c.id]?.[0] ?? null, hoy);
      })
      .sort((a, b) => grupo(a) - grupo(b) || a.orden - b.orden || a.nombre.localeCompare(b.nombre));
  }, [foto, datos.config, datos.saldos, datos.conciliaciones, hoy]);

  const liq = useMemo(() => liquidez(vistas), [vistas]);
  const operativas = useMemo(() => new Set(vistas.filter((v) => v.visible && esOperativa(v.tipo)).map((v) => v.id)), [vistas]);
  // El flujo es el de las cuentas que cuentan: una cuenta puente (Caja General)
  // mueve mucho sin ser plata que entra o sale.
  const meses = useMemo(() => (foto ? soloCuentas(foto.meses, operativas) : []), [foto, operativas]);
  const salidas = useMemo(() => promedioMensual(meses, (m) => m.salidas), [meses]);
  const recurrente = useMemo(() => promedioMensual(meses, salidaRecurrente), [meses]);
  const cobertura = mesesDeCobertura(liq.disponible, salidas.monto);
  const proyeccion = useMemo(
    () =>
      foto
        ? proyectar({
            hoy,
            inicio: liq.efectivo,
            piso: -liq.linea,
            porCobrar: foto.porCobrar ?? [],
            porPagar: foto.porPagar ?? [],
            recurrenteMensual: recurrente.monto,
          })
        : null,
    [foto, hoy, liq.efectivo, liq.linea, recurrente.monto],
  );

  function actualizar() {
    startActualizar(async () => {
      const r = await actualizarFinanzas();
      if (!r.ok) {
        toast.error(r.error);
        return;
      }
      if (r.errores.length) toast.warning(`Actualizado, con ${r.errores.length} aviso${r.errores.length === 1 ? "" : "s"}: ${r.errores[0]}`);
      else toast.success("Saldos y movimientos actualizados desde QuickBooks");
      router.refresh();
    });
  }

  const cuentasLista = (foto?.cuentas ?? []).map((c) => ({ id: c.id, nombre: c.nombre }));
  const visibles = vistas.filter((v) => v.visible);
  const ocultas = vistas.filter((v) => !v.visible);

  return (
    <>
      <header className="sticky top-0 z-20 border-b border-line bg-canvas/90 px-4 py-4 backdrop-blur md:px-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-[21px] font-bold tracking-[-0.03em] text-slate-900">Salud financiera</h1>
            <p className="text-xs text-slate-500">
              {datos.actualizado
                ? `QuickBooks leído el ${new Date(datos.actualizado).toLocaleString("es-PA", { timeZone: "America/Panama", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}`
                : "Bancos, caja y lo que viene"}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Boton onClick={() => setSubiendo({ clase: "saldo", cuenta: null })} disabled={!foto} icono={<Upload className="size-4" />}>
              Saldo del banco
            </Boton>
            <Boton onClick={() => setSubiendo({ clase: "conciliacion", cuenta: null })} disabled={!foto} icono={<FileCheck2 className="size-4" />}>
              Conciliación
            </Boton>
            <button
              type="button"
              onClick={actualizar}
              disabled={actualizando || !!datos.falta}
              className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-slate-900 px-3.5 text-[13px] font-semibold text-white shadow-sm hover:bg-slate-800 disabled:opacity-60"
            >
              {actualizando ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}
              {actualizando ? "Leyendo QuickBooks…" : "Actualizar"}
            </button>
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-[1440px] space-y-6 px-4 py-6 md:px-8">
        {datos.falta ? <Aviso tono="rose">{datos.falta}</Aviso> : null}
        {!foto && !datos.falta ? <SinDatos actualizando={actualizando} onActualizar={actualizar} /> : null}

        {foto ? (
          <>
            <section aria-label="Resumen" className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <TileDisponible liq={liq} />
              <TileEfectivo liq={liq} meses={meses} operativas={operativas} />
              <TileSobregiro liq={liq} />
              <TileCobertura cobertura={cobertura} salidas={salidas} />
            </section>

            <section aria-labelledby="titulo-cuentas">
              <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
                <div>
                  <h2 id="titulo-cuentas" className="text-sm font-semibold text-slate-900">
                    Cuentas
                  </h2>
                  <p className="text-[11px] text-slate-500">
                    Cada cuenta en tres capas: el banco (lo que se sube), la última conciliación y los libros de QuickBooks. Los totales usan el
                    banco si tiene 7 días o menos; si no, libros.
                  </p>
                </div>
                {ocultas.length ? (
                  <button type="button" onClick={() => setVerOcultas((v) => !v)} className="text-[12px] font-semibold text-blue-600 hover:underline">
                    {verOcultas ? "Esconder las otras cuentas" : `Otras cuentas de QuickBooks (${ocultas.length})`}
                  </button>
                ) : null}
              </div>
              {(() => {
                const lista = [...visibles, ...(verOcultas ? ocultas : [])];
                const tarjeta = (v: VistaCuenta) => (
                  <TarjetaCuenta
                    key={v.id}
                    v={v}
                    hoy={hoy}
                    fotoHoy={foto.hoy}
                    cierres={foto.meses.map((m) => ({ mes: m.mes, saldo: m.cierre[v.id] ?? null }))}
                    saldos={datos.saldos[v.id] ?? []}
                    conciliaciones={datos.conciliaciones[v.id] ?? []}
                    onSubir={(clase) => setSubiendo({ clase, cuenta: v.id })}
                  />
                );
                // Tarjeta completa para los bancos, que es donde está la plata
                // y el sobregiro; caja, inversiones y puentes en una lista que
                // se abre al tocarla.
                const bancos = lista.filter((v) => v.tipo === "corriente" || v.tipo === "sobregiro");
                const resto = lista.filter((v) => v.tipo !== "corriente" && v.tipo !== "sobregiro");
                return (
                  <>
                    <div className="grid grid-cols-1 gap-3 md:grid-cols-2 2xl:grid-cols-3">{bancos.map(tarjeta)}</div>
                    {resto.length ? <OtrasCuentas cuentas={resto} render={tarjeta} /> : null}
                  </>
                );
              })()}
            </section>

            <BancoVsLibros
              cuentas={vistas.filter((v) => operativas.has(v.id))}
              saldos={datos.saldos}
              diarios={foto.diarios}
              meses={foto.meses}
              hoy={hoy}
            />

            <section aria-labelledby="titulo-meses">
              <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
                <div>
                  <h2 id="titulo-meses" className="text-sm font-semibold text-slate-900">
                    Mes a mes
                  </h2>
                  <p className="text-[11px] text-slate-500">Las cuentas a la vista, según los libros de QuickBooks.</p>
                </div>
                <div className="inline-flex rounded-lg bg-slate-100 p-0.5" role="group" aria-label="Meses a mostrar">
                  {([6, 12] as const).map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => setRango(n)}
                      aria-pressed={rango === n}
                      className={cn(
                        "min-h-8 rounded-md px-3 text-[12px] font-semibold",
                        rango === n ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-700",
                      )}
                    >
                      {n} meses
                    </button>
                  ))}
                </div>
              </div>
              <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
                <GraficaFlujo meses={meses.slice(-rango)} />
                <GraficaSaldos
                  meses={meses.slice(-rango)}
                  cuentas={vistas}
                  operativas={operativas}
                  piso={-liq.linea}
                  hoy={hoy}
                  hoyBanco={liq.deBanco > 0 ? liq.efectivo : null}
                />
              </div>
            </section>

            {proyeccion ? (
              <GraficaProyeccion
                p={proyeccion}
                hoy={hoy}
                linea={liq.linea}
                recurrente={recurrente}
                sinCobrar={foto.porCobrar === null}
                sinPagar={foto.porPagar === null}
              />
            ) : null}

            <Vencimientos foto={foto} hoy={hoy} />

            <Movimientos movimientos={foto.recientes.filter((m) => operativas.has(m.cuenta))} cuentas={foto.cuentas} />

            <Notas foto={foto} />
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

const grupo = (v: VistaCuenta) => (v.tipo === "corriente" || v.tipo === "sobregiro" ? 0 : v.tipo === "caja" ? 1 : v.tipo === "inversion" ? 2 : 3);

function Boton({ onClick, disabled, icono, children }: { onClick: () => void; disabled?: boolean; icono: React.ReactNode; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-line bg-white px-3 text-[13px] font-semibold text-slate-700 shadow-sm hover:bg-slate-50 disabled:opacity-50"
    >
      {icono}
      {children}
    </button>
  );
}

function Aviso({ tono, children }: { tono: "rose" | "amber"; children: React.ReactNode }) {
  return (
    <div
      role="alert"
      className={cn(
        "flex items-start gap-2 rounded-xl border px-4 py-3 text-sm",
        tono === "rose" ? "border-rose-200 bg-rose-50 text-rose-900" : "border-amber-200 bg-amber-50 text-amber-900",
      )}
    >
      <AlertTriangle className="mt-0.5 size-4 shrink-0" />
      <div>{children}</div>
    </div>
  );
}

function SinDatos({ actualizando, onActualizar }: { actualizando: boolean; onActualizar: () => void }) {
  return (
    <div className={cn(panel, "flex flex-col items-center px-6 py-14 text-center")}>
      <div className="flex size-12 items-center justify-center rounded-2xl bg-slate-900 text-white">
        <Landmark className="size-6" />
      </div>
      <h2 className="mt-4 text-lg font-semibold text-slate-900">Todavía no se leyó QuickBooks</h2>
      <p className="mt-1 max-w-md text-sm text-slate-500">
        Actualizar trae las cuentas de banco, sus movimientos de los últimos 12 meses y las facturas abiertas de clientes y proveedores. Tarda
        alrededor de un minuto.
      </p>
      <button
        type="button"
        onClick={onActualizar}
        disabled={actualizando}
        className="mt-5 inline-flex min-h-11 items-center gap-2 rounded-xl bg-slate-900 px-4 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
      >
        {actualizando ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}
        {actualizando ? "Leyendo QuickBooks…" : "Leer QuickBooks"}
      </button>
    </div>
  );
}

// ── Indicadores ─────────────────────────────────────────────────────────────

function Tile({ titulo, children, className }: { titulo: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={cn(panel, "flex flex-col p-4 sm:p-5", className)}>
      <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-slate-500">{titulo}</p>
      {children}
    </div>
  );
}

function Fuente({ liq }: { liq: ReturnType<typeof liquidez> }) {
  const todo = liq.deBanco === liq.operativas && liq.operativas > 0;
  return (
    <p
      className={cn(
        "mt-auto inline-flex w-fit items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-semibold",
        liq.deBanco === 0 ? "bg-slate-100 text-slate-600" : todo ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-800",
      )}
    >
      <span className={cn("size-1.5 rounded-full", liq.deBanco === 0 ? "bg-slate-400" : todo ? "bg-emerald-500" : "bg-amber-500")} />
      {liq.deBanco === 0 ? "Todo de libros: sube el saldo del banco" : `Banco al día en ${liq.deBanco} de ${liq.operativas} cuentas`}
    </p>
  );
}

function TileDisponible({ liq }: { liq: ReturnType<typeof liquidez> }) {
  const libre = Math.max(0, liq.linea - liq.lineaUsada);
  return (
    <Tile titulo="Disponible hoy" className="bg-gradient-to-br from-white to-emerald-50/50">
      <p className={cn("mt-2 text-[30px] font-bold leading-none tracking-[-0.03em] tabular-nums", liq.disponible < 0 ? "text-rose-600" : "text-slate-900")}>
        {balCompact(liq.disponible)}
      </p>
      <p className="mb-3 mt-2 text-[12px] text-slate-500">
        Lo que se puede usar hoy{liq.linea > 0 ? `, con ${balCompact(libre)} de sobregiro libre` : ""}.
        {liq.reservas > 0 ? ` Sin inversiones (${balCompact(liq.reservas)}).` : ""}
      </p>
      <Fuente liq={liq} />
    </Tile>
  );
}

function TileEfectivo({ liq, meses, operativas }: { liq: ReturnType<typeof liquidez>; meses: NonNullable<DatosFinanzas["foto"]>["meses"]; operativas: Set<string> }) {
  const cerrados = meses.filter((m) => !m.parcial);
  const ultimo = cerrados[cerrados.length - 1];
  const cierre = ultimo ? Object.entries(ultimo.cierre).reduce((s, [id, v]) => (operativas.has(id) ? s + v : s), 0) : null;
  const cambio = cierre === null ? null : liq.efectivo - cierre;
  return (
    <Tile titulo="Efectivo neto">
      <p className={cn("mt-2 text-[30px] font-bold leading-none tracking-[-0.03em] tabular-nums", liq.efectivo < 0 ? "text-rose-600" : "text-slate-900")}>
        {balCompact(liq.efectivo)}
      </p>
      <p className="mt-2 text-[12px] text-slate-500">Suma de los saldos de las cuentas a la vista. Un sobregiro resta.</p>
      {cambio !== null && ultimo ? (
        <p className="mt-auto pt-3 text-[12px] text-slate-600">
          <span className={cn("font-semibold tabular-nums", cambio >= 0 ? "text-emerald-700" : "text-rose-600")}>
            {cambio >= 0 ? "+" : ""}
            {balCompact(cambio)}
          </span>{" "}
          desde el cierre de {mesLargo(ultimo.mes)}
        </p>
      ) : null}
    </Tile>
  );
}

function TileSobregiro({ liq }: { liq: ReturnType<typeof liquidez> }) {
  const uso = liq.linea > 0 ? liq.lineaUsada / liq.linea : null;
  const tono = uso === null ? "bg-slate-300" : uso >= 0.85 ? "bg-rose-500" : uso >= 0.6 ? "bg-amber-500" : "bg-emerald-500";
  return (
    <Tile titulo="Sobregiro">
      {liq.linea > 0 ? (
        <>
          <p className="mt-2 text-[30px] font-bold leading-none tracking-[-0.03em] tabular-nums text-slate-900">{Math.round((uso ?? 0) * 100)}%</p>
          <p className="mt-2 text-[12px] text-slate-500">
            {balCompact(liq.lineaUsada)} usados de {balCompact(liq.linea)}
          </p>
          <div className="mt-3 h-2 overflow-hidden rounded-full bg-slate-100" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round((uso ?? 0) * 100)} aria-label="Uso de la línea de sobregiro">
            <div className={cn("h-full rounded-full", tono)} style={{ width: `${Math.min(100, (uso ?? 0) * 100)}%` }} />
          </div>
        </>
      ) : (
        <p className="mt-2 text-[13px] text-slate-600">{liq.lineaUsada > 0 ? `${balCompact(liq.lineaUsada)} sobregirados` : "Sin líneas de sobregiro configuradas"}</p>
      )}
      {liq.sinLimite.length ? (
        <p className="mt-auto pt-3 text-[11px] font-semibold text-amber-700">
          Falta el límite de {liq.sinLimite.join(", ")}: configúralo en la tarjeta de la cuenta.
        </p>
      ) : null}
    </Tile>
  );
}

function TileCobertura({ cobertura, salidas }: { cobertura: number | null; salidas: { monto: number; meses: string[] } }) {
  const estado =
    cobertura === null ? null : cobertura < 1 ? { t: "Ajustado", c: "text-rose-700 bg-rose-50" } : cobertura < 2 ? { t: "Justo", c: "text-amber-800 bg-amber-50" } : { t: "Holgado", c: "text-emerald-700 bg-emerald-50" };
  return (
    <Tile titulo="Meses de cobertura">
      <p className="mt-2 flex items-baseline gap-2">
        <span className="text-[30px] font-bold leading-none tracking-[-0.03em] tabular-nums text-slate-900">{cobertura === null ? "—" : cobertura.toLocaleString("es-PA")}</span>
        {cobertura !== null ? <span className="text-sm font-semibold text-slate-500">{cobertura === 1 ? "mes" : "meses"}</span> : null}
      </p>
      <p className="mt-2 text-[12px] text-slate-500">
        {salidas.meses.length
          ? `Lo disponible, al ritmo de salida de ${balCompact(salidas.monto)}/mes (promedio de ${salidas.meses.map(mesLargo).join(", ")}).`
          : "Hace falta al menos un mes cerrado de movimientos."}
      </p>
      {estado ? <p className={cn("mt-auto w-fit rounded-full px-2 py-0.5 text-[11px] font-semibold", estado.c)}>{estado.t}</p> : null}
    </Tile>
  );
}

function Notas({ foto }: { foto: NonNullable<DatosFinanzas["foto"]> }) {
  const c = foto.conciliaciones;
  return (
    <section aria-label="Notas" className="space-y-1.5 text-[11px] text-slate-500">
      <p>
        {c.herramienta
          ? c.error
            ? `Conciliaciones de QuickBooks (${c.herramienta}): ${c.error}. Mientras tanto, súbelas como reporte o a mano.`
            : `Conciliaciones de QuickBooks (${c.herramienta}): ${c.filas.length} leídas en el último Actualizar.`
          : "El conector de QuickBooks no trae conciliaciones: súbelas con el botón Conciliación (el PDF del reporte de QuickBooks o a mano)."}
      </p>
      <p>
        Libros: saldos y movimientos de QuickBooks desde {fechaCorta(foto.desde)}. Las transferencias entre cuentas propias no cuentan como entrada ni
        salida.
      </p>
      {foto.errores.map((e) => (
        <p key={e} className="text-amber-700">
          {e}
        </p>
      ))}
    </section>
  );
}
