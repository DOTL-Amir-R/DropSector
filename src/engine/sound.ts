class TacticalSoundEngine {
  private ctx: AudioContext | null = null;
  private muted = false;

  setMuted(muted: boolean) {
    this.muted = muted;
  }

  private ensureContext(): AudioContext | null {
    if (this.muted || typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private playTone(
    freqStart: number,
    freqEnd: number,
    durationSec: number,
    type: OscillatorType,
    volume: number,
    delaySec = 0,
  ) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime + delaySec;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freqStart, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), now + durationSec);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(volume, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + durationSec + 0.02);
  }

  playPickup() {
    this.playTone(420, 560, 0.06, 'triangle', 0.08);
  }

  playPerfect() {
    this.playTone(523.25, 523.25, 0.14, 'triangle', 0.1, 0);
    this.playTone(659.25, 659.25, 0.16, 'triangle', 0.09, 0.055);
    this.playTone(783.99, 1046.5, 0.24, 'sine', 0.09, 0.11);
  }

  playGood() {
    this.playTone(440, 554.37, 0.14, 'triangle', 0.085);
  }

  playMiss() {
    this.playTone(190, 120, 0.18, 'sawtooth', 0.065);
  }

  playBotClaim() {
    this.playTone(280, 220, 0.1, 'square', 0.032);
  }

  playExplosion() {
    this.playTone(260, 55, 0.42, 'sawtooth', 0.14, 0);
    this.playTone(110, 40, 0.5, 'triangle', 0.16, 0.04);
  }

  playArtilleryLaunch() {
    this.playTone(165, 62, 0.24, 'triangle', 0.15, 0);
    this.playTone(310, 120, 0.14, 'sawtooth', 0.08, 0.01);
  }

  playRepair() {
    this.playTone(392, 587.33, 0.14, 'triangle', 0.09, 0);
    this.playTone(523.25, 783.99, 0.2, 'sine', 0.09, 0.06);
  }

  playEmp() {
    this.playTone(980, 180, 0.34, 'sine', 0.11, 0);
    this.playTone(640, 120, 0.28, 'sawtooth', 0.05, 0.05);
  }

  playJammer() {
    this.playEmp();
  }

  playSnap() {
    this.playTone(660, 990, 0.12, 'triangle', 0.1, 0);
    this.playTone(880, 1320, 0.22, 'sine', 0.1, 0.08);
  }

  playLiberation() {
    this.playTone(523.25, 523.25, 0.12, 'triangle', 0.095, 0);
    this.playTone(659.25, 659.25, 0.14, 'triangle', 0.095, 0.05);
    this.playTone(783.99, 783.99, 0.18, 'triangle', 0.095, 0.1);
    this.playTone(1046.5, 1046.5, 0.26, 'sine', 0.1, 0.15);
  }

  playVictory() {
    this.playTone(392, 392, 0.14, 'triangle', 0.1, 0);
    this.playTone(523.25, 523.25, 0.16, 'triangle', 0.1, 0.1);
    this.playTone(659.25, 659.25, 0.18, 'triangle', 0.1, 0.2);
    this.playTone(783.99, 783.99, 0.36, 'sine', 0.11, 0.32);
  }

  playDefeat() {
    this.playTone(330, 293.66, 0.2, 'triangle', 0.09, 0);
    this.playTone(261.63, 196, 0.38, 'sawtooth', 0.06, 0.16);
  }
}

export const soundEngine = new TacticalSoundEngine();
