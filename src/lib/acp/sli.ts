import "server-only";
import { fetch as undiciFetch, Agent } from "undici";
import {
  SLI_BASE,
  documentosAcp,
  esBloqueoWaf,
  esPdf,
  extensionAcp,
  parseDetalle,
  parseObtenerACR,
  parseResultados,
  tokenDe,
  type DetalleAcp,
  type ItemAcp,
  type ProponenteAcp,
} from "./sli-core";

// Cliente del SLI del Canal de Panamá. No hay API: se navega como un navegador
// (la búsqueda vive en la sesión ASP.NET), con cookies propias y los headers
// de Chrome. El Canal tiene un firewall (ACP-WAF) que bloquea por un rato a
// quien entra sin pinta de navegador: por eso nunca se manda una petición
// "pelada", y las páginas se piden una tras otra, con una pausa corta.

const agente = new Agent({ connect: { timeout: 20_000 } });
// Solo para pruebas: apuntar el cliente a un SLI de mentira.
const base = () => process.env.ACP_SLI_BASE || SLI_BASE;
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const PAUSA_MS = 350;

export class AcpBloqueado extends Error {
  constructor() {
    super("El firewall del Canal de Panamá bloqueó la consulta. Suele levantarse solo en un rato; reintenta más tarde.");
    this.name = "AcpBloqueado";
  }
}

const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms));

class Sesion {
  private cookies = new Map<string, string>();
  private referer = `${base()}/sli/`;

  private guardarCookies(h: Headers) {
    const lista = typeof (h as { getSetCookie?: () => string[] }).getSetCookie === "function" ? (h as unknown as { getSetCookie: () => string[] }).getSetCookie() : [];
    for (const c of lista) {
      const [par] = c.split(";");
      const i = par.indexOf("=");
      if (i > 0) this.cookies.set(par.slice(0, i).trim(), par.slice(i + 1).trim());
    }
  }

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    return {
      "User-Agent": UA,
      Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
      "Accept-Language": "es-PA,es;q=0.9,en;q=0.8",
      "Upgrade-Insecure-Requests": "1",
      "Sec-Fetch-Dest": "document",
      "Sec-Fetch-Mode": "navigate",
      "Sec-Fetch-Site": "same-origin",
      "Sec-Fetch-User": "?1",
      Referer: this.referer,
      ...(this.cookies.size ? { Cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ") } : {}),
      ...extra,
    };
  }

  /** Un POST "ajax" de la página (como los botones del detalle), con el token anti-forgery. */
  async ajax(ruta: string, form: URLSearchParams): Promise<string> {
    const r = await undiciFetch(new URL(ruta, base()).toString(), {
      method: "POST",
      headers: this.headers({
        Accept: "application/json, text/javascript, */*; q=0.01",
        "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
        "X-Requested-With": "XMLHttpRequest",
        Origin: base(),
        "Sec-Fetch-Dest": "empty",
        "Sec-Fetch-Mode": "cors",
      }),
      body: form.toString(),
      redirect: "manual",
      dispatcher: agente,
      signal: AbortSignal.timeout(30_000),
    });
    this.guardarCookies(r.headers as unknown as Headers);
    const texto = await r.text();
    if (esBloqueoWaf(texto) || r.status === 403) throw new AcpBloqueado();
    if (r.status >= 400) throw new Error(`El SLI del Canal respondió HTTP ${r.status} en ${ruta}`);
    return texto;
  }

  /** Pide un archivo dentro de la sesión (los pliegos no responden fuera de ella). */
  async archivo(ruta: string): Promise<{ bytes: Uint8Array; tipo: string | null; disposicion: string | null }> {
    let url = new URL(ruta, base()).toString();
    for (let salto = 0; salto < 6; salto++) {
      const r = await undiciFetch(url, {
        headers: this.headers({ Accept: "application/pdf,*/*;q=0.8", "Sec-Fetch-Dest": "iframe" }),
        redirect: "manual",
        dispatcher: agente,
        // Los anexos (planos) pesan ~10 MB.
        signal: AbortSignal.timeout(90_000),
      });
      this.guardarCookies(r.headers as unknown as Headers);
      const destino = r.headers.get("location");
      if (r.status >= 300 && r.status < 400 && destino) {
        url = new URL(destino, url).toString();
        continue;
      }
      if (r.status === 403) throw new AcpBloqueado();
      return {
        bytes: new Uint8Array(await r.arrayBuffer()),
        tipo: r.headers.get("content-type"),
        disposicion: r.headers.get("content-disposition"),
      };
    }
    throw new Error("El SLI del Canal redirigió demasiadas veces");
  }

  /** Pide una página siguiendo las redirecciones a mano (para no perder cookies en el camino). */
  async pedir(ruta: string, opts: { metodo?: "GET" | "POST"; form?: URLSearchParams } = {}): Promise<string> {
    let url = new URL(ruta, base()).toString();
    let metodo = opts.metodo ?? "GET";
    let cuerpo: string | undefined = opts.form?.toString();
    for (let salto = 0; salto < 6; salto++) {
      const r = await undiciFetch(url, {
        method: metodo,
        headers: this.headers(cuerpo ? { "Content-Type": "application/x-www-form-urlencoded", Origin: base() } : {}),
        body: cuerpo,
        redirect: "manual",
        dispatcher: agente,
        signal: AbortSignal.timeout(30_000),
      });
      this.guardarCookies(r.headers as unknown as Headers);
      const destino = r.headers.get("location");
      if (r.status >= 300 && r.status < 400 && destino) {
        this.referer = url;
        url = new URL(destino, url).toString();
        metodo = "GET";
        cuerpo = undefined;
        continue;
      }
      const html = await r.text();
      if (esBloqueoWaf(html) || r.status === 403) throw new AcpBloqueado();
      if (r.status >= 400) throw new Error(`El SLI del Canal respondió HTTP ${r.status} en ${new URL(url).pathname}`);
      this.referer = url;
      return html;
    }
    throw new Error("El SLI del Canal redirigió demasiadas veces");
  }
}

/** Busca por estatus (AN = abiertas) y categoría ("TODOS" o una categoría del SLI). */
async function buscar(s: Sesion, categoria: string, token: string): Promise<string> {
  const form = new URLSearchParams();
  form.append("Descripcion", "");
  form.append("Descripcion", "");
  form.append("NumeroLicitacion", "");
  form.append("status", "AN");
  form.append("EstatusSeleccionadoID", "AN");
  form.append("categorias", categoria);
  form.append("CategoriaSeleccionadaID", categoria);
  form.append("__RequestVerificationToken", token);
  const html = await s.pedir("/sli/LicitacionesBusqueda/LicitacionesBusquedaParametros", { metodo: "POST", form });
  // Si el POST no dejó la lista (respondió la bienvenida), los resultados viven
  // en la sesión: se piden directo.
  return parseResultados(html).estatus ? html : s.pedir("/sli/LicitacionesBusqueda/BusquedaLicitacionesResultados");
}

async function recorrer(s: Sesion, primera: string, vencido: () => boolean, maxPaginas: number): Promise<{ items: ItemAcp[]; completo: boolean; html: string }> {
  const vistos = new Map<string, ItemAcp>();
  let html = primera;
  let pagina = 1;
  for (;;) {
    const r = parseResultados(html);
    if (!r.estatus && pagina === 1) throw new Error("El SLI del Canal no devolvió la lista de licitaciones (cambió la página o se perdió la sesión)");
    for (const it of r.items) if (!vistos.has(it.numero)) vistos.set(it.numero, it);
    if (!r.siguiente || r.siguiente <= pagina) return { items: [...vistos.values()], completo: true, html };
    if (pagina >= maxPaginas || vencido()) return { items: [...vistos.values()], completo: false, html };
    pagina = r.siguiente;
    await dormir(PAUSA_MS);
    html = await s.pedir(`/sli/LicitacionesBusqueda/BusquedaLicitacionesResultados?pagina=${pagina}`);
  }
}

export type ListadoAcp = {
  items: ItemAcp[];
  completo: boolean;
  /** Números que salieron en las categorías del rubro (Refrigeration) */
  porCategoria: Map<string, string>;
  sesion: Sesion;
};

/** Todas las licitaciones abiertas del Canal, más las que caen en las categorías del rubro de Dicec. */
export async function listarAbiertas(opts: { deadlineTs: number; categorias?: string[]; maxPaginas?: number }): Promise<ListadoAcp> {
  const vencido = () => Date.now() > opts.deadlineTs;
  const s = new Sesion();
  const bienvenida = await s.pedir("/sli/LicitacionesBusqueda/Welcome");
  const token = tokenDe(bienvenida, "frmBusqueda3");
  if (!token) throw new Error("El SLI del Canal no trajo el formulario de búsqueda");
  const todas = await recorrer(s, await buscar(s, "TODOS", token), vencido, opts.maxPaginas ?? 60);

  const porCategoria = new Map<string, string>();
  for (const cat of opts.categorias ?? []) {
    if (vencido()) break;
    try {
      const t = tokenDe(todas.html, "frmBusqueda3") ?? token;
      await dormir(PAUSA_MS);
      const r = await recorrer(s, await buscar(s, cat, t), vencido, 10);
      for (const it of r.items) porCategoria.set(it.numero, cat);
    } catch (e) {
      if (e instanceof AcpBloqueado) throw e;
      /* una categoría que falla no tumba el listado */
    }
  }
  return { items: todas.items, completo: todas.completo, porCategoria, sesion: s };
}

/** El detalle de una licitación (la ruta RedirectLicitaciones que trae la lista). */
export async function detalleAcp(s: Sesion | null, ruta: string): Promise<DetalleAcp> {
  const sesion = s ?? new Sesion();
  if (!s) await sesion.pedir("/sli/LicitacionesBusqueda/Welcome");
  await dormir(PAUSA_MS);
  return parseDetalle(await sesion.pedir(ruta));
}

/**
 * Baja los documentos de una licitación: abre la sesión, entra al detalle (eso
 * deja la licitación "abierta" en la sesión, como en el navegador) y pide cada
 * documento, anexos e información adicional de las líneas incluidos. Lo que no
 * llega se reporta como omitido: el SLI responde con una imagen cuando ese
 * documento no existe para la licitación. Cada archivo se entrega a `guardar`
 * apenas llega, para no juntar decenas de MB en memoria; con `deadlineTs`, lo
 * que no alcanza a bajarse también queda como omitido.
 */
export async function bajarDocumentosAcp(
  ruta: string,
  numero: string,
  headerId: string,
  guardar: (nombre: string, bytes: Uint8Array) => Promise<void>,
  opts: { deadlineTs?: number } = {},
): Promise<{ subidos: string[]; omitidos: string[] }> {
  const s = new Sesion();
  await s.pedir("/sli/LicitacionesBusqueda/Welcome");
  await dormir(PAUSA_MS);
  const detalle = parseDetalle(await s.pedir(ruta));
  const subidos: string[] = [];
  const omitidos: string[] = [];
  for (const d of documentosAcp(numero, headerId, detalle.lineas, detalle.anexos)) {
    if (opts.deadlineTs && Date.now() > opts.deadlineTs) {
      omitidos.push(`${d.nombre} (no alcanzó el tiempo)`);
      continue;
    }
    await dormir(PAUSA_MS);
    try {
      const a = await s.archivo(d.ruta);
      // Un anexo puede no ser PDF; se reconoce porque el Canal lo manda con
      // nombre de archivo. Cuando no existe manda una imagen "notFound.jpg".
      const archivo = a.disposicion?.match(/filename\*?=(?:UTF-8'')?"?([^";]+)/i)?.[1] ?? "";
      const vale = esPdf(a.bytes) || (!!d.anexo && a.bytes.length > 0 && !!archivo && !/not ?found/i.test(archivo));
      if (!vale) {
        omitidos.push(d.nombre);
        continue;
      }
      const nombre = d.anexo ? `${d.nombre}${extensionAcp(a.disposicion, a.tipo)}` : d.nombre;
      await guardar(nombre, a.bytes);
      subidos.push(nombre);
    } catch (e) {
      if (e instanceof AcpBloqueado) throw e;
      omitidos.push(d.nombre);
    }
  }
  return { subidos, omitidos };
}

/**
 * Las propuestas recibidas de una licitación ya abierta: la lista exacta
 * (ObtenerACR, el mismo pedido que hace el botón "Resumen de las propuestas
 * recibidas") y el PDF del acta-cuadro resumen, con los precios. Antes del
 * acto de apertura la lista viene vacía.
 */
export async function propuestasAcp(ruta: string, numero: string, headerId: string): Promise<{
  estatus: string | null;
  lista: ProponenteAcp[];
  acta: Uint8Array | null;
}> {
  const s = new Sesion();
  await s.pedir("/sli/LicitacionesBusqueda/Welcome");
  await dormir(PAUSA_MS);
  const html = await s.pedir(ruta);
  const estatus = parseDetalle(html).estatus;
  const token = tokenDe(html, "__AjaxAntiForgeryForm") ?? tokenDe(html);
  if (!token) throw new Error("El detalle del Canal no trajo el token para consultar las propuestas");
  const form = new URLSearchParams({ p_rfq: numero, po_header: headerId, __RequestVerificationToken: token });
  await dormir(PAUSA_MS);
  const lista = parseObtenerACR(await s.ajax("/sli/Comunes/ObtenerACR", form));
  if (lista.length === 0) return { estatus, lista, acta: null };
  await dormir(PAUSA_MS);
  const { bytes } = await s.archivo(`/sli/Comunes/ImpresionActaResumen?p_rfq=${encodeURIComponent(numero)}&po_header=${encodeURIComponent(headerId)}`);
  return { estatus, lista, acta: esPdf(bytes) ? bytes : null };
}

export type { Sesion };
