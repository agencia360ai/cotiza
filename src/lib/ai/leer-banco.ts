import "server-only";
import type Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import { anthropic, pickModel } from "./client";
import {
  normalizarLecturaConciliacion,
  normalizarLecturaSaldo,
  type LecturaConciliacion,
  type LecturaSaldo,
} from "@/lib/finanzas/lectura-core";

// Los montos vienen como texto: así la IA copia lo que ve ("-69,262.84",
// "(1,200.00)") y la limpieza —signo, separadores— la hace código probado,
// no el modelo.
const monto = z.string().nullable();

const saldoSchema = z.object({
  cuentas: z
    .array(
      z.object({
        banco: z.string().nullable().describe("Nombre del banco, ej. 'Banco General', 'Banistmo', 'Banco Aliado'."),
        numero: z.string().nullable().describe("Número de cuenta tal como aparece (completo o los últimos dígitos)."),
        nombre: z.string().nullable().describe("Tipo o alias de la cuenta: 'Cuenta corriente', 'Plazo fijo', etc."),
        fecha: z.string().nullable().describe("Fecha a la que corresponde el saldo, YYYY-MM-DD. La de la consulta o del corte."),
        saldo: monto.describe("Saldo actual/contable de la cuenta. Con signo menos si está sobregirada."),
        disponible: monto.describe("Saldo disponible que muestra el banco (en cuentas con sobregiro incluye la línea)."),
        limite: monto.describe("Límite o línea de sobregiro autorizado, si aparece."),
      }),
    )
    .describe("Una entrada por cada cuenta que aparezca con saldo."),
  notas: z.string().nullable().describe("Algo que la persona deba revisar: fecha dudosa, monto cortado, varias monedas."),
});

const conciliacionSchema = z.object({
  cuenta: z.string().nullable().describe("Cuenta conciliada, como aparece en el reporte."),
  fecha_corte: z.string().nullable().describe("Fecha de cierre del estado de cuenta conciliado, YYYY-MM-DD."),
  saldo_estado: monto.describe("Saldo final del estado de cuenta (Statement ending balance / Saldo final del extracto)."),
  saldo_conciliado: monto.describe("Saldo conciliado en libros a la fecha de corte (Cleared balance / Saldo compensado), si aparece."),
  pendientes: monto.describe("Total neto de partidas sin conciliar (Uncleared transactions), si aparece."),
  notas: z.string().nullable(),
});

const SISTEMA_SALDO = `Lees capturas o PDFs de banca en línea y estados de cuenta de bancos de Panamá (moneda B/. = USD).
Extrae el saldo de cada cuenta que aparezca. Reglas:
- Copia los montos tal como se ven, con su signo o paréntesis. Un saldo sobregirado va negativo.
- "Saldo disponible" y "saldo actual/contable" son distintos: no los confundas. Si solo hay uno, ponlo en saldo.
- Fecha: la de la consulta o el corte que muestre el documento; si no aparece, null.
- No inventes nada: lo que no está, null.`;

const SISTEMA_CONCILIACION = `Lees reportes de conciliación bancaria de QuickBooks Online (en español o inglés).
Extrae la cuenta, la fecha de cierre del estado de cuenta, el saldo final del estado de cuenta, el saldo conciliado y el total de partidas sin conciliar.
Copia los montos tal como se ven. Lo que no esté, null. No inventes.`;

type Archivo = { nombre: string; datos: Buffer; mime: string };

function contenido(a: Archivo, pedido: string): Anthropic.MessageParam["content"] {
  const parte: Anthropic.ContentBlockParam =
    a.mime === "application/pdf"
      ? { type: "document", source: { type: "base64", media_type: "application/pdf", data: a.datos.toString("base64") }, title: a.nombre }
      : {
          type: "image",
          source: {
            type: "base64",
            media_type: (["image/png", "image/jpeg", "image/webp"].includes(a.mime) ? a.mime : "image/png") as "image/png" | "image/jpeg" | "image/webp",
            data: a.datos.toString("base64"),
          },
        };
  return [parte, { type: "text", text: `Archivo: ${a.nombre}\n${pedido}` }];
}

// Sonnet y no Haiku: un dígito mal leído en un saldo de banco cuesta más que
// la diferencia de precio, y esto se corre unas pocas veces por semana.
export async function leerSaldoBanco(a: Archivo): Promise<{ cuentas: LecturaSaldo[]; notas: string | null }> {
  const r = await anthropic.messages.parse({
    model: pickModel("default"),
    max_tokens: 1500,
    system: [{ type: "text", text: SISTEMA_SALDO, cache_control: { type: "ephemeral" } }],
    messages: [{ role: "user", content: contenido(a, "Extrae el saldo de cada cuenta.") }],
    output_config: { format: zodOutputFormat(saldoSchema) },
  });
  if (!r.parsed_output) throw new Error("La IA no pudo leer el archivo del banco");
  return { cuentas: r.parsed_output.cuentas.map(normalizarLecturaSaldo), notas: r.parsed_output.notas };
}

export async function leerConciliacion(a: Archivo): Promise<{ lectura: LecturaConciliacion; notas: string | null }> {
  const r = await anthropic.messages.parse({
    model: pickModel("default"),
    max_tokens: 800,
    system: [{ type: "text", text: SISTEMA_CONCILIACION, cache_control: { type: "ephemeral" } }],
    messages: [{ role: "user", content: contenido(a, "Extrae los datos de esta conciliación.") }],
    output_config: { format: zodOutputFormat(conciliacionSchema) },
  });
  if (!r.parsed_output) throw new Error("La IA no pudo leer el reporte de conciliación");
  return { lectura: normalizarLecturaConciliacion(r.parsed_output), notas: r.parsed_output.notas };
}
