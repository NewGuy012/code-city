import type { MayorToolId } from "./sandboxOverlay";

type ToolSfxNote = [
  freq: number,
  dur: number,
  type: OscillatorType,
  gain: number,
  delay: number,
  endFreq?: number,
];

const TOOL_SFX: Record<Exclude<MayorToolId, "inspect">, ToolSfxNote[]> = {
  sweeper: [
    [520, 0.14, "triangle", 0.06, 0, 880],
    [1046, 0.16, "sine", 0.05, 0.08],
  ],
  splitter: [
    [240, 0.09, "square", 0.05, 0, 160],
    [360, 0.12, "triangle", 0.06, 0.11, 540],
  ],
  transit_hub: [
    [440, 0.16, "sine", 0.06, 0],
    [659.25, 0.22, "sine", 0.06, 0.09],
  ],
  proving_park: [
    [523.25, 0.18, "sine", 0.06, 0],
    [659.25, 0.18, "sine", 0.05, 0.06],
    [783.99, 0.24, "sine", 0.05, 0.12],
  ],
  co_maintainer: [
    [587.33, 0.14, "triangle", 0.06, 0],
    [880, 0.22, "sine", 0.06, 0.08],
  ],
  bulldozer: [[110, 0.28, "sawtooth", 0.06, 0, 52]],
};

class SoundEngine {
  private ctx: AudioContext | null = null;
  private enabled = true;
  private ambientEnabled = false;
  private ambientNodes: {
    oscLow: OscillatorNode;
    oscHarmonic: OscillatorNode;
    filter: BiquadFilterNode;
    gain: GainNode;
  } | null = null;

  setEnabled(val: boolean): void {
    this.enabled = val;
    if (!val) {
      this.stopAmbientNodes();
    } else if (this.ambientEnabled) {
      this.startAmbientNodes();
    }
  }

  setAmbientEnabled(val: boolean, zoom = 1, timeOfDay = "day"): void {
    this.ambientEnabled = val;
    if (!val || !this.enabled) {
      this.stopAmbientNodes();
      return;
    }
    this.startAmbientNodes();
    this.updateAmbientEnvironment(zoom, timeOfDay);
  }

  updateAmbientEnvironment(zoom: number, timeOfDay: string): void {
    if (!this.ambientEnabled || !this.enabled || !this.ambientNodes || !this.ctx) return;
    try {
      const now = this.ctx.currentTime;
      const clampedZoom = Math.max(0.4, Math.min(2.5, zoom));
      const streetFactor = (clampedZoom - 0.4) / 2.1;
      const isNight = timeOfDay === "night";
      const cutoff = isNight ? 180 + streetFactor * 140 : 220 + streetFactor * 260;
      const targetGain = isNight ? 0.012 + streetFactor * 0.008 : 0.014 + streetFactor * 0.012;
      this.ambientNodes.filter.frequency.setTargetAtTime(cutoff, now, 0.2);
      this.ambientNodes.gain.gain.setTargetAtTime(targetGain, now, 0.25);
    } catch {
      // Ignore AudioContext state transitions
    }
  }

  private startAmbientNodes(): void {
    if (this.ambientNodes || !this.enabled) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    try {
      const filter = ctx.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.setValueAtTime(240, ctx.currentTime);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, ctx.currentTime);
      gain.gain.setTargetAtTime(0.016, ctx.currentTime, 0.35);

      const oscLow = ctx.createOscillator();
      oscLow.type = "triangle";
      oscLow.frequency.setValueAtTime(73.42, ctx.currentTime); // warm D2 bed

      const oscHarmonic = ctx.createOscillator();
      oscHarmonic.type = "sine";
      oscHarmonic.frequency.setValueAtTime(110.0, ctx.currentTime); // A2 fifth

      oscLow.connect(filter);
      oscHarmonic.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);

      oscLow.start();
      oscHarmonic.start();
      this.ambientNodes = { oscLow, oscHarmonic, filter, gain };
    } catch {
      this.ambientNodes = null;
    }
  }

  private stopAmbientNodes(): void {
    if (!this.ambientNodes) return;
    const nodes = this.ambientNodes;
    this.ambientNodes = null;
    try {
      nodes.oscLow.stop();
      nodes.oscHarmonic.stop();
      nodes.oscLow.disconnect();
      nodes.oscHarmonic.disconnect();
      nodes.filter.disconnect();
      nodes.gain.disconnect();
    } catch {
      // Already stopped
    }
  }

  private ensureContext(): AudioContext | null {
    if (!this.enabled || typeof window === "undefined") return null;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    try {
      if (!this.ctx) {
        this.ctx = new AudioCtx();
      }
      if (this.ctx.state === "suspended") {
        void this.ctx.resume().catch(() => {});
      }
      return this.ctx;
    } catch {
      return null;
    }
  }

  private tone(
    freq: number,
    durationSec: number,
    type: OscillatorType = "sine",
    gainLevel = 0.08,
    delaySec = 0,
    endFreq?: number,
  ): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    try {
      const now = ctx.currentTime + delaySec;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now);
      if (endFreq !== undefined) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(30, endFreq), now + durationSec);
      }
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(gainLevel, now + 0.018);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + durationSec + 0.02);
    } catch {
      // Headless browsers can reject Web Audio without user gesture
    }
  }

  playTool(tool: Exclude<MayorToolId, "inspect">): void {
    for (const args of TOOL_SFX[tool]) {
      this.tone(...args);
    }
  }

  playDisaster(): void {
    this.tone(680, 0.22, "sawtooth", 0.05, 0, 440);
    this.tone(440, 0.22, "sawtooth", 0.05, 0.22, 680);
  }

  playMilestone(): void {
    [523.25, 659.25, 783.99, 1046.5].forEach((n, idx) => {
      this.tone(n, 0.24, "triangle", 0.07, idx * 0.09);
    });
  }

  playSelectBuilding(heightNorm = 0.5): void {
    const pitch = 280 + Math.max(0, Math.min(1, heightNorm)) * 180;
    this.tone(pitch, 0.065, "sine", 0.032, 0, pitch * 1.12);
  }

  playFlyWhoosh(): void {
    this.tone(240, 0.14, "sine", 0.025, 0, 460);
  }

  playDiscovery(): void {
    this.tone(587.33, 0.12, "triangle", 0.045, 0);
    this.tone(880.0, 0.18, "sine", 0.045, 0.07);
  }

  playOutageWave(): void {
    this.tone(260, 0.24, "triangle", 0.045, 0, 92);
  }
}

export const soundEngine = new SoundEngine();
