import type { MotionSensitivity } from '../types/homeeye';

export const MOTION_THRESHOLDS: Record<MotionSensitivity, number> = {
  low: 8.0,
  medium: 4.0,
  high: 1.8,
};

export interface MotionFrameResult {
  score: number; // percentage of changed pixels 0..100
  triggered: boolean;
}

export class VideoMotionDetector {
  private readonly sampleW = 96;
  private readonly sampleH = 54;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private prevGray: Uint8Array | null = null;
  private lastTriggeredAt = 0;
  private readonly cooldownMs = 3800;

  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = this.sampleW;
    this.canvas.height = this.sampleH;
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
  }

  reset(): void {
    this.prevGray = null;
    this.lastTriggeredAt = 0;
  }

  analyze(video: HTMLVideoElement, sensitivity: MotionSensitivity): MotionFrameResult | null {
    if (!this.ctx || video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) {
      return null;
    }

    this.ctx.drawImage(video, 0, 0, this.sampleW, this.sampleH);
    const { data } = this.ctx.getImageData(0, 0, this.sampleW, this.sampleH);
    const totalPixels = this.sampleW * this.sampleH;
    const currentGray = new Uint8Array(totalPixels);

    for (let i = 0, p = 0; i < data.length; i += 4, p += 1) {
      currentGray[p] = (data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8;
    }

    if (!this.prevGray) {
      this.prevGray = currentGray;
      return { score: 0, triggered: false };
    }

    let changedCount = 0;
    const pixelDeltaThreshold = 26;

    // Ignore top 14% OSD clock strip so ticking seconds don't cause false positives
    const startRow = Math.floor(this.sampleH * 0.14);
    const effectivePixels = (this.sampleH - startRow) * this.sampleW;

    for (let y = startRow; y < this.sampleH; y += 1) {
      for (let x = 0; x < this.sampleW; x += 1) {
        const idx = y * this.sampleW + x;
        if (Math.abs(currentGray[idx] - this.prevGray[idx]) > pixelDeltaThreshold) {
          changedCount += 1;
        }
      }
    }

    this.prevGray = currentGray;
    const score = Number(((changedCount / Math.max(1, effectivePixels)) * 100).toFixed(1));
    const threshold = MOTION_THRESHOLDS[sensitivity];
    const now = Date.now();
    const triggered = score >= threshold && now - this.lastTriggeredAt >= this.cooldownMs;

    if (triggered) {
      this.lastTriggeredAt = now;
    }

    return { score, triggered };
  }
}

export function captureVideoSnapshot(video: HTMLVideoElement): string | null {
  if (video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) {
    return null;
  }
  const canvas = document.createElement('canvas');
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/png');
}

export function playAlertChime(): void {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    osc.frequency.setValueAtTime(660, ctx.currentTime + 0.12);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.28);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.3);
    window.setTimeout(() => {
      ctx.close().catch(() => {});
    }, 450);
  } catch {
    // Ignore autoplay audio restrictions
  }
}
