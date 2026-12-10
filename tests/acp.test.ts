import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { esBloqueoWaf, fechaAcp, parseDetalle, parseResultados, tokenDe, valorDe } from "../src/lib/acp/sli-core";

// Páginas del SLI tal como las sirve el Canal (recortadas). En la de resultados
// la primera tarjeta trae `href` y la segunda `orig_href`, como queda después
// de que corre el JS del sitio: se tienen que leer las dos.
const RES = readFileSync(join(process.cwd(), "tests/fixtures/acp-resultados.html"), "utf8");
const DET = readFileSync(join(process.cwd(), "tests/fixtures/acp-detalle.html"), "utf8");

test("fechaAcp: hora de Panamá a ISO, con AM/PM", () => {
  assert.equal(fechaAcp("10-dic-2026&nbsp;09:00 AM"), "2026-12-10T14:00:00.000Z");
  assert.equal(fechaAcp("27-oct-2026 01:38 PM"), "2026-10-27T18:38:00.000Z");
  assert.equal(fechaAcp("01-ene-2027 12:05 AM"), "2027-01-01T05:05:00.000Z");
  assert.equal(fechaAcp("15-set-2026"), "2026-09-15T05:00:00.000Z");
  assert.equal(fechaAcp("mañana"), null);
  assert.equal(fechaAcp(null), null);
});

test("tokenDe: el token del formulario que se pide", () => {
  assert.equal(tokenDe(RES, "frmBusqueda3"), "tok-busqueda-123");
  assert.equal(tokenDe(RES, "frmSearchResult"), "tok-search-456");
  assert.equal(tokenDe("<html></html>"), null);
});

test("parseResultados: cada licitación con sus campos y la página siguiente", () => {
  const r = parseResultados(RES);
  assert.equal(r.estatus, "ABIERTAS");
  assert.equal(r.siguiente, 2);
  assert.equal(r.items.length, 2);
  const [a, b] = r.items;
  assert.deepEqual(a, {
    numero: "215669",
    titulo: "ADQUISICIÓN DE MOTORES WEG PARA REMOLCADORES",
    tipo: "Licitación Pública",
    agente: "RAMBOA MORENO, ANTONIO",
    publicada: "2026-12-01T13:51:00.000Z",
    revisada: "2026-12-09T12:43:00.000Z",
    cierre: "2026-12-10T14:00:00.000Z",
    unidad: "INVENTARIO AREA 3",
    enmienda: "1",
    detalle: "/sli/LicitacionesBusqueda/RedirectLicitaciones?HeaderId=1494340&estatusCodigo=AN&tipoLicitacion=LP&tieneACR=False&NumeroLicitacion=215669",
    headerId: "1494340",
  });
  assert.equal(b.numero, "215368");
  assert.equal(b.titulo, "MANTENIMIENTO DE AIRES ACONDICIONADOS & CHILLERS EN EDIFICIO 721");
  assert.equal(b.tipo, "Licitación Negociada Precio Mas Bajo");
  assert.equal(b.cierre, "2026-12-10T17:30:00.000Z");
  assert.equal(b.revisada, null, "un campo que la tarjeta no trae queda null");
  assert.equal(b.enmienda, null);
  assert.match(b.detalle, /tipoLicitacion=NEG%20\(PMB\)/);
});

test("parseResultados: la última página no tiene siguiente; la bienvenida no es resultados", () => {
  const ultima = RES.replace(/<li class="PagedList-skipToNext">[\s\S]*?<\/li>/, "");
  assert.equal(parseResultados(ultima).siguiente, null);
  const bienvenida = parseResultados("<html><body><h1>Bienvenido al Sistema de Licitaciones por Internet (SLI)</h1></body></html>");
  assert.equal(bienvenida.estatus, null);
  assert.deepEqual(bienvenida.items, []);
});

test("parseDetalle: datos, contacto, entrega y líneas con su categoría", () => {
  const d = parseDetalle(DET);
  assert.equal(d.numero, "215698");
  assert.equal(d.tipo, "Licitación Pública Precio Mas Bajo");
  assert.equal(d.descripcion, "TV INTERACTIVA Y SOPORTE DE TV - INI");
  assert.equal(d.estatus, "ANUNCIO");
  assert.equal(d.cierre, "2026-12-10T15:00:00.000Z");
  assert.equal(d.agente, "OLMEDO, JESSICA YANITZEL DE");
  assert.equal(d.correo, "jydiaz@pancanal.com");
  assert.equal(d.telefono, "276-1754");
  assert.equal(d.unidad, "INI-INGENIERÍA", "la etiqueta viene envuelta en un enlace");
  assert.equal(d.lugarEntrega, "CANAL DE PANAMA DIVISION DE INGENIERIA EDIFICIO NO. 721, COROZAL OESTE COROZAL OESTE");
  assert.equal(d.terminosPago, "NETO 30 DÍAS");
  assert.deepEqual(d.lineas, [
    { linea: 1, descripcion: "Soporte de TV interactiva", unidad: "EACH", cantidad: 4, categoria: "Electrical & Electronics", poLinea: "4087118" },
    { linea: 2, descripcion: "Unidad condensadora 5 TR R-410A", unidad: "EACH", cantidad: 2, categoria: "Refrigeration", poLinea: null },
  ]);
});

test("valorDe y esBloqueoWaf", () => {
  assert.equal(valorDe(DET, "No existe"), null);
  assert.equal(esBloqueoWaf("<title>Error</title> ACP-WAF This page can't be displayed."), true);
  assert.equal(esBloqueoWaf(RES), false);
});

import { detalleParaLicitaciones, numeroLicitaciones } from "../src/lib/acp/sli-core";

test("detalleParaLicitaciones: el detalle del Canal en la forma del pliego de PanamaCompra", () => {
  const g = detalleParaLicitaciones(parseDetalle(DET), "2026-12-10T13:00:00.000Z");
  assert.equal(g.objeto, "TV INTERACTIVA Y SOPORTE DE TV - INI");
  assert.equal(g.modalidadAdjudicacion, "Licitación Pública Precio Mas Bajo");
  assert.deepEqual(g.contacto, { nombre: "OLMEDO, JESSICA YANITZEL DE", cargo: "Agente de compras", telefono: "276-1754", correo: "jydiaz@pancanal.com" });
  assert.equal(g.entidad.unidadCompra, "INI-INGENIERÍA");
  assert.equal(g.items.length, 2);
  assert.match(g.descripcion ?? "", /2\. Unidad condensadora 5 TR R-410A \(Refrigeration\)/);
  assert.equal(numeroLicitaciones("215698"), "ACP-215698");
});

import { documentosAcp, esPdf } from "../src/lib/acp/sli-core";

test("documentosAcp: los enlaces de los botones del detalle, con la información adicional de cada línea", () => {
  const d = parseDetalle(DET);
  assert.equal(d.lineas[0].poLinea, "4087118");
  assert.equal(d.lineas[1].poLinea, null);
  const docs = documentosAcp("215698", "1494422", d.lineas);
  assert.deepEqual(
    docs.map((x) => x.ruta),
    [
      "/sli/Comunes/GetReporte_ImpresionRFQ?po_header=1494422",
      "/sli/Comunes/ImpresionPliegoCargo_1_2?po_header=1494422&p_rfq=215698",
      "/sli/Comunes/ImpresionPliegoCargo_3_4?p_rfq=215698",
      "/sli/Comunes/GetPliegoUnico",
      "/sli/Comunes/ImpresionIntruccionesGenerales?po_header=1494422&p_rfq=215698",
      "/sli/Comunes/ImpresionInformacionAdicional?po_lineid=4087118",
    ],
  );
  assert.ok(docs.every((x) => x.nombre.endsWith(".pdf")));
  assert.equal(docs[5].nombre, "Informacion adicional por linea/Linea 01 - Soporte de TV interactiva.pdf");
  assert.deepEqual(d.anexos, [], "sin anexos el panel solo trae el título oculto");
});

const DET_ANEXOS = readFileSync(join(process.cwd(), "tests/fixtures/acp-detalle-anexos.html"), "utf8");

test("parseDetalle + documentosAcp: anexos y atributos sin comillas (ACP-215013, real)", () => {
  const d = parseDetalle(DET_ANEXOS);
  assert.deepEqual(d.anexos, ["215013-1", "215013-2", "215013-3", "215013-4"]);
  assert.deepEqual(
    d.lineas.map((l) => [l.linea, l.poLinea, l.descripcion]),
    [
      [1, "4004413", "Unidad Manejadora de Agua Fría UM-704 3N, según especificaciones técnicas del Anexo 1."],
      [2, "4004414", "Unidad Manejadora de Agua Fría UM-704 10N, según especificaciones técnicas del Anexo 1."],
    ],
  );
  const docs = documentosAcp("215013", "1409981", d.lineas, d.anexos);
  assert.deepEqual(
    docs.slice(5).map((x) => [x.nombre, x.ruta, !!x.anexo]),
    [
      ["Anexo 1", "/sli/Licitaciones/GetPliegoAttachment?rfqNumberAttachment=215013-1", true],
      ["Anexo 2", "/sli/Licitaciones/GetPliegoAttachment?rfqNumberAttachment=215013-2", true],
      ["Anexo 3", "/sli/Licitaciones/GetPliegoAttachment?rfqNumberAttachment=215013-3", true],
      ["Anexo 4", "/sli/Licitaciones/GetPliegoAttachment?rfqNumberAttachment=215013-4", true],
      ["Informacion adicional por linea/Linea 01 - Unidad Manejadora de Agua Fría UM-704 3N.pdf", "/sli/Comunes/ImpresionInformacionAdicional?po_lineid=4004413", false],
      ["Informacion adicional por linea/Linea 02 - Unidad Manejadora de Agua Fría UM-704 10N.pdf", "/sli/Comunes/ImpresionInformacionAdicional?po_lineid=4004414", false],
    ],
  );
});

test("parseDetalle: la clave del anexo va tal cual, con el punto que a veces trae (ACP-215649)", () => {
  const html =
    '<p class="">Anexos</p> <u><a class="selectNumberAttachment" style="cursor:pointer;" data-anexos=215649-1>1</a></u>' +
    '&nbsp; <u><a class="selectNumberAttachment" style="cursor:pointer;" data-anexos=215649-2.>2.</a></u>';
  const d = parseDetalle(html);
  assert.deepEqual(d.anexos, ["215649-1", "215649-2."]);
  const docs = documentosAcp("215649", "1492288", [], d.anexos).filter((x) => x.anexo);
  assert.deepEqual(
    docs.map((x) => [x.nombre, x.ruta]),
    [
      ["Anexo 1", "/sli/Licitaciones/GetPliegoAttachment?rfqNumberAttachment=215649-1"],
      ["Anexo 2", "/sli/Licitaciones/GetPliegoAttachment?rfqNumberAttachment=215649-2."],
    ],
  );
  assert.equal(extensionAcp("inline; filename=215649-2..pdf", "application/pdf"), ".pdf");
});

import { extensionAcp } from "../src/lib/acp/sli-core";

test("extensionAcp: del nombre que manda el Canal, o del tipo", () => {
  assert.equal(extensionAcp("inline; filename=215013-2.pdf", "application/pdf"), ".pdf");
  assert.equal(extensionAcp('attachment; filename="215013-3.XLSX"', "application/octet-stream"), ".xlsx");
  assert.equal(extensionAcp(null, "application/zip"), ".zip");
  assert.equal(extensionAcp(null, null), ".pdf");
});

test("esPdf: el SLI responde una imagen cuando el documento no existe", () => {
  assert.equal(esPdf(new TextEncoder().encode("%PDF-1.7 ...")), true);
  assert.equal(esPdf(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d])), false);
  assert.equal(esPdf(new Uint8Array()), false);
});

import { cruzarActa, parseObtenerACR } from "../src/lib/acp/sli-core";

test("parseObtenerACR: la lista de propuestas tal como la devuelve el SLI", () => {
  const r = parseObtenerACR(
    '[{"nombre":"NGU HOLDING S DE RL","numero":"8974514832","secuencia":"1065589","link_active":true},{"nombre":"G \\u0026 G BUSINESS  CONSULTING","numero":"1","secuencia":"1065660","link_active":true},{"nombre":"","secuencia":"1"}]',
  );
  assert.deepEqual(r, [
    { nombre: "NGU HOLDING S DE RL", propuesta: "1065589" },
    { nombre: "G & G BUSINESS CONSULTING", propuesta: "1065660" },
  ]);
  assert.deepEqual(parseObtenerACR("False"), []);
  assert.deepEqual(parseObtenerACR(""), []);
});

test("cruzarActa: montos y estatus del acta por número de propuesta; el nombre, de la lista", () => {
  const lista = [
    { nombre: "NGU HOLDING S DE RL", propuesta: "1065589" },
    { nombre: "FRAYESO S.A.", propuesta: "1065699" },
    { nombre: "DICEC, INC.", propuesta: "1065800" },
  ];
  const r = cruzarActa(lista, [
    { propuesta: "1065699", razonSocial: "FRAYESO", monto: 7000, estatus: "ADJUDICADA" },
    { propuesta: "1065589", razonSocial: "NGU HOLDING", monto: 8320, estatus: null },
  ]);
  assert.deepEqual(r, [
    { nombre: "NGU HOLDING S DE RL", monto: 8320, extra: null },
    { nombre: "FRAYESO S.A.", monto: 7000, extra: "Adjudicado" },
    { nombre: "DICEC, INC.", monto: null, extra: null },
  ]);
});

import { cambiosAcp, resumirHistorial } from "../src/lib/acp/sli-core";

test("cambiosAcp: enmienda nueva y cierre movido; la primera lectura no avisa", () => {
  assert.deepEqual(cambiosAcp(null, { enmienda: "2", cierre: "2026-12-17T16:30:00.000Z" }), []);
  const c = cambiosAcp({ enmienda: "1", cierre: "2026-12-17T16:30:00.000Z" }, { enmienda: "2", cierre: "2026-12-22T16:30:00.000Z" });
  assert.deepEqual(c.map((x) => [x.campo, x.antes, x.despues]), [
    ["enmienda", "1", "2"],
    ["fechaCierre", "2026-12-17T16:30:00.000Z", "2026-12-22T16:30:00.000Z"],
  ]);
  assert.match(c[0].resumen, /enmienda 2/);
  assert.match(c[1].resumen, /22 dic/);
  assert.deepEqual(cambiosAcp({ enmienda: null, cierre: null }, { enmienda: "1", cierre: null }).map((x) => x.campo), ["enmienda"], "la primera enmienda también avisa");
  assert.deepEqual(cambiosAcp({ enmienda: "3", cierre: "x" }, { enmienda: "3", cierre: "x" }), []);
});

test("resumirHistorial: últimas licitaciones, la más baja y los competidores frecuentes", () => {
  const h = resumirHistorial([
    {
      numero: "ACP-1",
      titulo: "A/A EDIFICIO 1",
      cierre: "2026-11-01T15:00:00.000Z",
      proponentes: [
        { nombre: "FRAYESO S.A.", monto: 7000, extra: null },
        { nombre: "DICEC, INC.", monto: 8000, extra: null },
        { nombre: "CLIMA TOTAL", monto: null, extra: null },
      ],
    },
    {
      numero: "ACP-2",
      titulo: "CHILLER",
      cierre: "2026-12-01T15:00:00.000Z",
      proponentes: [
        { nombre: "Frayeso, S.A.", monto: 50000, extra: "Adjudicado" },
        { nombre: "OTRA", monto: 45000, extra: null },
      ],
    },
    { numero: "ACP-3", titulo: "SIN PROPUESTAS", cierre: "2026-12-05T15:00:00.000Z", proponentes: [] },
  ]);
  assert.deepEqual(h.licitaciones.map((l) => l.numero), ["ACP-2", "ACP-1"], "la más reciente primero; sin propuestas no cuenta");
  assert.deepEqual(h.licitaciones[1].menor, { nombre: "FRAYESO S.A.", monto: 7000 });
  assert.equal(h.licitaciones[1].dicec, 8000);
  assert.equal(h.licitaciones[0].adjudicada, "Frayeso, S.A.");
  const f = h.frecuentes.find((x) => /frayeso/i.test(x.nombre))!;
  assert.deepEqual({ veces: f.veces, min: f.montoMin, max: f.montoMax, baja: f.masBaja, adj: f.adjudicadas }, { veces: 2, min: 7000, max: 50000, baja: 1, adj: 1 });
  assert.ok(!h.frecuentes.some((x) => /dicec/i.test(x.nombre)), "Dicec no se lista como competidor");
});

test("resumirHistorial: dos propuestas de la misma empresa en una licitación cuentan una vez", () => {
  const h = resumirHistorial([
    {
      numero: "ACP-215676",
      titulo: "REPUESTOS",
      cierre: "2026-12-10T16:00:00.000Z",
      proponentes: [
        { nombre: "LEBA INDUSTRIAL SUPPLIER INC.", monto: 11800, extra: null },
        { nombre: "LEBA INDUSTRIAL SUPPLIER INC.", monto: 10240, extra: null },
        { nombre: "JT INDUSTRIAL SUPPLY, S.A.", monto: 3459.08, extra: null },
      ],
    },
  ]);
  const leba = h.frecuentes.find((x) => /leba/i.test(x.nombre))!;
  assert.deepEqual({ veces: leba.veces, min: leba.montoMin, max: leba.montoMax }, { veces: 1, min: 10240, max: 11800 });
  assert.equal(h.licitaciones[0].oferentes, 2, "oferentes = empresas distintas");
});

import { esLineaDicec, tocaConsultarPropuestas } from "../src/lib/acp/sli-core";

test("esLineaDicec: A/A y refrigeración sí; lo vecino que marca la IA no", () => {
  const si = [
    "SUMINISTRO DE UNIDADES DE AIRE ACONDICIONADO PARA EL EDIFICIO 704, BALBOA",
    "MANTENIMIENTO DE CHILLERS DE LA PLANTA",
    "REPARACIÓN DE SISTEMA DE REFRIGERACIÓN",
    "LIMPIEZA DE DUCTOS DEL EDIFICIO 101",
    "UNIDADES MANEJADORAS DE AIRE",
    "REEMPLAZO DE A/A TIPO SPLIT",
  ];
  const no = [
    "ACCESORIOS DE FIJACIÓN PARA MANTAS DE AISLAMIENTO TÉRMICO",
    "MATERIALES PARA AISLAMIENTO TÉRMICO",
    "COMPRA DE SUMINISTRO DE EQUIPO DE ALINEADOR LASER DE EJES PARA USO DE LA PLANTA DE AGUA FRIA Y OTROS EDIFICIOS.",
    "TV INTERACTIVA Y SOPORTE DE TV - INI",
    "PRODUCTOS DE LIMPIEZA",
  ];
  for (const t of si) assert.equal(esLineaDicec({ titulo: t }), true, t);
  for (const t of no) assert.equal(esLineaDicec({ titulo: t }), false, t);
  assert.equal(esLineaDicec({ titulo: "ADQUISICIÓN DE REPUESTOS", categoriaDicec: "Refrigeration" }), true, "categoría del Canal");
  assert.equal(esLineaDicec({ titulo: "MATERIALES PARA AISLAMIENTO TÉRMICO", enMisLicitaciones: true }), true, "si Dicec participa, cuenta");
});

test("tocaConsultarPropuestas: sin propuestas sí; en Mis licitaciones sin adjudicar, cada 3 días", () => {
  const ahora = Date.parse("2026-12-20T12:00:00Z");
  const hace = (dias: number) => new Date(ahora - dias * 86400000).toISOString();
  assert.equal(tocaConsultarPropuestas({ converted_tender_id: null, competidores: null }, ahora), true);
  assert.equal(tocaConsultarPropuestas({ converted_tender_id: null, competidores: { at: hace(1), proponentes: [] } }, ahora), true);
  assert.equal(tocaConsultarPropuestas({ converted_tender_id: null, competidores: { at: hace(10), proponentes: [{ extra: null }] } }, ahora), false, "ajena con propuestas: basta una vez");
  assert.equal(tocaConsultarPropuestas({ converted_tender_id: "t", competidores: { at: hace(1), proponentes: [{ extra: null }] } }, ahora), false);
  assert.equal(tocaConsultarPropuestas({ converted_tender_id: "t", competidores: { at: hace(4), proponentes: [{ extra: null }] } }, ahora), true);
  assert.equal(tocaConsultarPropuestas({ converted_tender_id: "t", competidores: { at: hace(9), proponentes: [{ extra: "Adjudicado" }] } }, ahora), false, "adjudicada: no se mira más");
});

import { ordenParaLeer } from "../src/lib/panamacompra/orden-docs";

test("ordenParaLeer: PDFs del pliego primero, después anexos y planos, al final imágenes", () => {
  const n = (name: string) => ({ name });
  const orden = ordenParaLeer([
    n("Anexo 2.pdf"),
    n("foto.jpg"),
    n("Licitacion 215013 - Impresion.pdf"),
    n("Anexo 1.pdf"),
    n("Pliego de cargos - Partes 1 y 2.pdf"),
    n("Texto completo de clausulas.pdf"),
    n("Instrucciones generales.pdf"),
  ]).map((f) => f.name);
  assert.deepEqual(orden, [
    "Licitacion 215013 - Impresion.pdf",
    "Pliego de cargos - Partes 1 y 2.pdf",
    "Texto completo de clausulas.pdf",
    "Instrucciones generales.pdf",
    "Anexo 2.pdf",
    "Anexo 1.pdf",
    "foto.jpg",
  ]);
});
