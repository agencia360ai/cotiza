"use client";

import { useRef, useState, useTransition } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { toast } from "sonner";
import { FileUp, Loader2, PencilLine, Sparkles, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { createClient } from "@/lib/supabase/client";
import { compressImage } from "@/lib/image-compress";
import { montoLeido } from "@/lib/finanzas/lectura-core";
import { descartarArchivoFinanzas, guardarConciliacion, guardarSaldoBanco, leerArchivoFinanzas, linkArchivo } from "./actions";

export type ClaseSubida = "saldo" | "conciliacion";

const BUCKET = "cotiza-finanzas";
const ACEPTA = "application/pdf,image/png,image/jpeg,image/webp";

type FormSaldo = { incluir: boolean; cuenta: string; fecha: string; saldo: string; disponible: string; limite: string; guardarLimite: boolean; leido: string | null };
type FormConc = { cuenta: string; fecha: string; saldoEstado: string; saldoConciliado: string };

const aTexto = (n: number | null | undefined) => (n === null || n === undefined ? "" : String(n));

export function SubirArchivo({
  clase,
  cuentaInicial,
  orgId,
  cuentas,
  hoy,
  onCerrar,
}: {
  clase: ClaseSubida;
  cuentaInicial: string | null;
  orgId: string;
  cuentas: { id: string; nombre: string }[];
  hoy: string;
  onCerrar: (guardado: boolean) => void;
}) {
  const [paso, setPaso] = useState<"elegir" | "leyendo" | "confirmar">("elegir");
  const [archivo, setArchivo] = useState<{ path: string; nombre: string } | null>(null);
  const [lectura, setLectura] = useState<unknown>(null);
  const [notas, setNotas] = useState<string | null>(null);
  const [saldos, setSaldos] = useState<FormSaldo[]>([]);
  const [conc, setConc] = useState<FormConc>({ cuenta: cuentaInicial ?? "", fecha: "", saldoEstado: "", saldoConciliado: "" });
  const [error, setError] = useState<string | null>(null);
  const [guardando, startGuardar] = useTransition();
  const input = useRef<HTMLInputElement>(null);
  const guardado = useRef(false);

  const titulo = clase === "saldo" ? "Saldo del banco" : "Conciliación bancaria";
  const vacioSaldo = (): FormSaldo => ({ incluir: true, cuenta: cuentaInicial ?? "", fecha: hoy, saldo: "", disponible: "", limite: "", guardarLimite: false, leido: null });

  function cerrar() {
    if (archivo && !guardado.current) void descartarArchivoFinanzas(archivo.path);
    onCerrar(guardado.current);
  }

  function aMano() {
    setError(null);
    if (clase === "saldo") setSaldos([vacioSaldo()]);
    setPaso("confirmar");
  }

  async function elegir(f: File | undefined) {
    if (!f) return;
    setError(null);
    if (!ACEPTA.split(",").includes(f.type)) {
      setError("Sube un PDF o una imagen (PNG, JPG, WEBP).");
      return;
    }
    setPaso("leyendo");
    try {
      // Capturas grandes se achican, pero sin bajar tanto que los números dejen de leerse.
      const final = f.type.startsWith("image/") ? await compressImage(f, { maxDimension: 2400, quality: 0.92, maxBytes: 3 * 1024 * 1024 }) : f;
      if (final.size > 15 * 1024 * 1024) throw new Error("El archivo pesa más de 15 MB.");
      const limpio = f.name.normalize("NFD").replace(/[^\w.-]+/g, "-").slice(-80) || "archivo";
      const path = `${orgId}/${clase}/${Date.now()}-${limpio}`;
      const { error: e } = await createClient().storage.from(BUCKET).upload(path, final, { contentType: final.type, upsert: false });
      if (e) throw new Error(e.message);
      setArchivo({ path, nombre: f.name });
      const r = await leerArchivoFinanzas(path, clase, cuentas);
      if (!r.ok) {
        setError(`${r.error}. Puedes completar los datos a mano.`);
        if (clase === "saldo") setSaldos([vacioSaldo()]);
        setPaso("confirmar");
        return;
      }
      setNotas(r.notas);
      if (r.clase === "saldo") {
        setLectura(r.cuentas);
        const filas = r.cuentas.map<FormSaldo>((c) => ({
          incluir: true,
          cuenta: (r.cuentas.length === 1 ? cuentaInicial : null) ?? c.sugerida ?? "",
          fecha: c.fecha ?? hoy,
          saldo: aTexto(c.saldo),
          disponible: aTexto(c.disponible),
          limite: aTexto(c.limite),
          guardarLimite: c.limite !== null,
          leido: [c.banco, c.nombre, c.numero].filter(Boolean).join(" · ") || null,
        }));
        setSaldos(filas.length ? filas : [vacioSaldo()]);
        if (!filas.length) setError("La IA no encontró saldos en el archivo. Puedes completarlos a mano.");
      } else {
        setLectura(r.lectura);
        setConc({
          cuenta: cuentaInicial ?? r.lectura.sugerida ?? "",
          fecha: r.lectura.fechaCorte ?? "",
          saldoEstado: aTexto(r.lectura.saldoEstado),
          saldoConciliado: aTexto(r.lectura.saldoConciliado),
        });
      }
      setPaso("confirmar");
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo subir el archivo");
      setPaso("elegir");
    }
  }

  function guardar() {
    setError(null);
    startGuardar(async () => {
      if (clase === "saldo") {
        const filas = saldos.filter((s) => s.incluir);
        if (!filas.length) {
          setError("No hay nada marcado para guardar.");
          return;
        }
        for (const [i, s] of filas.entries()) {
          const saldo = montoLeido(s.saldo);
          if (!s.cuenta || saldo === null) {
            setError(`Fila ${i + 1}: falta la cuenta o el saldo.`);
            return;
          }
          const limite = montoLeido(s.limite);
          const r = await guardarSaldoBanco({
            cuenta: s.cuenta,
            fecha: s.fecha,
            saldo,
            disponible: montoLeido(s.disponible),
            limite: limite === null ? null : Math.abs(limite),
            guardarLimite: s.guardarLimite,
            archivo: archivo?.path ?? null,
            archivoNombre: archivo?.nombre ?? null,
            lectura: lectura ?? null,
          });
          if (!r.ok) {
            setError(`${cuentas.find((c) => c.id === s.cuenta)?.nombre ?? "Fila"}: ${r.error}`);
            return;
          }
          guardado.current = true;
        }
        toast.success(filas.length === 1 ? "Saldo guardado" : `${filas.length} saldos guardados`);
      } else {
        const saldoEstado = montoLeido(conc.saldoEstado);
        if (!conc.cuenta || !conc.fecha || saldoEstado === null) {
          setError("Falta la cuenta, la fecha de corte o el saldo del estado de cuenta.");
          return;
        }
        const r = await guardarConciliacion({
          cuenta: conc.cuenta,
          fechaCorte: conc.fecha,
          saldoEstado,
          saldoConciliado: montoLeido(conc.saldoConciliado),
          fuente: archivo ? "reporte" : "manual",
          archivo: archivo?.path ?? null,
          archivoNombre: archivo?.nombre ?? null,
          lectura: lectura ?? null,
        });
        if (!r.ok) {
          setError(r.error);
          return;
        }
        guardado.current = true;
        toast.success("Conciliación guardada");
      }
      onCerrar(true);
    });
  }

  async function verArchivo() {
    if (!archivo) return;
    const r = await linkArchivo(archivo.path);
    if (r.ok) window.open(r.url, "_blank", "noopener");
    else toast.error(r.error);
  }

  return (
    <Dialog.Root open onOpenChange={(o) => !o && !guardando && cerrar()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-sm" />
        <Dialog.Content
          aria-describedby={undefined}
          className="fixed inset-x-0 bottom-0 z-50 max-h-[92dvh] overflow-y-auto rounded-t-2xl bg-white p-5 shadow-2xl sm:inset-auto sm:left-1/2 sm:top-1/2 sm:w-[640px] sm:max-w-[94vw] sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-2xl"
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <Dialog.Title className="text-base font-semibold text-slate-900">{titulo}</Dialog.Title>
              <p className="mt-0.5 text-[12px] text-slate-500">
                {clase === "saldo"
                  ? "Una captura de la banca en línea o el estado de cuenta, de uno o de varios bancos. La IA lee los saldos; tú los confirmas antes de guardar."
                  : "El reporte de conciliación (PDF). La IA lee la fecha de corte y el saldo del estado de cuenta; tú los confirmas."}
              </p>
            </div>
            <Dialog.Close asChild>
              <button type="button" aria-label="Cerrar" disabled={guardando} className="-mr-2 -mt-1 flex size-10 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700">
                <X className="size-4" />
              </button>
            </Dialog.Close>
          </div>

          {paso === "elegir" ? (
            <div className="mt-4">
              <button
                type="button"
                onClick={() => input.current?.click()}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  void elegir(e.dataTransfer.files?.[0]);
                }}
                className="flex w-full flex-col items-center rounded-2xl border-2 border-dashed border-slate-200 bg-slate-50/60 px-6 py-10 text-center hover:border-slate-300 hover:bg-slate-50"
              >
                <FileUp className="size-7 text-slate-400" />
                <span className="mt-2 text-sm font-semibold text-slate-800">Elegir archivo</span>
                <span className="mt-0.5 text-[12px] text-slate-500">PDF, PNG o JPG · hasta 15 MB · o arrástralo aquí</span>
              </button>
              <input ref={input} type="file" accept={ACEPTA} className="sr-only" onChange={(e) => void elegir(e.target.files?.[0])} />
              <button type="button" onClick={aMano} className="mt-3 inline-flex min-h-9 items-center gap-1.5 text-[12px] font-semibold text-blue-600 hover:underline">
                <PencilLine className="size-3.5" />
                Ingresar a mano, sin archivo
              </button>
            </div>
          ) : null}

          {paso === "leyendo" ? (
            <div role="status" className="mt-6 flex flex-col items-center py-10 text-center">
              <Sparkles className="size-6 animate-pulse text-emerald-600" />
              <p className="mt-2 text-sm font-semibold text-slate-800">Leyendo el archivo…</p>
              <p className="text-[12px] text-slate-500">Unos segundos.</p>
            </div>
          ) : null}

          {paso === "confirmar" ? (
            <div className="mt-4 space-y-3">
              {archivo ? (
                <p className="flex flex-wrap items-center gap-x-2 text-[12px] text-slate-500">
                  <Sparkles className="size-3.5 text-emerald-600" />
                  Leído de <span className="font-medium text-slate-700">{archivo.nombre}</span>
                  <button type="button" onClick={() => void verArchivo()} className="font-semibold text-blue-600 hover:underline">
                    Ver
                  </button>
                  · revisa cada número antes de guardar.
                </p>
              ) : null}
              {notas ? <p className="rounded-lg bg-amber-50 px-3 py-2 text-[12px] text-amber-900">{notas}</p> : null}

              {clase === "saldo"
                ? saldos.map((s, i) => (
                    <FilaSaldo
                      key={i}
                      s={s}
                      cuentas={cuentas}
                      hoy={hoy}
                      varias={saldos.length > 1}
                      onChange={(x) => setSaldos((prev) => prev.map((p, j) => (j === i ? { ...p, ...x } : p)))}
                    />
                  ))
                : null}
              {clase === "saldo" ? (
                <button type="button" onClick={() => setSaldos((p) => [...p, vacioSaldo()])} className="text-[12px] font-semibold text-blue-600 hover:underline">
                  + Otra cuenta
                </button>
              ) : null}

              {clase === "conciliacion" ? <FormConciliacion c={conc} cuentas={cuentas} hoy={hoy} onChange={(x) => setConc((p) => ({ ...p, ...x }))} /> : null}
            </div>
          ) : null}

          {error ? (
            <p role="alert" className="mt-3 rounded-lg bg-rose-50 px-3 py-2 text-[12px] text-rose-800">
              {error}
            </p>
          ) : null}

          {paso === "confirmar" ? (
            <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button type="button" onClick={cerrar} disabled={guardando} className="min-h-11 rounded-xl px-4 text-sm font-semibold text-slate-600 hover:bg-slate-100">
                Cancelar
              </button>
              <button
                type="button"
                onClick={guardar}
                disabled={guardando}
                className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-slate-900 px-5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
              >
                {guardando ? <Loader2 className="size-4 animate-spin" /> : null}
                Confirmar y guardar
              </button>
            </div>
          ) : null}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

const campo = "mt-1 block w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-[13px] outline-none focus:border-slate-900";

function Campo({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <label className={cn("block text-[12px] font-medium text-slate-600", className)}>
      {label}
      {children}
    </label>
  );
}

function SelectCuenta({ value, cuentas, onChange }: { value: string; cuentas: { id: string; nombre: string }[]; onChange: (v: string) => void }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} className={cn(campo, !value && "text-slate-400")}>
      <option value="">Elegir cuenta…</option>
      {cuentas.map((c) => (
        <option key={c.id} value={c.id}>
          {c.nombre}
        </option>
      ))}
    </select>
  );
}

function FilaSaldo({
  s,
  cuentas,
  hoy,
  varias,
  onChange,
}: {
  s: FormSaldo;
  cuentas: { id: string; nombre: string }[];
  hoy: string;
  varias: boolean;
  onChange: (x: Partial<FormSaldo>) => void;
}) {
  const saldo = montoLeido(s.saldo);
  return (
    <fieldset className={cn("rounded-xl border p-3", s.incluir ? "border-slate-200" : "border-dashed border-slate-200 opacity-60")}>
      <legend className="sr-only">Saldo de una cuenta</legend>
      {varias || s.leido ? (
        <div className="mb-2 flex items-center justify-between gap-2 text-[12px]">
          <span className="truncate text-slate-500">{s.leido ? `En el archivo: ${s.leido}` : "Cuenta"}</span>
          {varias ? (
            <label className="inline-flex shrink-0 items-center gap-1.5 font-semibold text-slate-700">
              <input type="checkbox" checked={s.incluir} onChange={(e) => onChange({ incluir: e.target.checked })} className="size-4 accent-slate-900" />
              Guardar
            </label>
          ) : null}
        </div>
      ) : null}
      <div className="grid gap-2 sm:grid-cols-2">
        <Campo label="Cuenta" className="sm:col-span-2">
          <SelectCuenta value={s.cuenta} cuentas={cuentas} onChange={(cuenta) => onChange({ cuenta })} />
        </Campo>
        <Campo label="Fecha del saldo">
          <input type="date" value={s.fecha} max={hoy} onChange={(e) => onChange({ fecha: e.target.value })} className={campo} />
        </Campo>
        <Campo label="Saldo (negativo si está sobregirada)">
          <input inputMode="decimal" value={s.saldo} onChange={(e) => onChange({ saldo: e.target.value })} placeholder="-52000.00" className={cn(campo, "tabular-nums", saldo !== null && saldo < 0 && "text-rose-600")} />
        </Campo>
        <Campo label="Disponible según el banco (opcional)">
          <input inputMode="decimal" value={s.disponible} onChange={(e) => onChange({ disponible: e.target.value })} className={cn(campo, "tabular-nums")} />
        </Campo>
        <Campo label="Límite de sobregiro (opcional)">
          <input inputMode="decimal" value={s.limite} onChange={(e) => onChange({ limite: e.target.value })} className={cn(campo, "tabular-nums")} />
        </Campo>
      </div>
      {s.limite.trim() ? (
        <label className="mt-2 flex items-center gap-2 text-[12px] text-slate-600">
          <input type="checkbox" checked={s.guardarLimite} onChange={(e) => onChange({ guardarLimite: e.target.checked })} className="size-4 accent-slate-900" />
          Usar este límite para la cuenta (la marca como cuenta con sobregiro)
        </label>
      ) : null}
    </fieldset>
  );
}

function FormConciliacion({ c, cuentas, hoy, onChange }: { c: FormConc; cuentas: { id: string; nombre: string }[]; hoy: string; onChange: (x: Partial<FormConc>) => void }) {
  return (
    <div className="grid gap-2 rounded-xl border border-slate-200 p-3 sm:grid-cols-2">
      <Campo label="Cuenta" className="sm:col-span-2">
        <SelectCuenta value={c.cuenta} cuentas={cuentas} onChange={(cuenta) => onChange({ cuenta })} />
      </Campo>
      <Campo label="Fecha de corte del estado de cuenta">
        <input type="date" value={c.fecha} max={hoy} onChange={(e) => onChange({ fecha: e.target.value })} className={campo} />
      </Campo>
      <Campo label="Saldo final del estado de cuenta">
        <input inputMode="decimal" value={c.saldoEstado} onChange={(e) => onChange({ saldoEstado: e.target.value })} className={cn(campo, "tabular-nums")} />
      </Campo>
      <Campo label="Saldo conciliado en libros (opcional)" className="sm:col-span-2">
        <input inputMode="decimal" value={c.saldoConciliado} onChange={(e) => onChange({ saldoConciliado: e.target.value })} className={cn(campo, "tabular-nums")} />
      </Campo>
    </div>
  );
}
