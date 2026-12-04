import {
  GoogleGenAI,
  Modality,
  type FunctionResponse,
  type LiveServerMessage,
  type Session,
} from "@google/genai";
import {
  JARVIS_SYSTEM_INSTRUCTION,
  JARVIS_TOOL_DECLARATIONS,
  executeJarvisTool,
} from "@/lib/tools";

export type JarvisStatus =
  | "disconnected"
  | "connecting"
  | "listening"
  | "thinking"
  | "speaking"
  | "error";

export type JarvisLogKind = "user" | "assistant" | "tool" | "system" | "error";

export interface JarvisLogEntry {
  id: string;
  kind: JarvisLogKind;
  title?: string;
  text: string;
  timestamp: string;
  meta?: string;
}

export interface JarvisClientCallbacks {
  onStatusChange: (status: JarvisStatus) => void;
  onLog: (entry: JarvisLogEntry) => void;
  onError: (message: string) => void;
  onModelChange?: (model: string) => void;
}

export interface AudioMetrics {
  inputLevel: number;
  outputLevel: number;
  frequencyData: Uint8Array;
}

interface SessionApiResponse {
  token?: string;
  model?: string;
  expiresAt?: string;
  error?: string;
}

const OUTPUT_SAMPLE_RATE = 24000;

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function base64ToInt16Array(base64: string): Int16Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Int16Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 2));
}

function createLogId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function nowTimeString(): string {
  return new Intl.DateTimeFormat("pt-BR", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).format(new Date());
}

export class JarvisLiveClient {
  private callbacks: JarvisClientCallbacks;
  private session: Session | null = null;
  private status: JarvisStatus = "disconnected";
  private muted = false;
  private isDisconnecting = false;

  // Captura de áudio (Microfone -> 16kHz PCM)
  private micStream: MediaStream | null = null;
  private captureContext: AudioContext | null = null;
  private captureWorklet: AudioWorkletNode | null = null;
  private captureSource: MediaStreamAudioSourceNode | null = null;
  private inputRms = 0;

  // Reprodução de áudio (24kHz PCM -> Alto-falante)
  private playbackContext: AudioContext | null = null;
  private playbackAnalyser: AnalyserNode | null = null;
  private activeSources = new Set<AudioBufferSourceNode>();
  private nextPlayTime = 0;
  private frequencyBuffer = new Uint8Array(64);
  private pendingTurnComplete = false;

  // Acumuladores de transcrição por turno
  private userTranscriptBuffer = "";
  private assistantTranscriptBuffer = "";

  // Controle de cancelamento de tool calls
  private cancelledToolIds = new Set<string>();

  constructor(callbacks: JarvisClientCallbacks) {
    this.callbacks = callbacks;
  }

  public getStatus(): JarvisStatus {
    return this.status;
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public getAudioMetrics(): AudioMetrics {
    let outputLevel = 0;

    if (this.playbackAnalyser && this.activeSources.size > 0) {
      if (this.frequencyBuffer.length !== this.playbackAnalyser.frequencyBinCount) {
        this.frequencyBuffer = new Uint8Array(this.playbackAnalyser.frequencyBinCount);
      }
      this.playbackAnalyser.getByteFrequencyData(this.frequencyBuffer);
      let sum = 0;
      for (let i = 0; i < this.frequencyBuffer.length; i++) {
        sum += this.frequencyBuffer[i];
      }
      outputLevel = sum / (this.frequencyBuffer.length * 255);
    } else {
      this.frequencyBuffer.fill(0);
    }

    return {
      inputLevel: this.muted ? 0 : Math.min(1, this.inputRms * 4.5),
      outputLevel: Math.min(1, outputLevel * 1.8),
      frequencyData: this.frequencyBuffer,
    };
  }

  public async connect(): Promise<void> {
    if (this.status === "connecting" || this.session) {
      return;
    }

    this.isDisconnecting = false;
    this.muted = false;
    this.userTranscriptBuffer = "";
    this.assistantTranscriptBuffer = "";
    this.cancelledToolIds.clear();
    this.setStatus("connecting");

    try {
      // 1. Prepara contextos de áudio durante o gesto do usuário (exigência do Chrome/Edge)
      await this.initAudioEngine();

      // 2. Solicita token efêmero ao servidor Next.js (GEMINI_API_KEY permanece só no backend)
      const sessionRes = await fetch("/api/session", { method: "POST" });
      const sessionData = (await sessionRes.json()) as SessionApiResponse;

      if (!sessionRes.ok || !sessionData.token || !sessionData.model) {
        throw new Error(
          sessionData.error ?? "Não foi possível obter token efêmero do servidor.",
        );
      }

      this.callbacks.onModelChange?.(sessionData.model);

      // 3. Conecta via WebSocket bidirecional à Gemini Live API usando o token efêmero
      const ai = new GoogleGenAI({
        apiKey: sessionData.token,
        httpOptions: { apiVersion: "v1alpha" },
      });

      this.session = await ai.live.connect({
        model: sessionData.model,
        config: {
          responseModalities: [Modality.AUDIO],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: {
                voiceName: "Charon",
              },
            },
          },
          systemInstruction: JARVIS_SYSTEM_INSTRUCTION,
          tools: [{ functionDeclarations: JARVIS_TOOL_DECLARATIONS }],
          inputAudioTranscription: {},
          outputAudioTranscription: {},
        },
        callbacks: {
          onopen: () => {
            this.emitLog("system", "Conexão neural estabelecida com a Gemini Live API.");
          },
          onmessage: (message: LiveServerMessage) => {
            this.handleServerMessage(message);
          },
          onerror: (event: ErrorEvent) => {
            if (this.isDisconnecting) return;
            const errMsg = event.message || "Erro na conexão WebSocket com a Gemini Live API.";
            this.emitLog("error", errMsg);
            this.callbacks.onError(errMsg);
            this.setStatus("error");
          },
          onclose: (event: CloseEvent) => {
            if (!this.isDisconnecting) {
              const reason = event.reason ? ` (${event.reason})` : "";
              this.emitLog(
                "system",
                `Sessão encerrada pelo servidor [código ${event.code}]${reason}.`,
              );
            }
            void this.cleanupResources();
            if (this.status !== "error") {
              this.setStatus("disconnected");
            }
          },
        },
      });

      // 4. Inicia envio contínuo do microfone
      await this.startMicCapture();
      this.setStatus("listening");
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "Falha inesperada ao iniciar sessão de voz.";
      this.emitLog("error", message);
      this.callbacks.onError(message);
      await this.cleanupResources();
      this.setStatus("error");
    }
  }

  public async disconnect(): Promise<void> {
    if (this.isDisconnecting) return;
    this.isDisconnecting = true;

    this.flushTranscriptBuffers();

    if (this.session) {
      try {
        this.session.close();
      } catch {
        // Ignora erro ao fechar conexão já encerrada
      }
      this.session = null;
    }

    await this.cleanupResources();
    this.setStatus("disconnected");
    this.emitLog("system", "Sessão encerrada manualmente.");
  }

  public setMuted(nextMuted: boolean): void {
    this.muted = nextMuted;
    this.inputRms = 0;

    if (this.captureWorklet) {
      this.captureWorklet.port.postMessage({ muted: nextMuted });
    }

    // Sinaliza fim de fluxo de áudio para o VAD automático fechar o turno limpo
    if (nextMuted && this.session) {
      try {
        this.session.sendRealtimeInput({ audioStreamEnd: true });
      } catch {
        // Ignora caso o WebSocket já esteja fechado
      }
    }

    this.emitLog(
      "system",
      nextMuted ? "Microfone silenciado." : "Microfone reativado.",
    );
  }

  private async initAudioEngine(): Promise<void> {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error(
        "Seu navegador não suporta captura de microfone (getUserMedia). Use Chrome ou Edge em localhost.",
      );
    }

    // Contexto de playback dedicado em 24kHz (taxa nativa de saída da Gemini Live API)
    const playbackCtx = new AudioContext({ sampleRate: OUTPUT_SAMPLE_RATE });
    if (playbackCtx.state === "suspended") {
      await playbackCtx.resume();
    }

    const analyser = playbackCtx.createAnalyser();
    analyser.fftSize = 128;
    analyser.smoothingTimeConstant = 0.78;
    analyser.connect(playbackCtx.destination);

    this.playbackContext = playbackCtx;
    this.playbackAnalyser = analyser;
    this.nextPlayTime = 0;

    // Captura de microfone com cancelamento de eco ativo (essencial para barge-in confiável)
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
      video: false,
    });
    this.micStream = stream;

    const captureCtx = new AudioContext();
    if (captureCtx.state === "suspended") {
      await captureCtx.resume();
    }
    await captureCtx.audioWorklet.addModule("/audio/pcm-capture-worklet.js");
    this.captureContext = captureCtx;
  }

  private async startMicCapture(): Promise<void> {
    if (!this.captureContext || !this.micStream) {
      throw new Error("Engine de captura de microfone não inicializada.");
    }

    const source = this.captureContext.createMediaStreamSource(this.micStream);
    const worklet = new AudioWorkletNode(this.captureContext, "pcm-capture-worklet");

    worklet.port.onmessage = (
      event: MessageEvent<{ type: string; pcm?: ArrayBuffer; rms?: number }>,
    ) => {
      const payload = event.data;
      if (typeof payload.rms === "number") {
        this.inputRms = payload.rms;
      }

      if (
        payload.type === "audio" &&
        payload.pcm &&
        !this.muted &&
        this.session &&
        !this.isDisconnecting
      ) {
        const base64Pcm = arrayBufferToBase64(payload.pcm);
        try {
          this.session.sendRealtimeInput({
            audio: {
              data: base64Pcm,
              mimeType: "audio/pcm;rate=16000",
            },
          });
        } catch {
          // Conexão pode estar fechando
        }
      }
    };

    // Conecta a um nó de ganho zerado para manter o AudioWorklet ativo sem retorno local
    const silentGain = this.captureContext.createGain();
    silentGain.gain.value = 0;

    source.connect(worklet);
    worklet.connect(silentGain);
    silentGain.connect(this.captureContext.destination);

    this.captureSource = source;
    this.captureWorklet = worklet;
  }

  private handleServerMessage(message: LiveServerMessage): void {
    // 1. Setup concluído
    if (message.setupComplete) {
      this.setStatus("listening");
    }

    // 2. Cancelamento de tool calls em caso de barge-in
    if (message.toolCallCancellation?.ids) {
      for (const id of message.toolCallCancellation.ids) {
        this.cancelledToolIds.add(id);
      }
    }

    // 3. Execução de ferramentas (Function Calling)
    if (message.toolCall?.functionCalls?.length) {
      this.flushUserTranscript();
      this.setStatus("thinking");
      void this.handleToolCalls(message.toolCall.functionCalls);
    }

    const serverContent = message.serverContent;
    if (!serverContent) return;

    // 4. Barge-in: usuário interrompeu o assistente enquanto ele falava
    if (serverContent.interrupted) {
      this.stopPlayback();
      this.flushAssistantTranscript();
      this.setStatus("listening");
      this.emitLog("system", "Interrupção detectada (barge-in).");
    }

    // 5. Transcrição da fala do usuário
    if (serverContent.inputTranscription?.text) {
      this.userTranscriptBuffer += serverContent.inputTranscription.text;
    }

    // 6. Transcrição da fala do J.A.R.V.I.S.
    if (serverContent.outputTranscription?.text) {
      this.flushUserTranscript();
      this.assistantTranscriptBuffer += serverContent.outputTranscription.text;
    }

    // 7. Chunks de áudio PCM de saída do modelo
    const parts = serverContent.modelTurn?.parts;
    if (parts?.length) {
      this.flushUserTranscript();
      for (const part of parts) {
        const inlineData = part.inlineData;
        if (
          inlineData?.data &&
          inlineData.mimeType?.toLowerCase().startsWith("audio/pcm")
        ) {
          this.pendingTurnComplete = false;
          this.enqueuePcmAudio(inlineData.data);
          if (this.status !== "speaking") {
            this.setStatus("speaking");
          }
        }
      }
    }

    // 8. Fim de turno do modelo
    if (serverContent.turnComplete) {
      this.flushTranscriptBuffers();
      this.pendingTurnComplete = true;
      if (this.activeSources.size === 0 && this.status !== "disconnected") {
        this.setStatus("listening");
      }
    }
  }

  private async handleToolCalls(
    functionCalls: Array<{
      id?: string;
      name?: string;
      args?: Record<string, unknown>;
    }>,
  ): Promise<void> {
    const responses: FunctionResponse[] = [];

    for (const call of functionCalls) {
      const id = call.id ?? createLogId();
      const name = call.name ?? "unknown_tool";
      const args = call.args ?? {};

      if (this.cancelledToolIds.has(id)) {
        this.cancelledToolIds.delete(id);
        continue;
      }

      const argsPreview = Object.keys(args).length > 0 ? JSON.stringify(args) : "{}";
      this.emitLog("tool", `Executando ${name}(${argsPreview})`, name);

      try {
        const result = await executeJarvisTool(name, args);

        if (this.cancelledToolIds.has(id)) {
          this.cancelledToolIds.delete(id);
          continue;
        }

        this.emitLog("tool", result.summary, name, result.ok ? "OK" : "ERRO");

        responses.push({
          id,
          name,
          response: result.data,
        });
      } catch (error) {
        const errMsg = error instanceof Error ? error.message : "Erro ao executar tool";
        this.emitLog("error", `${name}: ${errMsg}`);
        responses.push({
          id,
          name,
          response: { error: errMsg },
        });
      }
    }

    if (responses.length > 0 && this.session && !this.isDisconnecting) {
      try {
        this.session.sendToolResponse({ functionResponses: responses });
      } catch (error) {
        console.error("[JarvisLiveClient] Failed to send tool response:", error);
      }
    }
  }

  private enqueuePcmAudio(base64Pcm: string): void {
    const ctx = this.playbackContext;
    const analyser = this.playbackAnalyser;
    if (!ctx || !analyser) return;

    if (ctx.state === "suspended") {
      void ctx.resume();
    }

    const int16 = base64ToInt16Array(base64Pcm);
    if (int16.length === 0) return;

    const audioBuffer = ctx.createBuffer(1, int16.length, OUTPUT_SAMPLE_RATE);
    const channelData = audioBuffer.getChannelData(0);
    for (let i = 0; i < int16.length; i++) {
      channelData[i] = int16[i] / 32768;
    }

    const source = ctx.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(analyser);

    // Pequeno jitter buffer (25ms) no primeiro pacote evita estalos no Chrome/Edge
    const startTime = Math.max(ctx.currentTime + 0.025, this.nextPlayTime);
    source.start(startTime);
    this.nextPlayTime = startTime + audioBuffer.duration;

    this.activeSources.add(source);
    source.onended = () => {
      source.disconnect();
      this.activeSources.delete(source);

      if (
        this.activeSources.size === 0 &&
        this.pendingTurnComplete &&
        !this.isDisconnecting &&
        this.status === "speaking"
      ) {
        this.setStatus("listening");
      }
    };
  }

  private stopPlayback(): void {
    for (const source of this.activeSources) {
      try {
        source.onended = null;
        source.stop();
        source.disconnect();
      } catch {
        // Fonte já encerrada
      }
    }
    this.activeSources.clear();
    this.nextPlayTime = 0;
    this.pendingTurnComplete = false;
  }

  private flushUserTranscript(): void {
    const text = this.userTranscriptBuffer.trim();
    if (text.length > 0) {
      this.emitLog("user", text);
      this.userTranscriptBuffer = "";
    }
  }

  private flushAssistantTranscript(): void {
    const text = this.assistantTranscriptBuffer.trim();
    if (text.length > 0) {
      this.emitLog("assistant", text);
      this.assistantTranscriptBuffer = "";
    }
  }

  private flushTranscriptBuffers(): void {
    this.flushUserTranscript();
    this.flushAssistantTranscript();
  }

  private async cleanupResources(): Promise<void> {
    this.stopPlayback();
    this.inputRms = 0;

    if (this.captureWorklet) {
      this.captureWorklet.port.onmessage = null;
      this.captureWorklet.disconnect();
      this.captureWorklet = null;
    }

    if (this.captureSource) {
      this.captureSource.disconnect();
      this.captureSource = null;
    }

    if (this.micStream) {
      for (const track of this.micStream.getTracks()) {
        track.stop();
      }
      this.micStream = null;
    }

    if (this.captureContext) {
      try {
        await this.captureContext.close();
      } catch {
        // Ignora
      }
      this.captureContext = null;
    }

    if (this.playbackContext) {
      try {
        await this.playbackContext.close();
      } catch {
        // Ignora
      }
      this.playbackContext = null;
      this.playbackAnalyser = null;
    }
  }

  private setStatus(next: JarvisStatus): void {
    if (this.status === next) return;
    this.status = next;
    this.callbacks.onStatusChange(next);
  }

  private emitLog(
    kind: JarvisLogKind,
    text: string,
    title?: string,
    meta?: string,
  ): void {
    this.callbacks.onLog({
      id: createLogId(),
      kind,
      title,
      text,
      timestamp: nowTimeString(),
      meta,
    });
  }
}
