import { useState } from 'react';
import { Loader2, Play, Square, UserPlus } from 'lucide-react';
import { VOICE_OPTIONS } from '../data/presets';
import type { ScriptLanguage, SpeakerConfig, VoiceId } from '../types';

interface VoicesPanelProps {
  speakers: SpeakerConfig[];
  language: ScriptLanguage;
  onUpdateSpeaker: (index: number, patch: Partial<SpeakerConfig>) => void;
  onAddSpeaker: () => void;
  onError: (msg: string | null) => void;
}

export function VoicesPanel({
  speakers,
  language,
  onUpdateSpeaker,
  onAddSpeaker,
  onError,
}: VoicesPanelProps) {
  const [previewingVoice, setPreviewingVoice] = useState<VoiceId | null>(null);
  const [playingVoice, setPlayingVoice] = useState<VoiceId | null>(null);
  const [audioEl, setAudioEl] = useState<HTMLAudioElement | null>(null);

  const stopPreview = () => {
    if (audioEl) {
      audioEl.pause();
      audioEl.currentTime = 0;
    }
    setPlayingVoice(null);
  };

  const handleAudition = async (voiceId: VoiceId) => {
    if (playingVoice === voiceId) {
      stopPreview();
      return;
    }
    stopPreview();
    onError(null);
    setPreviewingVoice(voiceId);

    const option = VOICE_OPTIONS.find((v) => v.id === voiceId);
    try {
      const response = await fetch('/api/preview-voice', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          voice: voiceId,
          sampleText: option?.sampleLine,
          style: option?.defaultStyle,
          language,
        }),
      });
      const data = (await response.json()) as { audioBase64?: string; error?: string };
      if (!response.ok || !data.audioBase64) {
        throw new Error(data.error || 'Kon voorbeeld niet afspelen.');
      }

      const audio = new Audio(`data:audio/wav;base64,${data.audioBase64}`);
      setAudioEl(audio);
      setPlayingVoice(voiceId);
      audio.onended = () => setPlayingVoice(null);
      audio.onerror = () => {
        setPlayingVoice(null);
        onError('Het audio-voorbeeld kon niet worden afgespeeld in deze browser.');
      };
      await audio.play();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Voorbeeld afspelen mislukt.');
    } finally {
      setPreviewingVoice(null);
    }
  };

  return (
    <div className="space-y-8">
      {/* Active script cast */}
      <section>
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#242938] pb-4">
          <div>
            <h1 className="font-display text-2xl font-bold tracking-tight text-[#F3F4F6]">
              Actieve sprekers
            </h1>
            <p className="mt-1 text-sm text-[#9CA3AF]">
              Koppel elke spreker uit je script aan een vaste stem. Voor dialogen werken contrasterende stemmen het best.
            </p>
          </div>
          {speakers.length < 4 && (
            <button
              type="button"
              onClick={onAddSpeaker}
              className="inline-flex items-center gap-2 rounded-lg border border-[#242938] bg-[#141720] px-3.5 py-2 text-xs font-medium text-[#F3F4F6] transition-colors hover:border-[#3A4258] whitespace-nowrap shrink-0 cursor-pointer"
            >
              <UserPlus className="h-3.5 w-3.5" />
              Spreker toevoegen
            </button>
          )}
        </div>

        <div className="mt-4 divide-y divide-[#242938] rounded-xl border border-[#242938] bg-[#141720]">
          {speakers.map((speaker, idx) => (
            <div
              key={`${speaker.name}-${idx}`}
              className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-4 min-w-0">
                <input
                  type="text"
                  value={speaker.name}
                  onChange={(e) => onUpdateSpeaker(idx, { name: e.target.value })}
                  aria-label="Naam spreker"
                  className="w-40 rounded-lg border border-[#242938] bg-[#0D0F14] px-3 py-1.5 text-sm font-semibold text-[#F3F4F6] outline-none focus:border-[#FF4D2D]/70"
                />
                <input
                  type="text"
                  value={speaker.tone}
                  onChange={(e) => onUpdateSpeaker(idx, { tone: e.target.value })}
                  placeholder="Korte rolomschrijving"
                  aria-label="Karakter of toon"
                  className="w-full sm:w-64 rounded-lg border border-transparent bg-transparent px-2 py-1.5 text-sm text-[#9CA3AF] outline-none focus:border-[#242938] focus:bg-[#0D0F14] focus:text-[#F3F4F6]"
                />
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <select
                  value={speaker.voice}
                  onChange={(e) => onUpdateSpeaker(idx, { voice: e.target.value as VoiceId })}
                  aria-label={`Stem voor ${speaker.name}`}
                  className="rounded-lg border border-[#242938] bg-[#0D0F14] px-3 py-1.5 text-sm font-medium text-[#F3F4F6] outline-none focus:border-[#FF4D2D]/70 cursor-pointer"
                >
                  {VOICE_OPTIONS.map((v) => (
                    <option key={v.id} value={v.id} className="bg-[#141720]">
                      {v.label} — {v.character}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => handleAudition(speaker.voice)}
                  disabled={previewingVoice === speaker.voice}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#242938] bg-[#1B1F2B] px-3 text-xs font-medium text-[#F3F4F6] transition-colors hover:border-[#FF4D2D]/60 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
                >
                  {previewingVoice === speaker.voice ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : playingVoice === speaker.voice ? (
                    <Square className="h-3 w-3 text-[#FF4D2D]" />
                  ) : (
                    <Play className="h-3 w-3 text-[#FF4D2D]" />
                  )}
                  Test
                </button>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Voice catalog */}
      <section>
        <div className="border-b border-[#242938] pb-3">
          <h2 className="font-display text-lg font-semibold text-[#F3F4F6]">Beschikbare stemmen</h2>
          <p className="mt-0.5 text-sm text-[#9CA3AF]">
            Beluister een kort Nederlands voorbeeld met echte ademhaling, emotie en intonatie.
          </p>
        </div>

        <div className="mt-4 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {VOICE_OPTIONS.map((voice) => {
            const isLoading = previewingVoice === voice.id;
            const isPlaying = playingVoice === voice.id;
            const assignedCount = speakers.filter((s) => s.voice === voice.id).length;

            return (
              <div
                key={voice.id}
                className="flex flex-col justify-between rounded-xl border border-[#242938] bg-[#141720] p-5"
              >
                <div>
                  <div className="flex items-baseline justify-between gap-2">
                    <h3 className="font-display text-lg font-bold text-[#F3F4F6]">{voice.label}</h3>
                    {assignedCount > 0 && (
                      <span className="text-xs font-medium text-[#F59E0B]">
                        {assignedCount === 1 ? 'Actief' : `${assignedCount}× actief`}
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 text-xs text-[#9CA3AF]">
                    {voice.character} · {voice.bestFor}
                  </p>
                  <p className="mt-3 text-sm leading-relaxed text-[#D1D5DB]">
                    “{voice.sampleLine.replace(/<[^>]+>/g, '').replace(/\|([^|]+)\|/g, '$1')}”
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => handleAudition(voice.id)}
                  disabled={isLoading}
                  className="mt-5 inline-flex w-full items-center justify-center gap-2 rounded-lg border border-[#242938] bg-[#1B1F2B] px-4 py-2 text-xs font-semibold text-[#F3F4F6] transition-colors hover:border-[#FF4D2D]/60 whitespace-nowrap cursor-pointer disabled:opacity-60"
                >
                  {isLoading ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      Voorbeeld maken...
                    </>
                  ) : isPlaying ? (
                    <>
                      <Square className="h-3.5 w-3.5 text-[#FF4D2D]" />
                      Stop voorbeeld
                    </>
                  ) : (
                    <>
                      <Play className="h-3.5 w-3.5 text-[#FF4D2D]" />
                      Luister voorbeeld
                    </>
                  )}
                </button>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
