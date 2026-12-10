// Qué documentos de la carpeta lee primero la IA (hay tope de archivos y de
// MB). PDFs antes que imágenes y, entre los PDFs, los del pliego antes que
// anexos y planos: una carpeta del Canal trae 5 pliegos chicos y anexos de
// ~10 MB que, leídos primero, dejaban afuera el pliego.

const RE_PLIEGO = /pliego|cl[aá]usulas|instrucciones|impresi[oó]n|t[eé]rminos de referencia|especificaciones/i;

export function ordenParaLeer<T extends { name: string }>(files: T[]): T[] {
  const peso = (f: T) => (/\.pdf$/i.test(f.name) ? 0 : 2) + (RE_PLIEGO.test(f.name) ? 0 : 1);
  return files
    .map((f, i) => ({ f, i }))
    .sort((a, b) => peso(a.f) - peso(b.f) || a.i - b.i)
    .map((x) => x.f);
}
