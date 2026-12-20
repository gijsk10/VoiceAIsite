import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';

export interface ServerBeat {
  id: string;
  speaker: string;
  text: string;
  emotion: string;
  style: string;
}

export interface ServerWordTiming {
  word: string;
  startSec: number;
  endSec: number;
}

export interface ServerBeatTiming {
  beatId: string;
  speaker: string;
  emotion: string;
  cleanWords: string[];
  startSec: number;
  endSec: number;
  wordTimings: ServerWordTiming[];
}

export interface ParsedWav {
  samples: Float32Array;
  sampleRate: number;
  duration: number;
}

export interface TrimPcmResult {
  samples: Float32Array;
  sampleRate: number;
  duration: number;
  removedSeconds: number;
  cutsCount: number;
}

export type ServerCaptionStyle = 'bold-hook' | 'subtitle' | 'dialogue';

/**
 * Parses a standard PCM WAV buffer (16-bit mono/stereo) into normalized Float32 mono samples.
 */
export function parseWavBuffer(buffer: Buffer): ParsedWav {
  if (buffer.length < 44 || buffer.toString('ascii', 0, 4) !== 'RIFF' || buffer.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error('Ongeldig WAV-bestand ontvangen van de spraakserver.');
  }

  let offset = 12;
  let numChannels = 1;
  let sampleRate = 24000;
  let bitsPerSample = 16;
  let dataStart = -1;
  let dataSize = 0;

  while (offset + 8 <= buffer.length) {
    const chunkId = buffer.toString('ascii', offset, offset + 4);
    const chunkSize = buffer.readUInt32LE(offset + 4);
    const payloadOffset = offset + 8;

    if (chunkId === 'fmt ' && chunkSize >= 16) {
      numChannels = buffer.readUInt16LE(payloadOffset + 2);
      sampleRate = buffer.readUInt32LE(payloadOffset + 4);
      bitsPerSample = buffer.readUInt16LE(payloadOffset + 14);
    } else if (chunkId === 'data') {
      dataStart = payloadOffset;
      dataSize = Math.min(chunkSize, buffer.length - payloadOffset);
      break;
    }

    offset = payloadOffset + chunkSize + (chunkSize % 2);
  }

  if (dataStart < 0 || dataSize <= 0 || bitsPerSample !== 16) {
    throw new Error('Niet-ondersteund WAV-formaat (verwacht 16-bit PCM).');
  }

  const bytesPerFrame = numChannels * 2;
  const frameCount = Math.floor(dataSize / bytesPerFrame);
  const samples = new Float32Array(frameCount);

  for (let i = 0; i < frameCount; i++) {
    let sum = 0;
    for (let ch = 0; ch < numChannels; ch++) {
      const samplePos = dataStart + i * bytesPerFrame + ch * 2;
      sum += buffer.readInt16LE(samplePos) / 32768;
    }
    samples[i] = sum / numChannels;
  }

  return {
    samples,
    sampleRate,
    duration: frameCount / sampleRate,
  };
}

/**
 * Tightens dead-air pauses into punchy TikTok jump cuts with 8ms crossfades.
 */
export function trimSilencesServer(
  samples: Float32Array,
  sampleRate: number,
  options?: { maxPauseMs?: number; minSilenceMs?: number; edgePadMs?: number },
): TrimPcmResult {
  const maxPauseMs = options?.maxPauseMs ?? 135;
  const minSilenceMs = options?.minSilenceMs ?? 190;
  const edgePadMs = options?.edgePadMs ?? 35;

  if (samples.length === 0) {
    return { samples, sampleRate, duration: 0, removedSeconds: 0, cutsCount: 0 };
  }

  const winSize = Math.max(1, Math.round(sampleRate * 0.01));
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
      if (silenceStartWin === 0 && silenceLen > edgeWins) {
        rangeStartSample = (w - edgeWins) * winSize;
        cutsCount += 1;
      } else if (silenceStartWin > 0 && silenceLen >= minSilenceWins) {
        const halfKeep = Math.floor(keepWins / 2);
        const endKeep = Math.min(samples.length, (silenceStartWin + halfKeep) * winSize);
        if (endKeep > rangeStartSample) ranges.push([rangeStartSample, endKeep]);
        rangeStartSample = Math.max(endKeep, (w - halfKeep) * winSize);
        cutsCount += 1;
      }
    }
  }

  if (inSilence) {
    const silenceLen = numWins - silenceStartWin;
    const endSample =
      silenceLen > edgeWins
        ? Math.min(samples.length, (silenceStartWin + edgeWins) * winSize)
        : samples.length;
    if (silenceLen > edgeWins) cutsCount += 1;
    if (endSample > rangeStartSample) ranges.push([rangeStartSample, endSample]);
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
      if (r > 0 && i < fadeSamples) sample *= i / fadeSamples;
      if (r < ranges.length - 1 && i >= len - fadeSamples) sample *= (len - 1 - i) / fadeSamples;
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

export function encodeWavBuffer(samples: Float32Array, sampleRate: number): Buffer {
  const numChannels = 1;
  const bitsPerSample = 16;
  const byteRate = (sampleRate * numChannels * bitsPerSample) / 8;
  const blockAlign = (numChannels * bitsPerSample) / 8;
  const dataSize = samples.length * 2;
  const buf = Buffer.allocUnsafe(44 + dataSize);

  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(numChannels, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(byteRate, 28);
  buf.writeUInt16LE(blockAlign, 32);
  buf.writeUInt16LE(bitsPerSample, 34);
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(dataSize, 40);

  let offset = 44;
  for (let i = 0; i < samples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    buf.writeInt16LE(Math.round(clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff), offset);
    offset += 2;
  }
  return buf;
}

export function stripVocalCuesServer(text: string): string {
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

export function buildServerBeatTimings(beats: ServerBeat[], totalDurationSec: number): ServerBeatTiming[] {
  if (beats.length === 0 || totalDurationSec <= 0) return [];

  const prepared = beats.map((beat) => {
    const cleanText = stripVocalCuesServer(beat.text);
    const words = cleanText.split(/\s+/).filter(Boolean);
    const cueBonus = (beat.text.match(/<(breath|laugh|gasp)>/gi)?.length ?? 0) * 3.0;
    const weights = words.map(estimateWordWeight);
    const totalWeight = weights.reduce((a, b) => a + b, 0) + cueBonus + 1.8;
    return { beat, words, weights, totalWeight };
  });

  const grandTotal = prepared.reduce((sum, item) => sum + item.totalWeight, 0) || 1;
  let cursor = 0;

  return prepared.map((item) => {
    const dur = (item.totalWeight / grandTotal) * totalDurationSec;
    const startSec = cursor;
    const endSec = Math.min(totalDurationSec, cursor + dur);
    cursor = endSec;

    const sumW = item.weights.reduce((a, b) => a + b, 0) || 1;
    let wCursor = startSec;
    const window = Math.max(0.05, endSec - startSec);
    const wordTimings = item.words.map((word, idx) => {
      const wDur = (item.weights[idx] / sumW) * window;
      const ws = wCursor;
      const we = Math.min(endSec, wCursor + wDur);
      wCursor = we;
      return { word, startSec: ws, endSec: we };
    });

    return {
      beatId: item.beat.id,
      speaker: item.beat.speaker,
      emotion: item.beat.emotion,
      cleanWords: item.words,
      startSec,
      endSec,
      wordTimings,
    };
  });
}

function fmtSrtTime(sec: number): string {
  const safe = Math.max(0, sec);
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = Math.floor(safe % 60);
  const ms = Math.floor((safe % 1) * 1000);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}

function fmtAssTime(sec: number): string {
  const safe = Math.max(0, sec);
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = Math.floor(safe % 60);
  const cs = Math.floor((safe % 1) * 100);
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

function escapeAssText(text: string): string {
  return text
    .replace(/\\/g, '')
    .replace(/[{}]/g, '')
    .replace(/\r?\n/g, ' ')
    .trim();
}

export function buildSrtContent(timings: ServerBeatTiming[]): string {
  const lines: string[] = [];
  let idx = 1;
  for (const beat of timings) {
    if (beat.cleanWords.length === 0) continue;
    lines.push(String(idx++));
    lines.push(`${fmtSrtTime(beat.startSec)} --> ${fmtSrtTime(beat.endSec)}`);
    lines.push(beat.cleanWords.join(' '));
    lines.push('');
  }
  return lines.join('\n');
}

/**
 * Generates kinetic word-highlighted ASS subtitles for 1080x1920 vertical video.
 */
export function buildAssContent(
  timings: ServerBeatTiming[],
  speakers: string[],
  captionStyle: ServerCaptionStyle,
  title: string,
): string {
  // ASS colors are &HAABBGGRR&
  // Coral accent #FF4D2D -> BGR 2D4DFF
  // Amber accent #F59E0B -> BGR 0B9EF5
  const header = `[Script Info]
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920
ScaledBorderAndShadow: yes
WrapStyle: 2

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Hook,DejaVu Sans,84,&H00F6F4F3,&H002D4DFF,&H00140F0D,&H80000000,-1,0,0,0,100,100,0,0,1,5,3,5,70,70,120,1
Style: SpeakerTag,DejaVu Sans,34,&H00B0B8C4,&H002D4DFF,&H00140F0D,&H00000000,-1,0,0,0,100,100,1,0,1,2,0,8,90,90,150,1
Style: TitleTag,DejaVu Sans,32,&H007A8291,&H002D4DFF,&H00140F0D,&H00000000,0,0,0,0,100,100,1,0,1,0,0,8,90,90,96,1
Style: Subtitle,DejaVu Sans,60,&H00F6F4F3,&H000B9EF5,&H00140F0D,&H99000000,-1,0,0,0,100,100,0,0,1,4,2,2,80,80,380,1
Style: DialogueLeft,DejaVu Sans,58,&H00F6F4F3,&H002D4DFF,&H00140F0D,&H80000000,-1,0,0,0,100,100,0,0,1,4,2,4,90,170,120,1
Style: DialogueRight,DejaVu Sans,58,&H00F6F4F3,&H000B9EF5,&H00140F0D,&H80000000,-1,0,0,0,100,100,0,0,1,4,2,6,170,90,120,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;

  const events: string[] = [];
  const totalEnd = timings.length > 0 ? timings[timings.length - 1].endSec : 1;
  const safeTitle = escapeAssText(title).slice(0, 56);
  if (safeTitle) {
    events.push(`Dialogue: 0,${fmtAssTime(0)},${fmtAssTime(totalEnd)},TitleTag,,0,0,0,,${safeTitle}`);
  }

  const speakerIndexMap = new Map<string, number>();
  speakers.forEach((s, idx) => speakerIndexMap.set(s.toLowerCase(), idx));

  for (const beat of timings) {
    const spIdx = speakerIndexMap.get(beat.speaker.toLowerCase()) ?? 0;
    const isAlt = spIdx % 2 === 1;
    const accentHex = isAlt ? '&H000B9EF5&' : '&H002D4DFF&';
    const dimHex = '&H009BA3B0&';
    const speakerLabel = escapeAssText(`${beat.speaker.toUpperCase()}  ·  ${beat.emotion}`);

    if (beat.wordTimings.length > 0) {
      events.push(
        `Dialogue: 1,${fmtAssTime(beat.startSec)},${fmtAssTime(beat.endSec)},SpeakerTag,,0,0,0,,{\\c${accentHex}}${speakerLabel}`,
      );
    }

    const chunkSize = captionStyle === 'bold-hook' ? 4 : captionStyle === 'dialogue' ? 6 : 7;
    const styleName =
      captionStyle === 'subtitle'
        ? 'Subtitle'
        : captionStyle === 'dialogue'
          ? isAlt
            ? 'DialogueRight'
            : 'DialogueLeft'
          : 'Hook';

    for (let i = 0; i < beat.wordTimings.length; i += chunkSize) {
      const chunk = beat.wordTimings.slice(i, i + chunkSize);
      for (let activeIdx = 0; activeIdx < chunk.length; activeIdx++) {
        const current = chunk[activeIdx];
        const segStart = current.startSec;
        const segEnd =
          activeIdx < chunk.length - 1
            ? chunk[activeIdx + 1].startSec
            : current.endSec;
        if (segEnd <= segStart + 0.01) continue;

        const formattedWords = chunk.map((w, j) => {
          const clean = escapeAssText(w.word);
          if (!clean) return '';
          if (j === activeIdx) {
            return `{\\c${accentHex}\\fscx108\\fscy108}${clean}{\\fscx100\\fscy100}`;
          }
          if (j < activeIdx) {
            return `{\\c&H00F6F4F3&}${clean}`;
          }
          return `{\\c${dimHex}}${clean}`;
        });

        events.push(
          `Dialogue: 2,${fmtAssTime(segStart)},${fmtAssTime(segEnd)},${styleName},,0,0,0,,${formattedWords.join(' ')}`,
        );
      }
    }
  }

  return `${header}${events.join('\n')}\n`;
}

function escapeFfmpegFilterPath(filePath: string): string {
  // Escape characters significant to ffmpeg filtergraph parsing
  return filePath
    .replace(/\\/g, '\\\\')
    .replace(/:/g, '\\:')
    .replace(/'/g, "\\'")
    .replace(/,/g, '\\,')
    .replace(/\[/g, '\\[')
    .replace(/\]/g, '\\]');
}

function runFfmpeg(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const proc = spawn('ffmpeg', args, { shell: false, stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    proc.stderr.on('data', (chunk: Buffer) => {
      if (stderr.length < 4000) stderr += chunk.toString('utf8');
    });
    proc.on('error', (err) => reject(err));
    proc.on('close', (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`ffmpeg exited with code ${code}: ${stderr.slice(-500)}`));
      }
    });
  });
}

export async function renderVerticalVideoMp4(params: {
  wavPath: string;
  assPath: string;
  outputMp4Path: string;
  durationSec: number;
  speed?: number;
}): Promise<void> {
  const safeSpeed = Math.max(1.0, Math.min(1.35, params.speed ?? 1.0));
  const needsTempo = Math.abs(safeSpeed - 1.0) > 0.01;
  const effectiveDuration = Math.max(0.5, params.durationSec / safeSpeed);

  // If speed != 1.0, adjust audio cleanly with pitch-preserving atempo
  const finalAudioPath = needsTempo
    ? path.join(path.dirname(params.wavPath), 'audio_paced.wav')
    : params.wavPath;

  if (needsTempo) {
    await runFfmpeg([
      '-y',
      '-i',
      params.wavPath,
      '-filter:a',
      `atempo=${safeSpeed.toFixed(2)}`,
      '-c:a',
      'pcm_s16le',
      '-ar',
      '24000',
      '-ac',
      '1',
      finalAudioPath,
    ]);
  }

  const assEscaped = escapeFfmpegFilterPath(params.assPath);
  const durStr = effectiveDuration.toFixed(3);

  // Clean 1080x1920 obsidian studio canvas + animated coral top progress bar + reactive waveform + kinetic ASS captions
  const filterComplex = [
    `color=c=0x0D0F14:s=1080x1920:r=30:d=${durStr}[bg]`,
    `color=c=0xFF4D2D:s=1080x10:r=30:d=${durStr}[pbar]`,
    `[0:a]showwaves=s=920x160:mode=cline:rate=30:colors=0xFF4D2D:scale=sqrt,colorkey=0x000000:0.08:0.1[waves]`,
    `[bg]drawbox=x=0:y=0:w=1080:h=10:color=0x242938@1:t=fill[bg1]`,
    `[bg1][pbar]overlay=x='min(0\\,-1080+1080*t/${durStr})':y=0:shortest=1[bg2]`,
    `[bg2][waves]overlay=x=80:y=1580:shortest=1[withwaves]`,
    `[withwaves]ass='${assEscaped}'[v]`,
  ].join(';');

  await runFfmpeg([
    '-y',
    '-i',
    finalAudioPath,
    '-filter_complex',
    filterComplex,
    '-map',
    '[v]',
    '-map',
    '0:a',
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-crf',
    '23',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-b:a',
    '128k',
    '-ar',
    '44100',
    '-movflags',
    '+faststart',
    '-shortest',
    params.outputMp4Path,
  ]);

  if (needsTempo) {
    await fs.unlink(finalAudioPath).catch(() => undefined);
  }
}
