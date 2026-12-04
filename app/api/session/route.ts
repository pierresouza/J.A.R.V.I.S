import { NextResponse } from "next/server";
import { GoogleGenAI } from "@google/genai";

const DEFAULT_LIVE_MODEL = "gemini-2.5-flash-native-audio-preview-12-2025";

export async function POST() {
  const apiKey = process.env.GEMINI_API_KEY?.trim();

  if (!apiKey) {
    return NextResponse.json(
      {
        error:
          "GEMINI_API_KEY não configurada. Adicione sua chave no arquivo .env.local e reinicie o servidor.",
      },
      { status: 500 },
    );
  }

  const model = process.env.GEMINI_LIVE_MODEL?.trim() || DEFAULT_LIVE_MODEL;

  try {
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: { apiVersion: "v1alpha" },
    });

    const now = Date.now();
    const expireTime = new Date(now + 30 * 60 * 1000).toISOString();
    const newSessionExpireTime = new Date(now + 2 * 60 * 1000).toISOString();

    const authToken = await ai.authTokens.create({
      config: {
        uses: 1,
        expireTime,
        newSessionExpireTime,
        httpOptions: { apiVersion: "v1alpha" },
      },
    });

    if (!authToken.name) {
      throw new Error("A API não retornou um token efêmero válido.");
    }

    return NextResponse.json({
      token: authToken.name,
      model,
      expiresAt: expireTime,
    });
  } catch (error) {
    console.error("[api/session] Failed to create ephemeral token:", error);
    const message =
      error instanceof Error
        ? error.message
        : "Erro desconhecido ao criar token efêmero.";

    return NextResponse.json(
      {
        error: `Falha ao autenticar sessão com a Gemini Live API: ${message}`,
      },
      { status: 502 },
    );
  }
}
