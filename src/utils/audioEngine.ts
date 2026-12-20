import type { BeatTiming, ScriptBeat } from '../types';

export function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const binaryString = atob(base64);
  const len = binaryString.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  return bytes.buffer;
}

export async function decodeWavBase64(base64: string): Promise<{ samples: Float32Array; sampleRate: number; duration: number }> {
  const arrayBuffer = base64ToArrayBuffer(base64);
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AudioCtx();
  try {
    const decoded = await ctx.decodeAudioData(arrayBuffer.slice(0));
    const channelData = decoded.getChannelData(0);
    // Copy so buffer stays independent after closing AudioContext
    const copy = new Float32Array(channelData.length);
    copy.set(channelData);
    return {
      samples: copy,
      sampleRate: decoded.sampleRate,
      duration: decoded.duration,
    };
  } finally {
    await ctx.close().catch(() => undefined);
  }
}

export interface TrimResult {
  samples: Float32Array;
  sampleRate: number;
  duration: number;
  removedSeconds: number;
  cutsCount: number;
}

/**
 * Tightens long dead-air gaps into snappy TikTok-style jump cuts while applying
 * gentle 8ms fade ramps at splice boundaries to prevent audible clicks.
 */
export function trimSilencesFromPcm(
  samples: Float32Array,
  sampleRate: number,
  options?: { maxPauseMs?: number; edgePadMs?: number; minSilenceMs?: number },
): TrimResult {
  const maxPauseMs = options?.maxPauseMs ?? 140;
  const edgePadMs = options?.edgePadMs ?? 35;
  const minSilenceMs = options?.minSilenceMs ?? 200;

  if (samples.length === 0) {
    return { samples, sampleRate, duration: 0, removedSeconds: 0, cutsCount: 0 };
  }

  // Determine peak RMS so threshold adapts gracefully to quiet or loud recordings
  const winSize = Math.max(1, Math.round(sampleRate * 0.01)); // 10ms window
  const numWins = Math.floor(samples.length / winSize);
  const rmsValues = new Float32Array(numWins);
  let peakRms = 0;

  for (let w = 0; w < numWins; w++) {
    const start = w * winSize;
    let sumSq = 0;
    for (let i = 0; i < winSize; i++) {
      const s = samples[start + i];
      sumSq += s * s;
    }
    const rms = Math.sqrt(sumSq / winSize);
    rmsValues[w] = rms;
    if (rms > peakRms) peakRms = rms;
  }

  const threshold = Math.max(0.008, peakRms * 0.055);
  const minSilenceWins = Math.max(1, Math.round(minSilenceMs / 10));
  const keepWins = Math.max(2, Math.round(maxPauseMs / 10));
  const edgeWins = Math.max(1, Math.round(edgePadMs / 10));

  // Identify keep-ranges in sample space
  const ranges: Array<[number, number]> = [];
  let inSilence = false;
  let silenceStartWin = 0;
  let rangeStartSample = 0;
  let cutsCount = 0;

  for (let w = 0; w < numWins; w++) {
    const silent = rmsValues[w] < threshold;
    if (silent && !inSilence) {
      inSilence = true;
      silenceStartWin = w;
    } else if (!silent && inSilence) {
      inSilence = false;
      const silenceLen = w - silenceStartWin;
      const isLeading = silenceStartWin === 0;
      if (isLeading && silenceLen > edgeWins) {
        rangeStartSample = (w - edgeWins) * winSize;
        cutsCount += 1;
      } else if (!isLeading && silenceLen >= minSilenceWins) {
        const halfKeep = Math.floor(keepWins / 2);
        const endKeepSample = Math.min(samples.length, (silenceStartWin + halfKeep) * winSize);
        if (endKeepSample > rangeStartSample) {
          ranges.push([rangeStartSample, endKeepSample]);
        }
        rangeStartSample = Math.max(endKeepSample, (w - halfKeep) * winSize);
        cutsCount += 1;
      }
    }
  }

  // Handle trailing silence
  if (inSilence) {
    const silenceLen = numWins - silenceStartWin;
    const endSample =
      silenceLen > edgeWins
        ? Math.min(samples.length, (silenceStartWin + edgeWins) * winSize)
        : samples.length;
    if (silenceLen > edgeWins) {
      cutsCount += 1;
    }
    if (endSample > rangeStartSample) {
      ranges.push([rangeStartSample, endSample]);
    }
  } else if (samples.length > rangeStartSample) {
    ranges.push([rangeStartSample, samples.length]);
  }

  if (ranges.length === 0) {
    return {
      samples,
      sampleRate,
      duration: samples.length / sampleRate,
      removedSeconds: 0,
      cutsCount: 0,
    };
  }

  const totalOut = ranges.reduce((acc, [a, b]) => acc + (b - a), 0);
  const out = new Float32Array(totalOut);
  const fadeSamples = Math.min(Math.round(sampleRate * 0.008), 240);

  let offset = 0;
  for (let r = 0; r < ranges.length; r++) {
    const [a, b] = ranges[r];
    const len = b - a;
    for (let i = 0; i < len; i++) {
      let sample = samples[a + i];
      if (r > 0 && i < fadeSamples) {
        sample *= i / fadeSamples;
      }
      if (r < ranges.length - 1 && i >= len - fadeSamples) {
        sample *= (len - 1 - i) / fadeSamples;
      }
      out[offset + i] = sample;
    }
    offset += len;
  }

  const originalDuration = samples.length / sampleRate;
  const newDuration = out.length / sampleRate;
  return {
    samples: out,
    sampleRate,
    duration: newDuration,
    removedSeconds: Math.max(0, originalDuration - newDuration),
    cutsCount,
  };
}

export function encodeWavBlob(samples: Float32Array, sampleRate: number): Blob {
  const numChannels = 1;
  const bitsPerSample = 16;
  const byteRate = (sampleRate * numChannels * bitsPerSample) / 8;
  const blockAlign = (numChannels * bitsPerSample) / 8;
  const dataSize = samples.length * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // Linear PCM
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
    offset += 2;
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

export function computeWaveformPeaks(samples: Float32Array, bars = 72): number[] {
  if (samples.length === 0 || bars <= 0) {
    return Array.from({ length: Math.max(bars, 1) }, () => 0.12);
  }
  const blockSize = Math.floor(samples.length / bars);
  const peaks: number[] = [];
  let maxPeak = 0.001;

  for (let i = 0; i < bars; i++) {
    const start = i * blockSize;
    const end = i === bars - 1 ? samples.length : Math.min(samples.length, start + blockSize);
    let sum = 0;
    let localPeak = 0;
    const step = Math.max(1, Math.floor((end - start) / 256));
    let count = 0;
    for (let j = start; j < end; j += step) {
      const abs = Math.abs(samples[j]);
      sum += abs;
      if (abs > localPeak) localPeak = abs;
      count++;
    }
    const blended = (sum / Math.max(1, count)) * 0.55 + localPeak * 0.45;
    peaks.push(blended);
    if (blended > maxPeak) maxPeak = blended;
  }

  return peaks.map((p) => Math.max(0.08, Math.min(1, p / maxPeak)));
}

export function stripVocalCues(text: string): string {
  return text
    .replace(/<(breath|laugh|gasp|sigh|chuckle)>/gi, '')
    .replace(/\|([^|]+)\|/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function estimateWordWeight(word: string): number {
  const clean = word.replace(/[^a-zA-Z0-9À-ÿ]/g, '');
  let w = Math.max(2.1, clean.length * 0.92 + 0.8);
  if (/[!?…]$/.test(word)) w += 2.2;
  else if (/[.,;:]$/.test(word)) w += 1.25;
  return w;
}

export function buildBeatTimings(beats: ScriptBeat[], totalDurationSec: number): BeatTiming[] {
  if (beats.length === 0 || totalDurationSec <= 0) return [];

  const prepared = beats.map((beat) => {
    const cleanText = stripVocalCues(beat.text);
    const words = cleanText.split(/\s+/).filter(Boolean);
    const cueBonus =
      (beat.text.match(/<(breath|laugh|gasp)>/gi)?.length ?? 0) * 3.0;
    const wordWeights = words.map(estimateWordWeight);
    const totalWeight = wordWeights.reduce((a, b) => a + b, 0) + cueBonus + 1.8;
    return { beat, words, wordWeights, totalWeight };
  });

  const grandTotal = prepared.reduce((sum, item) => sum + item.totalWeight, 0) || 1;
  let cursor = 0;

  return prepared.map((item) => {
    const beatDur = (item.totalWeight / grandTotal) * totalDurationSec;
    const startSec = cursor;
    const endSec = Math.min(totalDurationSec, cursor + beatDur);
    cursor = endSec;

    const wordWeightSum = item.wordWeights.reduce((a, b) => a + b, 0) || 1;
    let wCursor = startSec;
    const speakWindow = Math.max(0.05, endSec - startSec);

    const wordTimings = item.words.map((word, idx) => {
      const wDur = (item.wordWeights[idx] / wordWeightSum) * speakWindow;
      const ws = wCursor;
      const we = Math.min(endSec, wCursor + wDur);
      wCursor = we;
      return { word, startSec: ws, endSec: we };
    });

    return {
      beatId: item.beat.id,
      speaker: item.beat.speaker,
      text: item.beat.text,
      cleanWords: item.words,
      emotion: item.beat.emotion,
      startSec,
      endSec,
      wordTimings,
    };
  });
}

export function formatTimecode(seconds: number): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  const tenths = Math.floor((safe % 1) * 10);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
}

export function slugifyFilename(title: string): string {
  const base = title
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return `${base || 'tempovoice-opname'}.wav`;
}
