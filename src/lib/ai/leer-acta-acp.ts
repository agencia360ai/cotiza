import "server-only";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import { anthropic, pickModel } from "./client";
import { montoLeido } from "@/lib/finanzas/lectura-core";
import type { FilaActa } from "@/lib/acp/sli-core";

// El acta-cuadro resumen del Canal de Panamá (Reporting Services) pone cada
// propuesta en una columna, cuatro por página: leerla con texto plano es
// adivinar columnas. La IA la lee como tabla; el número de propuesta sirve
// para cruzarla con la lista exacta que da el SLI, así un nombre mal leído no
// importa.

const schema = z.object({
  propuestas: z.array(
    z.object({
      numero_propuesta: z.string().describe("El 'Número de Propuesta' de la columna, ej. '1065589'."),
      razon_social: z.string().nullable(),
      monto_total: z.string().nullable().describe("El 'Monto Total' de esa propuesta tal como se ve, ej. '8,320.00'."),
      estatus: z.string().nullable().describe("Lo que diga la fila 'Estatus' para esa propuesta (ej. ADJUDICADA, RECHAZADA), o null si está vacía."),
    }),
  ),
});

const SISTEMA = `Lees el ACTA-CUADRO RESUMEN de una licitación de la Autoridad del Canal de Panamá.
Cada propuesta es una COLUMNA (varias por página, en varias páginas) con: Número de Propuesta, Razón Social, fechas, precios por renglón, Monto Total y, más abajo, Estatus.
Devuelve una entrada por propuesta, sin repetir ni saltar ninguna. Copia el Monto Total tal como aparece. No inventes: lo que no esté, null.`;

export async function leerActaResumen(pdf: Uint8Array): Promise<FilaActa[]> {
  const r = await anthropic.messages.parse(
    {
      model: pickModel("default"),
      max_tokens: 3000,
      system: [{ type: "text", text: SISTEMA, cache_control: { type: "ephemeral" } }],
      messages: [
        {
          role: "user",
          content: [
            { type: "document", source: { type: "base64", media_type: "application/pdf", data: Buffer.from(pdf).toString("base64") }, title: "Acta-cuadro resumen" },
            { type: "text", text: "Extrae cada propuesta del acta." },
          ],
        },
      ],
      output_config: { format: zodOutputFormat(schema) },
    },
    { timeout: 120_000 },
  );
  if (!r.parsed_output) throw new Error("La IA no pudo leer el acta-cuadro resumen");
  return r.parsed_output.propuestas.map((p) => ({
    propuesta: p.numero_propuesta.trim(),
    razonSocial: p.razon_social?.trim() || null,
    monto: montoLeido(p.monto_total),
    estatus: p.estatus?.trim() || null,
  }));
}
