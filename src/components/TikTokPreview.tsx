import { Download, Film, Loader2, Pause, Play, RotateCcw, Scissors, Volume2 } from 'lucide-react';
import type { BeatTiming, CaptionStyle, SpeakerConfig } from '../types';
import { formatTimecode } from '../utils/audioEngine';

interface TikTokPreviewProps {
  title: string;
  speakers: SpeakerConfig[];
  beatTimings: BeatTiming[];
  waveformPeaks: number[];
  hasAudio: boolean;
  isSynthesizing: boolean;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  playbackRate: number;
  jumpCutEnabled: boolean;
  removedSeconds: number;
  cutsCount: number;
  captionStyle: CaptionStyle;
  onTogglePlay: () => void;
  onRestart: () => void;
  onSeek: (timeSec: number) => void;
  onPlaybackRateChange: (rate: number) => void;
  onJumpCutToggle: (enabled: boolean) => void;
  onCaptionStyleChange: (style: CaptionStyle) => void;
  onSynthesize: () => void;
  canSynthesize: boolean;
  isRenderingVideo: boolean;
  renderedVideoUrl: string | null;
  onRenderVideo: () => void;
}

const SPEED_OPTIONS = [1.0, 1.1, 1.2, 1.3];
const CAPTION_STYLES: Array<{ id: CaptionStyle; label: string }> = [
  { id: 'bold-hook', label: 'Bold Hook' },
  { id: 'subtitle', label: 'Subtitel' },
  { id: 'dialogue', label: 'Dialoog' },
];

export function TikTokPreview({
  title,
  speakers,
  beatTimings,
  waveformPeaks,
  hasAudio,
  isSynthesizing,
  isPlaying,
  currentTime,
  duration,
  playbackRate,
  jumpCutEnabled,
  removedSeconds,
  cutsCount,
  captionStyle,
  onTogglePlay,
  onRestart,
  onSeek,
  onPlaybackRateChange,
  onJumpCutToggle,
  onCaptionStyleChange,
  onSynthesize,
  canSynthesize,
  isRenderingVideo,
  renderedVideoUrl,
  onRenderVideo,
}: TikTokPreviewProps) {
  const progress = duration > 0 ? Math.min(1, Math.max(0, currentTime / duration)) : 0;

  // Locate active beat & word based on currentTime
  const activeBeat =
    beatTimings.find((b) => currentTime >= b.startSec && currentTime < b.endSec) ||
    (beatTimings.length > 0 && currentTime >= duration - 0.05 ? beatTimings[beatTimings.length - 1] : beatTimings[0]) ||
    null;

  const activeWordIdx = activeBeat
    ? activeBeat.wordTimings.findIndex((w) => currentTime >= w.startSec && currentTime < w.endSec)
    : -1;

  const effectiveWordIdx =
    activeWordIdx >= 0
      ? activeWordIdx
      : activeBeat && currentTime > activeBeat.startSec
        ? activeBeat.wordTimings.length - 1
        : 0;

  // Group words into punchy 4-word kinetic chunks for Bold Hook mode
  const chunkSize = 4;
  const chunkStart = activeBeat ? Math.floor(Math.max(0, effectiveWordIdx) / chunkSize) * chunkSize : 0;
  const hookWords = activeBeat ? activeBeat.wordTimings.slice(chunkStart, chunkStart + chunkSize) : [];

  const activeSpeakerIndex = activeBeat
    ? Math.max(0, speakers.findIndex((s) => s.name.toLowerCase() === activeBeat.speaker.toLowerCase()))
    : 0;

  const handleWaveformClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!hasAudio || duration <= 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    onSeek(ratio * duration);
  };

  return (
    <div className="rounded-2xl border border-[#242938] bg-[#141720] p-5">
      {/* Top header & caption style selector */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-base font-semibold text-[#F3F4F6]">9:16 Preview</h2>
          <p className="text-xs text-[#9CA3AF]">
            {hasAudio
              ? `${formatTimecode(duration)} · ${playbackRate.toFixed(1)}× tempo`
              : 'Klaar om in te spreken'}
          </p>
        </div>

        <div className="flex items-center gap-0.5 rounded-lg bg-[#0D0F14] p-0.5 border border-[#242938]">
          {CAPTION_STYLES.map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => onCaptionStyleChange(opt.id)}
              className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                captionStyle === opt.id
                  ? 'bg-[#1B1F2B] text-[#F3F4F6]'
                  : 'text-[#9CA3AF] hover:text-[#F3F4F6]'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* Vertical 9:16 Kinetic Stage */}
      <div className="mt-4 flex justify-center">
        <div
          className="relative w-full max-w-[290px] overflow-hidden rounded-2xl border border-[#242938] bg-[#090B10] shadow-lg"
          style={{ aspectRatio: '9 / 16' }}
        >
          {/* Subtle atmospheric studio gradient */}
          <div
            className="pointer-events-none absolute inset-0"
            style={{
              background:
                activeSpeakerIndex % 2 === 0
                  ? 'radial-gradient(ellipse 80% 55% at 50% 42%, rgba(255, 77, 45, 0.16), transparent 72%)'
                  : 'radial-gradient(ellipse 80% 55% at 50% 42%, rgba(245, 158, 11, 0.16), transparent 72%)',
            }}
          />

          {/* Top TikTok-style progress rail */}
          <div className="absolute inset-x-3 top-3 z-10 h-1 overflow-hidden rounded-full bg-white/15">
            <div
              className="h-full origin-left rounded-full bg-[#FF4D2D] transition-transform duration-100"
              style={{ transform: `scaleX(${progress})` }}
            />
          </div>

          {/* Quiet top metadata */}
          <div className="relative z-10 flex items-center justify-between px-4 pt-6 text-[11px] text-[#D1D5DB]/85">
            <span className="truncate max-w-[170px] font-medium">
              {activeBeat ? activeBeat.speaker : title || 'TempoVoice'}
            </span>
            <span className="font-mono tabular-nums text-[#9CA3AF]">
              {activeBeat ? activeBeat.emotion : '9:16'}
            </span>
          </div>

          {/* Central kinetic caption viewport */}
          <div className="relative z-10 flex h-[64%] flex-col justify-center px-5">
            {isSynthesizing ? (
              <div className="space-y-3 text-center">
                <div className="mx-auto h-7 w-40 rounded-md bg-[#1B1F2B] studio-skeleton" />
                <div className="mx-auto h-7 w-28 rounded-md bg-[#1B1F2B] studio-skeleton" />
                <p className="pt-2 text-xs text-[#9CA3AF]">Stemmen inspreken...</p>
              </div>
            ) : !activeBeat ? (
              <div className="text-center">
                <p className="font-display text-xl font-bold leading-snug text-[#F3F4F6]/85 text-balance">
                  Plak je script en voel het tempo
                </p>
                <p className="mt-2 text-xs text-[#9CA3AF]">
                  Elke beat verschijnt hier synchroon tijdens afspelen.
                </p>
              </div>
            ) : captionStyle === 'bold-hook' ? (
              <div className="text-center">
                <p className="flex flex-wrap justify-center gap-x-2 gap-y-1.5 font-display text-[28px] font-extrabold leading-[1.12] tracking-tight">
                  {hookWords.map((item, idx) => {
                    const globalIdx = chunkStart + idx;
                    const isCurrent = hasAudio && globalIdx === effectiveWordIdx;
                    const isPast = hasAudio && globalIdx < effectiveWordIdx;
                    return (
                      <span
                        key={`${activeBeat.beatId}-${globalIdx}`}
                        className={`inline-block transition-colors duration-100 ${
                          isCurrent
                            ? 'text-[#FF4D2D] caption-word-active'
                            : isPast
                              ? 'text-[#F3F4F6]'
                              : hasAudio
                                ? 'text-[#F3F4F6]/45'
                                : 'text-[#F3F4F6]'
                        }`}
                      >
                        {item.word}
                      </span>
                    );
                  })}
                </p>
              </div>
            ) : captionStyle === 'subtitle' ? (
              <div className="mt-auto mb-4 text-center">
                <p className="text-[17px] font-semibold leading-snug text-[#F3F4F6] text-balance">
                  {activeBeat.wordTimings.map((item, idx) => {
                    const isCurrent = hasAudio && idx === effectiveWordIdx;
                    return (
                      <span
                        key={`${activeBeat.beatId}-sub-${idx}`}
                        className={
                          isCurrent
                            ? 'text-[#F59E0B] underline decoration-[#F59E0B]/60 underline-offset-4'
                            : 'text-[#F3F4F6]/90'
                        }
                      >
                        {item.word}{' '}
                      </span>
                    );
                  })}
                </p>
              </div>
            ) : (
              <div className={`flex flex-col ${activeSpeakerIndex % 2 === 0 ? 'items-start' : 'items-end'}`}>
                <span
                  className={`mb-1.5 text-[11px] font-semibold ${
                    activeSpeakerIndex % 2 === 0 ? 'text-[#FF4D2D]' : 'text-[#F59E0B]'
                  }`}
                >
                  {activeBeat.speaker}
                </span>
                <div
                  className={`max-w-[92%] rounded-2xl border px-3.5 py-2.5 text-[15px] font-medium leading-snug ${
                    activeSpeakerIndex % 2 === 0
                      ? 'border-[#242938] bg-[#141720]/95 text-[#F3F4F6]'
                      : 'border-[#F59E0B]/35 bg-[#1B1F2B]/95 text-[#F3F4F6]'
                  }`}
                >
                  {activeBeat.cleanWords.join(' ')}
                </div>
              </div>
            )}
          </div>

          {/* Reactive bottom mini-bars inside 9:16 stage */}
          <div className="absolute inset-x-5 bottom-5 z-10 flex items-end justify-center gap-1 h-10">
            {Array.from({ length: 18 }).map((_, i) => {
              const peakIdx = Math.floor((i / 18) * waveformPeaks.length);
              const baseVal = waveformPeaks[peakIdx] ?? 0.2;
              const proximity = Math.max(0, 1 - Math.abs(i / 18 - progress) * 4);
              const heightScale = hasAudio
                ? isPlaying
                  ? Math.max(0.18, Math.min(1, baseVal * (0.55 + proximity * 0.65)))
                  : Math.max(0.16, baseVal * 0.6)
                : 0.14 + (i % 4) * 0.04;
              return (
                <div
                  key={i}
                  className={`h-full w-1.5 origin-bottom rounded-full transition-transform duration-100 ${
                    i / 18 <= progress && hasAudio
                      ? activeSpeakerIndex % 2 === 0
                        ? 'bg-[#FF4D2D]'
                        : 'bg-[#F59E0B]'
                      : 'bg-white/20'
                  }`}
                  style={{ transform: `scaleY(${heightScale})` }}
                />
              );
            })}
          </div>
        </div>
      </div>

      {/* Scrubbable full waveform */}
      <div className="mt-5">
        <div
          role="slider"
          aria-label="Audiotijdlijn"
          aria-valuemin={0}
          aria-valuemax={Math.round(duration * 10) / 10}
          aria-valuenow={Math.round(currentTime * 10) / 10}
          tabIndex={hasAudio ? 0 : -1}
          onClick={handleWaveformClick}
          className={`flex h-12 w-full items-center gap-[3px] rounded-xl border border-[#242938] bg-[#0D0F14] px-3 ${
            hasAudio ? 'cursor-pointer' : 'cursor-default opacity-60'
          }`}
        >
          {waveformPeaks.map((peak, idx) => {
            const barRatio = idx / Math.max(1, waveformPeaks.length - 1);
            const played = hasAudio && barRatio <= progress;
            return (
              <div
                key={idx}
                className="flex h-full flex-1 items-center"
              >
                <div
                  className={`w-full rounded-full transition-colors duration-100 ${
                    played ? 'bg-[#FF4D2D]' : 'bg-[#2E3548]'
                  }`}
                  style={{ height: `${Math.round(Math.max(14, peak * 84))}%` }}
                />
              </div>
            );
          })}
        </div>

        {/* Transport controls */}
        <div className="mt-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            {hasAudio ? (
              <button
                type="button"
                onClick={onTogglePlay}
                aria-label={isPlaying ? 'Pauzeer audio' : 'Speel audio af'}
                className="flex h-10 w-10 items-center justify-center rounded-full bg-[#FF4D2D] text-white transition-colors hover:bg-[#FF6347] cursor-pointer shrink-0"
              >
                {isPlaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4 translate-x-0.5" />}
              </button>
            ) : (
              <button
                type="button"
                onClick={onSynthesize}
                disabled={!canSynthesize || isSynthesizing}
                aria-label="Spreek script in"
                className="inline-flex h-10 items-center gap-2 rounded-full bg-[#FF4D2D] px-4 text-xs font-semibold text-white transition-colors hover:bg-[#FF6347] disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Volume2 className="h-4 w-4" />
                {isSynthesizing ? 'Bezig...' : 'Spreek in'}
              </button>
            )}

            {hasAudio && (
              <button
                type="button"
                onClick={onRestart}
                title="Terug naar begin"
                aria-label="Terug naar begin"
                className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#242938] text-[#9CA3AF] transition-colors hover:border-[#3A4258] hover:text-[#F3F4F6] cursor-pointer shrink-0"
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <span className="font-mono text-xs tabular-nums text-[#9CA3AF]">
            {formatTimecode(currentTime)} / {formatTimecode(duration)}
          </span>
        </div>
      </div>

      {/* TikTok Tempo & Jump-Cut mastering controls */}
      <div className="mt-4 space-y-3 border-t border-[#242938] pt-4">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-[#D1D5DB]">Afspeelsnelheid</span>
          <div className="flex items-center gap-1 rounded-lg border border-[#242938] bg-[#0D0F14] p-0.5">
            {SPEED_OPTIONS.map((rate) => (
              <button
                key={rate}
                type="button"
                onClick={() => onPlaybackRateChange(rate)}
                className={`rounded-md px-2 py-1 font-mono text-[11px] tabular-nums transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  playbackRate === rate
                    ? 'bg-[#1B1F2B] text-[#F3F4F6] font-semibold'
                    : 'text-[#9CA3AF] hover:text-[#F3F4F6]'
                }`}
              >
                {rate.toFixed(1)}×
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-xs font-medium text-[#D1D5DB]">
              <Scissors className="h-3.5 w-3.5 text-[#F59E0B] shrink-0" />
              <span>Stiltes wegknippen</span>
            </div>
            <p className="mt-0.5 text-[11px] text-[#9CA3AF] tabular-nums">
              {hasAudio
                ? jumpCutEnabled && removedSeconds > 0.05
                  ? `−${removedSeconds.toFixed(1)}s dode tijd · ${cutsCount} cuts actief`
                  : jumpCutEnabled
                    ? 'Al strak getimed, geen lange pauzes'
                    : 'Originele natuurlijke pauzes'
                : 'Verkort lange pauzes tot TikTok jump-cuts'}
            </p>
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={jumpCutEnabled}
            onClick={() => onJumpCutToggle(!jumpCutEnabled)}
            className={`relative h-6 w-11 shrink-0 rounded-full border transition-colors cursor-pointer ${
              jumpCutEnabled
                ? 'border-[#FF4D2D] bg-[#FF4D2D]'
                : 'border-[#333B52] bg-[#0D0F14]'
            }`}
          >
            <span
              className={`block h-4.5 w-4.5 rounded-full bg-white transition-transform duration-150 ${
                jumpCutEnabled ? 'translate-x-5.5' : 'translate-x-0.5'
              }`}
            />
          </button>
        </div>

        <div className="pt-2 border-t border-[#242938]/80 space-y-2">
          <button
            type="button"
            onClick={onRenderVideo}
            disabled={!canSynthesize || isRenderingVideo || isSynthesizing}
            className="inline-flex w-full items-center justify-center gap-2 rounded-lg border border-[#242938] bg-[#1B1F2B] px-4 py-2.5 text-xs font-semibold text-[#F3F4F6] transition-colors hover:border-[#FF4D2D]/60 disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap cursor-pointer"
          >
            {isRenderingVideo ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[#FF4D2D]" />
                MP4-video renderen...
              </>
            ) : (
              <>
                <Film className="h-3.5 w-3.5 text-[#FF4D2D]" />
                Maak 9:16 MP4-video
              </>
            )}
          </button>

          {renderedVideoUrl && (
            <a
              href={`${renderedVideoUrl}?download=1`}
              download="tempovoice-video.mp4"
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#FF4D2D]/15 border border-[#FF4D2D]/45 px-4 py-2 text-xs font-semibold text-[#FF7B61] transition-colors hover:bg-[#FF4D2D] hover:text-white whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5" />
              Download MP4-video
            </a>
          )}
        </div>
      </div>
    </div>
  );
}
