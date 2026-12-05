export interface AcousticVadOptions {
  /** Minimum RMS amplitude to consider as candidate speech (0..1). */
  minRms?: number;
  /** Signal-to-noise multiplier above adaptive background floor. */
  snrMultiplier?: number;
  /** Consecutive speech frames required to confirm sustained speech (~40ms/frame). */
  speechFramesRequired?: number;
  /** Consecutive silent frames required before re-arming speechStart. */
  silenceFramesReset?: number;
  /** Minimum zero-crossing rate for human speech (filters DC/hum). */
  minZcr?: number;
  /** Maximum zero-crossing rate for human speech (filters sharp clicks/hiss). */
  maxZcr?: number;
}

export interface VadFrameResult {
  rms: number;
  zcr: number;
  noiseFloor: number;
  isSpeechFrame: boolean;
  isSpeaking: boolean;
  isSpeechStart: boolean;
}

/**
 * Lightweight, zero-dependency acoustic Voice Activity Detector (VAD) for
 * sub-200ms barge-in detection on live browser PCM frames.
 * Uses adaptive noise-floor tracking + RMS energy + Zero-Crossing Rate (ZCR)
 * + multi-frame debounce to reject keyboard clicks and ambient room noise.
 */
export class AcousticVadDetector {
  private readonly minRms: number;
  private readonly snrMultiplier: number;
  private readonly speechFramesRequired: number;
  private readonly silenceFramesReset: number;
  private readonly minZcr: number;
  private readonly maxZcr: number;

  private noiseFloor = 0.008;
  private speechStreak = 0;
  private silenceStreak = 0;
  private speaking = false;

  constructor(options: AcousticVadOptions = {}) {
    this.minRms = options.minRms ?? 0.028;
    this.snrMultiplier = options.snrMultiplier ?? 2.6;
    this.speechFramesRequired = options.speechFramesRequired ?? 4;
    this.silenceFramesReset = options.silenceFramesReset ?? 6;
    this.minZcr = options.minZcr ?? 0.01;
    this.maxZcr = options.maxZcr ?? 0.35;
  }

  public reset(): void {
    this.speechStreak = 0;
    this.silenceStreak = 0;
    this.speaking = false;
  }

  public processFrame(samples: Float32Array): VadFrameResult {
    const n = samples.length;
    if (n === 0) {
      return { rms: 0, zcr: 0, noiseFloor: this.noiseFloor, isSpeechFrame: false, isSpeaking: this.speaking, isSpeechStart: false };
    }

    let sumSq = 0;
    let crossings = 0;
    let prev = samples[0];
    for (let i = 0; i < n; i++) {
      const s = samples[i];
      sumSq += s * s;
      if (i > 0 && ((prev >= 0 && s < 0) || (prev < 0 && s >= 0))) crossings++;
      prev = s;
    }

    const rms = Math.sqrt(sumSq / n);
    const zcr = crossings / n;
    const threshold = Math.max(this.minRms, this.noiseFloor * this.snrMultiplier);
    const isSpeechFrame = rms >= threshold && zcr >= this.minZcr && zcr <= this.maxZcr;

    let isSpeechStart = false;
    if (isSpeechFrame) {
      this.speechStreak++;
      this.silenceStreak = 0;
      if (!this.speaking && this.speechStreak >= this.speechFramesRequired) {
        this.speaking = true;
        isSpeechStart = true;
      }
    } else {
      this.speechStreak = 0;
      this.silenceStreak++;
      // Slowly adapt noise floor on non-speech frames (capped to avoid drifting too high)
      if (rms < threshold) {
        this.noiseFloor = Math.min(0.06, Math.max(0.003, this.noiseFloor * 0.94 + rms * 0.06));
      }
      if (this.speaking && this.silenceStreak >= this.silenceFramesReset) {
        this.speaking = false;
      }
    }

    return { rms, zcr, noiseFloor: this.noiseFloor, isSpeechFrame, isSpeaking: this.speaking, isSpeechStart };
  }
}
