import type { DatosFinanzas } from "@/lib/finanzas/datos";
import { tipoSugerido, vistaCuenta, type ConfigCuenta, type VistaCuenta } from "@/lib/finanzas/salud-core";

const grupo = (v: VistaCuenta) => (v.tipo === "corriente" || v.tipo === "sobregiro" ? 0 : v.tipo === "caja" ? 1 : v.tipo === "inversion" ? 2 : 3);

/**
 * Las cuentas con su saldo del banco, en el orden de la pantalla: bancos, caja,
 * inversiones y puentes. Lo usan el chequeo de salud y el reporte de
 * QuickBooks, que tienen que hablar de las mismas cuentas.
 */
export function vistasDe(datos: DatosFinanzas, hoy: string): VistaCuenta[] {
  const foto = datos.foto;
  if (!foto) return [];
  return foto.cuentas
    .map((c, i) => {
      const cierres = foto.meses.map((m) => m.cierre[c.id]).filter((v): v is number => typeof v === "number");
      const cfg: ConfigCuenta = datos.config[c.id] ?? { tipo: tipoSugerido(c, cierres), limite: null, visible: true, orden: i };
      return vistaCuenta(c, cfg, datos.saldos[c.id]?.[0] ?? null, datos.conciliaciones[c.id]?.[0] ?? null, hoy);
    })
    .sort((a, b) => grupo(a) - grupo(b) || a.orden - b.orden || a.nombre.localeCompare(b.nombre));
}
