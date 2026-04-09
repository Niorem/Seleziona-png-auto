import { GoogleGenAI } from "@google/genai";
import { CarRequest } from "../types";

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY || "" });

export async function parseCarRequests(text: string): Promise<CarRequest[]> {
  if (!text.trim()) return [];

  const prompt = `
    Parse the following list of car offers into a JSON array of objects.
    Each object should have:
    - id: a unique string
    - originalText: the original line of text
    - brand: the car brand (e.g., FIAT, ALFA ROMEO)
    - model: the car model (e.g., 500, JUNIOR)
    - version: optional motorization or version details
    - trim: optional trim level or equipment details

    Input text:
    ${text}

    Return ONLY the JSON array.
  `;

  try {
    const response = await ai.models.generateContent({
      model: "gemini-3-flash-preview",
      contents: prompt,
    });
    
    const jsonText = response.text.replace(/```json|```/g, "").trim();
    return JSON.parse(jsonText);
  } catch (error) {
    console.error("Error parsing car requests with Gemini:", error);
    // Fallback: simple line-by-line split if Gemini fails
    return text.split("\n").filter(line => line.trim()).map((line, index) => ({
      id: `fallback-${index}`,
      originalText: line,
      brand: line.split(" ")[0] || "Unknown",
      model: line.split(" ").slice(1).join(" ") || "Unknown",
    }));
  }
}
