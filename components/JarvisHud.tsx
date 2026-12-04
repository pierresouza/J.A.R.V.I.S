"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Clock,
  Globe,
  Mic,
  MicOff,
  PanelRightClose,
  PanelRightOpen,
  Power,
  StickyNote,
  Terminal,
  Trash2,
  Wrench,
} from "lucide-react";
import {
  JarvisLiveClient,
  type JarvisLogEntry,
  type JarvisStatus,
} from "@/lib/gemini-live";

type LogFilter = "all" | "voice" | "tools";

interface StatusConfig {
  label: string;
  hint: string;
  dotClass: string;
  badgeClass: string;
  orbPrimary: [number, number, number];
  orbSecondary: [number, number, number];
}

const STATUS_MAP: Record<JarvisStatus, StatusConfig> = {
  disconnected: {
    label: "Desconectado",
    hint: "Inicie a sessão para ativar o canal de voz em tempo real.",
    dotClass: "bg-slate-500",
    badgeClass: "border-slate-700/80 bg-slate-900/70 text-slate-300",
    orbPrimary: [71, 85, 105],
    orbSecondary: [30, 41, 59],
  },
  connecting: {
    label: "Conectando",
    hint: "Autenticando token efêmero e inicializando áudio 16kHz...",
    dotClass: "bg-amber-400 animate-pulse",
    badgeClass: "border-amber-500/40 bg-amber-950/40 text-amber-200",
    orbPrimary: [251, 191, 36],
    orbSecondary: [56, 189, 248],
  },
  listening: {
    label: "Ouvindo",
    hint: "Canal aberto — fale naturalmente ou interrompa a qualquer momento.",
    dotClass: "bg-emerald-400 animate-pulse",
    badgeClass: "border-emerald-500/40 bg-emerald-950/40 text-emerald-200",
    orbPrimary: [34, 211, 238],
    orbSecondary: [16, 185, 129],
  },
  thinking: {
    label: "Pensando",
    hint: "Processando raciocínio e executando ferramentas locais...",
    dotClass: "bg-violet-400 animate-ping",
    badgeClass: "border-violet-500/40 bg-violet-950/40 text-violet-200",
    orbPrimary: [167, 139, 250],
    orbSecondary: [56, 189, 248],
  },
  speaking: {
    label: "Falando",
    hint: "J.A.R.V.I.S. respondendo — basta falar para interromper (barge-in).",
    dotClass: "bg-cyan-400 animate-pulse",
    badgeClass: "border-cyan-400/50 bg-cyan-950/50 text-cyan-100",
    orbPrimary: [56, 189, 248],
    orbSecondary: [125, 211, 252],
  },
  error: {
    label: "Erro",
    hint: "Verifique a chave GEMINI_API_KEY ou a permissão do microfone.",
    dotClass: "bg-rose-500",
    badgeClass: "border-rose-500/50 bg-rose-950/50 text-rose-200",
    orbPrimary: [244, 63, 94],
    orbSecondary: [159, 18, 57],
  },
};

export function JarvisHud() {
  const [status, setStatus] = useState<JarvisStatus>("disconnected");
  const [muted, setMuted] = useState(false);
  const [logs, setLogs] = useState<JarvisLogEntry[]>([]);
  const [logFilter, setLogFilter] = useState<LogFilter>("all");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [activeModel, setActiveModel] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(true);

  const clientRef = useRef<JarvisLiveClient | null>(null);
  const statusRef = useRef<JarvisStatus>("disconnected");
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const logsEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    statusRef.current = status;
  }, [status]);

  // Inicializa o cliente uma única vez e garante cleanup ao desmontar
  useEffect(() => {
    const client = new JarvisLiveClient({
      onStatusChange: (nextStatus) => {
        setStatus(nextStatus);
        if (nextStatus === "listening" || nextStatus === "speaking") {
          setErrorMessage(null);
        }
      },
      onLog: (entry) => {
        setLogs((prev) => [...prev.slice(-149), entry]);
      },
      onError: (msg) => {
        setErrorMessage(msg);
      },
      onModelChange: (model) => {
        setActiveModel(model);
      },
    });

    clientRef.current = client;

    return () => {
      void client.disconnect();
      clientRef.current = null;
    };
  }, []);

  // Auto-scroll discreto no painel de logs
  useEffect(() => {
    logsEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [logs, logFilter]);

  // Loop de renderização 60fps do Orbe + Visualizador de Ondas no Canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let rafId = 0;
    let smoothedLevel = 0;
    let rotation = 0;

    const size = 340;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = size * dpr;
    canvas.height = size * dpr;
    ctx.scale(dpr, dpr);

    const cx = size / 2;
    const cy = size / 2;

    const render = (timeMs: number) => {
      const t = timeMs * 0.001;
      const currentStatus = statusRef.current;
      const cfg = STATUS_MAP[currentStatus];
      const [r1, g1, b1] = cfg.orbPrimary;
      const [r2, g2, b2] = cfg.orbSecondary;

      const metrics = clientRef.current?.getAudioMetrics();
      const rawEnergy =
        currentStatus === "speaking"
          ? metrics?.outputLevel ?? 0
          : currentStatus === "listening"
            ? metrics?.inputLevel ?? 0
            : currentStatus === "thinking"
              ? 0.32 + Math.sin(t * 5) * 0.12
              : currentStatus === "connecting"
                ? 0.22 + Math.sin(t * 4) * 0.1
                : 0.04;

      smoothedLevel += (rawEnergy - smoothedLevel) * 0.16;
      rotation +=
        currentStatus === "thinking"
          ? 0.022
          : currentStatus === "speaking"
            ? 0.012
            : currentStatus === "listening"
              ? 0.006
              : 0.002;

      ctx.clearRect(0, 0, size, size);

      // 1. Halo ambiente externo
      const haloRadius = 112 + smoothedLevel * 38;
      const halo = ctx.createRadialGradient(cx, cy, 24, cx, cy, haloRadius);
      halo.addColorStop(0, `rgba(${r1}, ${g1}, ${b1}, ${0.22 + smoothedLevel * 0.28})`);
      halo.addColorStop(0.55, `rgba(${r2}, ${g2}, ${b2}, ${0.08 + smoothedLevel * 0.12})`);
      halo.addColorStop(1, "rgba(4, 7, 13, 0)");
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(cx, cy, haloRadius, 0, Math.PI * 2);
      ctx.fill();

      // 2. Anel técnico externo com marcações rotativas (estética HUD)
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(rotation);
      ctx.strokeStyle = `rgba(${r1}, ${g1}, ${b1}, 0.22)`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(0, 0, 128, 0, Math.PI * 2);
      ctx.stroke();

      const ticks = 48;
      for (let i = 0; i < ticks; i++) {
        const angle = (i / ticks) * Math.PI * 2;
        const major = i % 6 === 0;
        const inner = major ? 120 : 124;
        const outer = 128;
        ctx.strokeStyle = major
          ? `rgba(${r1}, ${g1}, ${b1}, 0.5)`
          : `rgba(${r1}, ${g1}, ${b1}, 0.18)`;
        ctx.beginPath();
        ctx.moveTo(Math.cos(angle) * inner, Math.sin(angle) * inner);
        ctx.lineTo(Math.cos(angle) * outer, Math.sin(angle) * outer);
        ctx.stroke();
      }
      ctx.restore();

      // 3. Arcos segmentados internos contra-rotativos
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(-rotation * 1.4);
      ctx.lineWidth = 2;
      ctx.strokeStyle = `rgba(${r2}, ${g2}, ${b2}, ${0.35 + smoothedLevel * 0.4})`;
      for (let i = 0; i < 3; i++) {
        const start = (i * Math.PI * 2) / 3 + 0.18;
        const end = start + Math.PI / 3;
        ctx.beginPath();
        ctx.arc(0, 0, 104 + smoothedLevel * 6, start, end);
        ctx.stroke();
      }
      ctx.restore();

      // 4. Barras radiais reativas ao áudio (frequência de saída ou amplitude do microfone)
      const barCount = 56;
      const baseBarRadius = 74;
      const freq = metrics?.frequencyData;

      for (let i = 0; i < barCount; i++) {
        const angle = (i / barCount) * Math.PI * 2 - Math.PI / 2;
        let magnitude = 0;

        if (currentStatus === "speaking" && freq && freq.length > 0) {
          const bin = Math.floor((i / barCount) * (freq.length * 0.75));
          magnitude = (freq[bin] ?? 0) / 255;
        } else if (currentStatus === "listening") {
          const wave = Math.abs(Math.sin(t * 5.2 + i * 0.45));
          magnitude = smoothedLevel * (0.35 + wave * 0.9);
        } else if (currentStatus === "thinking" || currentStatus === "connecting") {
          magnitude = (Math.sin(t * 6 - i * 0.35) * 0.5 + 0.5) * 0.42;
        } else {
          magnitude = (Math.sin(t * 1.8 + i * 0.3) * 0.5 + 0.5) * 0.08;
        }

        const barLength = 4 + magnitude * 30;
        const x1 = cx + Math.cos(angle) * baseBarRadius;
        const y1 = cy + Math.sin(angle) * baseBarRadius;
        const x2 = cx + Math.cos(angle) * (baseBarRadius + barLength);
        const y2 = cy + Math.sin(angle) * (baseBarRadius + barLength);

        ctx.strokeStyle = `rgba(${r1}, ${g1}, ${b1}, ${0.25 + magnitude * 0.75})`;
        ctx.lineWidth = 2.2;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
      }

      // 5. Núcleo central (Arc Core)
      const coreRadius = 52 + smoothedLevel * 9 + Math.sin(t * 2.2) * 1.5;
      const coreGradient = ctx.createRadialGradient(cx, cy, 4, cx, cy, coreRadius);
      coreGradient.addColorStop(0, `rgba(224, 242, 254, ${0.35 + smoothedLevel * 0.45})`);
      coreGradient.addColorStop(0.45, `rgba(${r1}, ${g1}, ${b1}, ${0.28 + smoothedLevel * 0.35})`);
      coreGradient.addColorStop(1, "rgba(6, 12, 24, 0.92)");

      ctx.fillStyle = coreGradient;
      ctx.beginPath();
      ctx.arc(cx, cy, coreRadius, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = `rgba(${r1}, ${g1}, ${b1}, ${0.65 + smoothedLevel * 0.35})`;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(cx, cy, coreRadius, 0, Math.PI * 2);
      ctx.stroke();

      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafId);
  }, []);

  const isConnected =
    status === "listening" || status === "thinking" || status === "speaking";
  const isBusy = status === "connecting";

  const handleToggleSession = useCallback(async () => {
    const client = clientRef.current;
    if (!client || isBusy) return;

    if (isConnected) {
      setMuted(false);
      await client.disconnect();
    } else {
      setErrorMessage(null);
      setMuted(false);
      await client.connect();
    }
  }, [isBusy, isConnected]);

  const handleToggleMute = useCallback(() => {
    const client = clientRef.current;
    if (!client || !isConnected) return;
    const nextMuted = !muted;
    setMuted(nextMuted);
    client.setMuted(nextMuted);
  }, [isConnected, muted]);

  const filteredLogs = useMemo(() => {
    if (logFilter === "all") return logs;
    if (logFilter === "voice") {
      return logs.filter(
        (entry) => entry.kind === "user" || entry.kind === "assistant",
      );
    }
    return logs.filter((entry) => entry.kind === "tool");
  }, [logs, logFilter]);

  const currentStatusCfg = STATUS_MAP[status];

  return (
    <div className="jarvis-grid relative flex min-h-screen w-full flex-col overflow-hidden bg-[#04070d] text-slate-100">
      {/* Barra Superior Minimalista */}
      <header className="z-10 flex items-center justify-between border-b border-cyan-500/10 bg-[#04070d]/70 px-5 py-3.5 backdrop-blur-md">
        <div className="flex items-center gap-3">
          <div className="flex h-8 w-8 items-center justify-center rounded-full border border-cyan-400/40 bg-cyan-500/10 shadow-[0_0_16px_rgba(34,211,238,0.2)]">
            <span className="h-2.5 w-2.5 rounded-full bg-cyan-400" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="font-mono text-sm font-semibold tracking-[0.28em] text-cyan-100">
                J.A.R.V.I.S.
              </h1>
              <span className="rounded border border-cyan-500/20 bg-cyan-500/10 px-1.5 py-0.5 font-mono text-[10px] tracking-wider text-cyan-300">
                v1.0
              </span>
            </div>
            <p className="font-mono text-[11px] text-slate-400">
              {activeModel ? `LIVE // ${activeModel}` : "GEMINI LIVE API // LOCAL HUD"}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <div
            className={`flex items-center gap-2 rounded-full border px-3 py-1 font-mono text-xs uppercase tracking-wider transition-colors ${currentStatusCfg.badgeClass}`}
          >
            <span className={`h-2 w-2 rounded-full ${currentStatusCfg.dotClass}`} />
            <span>{currentStatusCfg.label}</span>
          </div>

          <button
            type="button"
            onClick={() => setSidebarOpen((open) => !open)}
            className="flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900/70 px-2.5 py-1.5 font-mono text-xs text-slate-300 transition hover:border-cyan-500/40 hover:text-cyan-200"
            title={sidebarOpen ? "Ocultar painel de logs" : "Mostrar painel de logs"}
          >
            {sidebarOpen ? (
              <PanelRightClose className="h-4 w-4" />
            ) : (
              <PanelRightOpen className="h-4 w-4" />
            )}
            <span className="hidden sm:inline">Logs</span>
          </button>
        </div>
      </header>

      {/* Corpo Principal: Palco Central + Painel Lateral Discreto */}
      <div className="relative z-10 flex flex-1 flex-col lg:flex-row">
        {/* Área Central do Orbe */}
        <main className="flex flex-1 flex-col items-center justify-between px-6 py-8">
          <div className="flex flex-1 flex-col items-center justify-center">
            {/* Orbe Reativo */}
            <div className="relative flex items-center justify-center">
              <canvas
                ref={canvasRef}
                className="h-[340px] w-[340px] select-none"
                aria-label="Visualizador de áudio reativo do J.A.R.V.I.S."
              />
              <div className="pointer-events-none absolute flex flex-col items-center justify-center text-center">
                <span className="font-mono text-[10px] uppercase tracking-[0.3em] text-cyan-300/80">
                  {muted && isConnected ? "MIC OFF" : currentStatusCfg.label}
                </span>
              </div>
            </div>

            {/* Subtítulo de Status */}
            <p className="mt-2 max-w-md text-center text-sm text-slate-400">
              {muted && isConnected
                ? "Microfone silenciado. Reative para voltar a conversar."
                : currentStatusCfg.hint}
            </p>

            {/* Alerta de Erro */}
            {errorMessage && (
              <div className="mt-4 max-w-md rounded-xl border border-rose-500/40 bg-rose-950/40 px-4 py-2.5 text-center text-xs text-rose-200">
                {errorMessage}
              </div>
            )}

            {/* Controles Principais */}
            <div className="mt-7 flex items-center gap-4">
              <button
                type="button"
                onClick={handleToggleSession}
                disabled={isBusy}
                className={`group flex items-center gap-2.5 rounded-full border px-6 py-3 font-mono text-xs font-medium uppercase tracking-[0.18em] transition-all disabled:cursor-wait disabled:opacity-60 ${
                  isConnected
                    ? "border-rose-500/50 bg-rose-500/15 text-rose-100 shadow-[0_0_24px_rgba(244,63,94,0.2)] hover:bg-rose-500/25"
                    : "border-cyan-400/50 bg-cyan-500/15 text-cyan-100 shadow-[0_0_28px_rgba(34,211,238,0.22)] hover:bg-cyan-500/25"
                }`}
              >
                <Power className="h-4 w-4 transition-transform group-hover:scale-110" />
                <span>
                  {isBusy
                    ? "Conectando..."
                    : isConnected
                      ? "Encerrar Sessão"
                      : "Iniciar J.A.R.V.I.S."}
                </span>
              </button>

              <button
                type="button"
                onClick={handleToggleMute}
                disabled={!isConnected}
                title={muted ? "Reativar microfone" : "Silenciar microfone"}
                className={`flex h-11 w-11 items-center justify-center rounded-full border transition-all disabled:cursor-not-allowed disabled:opacity-35 ${
                  muted
                    ? "border-amber-400/60 bg-amber-500/20 text-amber-200"
                    : "border-slate-700 bg-slate-900/80 text-slate-200 hover:border-cyan-400/50 hover:text-cyan-200"
                }`}
              >
                {muted ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
              </button>
            </div>
          </div>

          {/* Rodapé com Tools Ativas */}
          <div className="mt-8 flex flex-wrap items-center justify-center gap-2">
            <ToolChip icon={<Clock className="h-3.5 w-3.5" />} label="get_current_time" />
            <ToolChip icon={<StickyNote className="h-3.5 w-3.5" />} label="manage_notes" />
            <ToolChip icon={<Globe className="h-3.5 w-3.5" />} label="open_url" />
          </div>
        </main>

        {/* Painel Lateral Discreto de Transcrições & Tools */}
        {sidebarOpen && (
          <aside className="flex h-[360px] w-full flex-col border-t border-cyan-500/10 bg-[#060b14]/80 backdrop-blur-md lg:h-[calc(100vh-57px)] lg:w-96 lg:border-l lg:border-t-0">
            <div className="flex items-center justify-between border-b border-cyan-500/10 px-4 py-3">
              <div className="flex items-center gap-2 font-mono text-xs uppercase tracking-widest text-slate-300">
                <Terminal className="h-3.5 w-3.5 text-cyan-400" />
                <span>Telemetria & Voz</span>
              </div>

              <div className="flex items-center gap-1">
                {(
                  [
                    { id: "all", label: "Tudo" },
                    { id: "voice", label: "Voz" },
                    { id: "tools", label: "Tools" },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setLogFilter(tab.id)}
                    className={`rounded px-2 py-0.5 font-mono text-[10px] uppercase tracking-wider transition ${
                      logFilter === tab.id
                        ? "bg-cyan-500/20 text-cyan-200"
                        : "text-slate-500 hover:text-slate-300"
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}

                <button
                  type="button"
                  onClick={() => setLogs([])}
                  disabled={logs.length === 0}
                  title="Limpar logs"
                  className="ml-1 rounded p-1 text-slate-500 transition hover:text-slate-200 disabled:opacity-30"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            <div className="jarvis-scroll flex-1 space-y-2.5 overflow-y-auto px-4 py-3">
              {filteredLogs.length === 0 ? (
                <div className="flex h-full flex-col items-center justify-center text-center font-mono text-xs text-slate-500">
                  <p>Nenhum evento registrado.</p>
                  <p className="mt-1 text-[11px] text-slate-600">
                    Transcrições e chamadas de tools aparecerão aqui.
                  </p>
                </div>
              ) : (
                filteredLogs.map((entry) => <LogItem key={entry.id} entry={entry} />)
              )}
              <div ref={logsEndRef} />
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}

function ToolChip({ icon, label }: { icon: React.ReactNode; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-800/90 bg-slate-900/60 px-3 py-1 font-mono text-[11px] text-slate-400">
      <span className="text-cyan-400/80">{icon}</span>
      {label}
    </span>
  );
}

function LogItem({ entry }: { entry: JarvisLogEntry }) {
  if (entry.kind === "tool") {
    return (
      <div className="rounded-lg border border-violet-500/25 bg-violet-950/20 px-3 py-2 font-mono text-xs">
        <div className="flex items-center justify-between gap-2 text-[10px] uppercase tracking-wider text-violet-300">
          <span className="inline-flex items-center gap-1.5">
            <Wrench className="h-3 w-3" />
            {entry.title ?? "tool"}
          </span>
          <span className="flex items-center gap-1.5 text-slate-500">
            {entry.meta && (
              <span
                className={
                  entry.meta === "OK" ? "text-emerald-400" : "text-rose-400"
                }
              >
                {entry.meta}
              </span>
            )}
            {entry.timestamp}
          </span>
        </div>
        <p className="mt-1 break-words text-[11px] leading-relaxed text-violet-100/90">
          {entry.text}
        </p>
      </div>
    );
  }

  if (entry.kind === "user") {
    return (
      <div className="rounded-lg border border-slate-800 bg-slate-900/60 px-3 py-2">
        <div className="flex items-center justify-between font-mono text-[10px] uppercase tracking-wider text-slate-400">
          <span>Você</span>
          <span>{entry.timestamp}</span>
        </div>
        <p className="mt-1 text-xs leading-relaxed text-slate-100">{entry.text}</p>
      </div>
    );
  }

  if (entry.kind === "assistant") {
    return (
      <div className="rounded-lg border border-cyan-500/20 bg-cyan-950/20 px-3 py-2">
        <div className="flex items-center justify-between font-mono text-[10px] uppercase tracking-wider text-cyan-300">
          <span>J.A.R.V.I.S.</span>
          <span className="text-slate-500">{entry.timestamp}</span>
        </div>
        <p className="mt-1 text-xs leading-relaxed text-cyan-50/95">{entry.text}</p>
      </div>
    );
  }

  if (entry.kind === "error") {
    return (
      <div className="rounded-lg border border-rose-500/30 bg-rose-950/30 px-3 py-2 font-mono text-[11px] text-rose-200">
        <div className="flex items-center justify-between text-[10px] uppercase tracking-wider text-rose-400">
          <span>Erro</span>
          <span>{entry.timestamp}</span>
        </div>
        <p className="mt-1 break-words">{entry.text}</p>
      </div>
    );
  }

  return (
    <div className="flex items-start justify-between gap-2 px-1 py-0.5 font-mono text-[11px] text-slate-500">
      <span className="leading-snug">{entry.text}</span>
      <span className="shrink-0 text-[10px] text-slate-600">{entry.timestamp}</span>
    </div>
  );
}
