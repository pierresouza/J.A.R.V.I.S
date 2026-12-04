/**
 * AudioWorkletProcessor para captura de microfone com reamostragem para 16kHz PCM Int16 mono.
 * Envia blocos de 1600 amostras (~100ms) para baixa latência sem sobrecarregar o WebSocket.
 */
class PcmCaptureWorklet extends AudioWorkletProcessor {
  constructor() {
    super();
    this.targetSampleRate = 16000;
    this.chunkSize = 1600; // 100ms @ 16kHz
    this.buffer = new Int16Array(this.chunkSize);
    this.bufferIndex = 0;
    this.resampleOffset = 0;
    this.muted = false;

    this.port.onmessage = (event) => {
      if (event.data && typeof event.data.muted === "boolean") {
        this.muted = event.data.muted;
        if (this.muted) {
          this.bufferIndex = 0;
        }
      }
    };
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || !input[0] || input[0].length === 0) {
      return true;
    }

    const channel = input[0];

    if (this.muted) {
      this.port.postMessage({ type: "level", rms: 0 });
      return true;
    }

    // Calcula RMS do frame atual para o visualizador reativo
    let sumSquares = 0;
    for (let i = 0; i < channel.length; i++) {
      const sample = channel[i];
      sumSquares += sample * sample;
    }
    const rms = Math.sqrt(sumSquares / channel.length);

    // Reamostragem linear para 16kHz (caso o hardware opere em 48kHz / 44.1kHz)
    const ratio = sampleRate / this.targetSampleRate;
    let pos = this.resampleOffset;

    while (pos < channel.length) {
      const idx = Math.floor(pos);
      const frac = pos - idx;
      const s0 = channel[idx];
      const s1 = idx + 1 < channel.length ? channel[idx + 1] : s0;
      const interpolated = s0 + (s1 - s0) * frac;

      const clamped = Math.max(-1, Math.min(1, interpolated));
      this.buffer[this.bufferIndex++] =
        clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);

      if (this.bufferIndex >= this.chunkSize) {
        const payload = this.buffer.slice(0, this.chunkSize);
        this.port.postMessage(
          { type: "audio", pcm: payload.buffer, rms },
          [payload.buffer],
        );
        this.bufferIndex = 0;
      }

      pos += ratio;
    }

    this.resampleOffset = pos - channel.length;
    return true;
  }
}

registerProcessor("pcm-capture-worklet", PcmCaptureWorklet);
