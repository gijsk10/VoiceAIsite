import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronUp,
  Download,
  Loader2,
  Mic,
  Wand2,
  X,
} from 'lucide-react';
import { ApiPanel } from './components/ApiPanel';
import { BeatEditor } from './components/BeatEditor';
import { TikTokPreview } from './components/TikTokPreview';
import { VoicesPanel } from './components/VoicesPanel';
import { PACE_OPTIONS, SAMPLE_SCRIPTS, VOICE_OPTIONS } from './data/presets';
import type {
  CaptionStyle,
  DirectScriptResponse,
  PaceMode,
  ScriptBeat,
  ScriptLanguage,
  SpeakerConfig,
  SynthesizeSpeechResponse,
  VoiceId,
} from './types';
import {
  buildBeatTimings,
  computeWaveformPeaks,
  decodeWavBase64,
  encodeWavBlob,
  formatTimecode,
  slugifyFilename,
  trimSilencesFromPcm,
  type TrimResult,
} from './utils/audioEngine';

const STORAGE_KEY = 'tempovoice_studio_v1';

interface PersistedDraft {
  title: string;
  rawScript: string;
  beats: ScriptBeat[];
  speakers: SpeakerConfig[];
  paceMode: PaceMode;
  language: ScriptLanguage;
  captionStyle: CaptionStyle;
  jumpCutEnabled: boolean;
  playbackRate: number;
}

function loadDraft(): PersistedDraft {
  const fallback = SAMPLE_SCRIPTS[0];
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PersistedDraft>;
      if (Array.isArray(parsed.beats) && Array.isArray(parsed.speakers) && parsed.speakers.length > 0) {
        return {
          title: typeof parsed.title === 'string' ? parsed.title : fallback.title,
          rawScript: typeof parsed.rawScript === 'string' ? parsed.rawScript : fallback.rawScript,
          beats: parsed.beats,
          speakers: parsed.speakers,
          paceMode:
            parsed.paceMode === 'normal' || parsed.paceMode === 'dramatic'
              ? parsed.paceMode
              : 'tiktok',
          language:
            parsed.language === 'nl-NL' || parsed.language === 'en-US' ? parsed.language : 'auto',
          captionStyle:
            parsed.captionStyle === 'subtitle' || parsed.captionStyle === 'dialogue'
              ? parsed.captionStyle
              : 'bold-hook',
          jumpCutEnabled: typeof parsed.jumpCutEnabled === 'boolean' ? parsed.jumpCutEnabled : true,
          playbackRate:
            typeof parsed.playbackRate === 'number' && parsed.playbackRate >= 1 && parsed.playbackRate <= 1.5
              ? parsed.playbackRate
              : 1.0,
        };
      }
    }
  } catch {
    // Ignore storage read issues and fall back cleanly
  }
  return {
    title: fallback.title,
    rawScript: fallback.rawScript,
    beats: fallback.beats,
    speakers: fallback.speakers,
    paceMode: 'tiktok',
    language: 'auto',
    captionStyle: 'bold-hook',
    jumpCutEnabled: true,
    playbackRate: 1.0,
  };
}

function makeId(prefix = 'beat'): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export default function App() {
  const initial = useMemo(() => loadDraft(), []);

  const [activeTab, setActiveTab] = useState<'studio' | 'voices' | 'api'>('studio');
  const [title, setTitle] = useState(initial.title);
  const [rawScript, setRawScript] = useState(initial.rawScript);
  const [beats, setBeats] = useState<ScriptBeat[]>(initial.beats);
  const [speakers, setSpeakers] = useState<SpeakerConfig[]>(initial.speakers);
  const [paceMode, setPaceMode] = useState<PaceMode>(initial.paceMode);
  const [language, setLanguage] = useState<ScriptLanguage>(initial.language);
  const [captionStyle, setCaptionStyle] = useState<CaptionStyle>(initial.captionStyle);
  const [jumpCutEnabled, setJumpCutEnabled] = useState<boolean>(initial.jumpCutEnabled);
  const [playbackRate, setPlaybackRate] = useState<number>(initial.playbackRate);
  const [composerOpen, setComposerOpen] = useState(true);

  const [isDirecting, setIsDirecting] = useState(false);
  const [isSynthesizing, setIsSynthesizing] = useState(false);
  const [isRenderingVideo, setIsRenderingVideo] = useState(false);
  const [renderedVideoUrl, setRenderedVideoUrl] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  // Decoded PCM & trim state
  const [lastAudioBase64, setLastAudioBase64] = useState<string | null>(null);
  const [originalPcm, setOriginalPcm] = useState<{
    samples: Float32Array;
    sampleRate: number;
    duration: number;
  } | null>(null);
  const [trimmedResult, setTrimmedResult] = useState<TrimResult | null>(null);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [activeBlob, setActiveBlob] = useState<Blob | null>(null);
  const [waveformPeaks, setWaveformPeaks] = useState<number[]>(() =>
    Array.from({ length: 64 }, (_, i) => 0.16 + Math.abs(Math.sin(i * 0.42)) * 0.22),
  );
  const [audioStale, setAudioStale] = useState(false);

  // Playback state
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const pendingAutoPlayRef = useRef(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);

  const activeDuration = useMemo(() => {
    if (!originalPcm) return 0;
    return jumpCutEnabled && trimmedResult ? trimmedResult.duration : originalPcm.duration;
  }, [originalPcm, trimmedResult, jumpCutEnabled]);

  const beatTimings = useMemo(() => {
    if (beats.length === 0) return [];
    const fallbackEstDuration = Math.max(
      2.5,
      beats.reduce((sum, b) => sum + b.text.split(/\s+/).filter(Boolean).length * 0.34, 0),
    );
    return buildBeatTimings(beats, activeDuration > 0 ? activeDuration : fallbackEstDuration);
  }, [beats, activeDuration]);

  const activeBeatId = useMemo(() => {
    if (beatTimings.length === 0) return null;
    if (!originalPcm) return beatTimings[0].beatId;
    const match =
      beatTimings.find((b) => currentTime >= b.startSec && currentTime < b.endSec) ||
      (currentTime >= activeDuration - 0.05 ? beatTimings[beatTimings.length - 1] : beatTimings[0]);
    return match?.beatId ?? null;
  }, [beatTimings, originalPcm, currentTime, activeDuration]);

  const wordCount = useMemo(
    () =>
      beats.reduce(
        (sum, b) =>
          sum +
          b.text
            .replace(/<[^>]+>/g, '')
            .replace(/\|([^|]+)\|/g, '$1')
            .split(/\s+/)
            .filter(Boolean).length,
        0,
      ),
    [beats],
  );

  // Save draft to localStorage
  useEffect(() => {
    try {
      const payload: PersistedDraft = {
        title,
        rawScript,
        beats,
        speakers,
        paceMode,
        language,
        captionStyle,
        jumpCutEnabled,
        playbackRate,
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore quota errors
    }
  }, [title, rawScript, beats, speakers, paceMode, language, captionStyle, jumpCutEnabled, playbackRate]);

  // Auto-dismiss transient toast
  useEffect(() => {
    if (!toastMsg) return;
    const t = setTimeout(() => setToastMsg(null), 3200);
    return () => clearTimeout(t);
  }, [toastMsg]);

  // Rebuild active WAV Blob & waveform whenever source PCM or jump-cut toggle changes
  useEffect(() => {
    if (!originalPcm) return;
    const activeSamples = jumpCutEnabled && trimmedResult ? trimmedResult.samples : originalPcm.samples;
    const wavBlob = encodeWavBlob(activeSamples, originalPcm.sampleRate);
    const nextUrl = URL.createObjectURL(wavBlob);
    const nextPeaks = computeWaveformPeaks(activeSamples, 64);

    setActiveBlob(wavBlob);
    setWaveformPeaks(nextPeaks);
    setAudioUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return nextUrl;
    });
    setIsPlaying(false);
    setCurrentTime(0);

    return () => {
      URL.revokeObjectURL(nextUrl);
    };
  }, [originalPcm, trimmedResult, jumpCutEnabled]);

  // Sync playbackRate onto <audio> element and start pending autoplay after fresh synthesis
  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;
    el.playbackRate = playbackRate;
    if (pendingAutoPlayRef.current && audioUrl) {
      pendingAutoPlayRef.current = false;
      el.currentTime = 0;
      el.play()
        .then(() => setIsPlaying(true))
        .catch(() => setIsPlaying(false));
    }
  }, [playbackRate, audioUrl]);

  // Smooth 60fps progress loop for kinetic TikTok captions
  useEffect(() => {
    if (!isPlaying) return;
    let rafId = 0;
    const tick = () => {
      const el = audioRef.current;
      if (el) {
        setCurrentTime(el.currentTime);
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying]);

  const handleTogglePlay = useCallback(async () => {
    const el = audioRef.current;
    if (!el || !audioUrl) return;
    if (el.paused) {
      try {
        el.playbackRate = playbackRate;
        await el.play();
        setIsPlaying(true);
      } catch {
        setErrorMsg('Kon audio niet starten. Klik nogmaals op afspelen.');
      }
    } else {
      el.pause();
      setIsPlaying(false);
    }
  }, [audioUrl, playbackRate]);

  // Spacebar shortcut for rapid studio auditioning
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || !audioUrl) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'TEXTAREA' || tag === 'INPUT' || tag === 'SELECT' || tag === 'BUTTON') return;
      e.preventDefault();
      void handleTogglePlay();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [audioUrl, handleTogglePlay]);

  const handleLoadSample = (sampleId: string) => {
    const sample = SAMPLE_SCRIPTS.find((s) => s.id === sampleId);
    if (!sample) return;
    setErrorMsg(null);
    setTitle(sample.title);
    setRawScript(sample.rawScript);
    setSpeakers(sample.speakers.map((s) => ({ ...s })));
    setBeats(sample.beats.map((b) => ({ ...b, id: makeId('b') })));
    if (sample.speakers.length > 1) {
      setCaptionStyle('dialogue');
    } else {
      setCaptionStyle('bold-hook');
    }
    if (originalPcm) setAudioStale(true);
    setToastMsg(`Voorbeeld "${sample.label}" geladen`);
  };

  const handleDirectScript = async () => {
    if (!rawScript.trim()) {
      setErrorMsg('Plak eerst een script in het tekstveld voordat je regisseert.');
      return;
    }
    setErrorMsg(null);
    setIsDirecting(true);

    try {
      const response = await fetch('/api/direct-script', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          rawScript,
          paceMode,
          mode: 'auto',
          language,
        }),
      });
      const data = (await response.json()) as DirectScriptResponse & { error?: string };
      if (!response.ok || !Array.isArray(data.beats)) {
        throw new Error(data.error || 'Kon het script niet regisseren.');
      }

      const nextSpeakers: SpeakerConfig[] = (data.speakers ?? []).map((s, idx) => ({
        name: s.name,
        voice: s.suggestedVoice || (idx === 0 ? 'Puck' : 'Kore'),
        tone: s.tone || (idx === 0 ? 'Energieke verteller' : 'Tegenspeler'),
      }));

      const nextBeats: ScriptBeat[] = data.beats.map((b) => ({
        id: makeId('b'),
        speaker: b.speaker,
        text: b.text,
        emotion: b.emotion,
        style: b.style,
      }));

      setTitle(data.title || 'Nieuw script');
      setSpeakers(nextSpeakers.length > 0 ? nextSpeakers : [{ name: 'Verteller', voice: 'Puck', tone: 'Hoofdstem' }]);
      setBeats(nextBeats);
      setCaptionStyle(nextSpeakers.length > 1 ? 'dialogue' : 'bold-hook');
      setComposerOpen(false);
      if (originalPcm) setAudioStale(true);
      setToastMsg(`${nextBeats.length} beats geregisseerd · klaar om in te spreken`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Script regisseren mislukt.');
    } finally {
      setIsDirecting(false);
    }
  };

  const handleSynthesize = async () => {
    const nonEmptyBeats = beats.filter((b) => b.text.trim().length > 0);
    if (nonEmptyBeats.length === 0) {
      setErrorMsg('Voeg eerst minstens één gevulde regel toe om in te spreken.');
      return;
    }

    setErrorMsg(null);
    setIsSynthesizing(true);
    if (audioRef.current) {
      audioRef.current.pause();
      setIsPlaying(false);
    }

    try {
      const response = await fetch('/api/synthesize-speech', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          beats: nonEmptyBeats,
          speakers,
          paceMode,
          language,
        }),
      });
      const data = (await response.json()) as SynthesizeSpeechResponse & { error?: string };
      if (!response.ok || !data.audioBase64) {
        throw new Error(data.error || 'Inspreken mislukt.');
      }

      const decoded = await decodeWavBase64(data.audioBase64);
      const trimmed = trimSilencesFromPcm(decoded.samples, decoded.sampleRate, {
        maxPauseMs: paceMode === 'tiktok' ? 130 : paceMode === 'normal' ? 240 : 420,
        minSilenceMs: paceMode === 'tiktok' ? 185 : 340,
        edgePadMs: 35,
      });

      pendingAutoPlayRef.current = true;
      setLastAudioBase64(data.audioBase64);
      setRenderedVideoUrl(null);
      setOriginalPcm(decoded);
      setTrimmedResult(trimmed);
      setAudioStale(false);
      setCurrentTime(0);

      const savedNote =
        jumpCutEnabled && trimmed.removedSeconds > 0.1
          ? ` · −${trimmed.removedSeconds.toFixed(1)}s stilte geknipt`
          : '';
      setToastMsg(`Opname klaar (${formatTimecode(jumpCutEnabled ? trimmed.duration : decoded.duration)})${savedNote}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Inspreken mislukt.');
    } finally {
      setIsSynthesizing(false);
    }
  };

  const handleRestart = () => {
    const el = audioRef.current;
    if (!el) return;
    el.currentTime = 0;
    setCurrentTime(0);
    el.play()
      .then(() => setIsPlaying(true))
      .catch(() => undefined);
  };

  const handleSeek = (timeSec: number) => {
    const el = audioRef.current;
    if (!el || !audioUrl) return;
    const clamped = Math.max(0, Math.min(activeDuration, timeSec));
    el.currentTime = clamped;
    setCurrentTime(clamped);
  };

  const handleSeekToBeat = (beatId: string) => {
    const target = beatTimings.find((t) => t.beatId === beatId);
    if (!target) return;
    handleSeek(target.startSec);
    if (audioRef.current && audioRef.current.paused) {
      audioRef.current
        .play()
        .then(() => setIsPlaying(true))
        .catch(() => undefined);
    }
  };

  const handleExportWav = () => {
    if (!activeBlob) {
      setErrorMsg('Spreek eerst het script in voordat je een WAV-bestand exporteert.');
      return;
    }
    const url = URL.createObjectURL(activeBlob);
    const link = document.createElement('a');
    link.href = url;
    link.download = slugifyFilename(title);
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);

    const modeNote =
      jumpCutEnabled && trimmedResult && trimmedResult.removedSeconds > 0.05
        ? 'jump-cuts actief'
        : 'originele pauzes';
    setToastMsg(`WAV gedownload · ${formatTimecode(activeDuration)} · ${modeNote}`);
  };

  const handleRenderVideo = async () => {
    const nonEmptyBeats = beats.filter((b) => b.text.trim().length > 0);
    if (nonEmptyBeats.length === 0) {
      setErrorMsg('Voeg eerst minstens één regel toe om een MP4-video te maken.');
      return;
    }

    setErrorMsg(null);
    setIsRenderingVideo(true);

    try {
      const response = await fetch('/api/render-video', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title,
          beats: nonEmptyBeats,
          speakers,
          paceMode,
          language,
          captionStyle,
          jumpCuts: jumpCutEnabled,
          speed: playbackRate,
          audioBase64: !audioStale && lastAudioBase64 ? lastAudioBase64 : undefined,
        }),
      });
      const data = (await response.json()) as {
        files?: { videoUrl?: string };
        durationSec?: number;
        error?: string;
      };
      if (!response.ok || !data.files?.videoUrl) {
        throw new Error(data.error || 'MP4-video renderen mislukt.');
      }
      setRenderedVideoUrl(data.files.videoUrl);
      setToastMsg(`9:16 MP4-video klaar${data.durationSec ? ` (${formatTimecode(data.durationSec)})` : ''}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'MP4-video renderen mislukt.');
    } finally {
      setIsRenderingVideo(false);
    }
  };

  const handleUpdateBeat = (id: string, patch: Partial<ScriptBeat>) => {
    setBeats((prev) => prev.map((b) => (b.id === id ? { ...b, ...patch } : b)));
    if (originalPcm) setAudioStale(true);
  };

  const handleMoveBeat = (index: number, direction: -1 | 1) => {
    setBeats((prev) => {
      const next = [...prev];
      const target = index + direction;
      if (target < 0 || target >= next.length) return prev;
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
    if (originalPcm) setAudioStale(true);
  };

  const handleDeleteBeat = (id: string) => {
    setBeats((prev) => prev.filter((b) => b.id !== id));
    if (originalPcm) setAudioStale(true);
  };

  const handleAddBeat = () => {
    const defaultSpeaker = speakers[0]?.name || 'Verteller';
    setBeats((prev) => [
      ...prev,
      {
        id: makeId('b'),
        speaker: defaultSpeaker,
        text: '',
        emotion: 'Enthousiast',
        style: 'Fast bright creator energy, natural emphasis',
      },
    ]);
    if (originalPcm) setAudioStale(true);
  };

  const handleEnsureSpeaker = (name: string) => {
    setSpeakers((prev) => {
      if (prev.some((s) => s.name.toLowerCase() === name.toLowerCase())) return prev;
      const nextVoice: VoiceId = VOICE_OPTIONS[prev.length % VOICE_OPTIONS.length].id;
      return [...prev, { name, voice: nextVoice, tone: 'Extra spreker' }];
    });
  };

  const handleUpdateSpeaker = (index: number, patch: Partial<SpeakerConfig>) => {
    setSpeakers((prev) => {
      const oldName = prev[index]?.name;
      const next = prev.map((s, i) => (i === index ? { ...s, ...patch } : s));
      if (patch.name && oldName && patch.name !== oldName) {
        setBeats((bPrev) =>
          bPrev.map((b) => (b.speaker === oldName ? { ...b, speaker: patch.name! } : b)),
        );
      }
      return next;
    });
    if (originalPcm) setAudioStale(true);
  };

  const handleAddSpeaker = () => {
    const existingCount = speakers.length;
    const candidateName = existingCount === 1 ? 'Spreker 2' : `Spreker ${existingCount + 1}`;
    const usedVoices = new Set(speakers.map((s) => s.voice));
    const availableVoice =
      VOICE_OPTIONS.find((v) => !usedVoices.has(v.id))?.id ?? VOICE_OPTIONS[existingCount % VOICE_OPTIONS.length].id;
    setSpeakers((prev) => [
      ...prev,
      { name: candidateName, voice: availableVoice, tone: 'Tegenspeler' },
    ]);
  };

  const estSeconds = Math.round(wordCount * (paceMode === 'tiktok' ? 0.34 : paceMode === 'normal' ? 0.42 : 0.5));

  return (
    <div className="min-h-screen bg-[#0D0F14] text-[#F3F4F6]">
      {/* Hidden native audio element synced with React state */}
      {audioUrl && (
        <audio
          ref={audioRef}
          src={audioUrl}
          preload="auto"
          onEnded={() => {
            setIsPlaying(false);
            setCurrentTime(activeDuration);
          }}
          onPause={() => setIsPlaying(false)}
          onPlay={() => setIsPlaying(true)}
        />
      )}

      {/* Top Bar Contract: 1 row, 3 zones (wordmark — concise tabs — 1 primary action) */}
      <header className="sticky top-0 z-30 border-b border-[#242938] bg-[#0D0F14]/95 backdrop-blur-sm">
        <div className="mx-auto flex h-16 max-w-[1440px] items-center justify-between gap-8 px-4 sm:px-6 lg:px-8">
          {/* Zone 1: Single text wordmark */}
          <button
            type="button"
            onClick={() => setActiveTab('studio')}
            className="font-display text-xl font-extrabold tracking-tight text-[#F3F4F6] whitespace-nowrap shrink-0 cursor-pointer"
          >
            TempoVoice
          </button>

          {/* Zone 2: Concise single-line nav links */}
          <nav className="flex items-center gap-6">
            <button
              type="button"
              onClick={() => setActiveTab('studio')}
              className={`relative py-1 text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'studio'
                  ? 'text-[#F3F4F6]'
                  : 'text-[#9CA3AF] hover:text-[#F3F4F6]'
              }`}
            >
              Studio
              {activeTab === 'studio' && (
                <span className="absolute inset-x-0 -bottom-[19px] h-[2px] bg-[#FF4D2D]" />
              )}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('voices')}
              className={`relative py-1 text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'voices'
                  ? 'text-[#F3F4F6]'
                  : 'text-[#9CA3AF] hover:text-[#F3F4F6]'
              }`}
            >
              Stemmen
              {activeTab === 'voices' && (
                <span className="absolute inset-x-0 -bottom-[19px] h-[2px] bg-[#FF4D2D]" />
              )}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('api')}
              className={`relative py-1 text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'api'
                  ? 'text-[#F3F4F6]'
                  : 'text-[#9CA3AF] hover:text-[#F3F4F6]'
              }`}
            >
              API
              {activeTab === 'api' && (
                <span className="absolute inset-x-0 -bottom-[19px] h-[2px] bg-[#FF4D2D]" />
              )}
            </button>
          </nav>

          {/* Zone 3: 1 primary action */}
          <button
            type="button"
            onClick={handleExportWav}
            disabled={!activeBlob}
            className="inline-flex items-center gap-2 rounded-lg bg-[#FF4D2D] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#FF6347] disabled:bg-[#1B1F2B] disabled:text-[#6B7280] disabled:cursor-not-allowed whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" />
            Exporteer WAV
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-[1440px] px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
        {/* Global error alert */}
        {errorMsg && (
          <div
            role="alert"
            className="mb-6 flex items-start justify-between gap-4 rounded-xl border border-[#FF4D2D]/40 bg-[#FF4D2D]/10 px-4 py-3 text-sm text-[#FCA5A5]"
          >
            <div className="flex items-start gap-2.5 min-w-0">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#FF4D2D]" />
              <span>{errorMsg}</span>
            </div>
            <button
              type="button"
              onClick={() => setErrorMsg(null)}
              aria-label="Sluit foutmelding"
              className="rounded p-0.5 text-[#FCA5A5] hover:text-white cursor-pointer shrink-0"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {activeTab === 'voices' ? (
          <VoicesPanel
            speakers={speakers}
            language={language}
            onUpdateSpeaker={handleUpdateSpeaker}
            onAddSpeaker={handleAddSpeaker}
            onError={setErrorMsg}
          />
        ) : activeTab === 'api' ? (
          <ApiPanel />
        ) : (
          <div className="grid grid-cols-1 items-start gap-8 lg:grid-cols-12">
            {/* Left column: Script Composer & Beat Timeline */}
            <div className="space-y-6 lg:col-span-7 xl:col-span-8">
              {/* Studio heading & clean unboxed metadata */}
              <div className="flex flex-wrap items-end justify-between gap-4">
                <div className="min-w-0 flex-1">
                  <input
                    type="text"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    aria-label="Titel van het script"
                    className="w-full bg-transparent font-display text-2xl font-bold tracking-tight text-[#F3F4F6] outline-none sm:text-3xl"
                  />
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[#9CA3AF] tabular-nums">
                    <span>{beats.length} beats</span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {speakers.length === 1 ? 'Monoloog' : `Dialoog (${speakers.length} stemmen)`}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{wordCount} woorden</span>
                    <span aria-hidden="true">·</span>
                    <span>{originalPcm ? formatTimecode(activeDuration) : `~${estSeconds}s geschat`}</span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleSynthesize}
                  disabled={isSynthesizing || beats.length === 0}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#FF4D2D] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#FF6347] disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {isSynthesizing ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Inspreken...
                    </>
                  ) : (
                    <>
                      <Mic className="h-4 w-4" />
                      {audioStale && originalPcm ? 'Opnieuw inspreken' : originalPcm ? 'Spreek opnieuw in' : 'Spreek in'}
                    </>
                  )}
                </button>
              </div>

              {/* Stale audio quiet notice */}
              {audioStale && originalPcm && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#F59E0B]/35 bg-[#F59E0B]/10 px-4 py-2.5 text-xs text-[#FCD34D]">
                  <span>Je hebt het script of de stemmen aangepast. Spreek opnieuw in om de audio bij te werken.</span>
                  <button
                    type="button"
                    onClick={handleSynthesize}
                    disabled={isSynthesizing}
                    className="font-semibold underline underline-offset-2 hover:text-white cursor-pointer whitespace-nowrap"
                  >
                    Nu bijwerken
                  </button>
                </div>
              )}

              {/* Raw Claude Script Composer */}
              <section className="rounded-2xl border border-[#242938] bg-[#141720]">
                <button
                  type="button"
                  onClick={() => setComposerOpen((v) => !v)}
                  className="flex w-full items-center justify-between gap-4 px-5 py-4 text-left cursor-pointer"
                >
                  <div className="min-w-0">
                    <h2 className="font-display text-base font-semibold text-[#F3F4F6]">
                      Plak script uit Claude
                    </h2>
                    <p className="text-xs text-[#9CA3AF]">
                      Automatisch opgedeeld in vlotte beats met emotie, sprekers en adem/lach-cues.
                    </p>
                  </div>
                  {composerOpen ? (
                    <ChevronUp className="h-4 w-4 shrink-0 text-[#9CA3AF]" />
                  ) : (
                    <ChevronDown className="h-4 w-4 shrink-0 text-[#9CA3AF]" />
                  )}
                </button>

                {composerOpen && (
                  <div className="border-t border-[#242938] px-5 pb-5 pt-4 space-y-4">
                    {/* Quick sample scripts */}
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs text-[#9CA3AF]">Voorbeeld:</span>
                      {SAMPLE_SCRIPTS.map((sample) => (
                        <button
                          key={sample.id}
                          type="button"
                          onClick={() => handleLoadSample(sample.id)}
                          className="rounded-md border border-[#242938] bg-[#0D0F14] px-2.5 py-1 text-xs font-medium text-[#D1D5DB] transition-colors hover:border-[#3A4258] hover:text-white whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          {sample.label}
                        </button>
                      ))}
                    </div>

                    <textarea
                      value={rawScript}
                      onChange={(e) => setRawScript(e.target.value)}
                      rows={5}
                      placeholder="Plak hier je ruwe script of dialoog uit Claude (bijv. Daan: ... Lotte: ... of een losse monoloog)..."
                      className="w-full resize-y rounded-xl border border-[#242938] bg-[#0D0F14] px-4 py-3 text-sm leading-relaxed text-[#F3F4F6] placeholder:text-[#6B7280] outline-none focus:border-[#FF4D2D]/70"
                    />

                    {/* Pace, Language, Direct action bar */}
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex flex-wrap items-center gap-3">
                        <div className="flex items-center gap-0.5 rounded-lg border border-[#242938] bg-[#0D0F14] p-0.5">
                          {PACE_OPTIONS.map((opt) => (
                            <button
                              key={opt.id}
                              type="button"
                              title={opt.hint}
                              onClick={() => setPaceMode(opt.id)}
                              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                                paceMode === opt.id
                                  ? 'bg-[#1B1F2B] text-[#F3F4F6]'
                                  : 'text-[#9CA3AF] hover:text-[#F3F4F6]'
                              }`}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>

                        <select
                          aria-label="Taal van het script"
                          value={language}
                          onChange={(e) => setLanguage(e.target.value as ScriptLanguage)}
                          className="rounded-lg border border-[#242938] bg-[#0D0F14] px-3 py-1.5 text-xs font-medium text-[#D1D5DB] outline-none focus:border-[#FF4D2D]/70 cursor-pointer"
                        >
                          <option value="auto" className="bg-[#141720]">Taal: Auto</option>
                          <option value="nl-NL" className="bg-[#141720]">Nederlands</option>
                          <option value="en-US" className="bg-[#141720]">Engels</option>
                        </select>
                      </div>

                      <button
                        type="button"
                        onClick={handleDirectScript}
                        disabled={isDirecting || !rawScript.trim()}
                        className="inline-flex items-center gap-2 rounded-lg border border-[#FF4D2D]/60 bg-[#FF4D2D]/15 px-4 py-2 text-xs font-semibold text-[#FF7B61] transition-colors hover:bg-[#FF4D2D] hover:text-white disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        {isDirecting ? (
                          <>
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            Regisseren...
                          </>
                        ) : (
                          <>
                            <Wand2 className="h-3.5 w-3.5" />
                            Regisseer script
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                )}
              </section>

              {/* Beat Timeline & Emotion Editor */}
              <section className="space-y-3">
                <div className="flex items-center justify-between gap-4">
                  <h2 className="font-display text-base font-semibold text-[#F3F4F6]">
                    Regietijdlijn
                  </h2>
                  <button
                    type="button"
                    onClick={() => setActiveTab('voices')}
                    className="text-xs font-medium text-[#9CA3AF] transition-colors hover:text-[#F3F4F6] underline-offset-4 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Stemmen aanpassen ({speakers.map((s) => `${s.name}: ${s.voice}`).join(' · ')})
                  </button>
                </div>

                {isDirecting ? (
                  <div className="space-y-2.5">
                    {Array.from({ length: 4 }).map((_, i) => (
                      <div
                        key={i}
                        className="rounded-xl border border-[#242938] bg-[#141720] p-4 studio-skeleton"
                      >
                        <div className="h-3 w-40 rounded bg-[#1B1F2B]" />
                        <div className="mt-3 h-4 w-4/5 rounded bg-[#1B1F2B]" />
                      </div>
                    ))}
                  </div>
                ) : (
                  <BeatEditor
                    beats={beats}
                    speakers={speakers}
                    beatTimings={beatTimings}
                    activeBeatId={activeBeatId}
                    hasAudio={Boolean(originalPcm)}
                    onUpdateBeat={handleUpdateBeat}
                    onMoveBeat={handleMoveBeat}
                    onDeleteBeat={handleDeleteBeat}
                    onAddBeat={handleAddBeat}
                    onSeekToBeat={handleSeekToBeat}
                    onEnsureSpeaker={handleEnsureSpeaker}
                  />
                )}
              </section>
            </div>

            {/* Right column: Sticky 9:16 Kinetic Preview & Audio Mastering */}
            <aside className="lg:sticky lg:top-24 lg:col-span-5 xl:col-span-4">
              <TikTokPreview
                title={title}
                speakers={speakers}
                beatTimings={beatTimings}
                waveformPeaks={waveformPeaks}
                hasAudio={Boolean(originalPcm)}
                isSynthesizing={isSynthesizing}
                isPlaying={isPlaying}
                currentTime={currentTime}
                duration={activeDuration}
                playbackRate={playbackRate}
                jumpCutEnabled={jumpCutEnabled}
                removedSeconds={trimmedResult?.removedSeconds ?? 0}
                cutsCount={trimmedResult?.cutsCount ?? 0}
                captionStyle={captionStyle}
                onTogglePlay={handleTogglePlay}
                onRestart={handleRestart}
                onSeek={handleSeek}
                onPlaybackRateChange={setPlaybackRate}
                onJumpCutToggle={setJumpCutEnabled}
                onCaptionStyleChange={setCaptionStyle}
                onSynthesize={handleSynthesize}
                canSynthesize={beats.some((b) => b.text.trim().length > 0)}
                isRenderingVideo={isRenderingVideo}
                renderedVideoUrl={renderedVideoUrl}
                onRenderVideo={handleRenderVideo}
              />
            </aside>
          </div>
        )}
      </main>

      {/* Completion / feedback toast */}
      {toastMsg && (
        <div
          role="status"
          className="fixed bottom-5 right-5 z-40 inline-flex items-center gap-2 rounded-xl border border-[#242938] bg-[#1B1F2B] px-4 py-2.5 text-xs font-medium text-[#F3F4F6] shadow-xl"
        >
          <Check className="h-3.5 w-3.5 text-[#FF4D2D] shrink-0" />
          <span>{toastMsg}</span>
        </div>
      )}
    </div>
  );
}
