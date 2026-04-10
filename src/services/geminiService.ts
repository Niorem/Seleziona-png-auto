import { GoogleGenAI } from "@google/genai";
import { CarRequest } from "../types";

// ─── Brand database (multi-word first, then single) ───────────────────────────
const CAR_BRANDS = [
  'ALFA ROMEO', 'LAND ROVER', 'ASTON MARTIN', 'MERCEDES BENZ', 'ROLLS ROYCE',
  'ABARTH', 'AUDI', 'BMW', 'CITROEN', 'CITROËN', 'CUPRA', 'DACIA', 'DS',
  'FERRARI', 'FIAT', 'FORD', 'HONDA', 'HYUNDAI', 'JAGUAR', 'JEEP', 'KIA',
  'LANCIA', 'LEXUS', 'MASERATI', 'MAZDA', 'MERCEDES', 'MG', 'MINI',
  'MITSUBISHI', 'NISSAN', 'OPEL', 'PEUGEOT', 'PORSCHE', 'RENAULT', 'SEAT',
  'SKODA', 'SMART', 'SUBARU', 'SUZUKI', 'TESLA', 'TOYOTA', 'VOLKSWAGEN',
  'VW', 'VOLVO',
].sort((a, b) => b.length - a.length); // longest first for greedy match

// ─── Smart local parser ───────────────────────────────────────────────────────
function cleanLine(line: string): string {
  return line
    .replace(/^\s*[-•*\d]+[.)]\s*/, '')   // Remove "1. " "- " "• "
    .replace(/\s{2,}/g, ' ')              // Collapse multiple spaces
    .trim();
}

function extractBrandModel(raw: string): { brand: string; model: string } | null {
  const upper = cleanLine(raw).toUpperCase();
  if (upper.length < 2) return null;

  for (const brand of CAR_BRANDS) {
    const idx = upper.indexOf(brand);
    if (idx === -1) continue;

    // Brand must appear at start or after separator chars
    if (idx > 0 && /[A-Z0-9]/.test(upper[idx - 1])) continue;

    const after = upper.slice(idx + brand.length).trimStart();
    // Model: everything up to a version/engine indicator or end of line
    const modelMatch = after.match(/^([A-Z0-9][A-Z0-9\- ]*?)(?=\s+(?:\d+[,.]?\d*\s*[A-Z]|\d+\s*HP|\d+\s*KW|HYBRID|ELECTRIC|PLUG|TURBO|TDI|TSI|GTE|GTI|JTD)|[\s\(\[\/,]|$)/);
    const model = (modelMatch?.[1] ?? after.split(/\s+/).slice(0, 2).join(' ')).trim();
    return { brand, model: model || 'N/D' };
  }

  // Brand not in database — fall back: first 1-2 words = brand, next 1-2 = model
  const words = upper.split(/\s+/);
  return {
    brand: words.slice(0, words.length >= 3 ? 1 : 1).join(' '),
    model: words.slice(1, 3).join(' '),
  };
}

export function parseCarRequestsLocally(text: string): CarRequest[] {
  return text
    .split(/\n/)
    .map(l => l.trim())
    .filter(l => l.length > 2)
    .map((line, index) => {
      const parsed = extractBrandModel(line);
      return {
        id: `local-${index}`,
        originalText: line,
        brand: parsed?.brand ?? line.split(' ')[0],
        model: parsed?.model ?? '',
      };
    });
}

// ─── Gemini (enhancement when API key is available) ───────────────────────────
const apiKey = process.env.GEMINI_API_KEY;
const ai = apiKey ? new GoogleGenAI({ apiKey }) : null;

export async function parseCarRequests(text: string): Promise<CarRequest[]> {
  if (!text.trim()) return [];

  // Use Gemini if API key is set
  if (ai) {
    const prompt = `
Sei un assistente che estrae richieste di auto da testo libero.
Analizza il testo e restituisci un array JSON con un oggetto per ogni auto richiesta.
Ogni oggetto deve avere:
- id: stringa univoca (es. "car-0", "car-1")
- originalText: la riga originale
- brand: marca auto in MAIUSCOLO (es. "FIAT", "ALFA ROMEO", "BMW")
- model: modello auto in MAIUSCOLO (es. "500", "GIULIA", "SERIE 3")
- version: dettagli motorizzazione opzionali
- trim: allestimento opzionale

Testo:
${text}

Rispondi SOLO con il JSON array, senza markdown.
    `.trim();

    try {
      const response = await ai.models.generateContent({
        model: "gemini-2.0-flash",
        contents: prompt,
      });
      const jsonText = response.text?.replace(/```json|```/g, "").trim() ?? "";
      const parsed = JSON.parse(jsonText);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    } catch (error) {
      console.warn("Gemini failed, using local parser:", error);
    }
  }

  // Fallback: smart local parser
  return parseCarRequestsLocally(text);
}
