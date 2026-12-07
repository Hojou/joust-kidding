/**
 * Procedural Audio Cues (glossary): short synthesized sounds for Combat Badge outcomes.
 * Only Guard Break has one so far. The AudioContext starts on first use; browsers keep
 * it silent until the player has interacted with the page, which they have by the time
 * a Resolution Phase plays.
 */
export class AudioCues {
  private context: AudioContext | undefined;

  private ctx(): AudioContext | undefined {
    if (typeof AudioContext === 'undefined') return undefined;
    this.context ??= new AudioContext();
    if (this.context.state === 'suspended') void this.context.resume();
    return this.context;
  }

  /** A shield cracking: a sharp noise burst over a falling low thud. */
  public guardBreak() {
    const ctx = this.ctx();
    if (!ctx) return;
    const now = ctx.currentTime;

    const thud = ctx.createOscillator();
    thud.type = 'triangle';
    thud.frequency.setValueAtTime(180, now);
    thud.frequency.exponentialRampToValueAtTime(45, now + 0.35);
    const thudGain = ctx.createGain();
    thudGain.gain.setValueAtTime(0.5, now);
    thudGain.gain.exponentialRampToValueAtTime(0.001, now + 0.4);
    thud.connect(thudGain).connect(ctx.destination);
    thud.start(now);
    thud.stop(now + 0.4);

    const length = Math.floor(ctx.sampleRate * 0.18);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const samples = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      samples[i] = (Math.random() * 2 - 1) * (1 - i / length) ** 2;
    }
    const crack = ctx.createBufferSource();
    crack.buffer = buffer;
    const crackFilter = ctx.createBiquadFilter();
    crackFilter.type = 'highpass';
    crackFilter.frequency.value = 1200;
    const crackGain = ctx.createGain();
    crackGain.gain.value = 0.35;
    crack.connect(crackFilter).connect(crackGain).connect(ctx.destination);
    crack.start(now);
  }
}
