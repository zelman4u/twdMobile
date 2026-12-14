/**
 * Tagoloan Water District (WDT) - OCR Vision Service
 * Analyzes mechanical water meter rolling odometer dials using Gemini multimodal AI.
 */

import { GoogleGenAI, Type, ThinkingLevel } from '@google/genai';

export class OcrService {
  public static async analyzeMeterPhoto(base64Image: string, _meterSerial?: string) {
    if (!process.env.GEMINI_API_KEY) {
      throw new Error('GEMINI_API_KEY is not configured');
    }

    const ai = new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
    const cleanBase64 = base64Image.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '');

    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: {
        parts: [
          {
            inlineData: {
              data: cleanBase64,
              mimeType: 'image/jpeg',
            },
          },
          {
            text: `You are a strict, zero-assumption utility meter OCR specialist inspecting a water meter from Tagoloan Water District.
Read the 5 whole-number mechanical rolling odometer wheels (00000 to 99999, ignoring red decimal wheels) and any genuinely legible stamped tag/serial number on the casing.
NEVER guess or fabricate unreadable or blurry digits. If any of the 5 odometer wheels cannot be distinguished reliably, set readingValue to null, odometerFormatted to "", digits to [], and confidence to 0.`,
          },
        ],
      },
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            readingValue: { type: Type.INTEGER },
            odometerFormatted: { type: Type.STRING },
            digits: { type: Type.ARRAY, items: { type: Type.STRING } },
            confidence: { type: Type.NUMBER },
            meterSerialDetected: { type: Type.STRING },
            notes: { type: Type.STRING },
          },
          required: ['odometerFormatted', 'digits', 'confidence'],
        },
      },
    });

    const text = response.text || '{}';
    return JSON.parse(text);
  }
}
