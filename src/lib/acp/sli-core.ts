// Lectura del Sistema de Licitaciones por Internet (SLI) del Canal de Panamá.
//
// El SLI no tiene API: la lista y el detalle vienen en el HTML (ASP.NET MVC,
// la búsqueda queda guardada en la sesión). Esto lee ese HTML sin red, para
// poder probarlo con las páginas tal como llegan. Los enlaces pueden venir en
// `href` o en `orig_href` (el JS del sitio mueve uno al otro), y el "Ver
// detalle" en un `onclick="location.href='…'"`: se aceptan los tres.

export const SLI_BASE = "https://apps.pancanal.com";

export type ItemAcp = {
  numero: string;
  titulo: string;
  tipo: string | null; // "Licitación Pública", "Licitación Negociada Precio Mas Bajo"…
  agente: string | null;
  publicada: string | null; // ISO
  revisada: string | null; // ISO
  cierre: string | null; // ISO
  unidad: string | null;
  enmienda: string | null;
  detalle: string; // ruta relativa a SLI_BASE: /sli/LicitacionesBusqueda/RedirectLicitaciones?HeaderId=…
  headerId: string | null;
};

export type LineaAcp = {
  linea: number;
  descripcion: string;
  unidad: string | null;
  cantidad: number | null;
  categoria: string | null;
  /** Id de la línea en el SLI: con él se pide su "Información adicional". */
  poLinea?: string | null;
};

export type DetalleAcp = {
  numero: string | null;
  tipo: string | null;
  descripcion: string | null;
  estatus: string | null;
  publicada: string | null;
  cierre: string | null;
  enmienda: string | null;
  agente: string | null;
  correo: string | null;
  telefono: string | null;
  unidad: string | null;
  lugarEntrega: string | null;
  terminosEntrega: string | null;
  terminosPago: string | null;
  lineas: LineaAcp[];
  /** Claves de los anexos del panel "Pliegos" ("215013-1", "215013-2"…). */
  anexos: string[];
};

// ── Texto ───────────────────────────────────────────────────────────────────

const ENTIDADES: Record<string, string> = { amp: "&", nbsp: " ", lt: "<", gt: ">", quot: '"', apos: "'", "#39": "'" };

export function decodificar(s: string): string {
  return s
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+\d*);/gi, (m, e: string) => {
      const k = e.toLowerCase();
      if (ENTIDADES[k] !== undefined) return ENTIDADES[k];
      if (k.startsWith("#x")) return String.fromCodePoint(parseInt(k.slice(2), 16));
      if (k.startsWith("#")) return String.fromCodePoint(parseInt(k.slice(1), 10));
      return m;
    });
}

/** El texto visible de un pedazo de HTML, en una línea. */
export function textoDe(html: string): string {
  return decodificar(html.replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

const nulo = (s: string | null | undefined) => (s && s.trim() ? s.trim() : null);
const escapar = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * El valor de una fila "etiqueta → valor" del SLI: la etiqueta va en un
 * `<p class="sub-title">` (a veces envuelta en un enlace) y el valor en el
 * `div` que sigue.
 */
export function valorDe(html: string, etiqueta: string | RegExp): string | null {
  const et = typeof etiqueta === "string" ? escapar(etiqueta) : etiqueta.source;
  const re = new RegExp(
    `<p class="sub-title">(?:\\s*<[^>]+>)*\\s*${et}\\s*(?:<[^>]+>\\s*)*</p>(?:\\s*<p>\\s*</p>)?\\s*</div>\\s*<div[^>]*>([\\s\\S]*?)</div>`,
    "i",
  );
  const m = html.match(re);
  return m ? nulo(textoDe(m[1])) : null;
}

// ── Fechas ──────────────────────────────────────────────────────────────────

const MESES: Record<string, number> = {
  ene: 1, feb: 2, mar: 3, abr: 4, may: 5, jun: 6, jul: 7, ago: 8, sep: 9, set: 9, oct: 10, nov: 11, dic: 12,
  jan: 1, apr: 4, aug: 8, dec: 12,
};

/** "10-dic-2026 09:00 AM" (hora de Panamá) → ISO UTC. null si no se entiende. */
export function fechaAcp(s: string | null | undefined): string | null {
  if (!s) return null;
  const m = decodificar(s).replace(/\s+/g, " ").trim().match(/^(\d{1,2})-([a-zA-Zé]{3})[a-zA-Z.]*-(\d{4})(?: (\d{1,2}):(\d{2})(?: ?([AaPp])\.? ?[Mm]\.?)?)?/);
  if (!m) return null;
  const mes = MESES[m[2].toLowerCase()];
  if (!mes) return null;
  let h = m[4] ? Number(m[4]) : 0;
  const min = m[5] ? Number(m[5]) : 0;
  if (m[6]) {
    const pm = m[6].toLowerCase() === "p";
    if (h === 12) h = pm ? 12 : 0;
    else if (pm) h += 12;
  }
  // Panamá es UTC−5 todo el año (sin horario de verano).
  const d = new Date(Date.UTC(Number(m[3]), mes - 1, Number(m[1]), h + 5, min));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

// ── Formularios ─────────────────────────────────────────────────────────────

/** El __RequestVerificationToken de un formulario por su id (o el primero que haya). */
export function tokenDe(html: string, formId?: string): string | null {
  let zona = html;
  if (formId) {
    const i = html.search(new RegExp(`<form[^>]*id="${escapar(formId)}"`, "i"));
    if (i >= 0) zona = html.slice(i, html.indexOf("</form>", i) + 7 || undefined);
  }
  const m = zona.match(/name="__RequestVerificationToken"[^>]*value="([^"]+)"/i) ?? zona.match(/value="([^"]+)"[^>]*name="__RequestVerificationToken"/i);
  return m ? m[1] : null;
}

/** ¿El firewall del Canal devolvió su página de bloqueo en vez del SLI? */
export const esBloqueoWaf = (html: string) => /ACP-WAF|Web Application Firewall|This transfer is blocked/i.test(html);

// ── Resultados ──────────────────────────────────────────────────────────────

const RE_DETALLE = /(?:orig_href|href)="(\/sli\/LicitacionesBusqueda\/RedirectLicitaciones\?[^"]+)"/i;
const RE_ANCLA = /<a\b[^>]*id="link_BiddingNumber"[^>]*>/gi;

/**
 * Las licitaciones de una página de resultados y el número de la siguiente.
 * `estatus` es lo que dice el encabezado ("ABIERTAS"); null si la página no es
 * de resultados (la sesión se perdió y el SLI mandó la bienvenida).
 */
export function parseResultados(html: string): { estatus: string | null; items: ItemAcp[]; siguiente: number | null } {
  const enc = html.match(/Licitaciones con estatus:\s*([^<]+)</i);
  const anclas = [...html.matchAll(RE_ANCLA)].map((m) => m.index ?? 0);
  const items: ItemAcp[] = [];
  anclas.forEach((ini, k) => {
    const fin = k + 1 < anclas.length ? anclas[k + 1] : html.length;
    const desde = html.slice(ini, fin);
    const href = desde.match(RE_DETALLE)?.[1];
    if (!href) return;
    const ruta = decodificar(href);
    const params = new URLSearchParams(ruta.split("?")[1] ?? "");
    const numero = desde.match(/id="link_BiddingNumber"[^>]*>\s*([^<\s]+)\s*</i)?.[1] ?? params.get("NumeroLicitacion");
    if (!numero) return;
    const titulo = desde.match(/<p class="title">\s*<strong>([\s\S]*?)<\/strong>/i)?.[1];
    items.push({
      numero: numero.trim(),
      titulo: titulo ? textoDe(titulo) : "",
      tipo: nulo(textoDe(desde.match(/<span class="pull-right"[^>]*>([\s\S]*?)<\/span>/i)?.[1] ?? "")),
      agente: valorDe(desde, "Agente de compras"),
      publicada: fechaAcp(valorDe(desde, "Fecha de publicación")),
      revisada: fechaAcp(valorDe(desde, "Última revisión")),
      cierre: fechaAcp(valorDe(desde, "Fecha y hora de cierre")),
      unidad: valorDe(desde, "Unidad de compras"),
      enmienda: valorDe(desde, "# Enmienda"),
      detalle: ruta,
      headerId: params.get("HeaderId"),
    });
  });
  const sig = html.match(/PagedList-skipToNext[\s\S]{0,200}?(?:orig_href|href)="[^"]*[?&]pagina=(\d+)"/i)
    ?? html.match(/rel="next"[^>]*(?:orig_href|href)="[^"]*[?&]pagina=(\d+)"/i)
    ?? html.match(/(?:orig_href|href)="[^"]*[?&]pagina=(\d+)"[^>]*rel="next"/i);
  return { estatus: enc ? textoDe(enc[1]) : null, items, siguiente: sig ? Number(sig[1]) : null };
}

// ── Detalle ─────────────────────────────────────────────────────────────────

export function parseDetalle(html: string): DetalleAcp {
  const numero = html.match(/Licitaci[oó]n No\.(?:&nbsp;|\s)*([0-9A-Za-z-]+)/i)?.[1] ?? null;
  const tipo = html.match(/<h6 class="pull-right"[^>]*>\s*<strong[^>]*>([\s\S]*?)<\/strong>/i)?.[1];
  const correo =
    html.match(/(?:orig_href|href)="mailto:([^"?]+)/i)?.[1] ?? valorDe(html, "Correo electrónico");

  const lineas: LineaAcp[] = [];
  const RE_LINEA = /<div class="col-lg-1 col-md-1 col-sm-1 col-xs-2 text-right">\s*(\d+)\s*<\/div>/gi;
  const marcas = [...html.matchAll(RE_LINEA)];
  marcas.forEach((m, k) => {
    const ini = m.index ?? 0;
    const fin = k + 1 < marcas.length ? (marcas[k + 1].index ?? html.length) : html.length;
    const bloque = html.slice(ini, fin);
    // El SLI escribe los atributos con comillas dobles, simples o sin comillas
    // según la licitación (data-poline=4004413 data-linedesc='…').
    const ld = bloque.match(/data-linedesc=(?:"([^"]*)"|'([^']*)')/i);
    const desc =
      ld?.[1] ??
      ld?.[2] ??
      bloque.match(/<div class="col-lg-12 col-md-12 col-sm-12 col-xs-12">\s*([^<]+?)\s*<\/div>/i)?.[1] ??
      "";
    const cantidad = bloque.match(/<div class="col-lg-1 col-md-2 col-sm-2 col-xs-2 text-right">\s*([\d.,]+)\s*</i)?.[1];
    lineas.push({
      linea: Number(m[1]),
      descripcion: textoDe(desc),
      unidad: nulo(textoDe(bloque.match(/<div class="col-lg-2 col-md-2 col-sm-2 col-xs-2">([\s\S]*?)<\/div>/i)?.[1] ?? "")),
      cantidad: cantidad ? Number(cantidad.replace(/,/g, "")) : null,
      categoria: nulo(textoDe(bloque.match(/<div class="col-lg-3 col-md-2 col-sm-2 hidden-xs"[^>]*>([\s\S]*?)<\/div>/i)?.[1] ?? "")),
      poLinea: bloque.match(/data-poline=["']?(\d+)/i)?.[1] ?? null,
    });
  });

  const anexos = [
    ...new Set(
      [...html.matchAll(/<a\b[^>]*class=["']?selectNumberAttachment\b[^>]*>/gi)]
        .map((a) => a[0].match(/data-anexos=(?:"([^"]+)"|'([^']+)'|([^\s>]+))/i))
        .map((m) => (m ? (m[1] ?? m[2] ?? m[3]).trim() : undefined))
        .filter((k): k is string => !!k),
    ),
  ];

  return {
    numero,
    tipo: tipo ? nulo(textoDe(tipo)) : null,
    descripcion: valorDe(html, "Descripción"),
    estatus: valorDe(html, "Estatus"),
    publicada: fechaAcp(valorDe(html, "Fecha de publicación")),
    cierre: fechaAcp(valorDe(html, "Fecha y hora de cierre")),
    enmienda: valorDe(html, "Enmienda"),
    agente: valorDe(html, "Agente de compras"),
    correo: correo ? correo.trim().toLowerCase() : null,
    telefono: valorDe(html, "Teléfono"),
    unidad: valorDe(html, "Unidad de compras"),
    lugarEntrega: valorDe(html, /Lugar de entrega[^<]*/),
    terminosEntrega: valorDe(html, "Términos de entrega"),
    terminosPago: valorDe(html, "Términos de pago"),
    lineas,
    anexos,
  };
}

/** Categorías de compra del SLI que son del rubro de Dicec por sí solas. */
export const CATEGORIAS_DICEC = ["Refrigeration"];

const RE_LINEA_DICEC =
  /aire acondicionado|\ba\/a\b|refrigeraci|chillers?\b|enfriadoras?\b|hvac|climatizaci|\bductos?\b|(unidad(es)?|equipos?) condensadora|manejadoras? de aire|fan ?coils?|\bsplits?\b|torres? de enfriamiento|agua helada|ventilaci[oó]n mec[aá]nica/i;

/**
 * ¿Es de la línea en la que compite Dicec (A/A, refrigeración)? Más estricto
 * que "relevante", que también marca cosas vecinas (aislamiento térmico,
 * herramientas de la planta de agua fría) donde se presentan suplidores
 * industriales, no competidores de Dicec.
 */
export function esLineaDicec(f: { titulo: string | null; categoriaDicec?: string | null; enMisLicitaciones?: boolean }): boolean {
  return !!f.enMisLicitaciones || !!f.categoriaDicec || RE_LINEA_DICEC.test(f.titulo ?? "");
}

/**
 * El detalle del Canal en la forma que ya muestra Licitaciones (la del pliego
 * de PanamaCompra), para no tener una pantalla aparte por fuente.
 */
export function detalleParaLicitaciones(d: DetalleAcp, at: string) {
  return {
    objeto: d.descripcion,
    descripcion: d.lineas.length ? d.lineas.map((l) => `${l.linea}. ${l.descripcion}${l.categoria ? ` (${l.categoria})` : ""}`).join("\n") : null,
    modalidadAdjudicacion: d.tipo,
    formaEntrega: d.terminosEntrega,
    formaPago: d.terminosPago,
    provinciaEntrega: d.lugarEntrega,
    fechaPublicacion: d.publicada,
    contacto: { nombre: d.agente, cargo: d.agente ? "Agente de compras" : null, telefono: d.telefono, correo: d.correo },
    entidad: { dependencia: "Autoridad del Canal de Panamá", unidadCompra: d.unidad, provincia: null, direccion: d.lugarEntrega },
    items: d.lineas.map((l) => ({ descripcion: l.descripcion, cantidad: l.cantidad, unidad: l.unidad, precioRef: null })),
    at,
  };
}

/** El número con el que se guarda en Licitaciones: no choca con los de PanamaCompra. */
export const numeroLicitaciones = (numero: string) => `ACP-${numero}`;

/**
 * nombre puede llevar una subcarpeta ("Informacion adicional por linea/…").
 * Un anexo va sin extensión: la pone el archivo que entrega el Canal (puede
 * ser PDF, Excel, plano…).
 */
export type DocumentoAcp = { nombre: string; ruta: string; anexo?: boolean };

export const CARPETA_INFO_LINEAS = "Informacion adicional por linea";
const MAX_LINEAS_INFO = 40;

/** "Unidad Manejadora UM-704 3N, según especificaciones técnicas del Anexo 1." → "Unidad Manejadora UM-704 3N" */
function nombreDeLinea(desc: string, max = 60): string {
  let s = desc
    .split(/,?\s+seg[uú]n\b/i)[0]
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (s.length > max) s = s.slice(0, max).replace(/\s+\S*$/, "");
  return s.replace(/[ .,;]+$/, "");
}

/**
 * Los documentos de una licitación en el SLI, los mismos que abre el detalle:
 * los botones del panel "Pliegos", sus anexos (1, 2, 3…) y la "Información
 * adicional" de cada línea. La impresión de la licitación se puede pedir
 * suelta; el resto solo responde dentro de la sesión que abrió el detalle (si
 * no, devuelve una imagen de "File not found").
 */
export function documentosAcp(numero: string, headerId: string, lineas: LineaAcp[] = [], anexos: string[] = []): DocumentoAcp[] {
  const n = encodeURIComponent(numero);
  const h = encodeURIComponent(headerId);
  return [
    { nombre: `Licitacion ${numero} - Impresion.pdf`, ruta: `/sli/Comunes/GetReporte_ImpresionRFQ?po_header=${h}` },
    { nombre: "Pliego de cargos - Partes 1 y 2.pdf", ruta: `/sli/Comunes/ImpresionPliegoCargo_1_2?po_header=${h}&p_rfq=${n}` },
    { nombre: "Pliego de cargos - Partes 3 y 4.pdf", ruta: `/sli/Comunes/ImpresionPliegoCargo_3_4?p_rfq=${n}` },
    { nombre: "Texto completo de clausulas.pdf", ruta: "/sli/Comunes/GetPliegoUnico" },
    { nombre: "Instrucciones generales.pdf", ruta: `/sli/Comunes/ImpresionIntruccionesGenerales?po_header=${h}&p_rfq=${n}` },
    ...anexos.map((k) => ({
      // La clave va tal cual (el Canal tiene "215649-2." con punto); el nombre, sin él.
      nombre: `Anexo ${(k.split("-").pop() ?? k).replace(/[.\s]+$/, "")}`,
      ruta: `/sli/Licitaciones/GetPliegoAttachment?rfqNumberAttachment=${encodeURIComponent(k)}`,
      anexo: true,
    })),
    ...lineas
      .filter((l) => l.poLinea)
      .slice(0, MAX_LINEAS_INFO)
      .map((l) => ({
        nombre: `${CARPETA_INFO_LINEAS}/Linea ${String(l.linea).padStart(2, "0")}${nombreDeLinea(l.descripcion) ? ` - ${nombreDeLinea(l.descripcion)}` : ""}.pdf`,
        ruta: `/sli/Comunes/ImpresionInformacionAdicional?po_lineid=${encodeURIComponent(l.poLinea!)}`,
      })),
  ];
}

/** La extensión del archivo que entregó el Canal ("inline; filename=215013-2.pdf"), o la que sugiere su tipo. */
export function extensionAcp(disposicion: string | null, tipo: string | null): string {
  const nombre = disposicion?.match(/filename\*?=(?:UTF-8'')?"?([^";]+)"?/i)?.[1];
  const ext = nombre?.match(/\.([A-Za-z0-9]{1,5})$/)?.[1];
  if (ext) return `.${ext.toLowerCase()}`;
  const porTipo: Record<string, string> = {
    "application/pdf": ".pdf",
    "application/zip": ".zip",
    "application/x-zip-compressed": ".zip",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": ".xlsx",
    "application/vnd.ms-excel": ".xls",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ".docx",
    "application/msword": ".doc",
    "image/jpeg": ".jpg",
    "image/png": ".png",
  };
  return porTipo[(tipo ?? "").split(";")[0].trim().toLowerCase()] ?? ".pdf";
}

/** ¿Los bytes son un PDF? El SLI responde 200 con una imagen cuando no encuentra el documento. */
export const esPdf = (b: Uint8Array) => b.length > 4 && b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46;

// ── Propuestas recibidas (acta-cuadro resumen) ─────────────────────────────

export type ProponenteAcp = { nombre: string; propuesta: string };

/**
 * La respuesta de /sli/Comunes/ObtenerACR: un JSON con una entrada por
 * propuesta recibida ({ nombre, numero, secuencia, link_active }). "secuencia"
 * es el "Número de Propuesta" que sale en el acta. Antes de abrir las
 * propuestas responde vacío o "False".
 */
export function parseObtenerACR(texto: string): ProponenteAcp[] {
  let json: unknown;
  try {
    json = JSON.parse(texto);
  } catch {
    return [];
  }
  if (!Array.isArray(json)) return [];
  const out: ProponenteAcp[] = [];
  for (const x of json as Record<string, unknown>[]) {
    const nombre = typeof x?.nombre === "string" ? x.nombre.replace(/\s+/g, " ").trim() : "";
    const propuesta = x?.secuencia != null ? String(x.secuencia).trim() : "";
    if (nombre && propuesta) out.push({ nombre, propuesta });
  }
  return out;
}

export type FilaActa = { propuesta: string; razonSocial: string | null; monto: number | null; estatus: string | null };

/**
 * Junta la lista exacta de proponentes (ObtenerACR) con lo leído del acta
 * (montos y estatus), por número de propuesta. El nombre siempre sale de la
 * lista: el del acta viene partido en varias líneas.
 */
export function cruzarActa(lista: ProponenteAcp[], filas: FilaActa[]): { nombre: string; monto: number | null; extra: string | null }[] {
  const porNumero = new Map(filas.map((f) => [f.propuesta.replace(/\D/g, ""), f]));
  return lista.map((p) => {
    const f = porNumero.get(p.propuesta.replace(/\D/g, ""));
    const estatus = f?.estatus?.trim() || null;
    return {
      nombre: p.nombre,
      monto: f?.monto ?? null,
      extra: estatus ? (/adjudic/i.test(estatus) ? "Adjudicado" : estatus) : null,
    };
  });
}

// ── Enmiendas: qué cambió desde la última lectura ──────────────────────────

export type CambioAcp = { campo: "enmienda" | "fechaCierre"; antes: string | null; despues: string | null; resumen: string };

const FECHA_CORTA = new Intl.DateTimeFormat("es-PA", { timeZone: "America/Panama", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

/**
 * Lo que hay que avisar de una licitación del Canal entre dos lecturas. La
 * primera vez no hay "antes": no se avisa nada (sería ruido). Una enmienda
 * nueva es lo que obliga a volver a leer el pliego.
 */
export function cambiosAcp(antes: { enmienda?: string | null; cierre?: string | null } | null, ahora: { enmienda: string | null; cierre: string | null }): CambioAcp[] {
  if (!antes) return [];
  const out: CambioAcp[] = [];
  const ea = antes.enmienda ?? null;
  const ed = ahora.enmienda ?? null;
  if (ed && ed !== ea && Number(ed) > Number(ea ?? 0)) {
    out.push({ campo: "enmienda", antes: ea, despues: ed, resumen: `El Canal publicó la enmienda ${ed} — revisa el pliego (ya se volvió a bajar a la carpeta)` });
  }
  const ca = antes.cierre ?? null;
  const cd = ahora.cierre ?? null;
  if (ca && cd && ca !== cd) {
    out.push({ campo: "fechaCierre", antes: ca, despues: cd, resumen: `El Canal movió el cierre al ${FECHA_CORTA.format(new Date(cd))}` });
  }
  return out;
}

// ── Historial de propuestas del Canal (para cotizar las abiertas) ──────────

export type CerradaConPropuestas = {
  numero: string;
  titulo: string | null;
  cierre: string | null;
  proponentes: { nombre: string; monto: number | null; extra: string | null }[];
};

export type HistorialCanal = {
  licitaciones: {
    numero: string;
    titulo: string | null;
    cierre: string | null;
    oferentes: number;
    menor: { nombre: string; monto: number } | null;
    adjudicada: string | null;
    dicec: number | null;
  }[];
  frecuentes: { nombre: string; veces: number; montoMin: number | null; montoMax: number | null; masBaja: number; adjudicadas: number }[];
};

const clave = (n: string) =>
  n
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toUpperCase()
    .replace(/[.,]/g, "")
    .replace(/\b(S ?A|INC|S DE RL|CORP|CORPORATION)\b/g, "")
    .replace(/\s+/g, " ")
    .trim();

/**
 * Quiénes se presentan en las licitaciones del Canal del rubro y con qué
 * montos: la última de cada una y los competidores que más aparecen. "Más
 * baja" cuenta las veces que esa empresa tuvo la propuesta más barata.
 */
export function resumirHistorial(cerradas: CerradaConPropuestas[], propia: RegExp = /dicec/i): HistorialCanal {
  const orden = [...cerradas].filter((c) => c.proponentes.length > 0).sort((a, b) => (b.cierre ?? "").localeCompare(a.cierre ?? ""));
  const porEmpresa = new Map<string, HistorialCanal["frecuentes"][number]>();
  const licitaciones = orden.map((c) => {
    const conMonto = c.proponentes.filter((p) => typeof p.monto === "number" && p.monto > 0) as { nombre: string; monto: number; extra: string | null }[];
    const menor = conMonto.length ? conMonto.reduce((m, p) => (p.monto < m.monto ? p : m)) : null;
    // Una empresa puede presentar varias propuestas en la misma licitación:
    // cuenta una vez por licitación.
    const enEsta = new Set<string>();
    const adjudicadasEnEsta = new Set<string>();
    for (const p of c.proponentes) {
      const k = clave(p.nombre);
      const f = porEmpresa.get(k) ?? { nombre: p.nombre, veces: 0, montoMin: null, montoMax: null, masBaja: 0, adjudicadas: 0 };
      if (!enEsta.has(k)) f.veces++;
      enEsta.add(k);
      if (typeof p.monto === "number" && p.monto > 0) {
        f.montoMin = f.montoMin === null ? p.monto : Math.min(f.montoMin, p.monto);
        f.montoMax = f.montoMax === null ? p.monto : Math.max(f.montoMax, p.monto);
      }
      if (menor && p === menor) f.masBaja++;
      if (p.extra === "Adjudicado" && !adjudicadasEnEsta.has(k)) {
        f.adjudicadas++;
        adjudicadasEnEsta.add(k);
      }
      porEmpresa.set(k, f);
    }
    return {
      numero: c.numero,
      titulo: c.titulo,
      cierre: c.cierre,
      oferentes: enEsta.size,
      menor: menor ? { nombre: menor.nombre, monto: menor.monto } : null,
      adjudicada: c.proponentes.find((p) => p.extra === "Adjudicado")?.nombre ?? null,
      dicec: c.proponentes.find((p) => propia.test(p.nombre))?.monto ?? null,
    };
  });
  const frecuentes = [...porEmpresa.values()]
    .filter((f) => !propia.test(f.nombre))
    .sort((a, b) => b.veces - a.veces || b.masBaja - a.masBaja || a.nombre.localeCompare(b.nombre))
    .slice(0, 10);
  return { licitaciones: licitaciones.slice(0, 15), frecuentes };
}

/** Cada cuántos días se vuelve a mirar una que está en Mis licitaciones sin adjudicar. */
export const DIAS_REVISION_COMPETIDORES = 3;

/**
 * ¿Le toca consulta automática de propuestas a una del Canal ya cerrada? Sí,
 * si todavía no tiene; y si está en Mis licitaciones (DICEC participó) y nadie
 * salió adjudicado, cada pocos días, hasta que se adjudique.
 */
export function tocaConsultarPropuestas(
  f: { converted_tender_id: string | null; competidores: { at: string; proponentes: { extra: string | null }[] } | null },
  ahora: number,
): boolean {
  const c = f.competidores;
  if (!c || c.proponentes.length === 0) return true;
  if (!f.converted_tender_id) return false;
  if (c.proponentes.some((p) => p.extra === "Adjudicado")) return false;
  return ahora - +new Date(c.at) > DIAS_REVISION_COMPETIDORES * 86400000;
}
