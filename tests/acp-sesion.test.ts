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
    if (url.pathname === "/sli/Licitaciones/LicitacionHeader") return res.writeHead(200).end(ses ? DET : "sin sesion");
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
