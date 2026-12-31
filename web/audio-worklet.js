// SF2HDweb Fase 2 — AudioWorklet: ring buffer stereo int16 48kHz dal WASM.
// Il main thread posta blocchi Float32 interleaved; qui si consuma a ritmo
// del device. Underrun = silenzio (mai bloccare il loop emulazione).
class Sf2Audio extends AudioWorkletProcessor {
  constructor() { super(); this.buf = new Float32Array(48000 * 2); this.r = 0; this.w = 0; this.n = 0;
    this.port.onmessage = e => { const d = e.data;
      for (let i = 0; i < d.length && this.n < this.buf.length; i++) {
        this.buf[this.w] = d[i]; this.w = (this.w + 1) % this.buf.length; this.n++; } }; }
  process(inputs, outputs) {
    const out = outputs[0], L = out[0], R = out[1] || out[0];
    for (let i = 0; i < L.length; i++) {
      if (this.n >= 2) { L[i] = this.buf[this.r]; R[i] = this.buf[(this.r + 1) % this.buf.length];
        this.r = (this.r + 2) % this.buf.length; this.n -= 2; }
      else { L[i] = 0; R[i] = 0; } }
    return true;
  }
}
registerProcessor('sf2hd-audio', Sf2Audio);
