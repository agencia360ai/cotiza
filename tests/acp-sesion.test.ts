import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { AddressInfo } from "node:net";

// Un SLI de mentira que se porta como el real: la búsqueda se manda por POST
// con el token del formulario y queda en la sesión (cookie); la lista se pide
// por página; el detalle pasa por una redirección. Así se prueba el cliente
// entero —cookies, token, redirecciones, páginas— sin depender del Canal.

const RES = readFileSync(join(process.cwd(), "tests/fixtures/acp-resultados.html"), "utf8");
const DET = readFileSync(join(process.cwd(), "tests/fixtures/acp-detalle.html"), "utf8");
// El detalle con dos anexos, escritos como los escribe el Canal (sin comillas).
const DET_CON_ANEXOS = DET.replace(
  "</body>",
  '<p class="">Anexos</p> <u><a class="selectNumberAttachment" style="cursor:pointer;" data-anexos=215698-1>1</a></u>&nbsp; <u><a class="selectNumberAttachment" style="cursor:pointer;" data-anexos=215698-2>2</a></u>&nbsp; <u><a class="selectNumberAttachment" style="cursor:pointer;" data-anexos=215698-3.>3.</a></u>&nbsp; <u><a class="selectNumberAttachment" style="cursor:pointer;" data-anexos=215698-4>4</a></u></body>',
);

function pagina(n: number, total: number): string {
  // Cada página con números propios; la última sin "siguiente".
  let html = RES.replaceAll("215669", `9${n}001`).replaceAll("215368", `9${n}002`);
  if (n >= total) html = html.replace(/<li class="PagedList-skipToNext">[\s\S]*?<\/li>/, "");
  else html = html.replace(/pagina=2" rel="next"/, `pagina=${n + 1}" rel="next"`);
  return html;
}

function servidor(opts: { paginas: number; bloquear?: boolean }) {
  const sesiones = new Map<string, { buscada: string | null }>();
  const visto: string[] = [];
  const srv = createServer((req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? "/", "http://x");
    visto.push(`${req.method} ${url.pathname}${url.search}`);
    if (opts.bloquear) return res.writeHead(200, { "Content-Type": "text/html" }).end("<title>Error</title> ACP-WAF This page can't be displayed.");
    if (!/Chrome\//.test(req.headers["user-agent"] ?? "")) return res.writeHead(403).end("signature");
    const cookie = req.headers.cookie ?? "";
    const sid = cookie.match(/ASP\.NET_SessionId=([^;]+)/)?.[1];
    const ses = sid ? sesiones.get(sid) : undefined;
    if (url.pathname === "/sli/LicitacionesBusqueda/Welcome") {
      const nuevo = `s${sesiones.size + 1}`;
      sesiones.set(nuevo, { buscada: null });
      res.writeHead(200, { "Content-Type": "text/html", "Set-Cookie": [`ASP.NET_SessionId=${nuevo}; path=/; HttpOnly`, "__RequestVerificationToken_L3NsaQ2=ck; path=/"] });
      return res.end(RES.replace(/<div class="DivSearchResult">[\s\S]*$/, "</body></html>"));
    }
    if (url.pathname === "/sli/LicitacionesBusqueda/LicitacionesBusquedaParametros" && req.method === "POST") {
      let cuerpo = "";
      req.on("data", (c) => (cuerpo += c));
      req.on("end", () => {
        const f = new URLSearchParams(cuerpo);
        if (!ses || f.get("__RequestVerificationToken") !== "tok-busqueda-123" || !/__RequestVerificationToken_L3NsaQ2=ck/.test(cookie)) {
          return res.writeHead(500).end("token");
        }
        ses.buscada = `${f.get("status")}|${f.get("categorias")}`;
        res.writeHead(302, { Location: "/sli/LicitacionesBusqueda/BusquedaLicitacionesResultados" }).end();
      });
      return;
    }
    if (url.pathname === "/sli/LicitacionesBusqueda/BusquedaLicitacionesResultados") {
      if (!ses?.buscada) return res.writeHead(200).end("<h1>Bienvenido al Sistema de Licitaciones por Internet (SLI)</h1>");
      const n = Number(url.searchParams.get("pagina") ?? "1");
      if (ses.buscada.endsWith("|Refrigeration")) return res.writeHead(200).end(pagina(9, 1).replaceAll("99001", "91002"));
      return res.writeHead(200, { "Content-Type": "text/html" }).end(pagina(n, opts.paginas));
    }
    if (url.pathname === "/sli/LicitacionesBusqueda/RedirectLicitaciones") {
      if (!ses) return res.writeHead(302, { Location: "/sli/Error/NotFound" }).end();
      return res.writeHead(302, { Location: "/sli/Licitaciones/LicitacionHeader" }).end();
    }
    if (url.pathname === "/sli/Licitaciones/LicitacionHeader") {
      if (ses) ses.buscada = ses.buscada ?? "detalle";
      if (ses) (ses as { detalle?: boolean }).detalle = true;
      return res.writeHead(200).end(ses ? DET_CON_ANEXOS : "sin sesion");
    }
    if (url.pathname === "/sli/Comunes/ObtenerACR" && req.method === "POST") {
      let cuerpo = "";
      req.on("data", (c) => (cuerpo += c));
      req.on("end", () => {
        const f = new URLSearchParams(cuerpo);
        const ok =
          !!(ses as { detalle?: boolean } | undefined)?.detalle &&
          req.headers["x-requested-with"] === "XMLHttpRequest" &&
          f.get("__RequestVerificationToken") === "tok-ajax-789" &&
          f.get("p_rfq") === "215698" &&
          f.get("po_header") === "1494422";
        res.writeHead(200, { "Content-Type": "application/json" }).end(
          ok ? JSON.stringify([{ nombre: "NGU HOLDING S DE RL", numero: "89", secuencia: "1065589", link_active: true }, { nombre: "DICEC, INC.", numero: "12", secuencia: "1065600", link_active: true }]) : "False",
        );
      });
      return;
    }
    if (url.pathname === "/sli/Licitaciones/GetPliegoAttachment") {
      const k = url.searchParams.get("rfqNumberAttachment");
      if (!(ses as { detalle?: boolean } | undefined)?.detalle) return res.writeHead(200, { "Content-Type": "image/jpeg" }).end(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
      if (k === "215698-1") return res.writeHead(200, { "Content-Type": "application/pdf", "Content-Disposition": "inline; filename=215698-1.pdf" }).end("%PDF-1.7 anexo 1");
      if (k === "215698-2") return res.writeHead(200, { "Content-Type": "application/octet-stream", "Content-Disposition": `inline; filename=${k}.xlsx` }).end("PK excel");
      // Como el real: la clave lleva el punto ("215649-2."); sin él, o si no existe, una imagen notFound.jpg.
      if (k === "215698-3.") return res.writeHead(200, { "Content-Type": "application/pdf", "Content-Disposition": "inline; filename=215698-3..pdf" }).end("%PDF-1.7 anexo 3");
      return res.writeHead(200, { "Content-Type": "image/jpeg", "Content-Disposition": "inline; filename=notFound.jpg" }).end(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    }
    if (url.pathname.startsWith("/sli/Comunes/")) {
      // Como el real: la impresión sale suelta; el resto solo dentro de la
      // sesión que abrió el detalle. Si no, una imagen de "File not found".
      const suelto = url.pathname === "/sli/Comunes/GetReporte_ImpresionRFQ";
      const conSesion = !!(ses as { detalle?: boolean } | undefined)?.detalle;
      if (url.pathname.endsWith("ImpresionIntruccionesGenerales")) return res.writeHead(200, { "Content-Type": "image/jpeg" }).end(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
      if (suelto || conSesion) return res.writeHead(200, { "Content-Type": "application/pdf" }).end(`%PDF-1.4 ${url.pathname}${url.search}`);
      return res.writeHead(200, { "Content-Type": "image/jpeg" }).end(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    }
    res.writeHead(404).end("no");
  });
  return { srv, visto };
}

async function conServidor<T>(opts: { paginas: number; bloquear?: boolean }, fn: (visto: string[]) => Promise<T>): Promise<T> {
  const { srv, visto } = servidor(opts);
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
  process.env.ACP_SLI_BASE = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  try {
    // El módulo lee ACP_SLI_BASE al cargarse: se importa con la variable puesta.
    return await fn(visto);
  } finally {
    srv.close();
  }
}

test("listarAbiertas: sesión, token, búsqueda por POST, todas las páginas y la categoría del rubro", async () => {
  await conServidor({ paginas: 3 }, async (visto) => {
    const { listarAbiertas, detalleAcp } = await import("../src/lib/acp/sli");
    const r = await listarAbiertas({ deadlineTs: Date.now() + 30_000, categorias: ["Refrigeration"] });
    assert.equal(r.completo, true);
    assert.deepEqual(r.items.map((i) => i.numero), ["91001", "91002", "92001", "92002", "93001", "93002"]);
    assert.deepEqual([...r.porCategoria], [["91002", "Refrigeration"], ["99002", "Refrigeration"]]);
    assert.ok(visto.includes("POST /sli/LicitacionesBusqueda/LicitacionesBusquedaParametros"));
    assert.ok(visto.includes("GET /sli/LicitacionesBusqueda/BusquedaLicitacionesResultados?pagina=3"));

    const d = await detalleAcp(r.sesion, r.items[0].detalle);
    assert.equal(d.numero, "215698");
    assert.equal(d.lineas.length, 2);
  });
});

test("listarAbiertas: el bloqueo del firewall se reporta claro", async () => {
  await conServidor({ paginas: 1, bloquear: true }, async () => {
    const { listarAbiertas, AcpBloqueado } = await import("../src/lib/acp/sli");
    await assert.rejects(listarAbiertas({ deadlineTs: Date.now() + 10_000 }), AcpBloqueado);
  });
});

test("bajarDocumentosAcp: abre el detalle en la sesión y baja pliegos, anexos e información adicional", async () => {
  await conServidor({ paginas: 1 }, async (visto) => {
    const { bajarDocumentosAcp } = await import("../src/lib/acp/sli");
    const guardados = new Map<string, string>();
    const r = await bajarDocumentosAcp(
      "/sli/LicitacionesBusqueda/RedirectLicitaciones?HeaderId=1494422&NumeroLicitacion=215698",
      "215698",
      "1494422",
      async (nombre, bytes) => {
        guardados.set(nombre, new TextDecoder().decode(bytes));
      },
    );
    assert.deepEqual(r.subidos, [
      "Licitacion 215698 - Impresion.pdf",
      "Pliego de cargos - Partes 1 y 2.pdf",
      "Pliego de cargos - Partes 3 y 4.pdf",
      "Texto completo de clausulas.pdf",
      "Anexo 1.pdf",
      "Anexo 2.xlsx",
      "Anexo 3.pdf",
      "Informacion adicional por linea/Linea 01 - Soporte de TV interactiva.pdf",
    ]);
    assert.deepEqual([...guardados.keys()], r.subidos, "cada archivo se guarda apenas llega");
    assert.deepEqual(r.omitidos, ["Instrucciones generales.pdf", "Anexo 4"], "la imagen notFound.jpg no se guarda como anexo");
    assert.match(guardados.get("Pliego de cargos - Partes 1 y 2.pdf") ?? "", /ImpresionPliegoCargo_1_2\?po_header=1494422&p_rfq=215698/);
    assert.equal(guardados.get("Anexo 2.xlsx"), "PK excel", "un anexo que no es PDF también se baja, con su extensión");
    const iDetalle = visto.indexOf("GET /sli/Licitaciones/LicitacionHeader");
    const iPliego = visto.findIndex((v) => v.includes("ImpresionPliegoCargo_1_2"));
    assert.ok(iDetalle >= 0 && iDetalle < iPliego, "el detalle se abre antes de pedir los pliegos");
  });
});

test("bajarDocumentosAcp: lo que no alcanza el tiempo queda como omitido", async () => {
  await conServidor({ paginas: 1 }, async () => {
    const { bajarDocumentosAcp } = await import("../src/lib/acp/sli");
    const r = await bajarDocumentosAcp(
      "/sli/LicitacionesBusqueda/RedirectLicitaciones?HeaderId=1494422&NumeroLicitacion=215698",
      "215698",
      "1494422",
      async () => {},
      { deadlineTs: Date.now() - 1 },
    );
    assert.deepEqual(r.subidos, []);
    assert.ok(r.omitidos.length === 10 && r.omitidos.every((o) => o.endsWith("(no alcanzó el tiempo)")));
  });
});

test("propuestasAcp: con el token del detalle pide la lista y baja el acta", async () => {
  await conServidor({ paginas: 1 }, async () => {
    const { propuestasAcp } = await import("../src/lib/acp/sli");
    const r = await propuestasAcp("/sli/LicitacionesBusqueda/RedirectLicitaciones?HeaderId=1494422&NumeroLicitacion=215698", "215698", "1494422");
    assert.equal(r.estatus, "ANUNCIO");
    assert.deepEqual(r.lista, [
      { nombre: "NGU HOLDING S DE RL", propuesta: "1065589" },
      { nombre: "DICEC, INC.", propuesta: "1065600" },
    ]);
    assert.ok(r.acta && new TextDecoder().decode(r.acta).includes("ImpresionActaResumen?p_rfq=215698&po_header=1494422"));
  });
});
