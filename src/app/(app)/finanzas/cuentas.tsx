"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  Banknote,
  ChevronDown,
  CircleCheck,
  Clock3,
  ExternalLink,
  FileCheck2,
  ImageUp,
  Landmark,
  Loader2,
  PiggyBank,
  Settings2,
  Trash2,
  TriangleAlert,
  Upload,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { TIPOS_CUENTA, historiaBanco, type PuntoBanco, type TipoCuenta, type VistaCuenta } from "@/lib/finanzas/salud-core";
import type { ConciliacionGuardada, SaldoGuardado } from "@/lib/finanzas/datos";
import { bal, balCompact } from "../proyectos/formato";
import { borrarRegistroFinanzas, configurarCuenta, linkArchivo } from "./actions";
import { edad, fechaCorta, nombreCorto, tonoSaldo } from "./formato";
import type { ClaseSubida } from "./subir";

export const panel = "rounded-card border border-line bg-surface shadow-[0_1px_2px_rgba(15,23,42,.04)]";

const ETIQUETA_TIPO: Record<TipoCuenta, string> = {
  corriente: "Cuenta corriente",
  sobregiro: "Corriente con sobregiro",
  caja: "Caja",
  inversion: "Inversión",
  otra: "Cuenta puente",
};

const ICONO_TIPO: Record<TipoCuenta, typeof Landmark> = {
  corriente: Landmark,
  sobregiro: Landmark,
  caja: Banknote,
  inversion: PiggyBank,
  otra: Landmark,
};

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Una cuenta, solo con lo que dijo el banco: la captura y la conciliación. */
export function TarjetaCuenta({
  v,
  hoy,
  saldos,
  conciliaciones,
  onSubir,
}: {
  v: VistaCuenta;
  hoy: string;
  saldos: SaldoGuardado[];
  conciliaciones: ConciliacionGuardada[];
  onSubir: (clase: ClaseSubida) => void;
}) {
  const [editando, setEditando] = useState(false);
  const [historial, setHistorial] = useState(false);
  const anio = hoy.slice(0, 4);
  const historia = useMemo(() => historiaBanco(saldos, conciliaciones), [saldos, conciliaciones]);
  const anterior = historia.length > 1 ? historia[historia.length - 2] : null;
  const cambio = anterior && v.saldo !== null ? r2(v.saldo - anterior.saldo) : null;
  const Icono = ICONO_TIPO[v.tipo];
  const retenido = v.tipo !== "sobregiro" && v.saldo !== null && v.disponible !== null ? r2(v.saldo - v.disponible) : 0;
  const usa = v.dato?.origen ?? null;

  return (
    <article aria-labelledby={`cuenta-${v.id}`} className={cn(panel, "flex flex-col", !v.visible && "opacity-60")}>
      <header className="flex items-start gap-3 px-5 pt-5">
        <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-slate-600">
          <Icono className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h3 id={`cuenta-${v.id}`} className="truncate text-[15px] font-semibold leading-tight text-slate-900" title={v.nombre}>
            {nombreCorto(v.nombre)}
          </h3>
          <p className="mt-1 text-[12px] text-slate-500">
            {ETIQUETA_TIPO[v.tipo]}
            {!v.visible ? " · oculta" : ""}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setEditando((e) => !e)}
          aria-expanded={editando}
          aria-label={`Configurar ${v.nombre}`}
          className="-mr-2 -mt-1.5 flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900"
        >
          <Settings2 className="size-[18px]" />
        </button>
      </header>

      {editando ? (
        <div className="px-5">
          <Configurar v={v} onListo={() => setEditando(false)} />
        </div>
      ) : null}

      <div className="px-5 pt-5">
        <p className="text-[12px] font-medium text-slate-500">Disponible</p>
        {v.dato && v.disponible !== null ? (
          <>
            <p className={cn("mt-1 text-[30px] font-bold leading-none tracking-[-0.015em]", v.disponible < 0 ? "text-rose-600" : "text-slate-900")}>
              {bal(v.disponible)}
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
              <Frescura dato={v.dato} dias={v.diasDato} anio={anio} />
              {cambio !== null && anterior && Math.abs(cambio) >= 0.01 ? (
                <span className="text-[12px] text-slate-500">
                  <span className={cn("font-semibold tabular-nums", cambio > 0 ? "text-emerald-700" : "text-rose-600")}>
                    {cambio > 0 ? "+" : "−"}
                    {bal(Math.abs(cambio))}
                  </span>{" "}
                  desde el {fechaCorta(anterior.fecha, anio)}
                </span>
              ) : null}
            </div>
          </>
        ) : (
          <>
            <p className="mt-1 text-[30px] font-bold leading-none text-slate-300" aria-hidden>
              —
            </p>
            <p className="mt-3 text-[12px] leading-relaxed text-slate-600">Todavía no se subió un saldo del banco, así que esta cuenta no entra en el total.</p>
          </>
        )}
      </div>

      {/* El medidor o su equivalente ocupan el mismo alto: lo que dijo el banco queda alineado entre tarjetas. */}
      {v.dato ? (
        <div className="px-5 pt-4 md:min-h-[88px]">
          {v.tipo === "sobregiro" ? (
            v.limite ? (
              <MedidorSobregiro usado={Math.max(0, -(v.saldo ?? 0))} linea={v.limite} etiqueta={`Uso del sobregiro de ${nombreCorto(v.nombre)}`} />
            ) : (
              <p className="flex items-start gap-2 rounded-xl bg-amber-50 px-3 py-2.5 text-[12px] font-medium text-amber-900">
                <TriangleAlert className="mt-px size-4 shrink-0" aria-hidden />
                Falta el límite del sobregiro. Ponlo con el engranaje para saber cuánto queda.
              </p>
            )
          ) : retenido >= 0.01 && v.saldo !== null ? (
            <p className="text-[12px] leading-relaxed text-slate-500">
              Saldo <span className="font-semibold tabular-nums text-slate-700">{bal(v.saldo)}</span>, con {bal(retenido)} retenidos por el banco.
            </p>
          ) : (
            <p className="text-[12px] leading-relaxed text-slate-500">Sin sobregiro: lo disponible es el saldo de la cuenta.</p>
          )}
        </div>
      ) : null}

      <div className="px-5 pb-3 pt-4">
        <dl className="divide-y divide-slate-200/70 rounded-xl bg-slate-50 px-3.5">
          <Fuente
            icono={<ImageUp className="size-4" />}
            nombre="Captura del banco"
            fecha={v.banco ? fechaCorta(v.banco.fecha, anio) : null}
            valor={v.banco ? bal(v.banco.saldo) : null}
            vacio="Todavía no se subió"
            enUso={usa === "captura"}
            negativo={!!v.banco && v.banco.saldo < 0}
            accion={{ texto: v.banco ? "Subir otra" : "Subir", destacada: !v.dato && v.visible, onClick: () => onSubir("saldo") }}
          />
          <Fuente
            icono={<FileCheck2 className="size-4" />}
            nombre="Conciliación"
            fecha={v.conciliacion ? `corte del ${fechaCorta(v.conciliacion.fechaCorte, anio)}` : null}
            valor={v.conciliacion ? bal(v.conciliacion.saldoEstado) : null}
            vacio="Sin registrar"
            enUso={usa === "conciliacion"}
            negativo={!!v.conciliacion && v.conciliacion.saldoEstado < 0}
            accion={{ texto: v.conciliacion ? "Subir otra" : "Subir", destacada: false, onClick: () => onSubir("conciliacion") }}
          />
        </dl>
        {saldos.length || conciliaciones.length ? (
          <div className="pt-1.5">
            <button
              type="button"
              onClick={() => setHistorial((h) => !h)}
              aria-expanded={historial}
              className="-ml-1.5 inline-flex min-h-10 cursor-pointer items-center gap-1.5 rounded-lg px-1.5 text-[12px] font-semibold text-slate-600 transition-colors hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-slate-900"
            >
              <ChevronDown className={cn("size-4 transition-transform duration-200", historial && "rotate-180")} aria-hidden />
              Historial ({saldos.length + conciliaciones.length})
            </button>
            {historial ? <Historial saldos={saldos} conciliaciones={conciliaciones} anio={anio} /> : null}
          </div>
        ) : (
          <div className="h-2" />
        )}
      </div>
    </article>
  );
}

/** De cuándo es el saldo que se está usando, con su tono: de hoy, de esta semana o viejo. */
export function Frescura({ dato, dias, anio, corta }: { dato: PuntoBanco; dias: number | null; anio: string; corta?: boolean }) {
  const tono = tonoSaldo(dias);
  const Icono = tono === "al-dia" ? CircleCheck : tono === "viejo" ? TriangleAlert : Clock3;
  const que = dato.origen === "conciliacion" ? "Estado de cuenta" : "Saldo";
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] font-semibold",
        tono === "al-dia" ? "bg-emerald-50 text-emerald-800" : tono === "viejo" ? "bg-amber-50 text-amber-900" : "bg-slate-100 text-slate-700",
      )}
    >
      <Icono className="size-3.5" aria-hidden />
      {corta ? edad(dias) : `${que} de ${edad(dias)}`}
      {!corta && (dias ?? 0) > 1 ? <span className="font-medium opacity-75">· {fechaCorta(dato.fecha, anio)}</span> : null}
    </span>
  );
}

/**
 * Cuánto de la línea de sobregiro está usado. El relleno lleva la gravedad y
 * la pista es el mismo color, más claro: el estado se lee en toda la barra.
 */
export function MedidorSobregiro({ usado, linea, etiqueta, grande }: { usado: number; linea: number; etiqueta: string; grande?: boolean }) {
  const uso = linea > 0 ? usado / linea : 0;
  const pct = Math.round(uso * 100);
  const tono = uso >= 0.85 ? "alto" : uso >= 0.6 ? "medio" : "bajo";
  return (
    <div>
      <div className="flex items-baseline justify-between gap-2">
        <span className={cn("font-medium text-slate-600", grande ? "text-[13px]" : "text-[12px]")}>Sobregiro usado</span>
        <span className={cn("font-bold tabular-nums", grande ? "text-[15px]" : "text-[13px]", tono === "alto" ? "text-rose-700" : tono === "medio" ? "text-amber-800" : "text-slate-900")}>
          {pct}%
        </span>
      </div>
      <div
        className={cn("mt-1.5 overflow-hidden rounded-full", grande ? "h-3" : "h-2", tono === "alto" ? "bg-rose-100" : tono === "medio" ? "bg-amber-100" : "bg-emerald-100")}
        role="meter"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.min(100, pct)}
        aria-valuetext={`${pct}% usado: ${balCompact(usado)} de ${balCompact(linea)}`}
        aria-label={etiqueta}
      >
        <div
          className={cn("h-full rounded-full transition-[width] duration-300 motion-reduce:transition-none", tono === "alto" ? "bg-rose-500" : tono === "medio" ? "bg-amber-500" : "bg-emerald-500")}
          style={{ width: `${Math.min(100, uso * 100)}%`, minWidth: usado > 0 ? 6 : 0 }}
        />
      </div>
      <p className={cn("mt-1.5 text-slate-500", grande ? "text-[13px]" : "text-[12px]")}>
        <span className="font-semibold tabular-nums text-slate-700">{grande ? balCompact(usado) : bal(usado)}</span> de {balCompact(linea)}
      </p>
    </div>
  );
}

function Fuente({
  icono,
  nombre,
  fecha,
  valor,
  vacio,
  enUso,
  negativo,
  accion,
}: {
  icono: React.ReactNode;
  nombre: string;
  fecha: string | null;
  valor: string | null;
  vacio: string;
  enUso: boolean;
  negativo: boolean;
  accion: { texto: string; destacada: boolean; onClick: () => void };
}) {
  return (
    <div className="flex items-center gap-3 py-2.5">
      <span aria-hidden className={cn("shrink-0", enUso ? "text-slate-700" : "text-slate-400")}>
        {icono}
      </span>
      <div className="min-w-0 flex-1">
        <dt className="text-[12px] leading-snug text-slate-500">
          <span className="font-medium text-slate-600">{nombre}</span>
          {fecha ? <span className="whitespace-nowrap"> · {fecha}</span> : null}
        </dt>
        <dd
          className={cn(
            "mt-0.5 truncate text-[13px]",
            !valor ? "text-slate-400" : cn("font-semibold tabular-nums", negativo ? "text-rose-600" : enUso ? "text-slate-900" : "text-slate-600"),
          )}
        >
          {valor ?? vacio}
        </dd>
      </div>
      <button
        type="button"
        onClick={accion.onClick}
        className={cn(
          "inline-flex min-h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-[12px] font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900",
          accion.destacada ? "bg-slate-900 text-white hover:bg-slate-800" : "text-blue-700 hover:bg-blue-50",
        )}
      >
        <Upload className="size-3.5" aria-hidden />
        {accion.texto}
      </button>
    </div>
  );
}

/** Caja, inversiones y cuentas puente: una fila cada una; al tocarla se abre su tarjeta. */
export function OtrasCuentas({ cuentas, hoy, render }: { cuentas: VistaCuenta[]; hoy: string; render: (v: VistaCuenta) => React.ReactNode }) {
  const [abierta, setAbierta] = useState<string | null>(null);
  const anio = hoy.slice(0, 4);
  return (
    <div className={cn(panel, "mt-4")}>
      <div className="px-5 pb-2 pt-4">
        <h3 className="text-[14px] font-semibold text-slate-900">Caja, inversiones y cuentas puente</h3>
        <p className="mt-0.5 text-[12px] text-slate-500">La caja suma en lo disponible; las inversiones y las cuentas puente, no.</p>
      </div>
      <ul className="divide-y divide-slate-100">
        {cuentas.map((v) => (
          <li key={v.id}>
            <button
              type="button"
              onClick={() => setAbierta((a) => (a === v.id ? null : v.id))}
              aria-expanded={abierta === v.id}
              className={cn(
                "flex min-h-14 w-full cursor-pointer items-center gap-3 px-5 py-2.5 text-left transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-slate-900",
                !v.visible && "opacity-60",
              )}
            >
              <ChevronDown className={cn("size-4 shrink-0 text-slate-400 transition-transform duration-200", abierta === v.id && "rotate-180")} aria-hidden />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-medium text-slate-800">{v.nombre}</span>
                <span className="text-[12px] text-slate-500">
                  {ETIQUETA_TIPO[v.tipo]}
                  {v.dato ? ` · saldo del ${fechaCorta(v.dato.fecha, anio)}` : " · sin saldo subido"}
                  {!v.visible ? " · oculta" : ""}
                </span>
              </span>
              <span className={cn("shrink-0 text-[14px] font-semibold tabular-nums", v.disponible === null ? "text-slate-300" : v.disponible < 0 ? "text-rose-600" : "text-slate-900")}>
                {v.disponible === null ? "—" : bal(v.disponible)}
              </span>
            </button>
            {abierta === v.id ? <div className="px-4 pb-4">{render(v)}</div> : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Historial({ saldos, conciliaciones, anio }: { saldos: SaldoGuardado[]; conciliaciones: ConciliacionGuardada[]; anio: string }) {
  const router = useRouter();
  const [pend, start] = useTransition();
  const [borrando, setBorrando] = useState<string | null>(null);
  const filas = [
    ...saldos.map((s) => ({ id: s.id, clase: "saldo" as const, fecha: s.fecha, texto: "Captura", monto: s.saldo, archivo: s.archivo, nombre: s.archivoNombre, borrable: true })),
    ...conciliaciones.map((c) => ({
      id: c.id,
      clase: "conciliacion" as const,
      fecha: c.fechaCorte,
      texto: c.fuente === "quickbooks" ? "Conciliación (QuickBooks)" : c.fuente === "reporte" ? "Conciliación" : "Conciliación (a mano)",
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
    <ul className="max-h-60 divide-y divide-slate-100 overflow-auto pb-1 text-[12px]">
      {filas.map((f) => (
        <li key={`${f.clase}-${f.id}`} className="flex items-center gap-2 py-1">
          <span className="w-14 shrink-0 text-slate-500">{fechaCorta(f.fecha, anio)}</span>
          <span className="min-w-0 flex-1 truncate text-slate-600">{f.texto}</span>
          <span className={cn("shrink-0 font-semibold tabular-nums", f.monto < 0 ? "text-rose-600" : "text-slate-800")}>{bal(f.monto)}</span>
          {f.archivo ? (
            <button
              type="button"
              onClick={() => abrir(f.archivo!)}
              disabled={pend}
              title={f.nombre ?? "Ver archivo"}
              aria-label={`Ver el archivo ${f.nombre ?? ""} del ${fechaCorta(f.fecha, anio)}`}
              className="flex size-9 cursor-pointer items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 disabled:cursor-default"
            >
              <ExternalLink className="size-4" />
            </button>
          ) : (
            <span className="size-9" aria-hidden />
          )}
          {f.borrable ? (
            <button
              type="button"
              onClick={() => borrar(f)}
              disabled={pend}
              aria-label={`Borrar el registro del ${fechaCorta(f.fecha, anio)}`}
              className="flex size-9 cursor-pointer items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-rose-50 hover:text-rose-600 disabled:cursor-default"
            >
              {borrando === f.id ? <Loader2 className="size-4 animate-spin" /> : <Trash2 className="size-4" />}
            </button>
          ) : (
            <span className="size-9" aria-hidden />
          )}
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
    <div className="mt-4 space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-[12px]">
      <fieldset>
        <legend className="mb-1.5 font-semibold text-slate-700">Cómo se lee esta cuenta</legend>
        <div className="grid grid-cols-2 gap-1.5">
          {TIPOS_CUENTA.map((t) => (
            <label
              key={t.id}
              title={t.ayuda}
              className={cn(
                "flex min-h-10 cursor-pointer items-center gap-2 rounded-lg border px-2.5 font-medium transition-colors",
                tipo === t.id ? "border-slate-900 bg-white text-slate-900" : "border-slate-200 bg-white/60 text-slate-600 hover:border-slate-300",
              )}
            >
              <input type="radio" name={`tipo-${v.id}`} value={t.id} checked={tipo === t.id} onChange={() => setTipo(t.id)} className="accent-slate-900" />
              {t.label}
            </label>
          ))}
        </div>
        <p className="mt-1.5 text-slate-500">{TIPOS_CUENTA.find((t) => t.id === tipo)?.ayuda}</p>
      </fieldset>
      {tipo === "sobregiro" ? (
        <label className="block">
          <span className="font-semibold text-slate-700">Límite del sobregiro</span>
          <input
            inputMode="decimal"
            value={limite}
            onChange={(e) => setLimite(e.target.value)}
            placeholder="100000"
            className="mt-1 block w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-[14px] tabular-nums outline-none focus:border-slate-900"
          />
        </label>
      ) : null}
      <label className="flex min-h-9 cursor-pointer items-center gap-2 font-medium text-slate-700">
        <input type="checkbox" checked={visible} onChange={(e) => setVisible(e.target.checked)} className="size-4 accent-slate-900" />
        Mostrar y sumar esta cuenta
      </label>
      {error ? (
        <p role="alert" className="text-rose-700">
          {error}
        </p>
      ) : null}
      <div className="flex gap-2">
        <button
          type="button"
          onClick={guardar}
          disabled={pend}
          className="inline-flex min-h-10 cursor-pointer items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 font-semibold text-white transition-colors hover:bg-slate-800 disabled:cursor-default disabled:opacity-60"
        >
          {pend ? <Loader2 className="size-3.5 animate-spin" /> : null}
          Guardar
        </button>
        <button type="button" onClick={onListo} className="min-h-10 cursor-pointer rounded-lg px-3.5 font-semibold text-slate-600 transition-colors hover:bg-slate-200/60">
          Cancelar
        </button>
      </div>
    </div>
  );
}
