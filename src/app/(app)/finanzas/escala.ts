// Escala de las gráficas de Salud financiera. A diferencia de Proyectos, acá
// los saldos bajan de cero (sobregiro): el eje tiene que cubrir negativos y
// tener siempre el cero como una de sus marcas.

/** Marcas "redondas" que cubren [min, max] e incluyen el 0. */
export function marcasRango(min: number, max: number, lineas = 4): number[] {
  const lo = Math.min(0, Number.isFinite(min) ? min : 0);
  const hi = Math.max(0, Number.isFinite(max) ? max : 0);
  if (hi - lo <= 0) return [0, 1];
  const crudo = (hi - lo) / lineas;
  const mag = 10 ** Math.floor(Math.log10(crudo));
  const paso = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((p) => p >= crudo) ?? 10 * mag;
  const desde = Math.floor(lo / paso + 1e-9);
  const hasta = Math.ceil(hi / paso - 1e-9);
  const out: number[] = [];
  for (let i = desde; i <= hasta; i++) out.push(Math.round(i * paso * 100) / 100 || 0);
  return out;
}

/** Posición vertical de un valor, de `arriba` (el tope) a `abajo` (el mínimo). */
export function escalaY(marcas: number[], arriba: number, abajo: number): (v: number) => number {
  const lo = marcas[0];
  const hi = marcas[marcas.length - 1];
  return (v: number) => abajo - ((v - lo) / (hi - lo || 1)) * (abajo - arriba);
}

