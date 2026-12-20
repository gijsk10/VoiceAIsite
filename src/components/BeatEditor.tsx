import { useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Plus, SlidersHorizontal, Trash2 } from 'lucide-react';
import { EMOTION_PRESETS, VOCAL_CUES } from '../data/presets';
import type { BeatTiming, ScriptBeat, SpeakerConfig } from '../types';
import { formatTimecode } from '../utils/audioEngine';

interface BeatEditorProps {
  beats: ScriptBeat[];
  speakers: SpeakerConfig[];
  beatTimings: BeatTiming[];
  activeBeatId: string | null;
  hasAudio: boolean;
  onUpdateBeat: (id: string, patch: Partial<ScriptBeat>) => void;
  onMoveBeat: (index: number, direction: -1 | 1) => void;
  onDeleteBeat: (id: string) => void;
  onAddBeat: () => void;
  onSeekToBeat: (beatId: string) => void;
  onEnsureSpeaker: (name: string) => void;
}

export function BeatEditor({
  beats,
  speakers,
  beatTimings,
  activeBeatId,
  hasAudio,
  onUpdateBeat,
  onMoveBeat,
  onDeleteBeat,
  onAddBeat,
  onSeekToBeat,
  onEnsureSpeaker,
}: BeatEditorProps) {
  const [focusedBeatId, setFocusedBeatId] = useState<string | null>(null);
  const [expandedStyleId, setExpandedStyleId] = useState<string | null>(null);
  const textareaRefs = useRef<Record<string, HTMLTextAreaElement | null>>({});

  const timingMap = new Map(beatTimings.map((t) => [t.beatId, t]));

  const insertCue = (beat: ScriptBeat, cueToken: string) => {
    const el = textareaRefs.current[beat.id];
    const current = beat.text;
    if (el && typeof el.selectionStart === 'number') {
      const start = el.selectionStart;
      const end = el.selectionEnd;
      const before = current.slice(0, start);
      const after = current.slice(end);
      const needLeadingSpace = before.length > 0 && !/\s$/.test(before);
      const needTrailingSpace = after.length > 0 && !/^\s/.test(after);
      const insert = `${needLeadingSpace ? ' ' : ''}${cueToken}${needTrailingSpace ? ' ' : ''}`;
      const nextText = `${before}${insert}${after}`;
      onUpdateBeat(beat.id, { text: nextText });
      requestAnimationFrame(() => {
        el.focus();
        const cursor = start + insert.length;
        el.setSelectionRange(cursor, cursor);
      });
    } else {
      const sep = current.length > 0 && !/\s$/.test(current) ? ' ' : '';
      onUpdateBeat(beat.id, { text: `${current}${sep}${cueToken}` });
    }
  };

  const handleEmotionChange = (beat: ScriptBeat, emotionLabel: string) => {
    const preset = EMOTION_PRESETS.find((e) => e.label === emotionLabel);
    onUpdateBeat(beat.id, {
      emotion: emotionLabel,
      style: preset ? preset.style : beat.style,
    });
  };

  const speakerColorIndex = (name: string) => {
    const idx = speakers.findIndex((s) => s.name.toLowerCase() === name.toLowerCase());
    return idx >= 0 ? idx % 2 : 0;
  };

  if (beats.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-[#242938] bg-[#141720]/50 px-6 py-12 text-center">
        <p className="font-display text-lg font-semibold text-[#F3F4F6]">Nog geen beats in dit script</p>
        <p className="mx-auto mt-1.5 max-w-md text-sm text-[#9CA3AF]">
          Plak hierboven een script uit Claude en klik op Regisseer script, of kies een voorbeeld om meteen te starten.
        </p>
        <button
          type="button"
          onClick={onAddBeat}
          className="mt-5 inline-flex items-center gap-2 rounded-lg border border-[#242938] bg-[#1B1F2B] px-4 py-2 text-sm font-medium text-[#F3F4F6] transition-colors hover:border-[#3A4258] whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Plus className="h-4 w-4" />
          Eerste regel toevoegen
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-2.5">
      {beats.map((beat, index) => {
        const timing = timingMap.get(beat.id);
        const isActive = activeBeatId === beat.id;
        const isFocused = focusedBeatId === beat.id;
        const isStyleOpen = expandedStyleId === beat.id;
        const speakerIdx = speakerColorIndex(beat.speaker);

        return (
          <div
            key={beat.id}
            className={`group rounded-xl border transition-colors ${
              isActive
                ? 'border-[#FF4D2D]/70 bg-[#1B1F2B]'
                : isFocused
                  ? 'border-[#333B52] bg-[#181C27]'
                  : 'border-[#242938] bg-[#141720] hover:border-[#2E3548]'
            }`}
          >
            {/* Top control row */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#242938]/80 px-4 py-2.5">
              <div className="flex flex-wrap items-center gap-3 min-w-0">
                <button
                  type="button"
                  onClick={() => hasAudio && onSeekToBeat(beat.id)}
                  disabled={!hasAudio}
                  title={hasAudio ? 'Spring naar dit moment' : 'Spreek eerst in voor tijdcodes'}
                  className={`font-mono text-xs tabular-nums transition-colors whitespace-nowrap shrink-0 ${
                    hasAudio
                      ? isActive
                        ? 'text-[#FF4D2D] font-semibold cursor-pointer'
                        : 'text-[#9CA3AF] hover:text-[#F3F4F6] cursor-pointer'
                      : 'text-[#6B7280] cursor-default'
                  }`}
                >
                  {String(index + 1).padStart(2, '0')}
                  {timing ? ` · ${formatTimecode(timing.startSec)}` : ''}
                </button>

                <span aria-hidden="true" className="text-[#2E3548] text-xs select-none">
                  /
                </span>

                <select
                  aria-label={`Spreker voor regel ${index + 1}`}
                  value={beat.speaker}
                  onChange={(e) => {
                    onEnsureSpeaker(e.target.value);
                    onUpdateBeat(beat.id, { speaker: e.target.value });
                  }}
                  className={`rounded-md border border-transparent bg-transparent py-0.5 pr-1 text-xs font-semibold outline-none transition-colors hover:bg-[#242938]/60 focus:border-[#3A4258] cursor-pointer ${
                    speakerIdx === 0 ? 'text-[#F3F4F6]' : 'text-[#F59E0B]'
                  }`}
                >
                  {speakers.map((s) => (
                    <option key={s.name} value={s.name} className="bg-[#141720] text-[#F3F4F6]">
                      {s.name}
                    </option>
                  ))}
                  {!speakers.some((s) => s.name === beat.speaker) && (
                    <option value={beat.speaker} className="bg-[#141720] text-[#F3F4F6]">
                      {beat.speaker}
                    </option>
                  )}
                </select>

                <span aria-hidden="true" className="text-[#2E3548] text-xs select-none">
                  ·
                </span>

                <select
                  aria-label={`Emotie voor regel ${index + 1}`}
                  value={
                    EMOTION_PRESETS.some((p) => p.label === beat.emotion) ? beat.emotion : '__custom__'
                  }
                  onChange={(e) => {
                    if (e.target.value !== '__custom__') {
                      handleEmotionChange(beat, e.target.value);
                    }
                  }}
                  className="rounded-md border border-transparent bg-transparent py-0.5 pr-1 text-xs font-medium text-[#9CA3AF] outline-none transition-colors hover:bg-[#242938]/60 hover:text-[#F3F4F6] focus:border-[#3A4258] cursor-pointer"
                >
                  {!EMOTION_PRESETS.some((p) => p.label === beat.emotion) && (
                    <option value="__custom__" className="bg-[#141720] text-[#F3F4F6]">
                      {beat.emotion}
                    </option>
                  )}
                  {EMOTION_PRESETS.map((preset) => (
                    <option key={preset.label} value={preset.label} className="bg-[#141720] text-[#F3F4F6]">
                      {preset.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center gap-0.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setExpandedStyleId(isStyleOpen ? null : beat.id)}
                  title="Regie-aanwijzing aanpassen"
                  aria-label="Regie-aanwijzing aanpassen"
                  className={`rounded-md p-1.5 transition-colors cursor-pointer ${
                    isStyleOpen
                      ? 'bg-[#242938] text-[#F59E0B]'
                      : 'text-[#6B7280] hover:bg-[#242938]/70 hover:text-[#F3F4F6]'
                  }`}
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => onMoveBeat(index, -1)}
                  disabled={index === 0}
                  title="Omhoog"
                  aria-label="Regel omhoog verplaatsen"
                  className="rounded-md p-1.5 text-[#6B7280] transition-colors hover:bg-[#242938]/70 hover:text-[#F3F4F6] disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
                >
                  <ArrowUp className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => onMoveBeat(index, 1)}
                  disabled={index === beats.length - 1}
                  title="Omlaag"
                  aria-label="Regel omlaag verplaatsen"
                  className="rounded-md p-1.5 text-[#6B7280] transition-colors hover:bg-[#242938]/70 hover:text-[#F3F4F6] disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
                >
                  <ArrowDown className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => onDeleteBeat(beat.id)}
                  title="Verwijder regel"
                  aria-label="Regel verwijderen"
                  className="rounded-md p-1.5 text-[#6B7280] transition-colors hover:bg-[#FF4D2D]/15 hover:text-[#FF4D2D] cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            {/* Editable spoken line */}
            <div className="px-4 py-3">
              <textarea
                ref={(el) => {
                  textareaRefs.current[beat.id] = el;
                }}
                value={beat.text}
                rows={Math.max(1, Math.min(4, Math.ceil(beat.text.length / 68)))}
                onFocus={() => setFocusedBeatId(beat.id)}
                onBlur={() => setFocusedBeatId((cur) => (cur === beat.id ? null : cur))}
                onChange={(e) => onUpdateBeat(beat.id, { text: e.target.value })}
                placeholder="Typ wat er gezegd wordt..."
                className="w-full resize-none bg-transparent text-[15px] leading-relaxed text-[#F3F4F6] placeholder:text-[#6B7280] outline-none"
              />

              {/* Expanded custom acting style */}
              {isStyleOpen && (
                <div className="mt-2.5 border-t border-[#242938]/80 pt-2.5">
                  <label className="block text-xs text-[#9CA3AF]">
                    Regie-aanwijzing (Engels geeft de scherpste stemexpressie)
                  </label>
                  <input
                    type="text"
                    value={beat.style}
                    onChange={(e) => onUpdateBeat(beat.id, { style: e.target.value })}
                    placeholder="bijv. Fast breathless hook, smiling energy, crisp emphasis"
                    className="mt-1.5 w-full rounded-lg border border-[#242938] bg-[#0D0F14] px-3 py-1.5 text-xs text-[#F3F4F6] placeholder:text-[#6B7280] outline-none focus:border-[#FF4D2D]/70"
                  />
                </div>
              )}

              {/* Vocal cue quick insert strip (shown when focused or active or subtle on hover) */}
              <div
                className={`mt-2 flex flex-wrap items-center gap-1.5 transition-opacity ${
                  isFocused || isActive ? 'opacity-100' : 'opacity-55 group-hover:opacity-100'
                }`}
              >
                <span className="mr-1 text-[11px] text-[#6B7280]">Cue:</span>
                {VOCAL_CUES.map((cue) => (
                  <button
                    key={cue.token}
                    type="button"
                    title={cue.description}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      insertCue(beat, cue.token);
                    }}
                    className="rounded-md border border-[#242938] bg-[#0D0F14]/70 px-2 py-0.5 font-mono text-[11px] text-[#D1D5DB] transition-colors hover:border-[#F59E0B]/60 hover:text-[#F59E0B] whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {cue.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        );
      })}

      <button
        type="button"
        onClick={onAddBeat}
        className="flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-[#242938] py-2.5 text-sm font-medium text-[#9CA3AF] transition-colors hover:border-[#3A4258] hover:text-[#F3F4F6] whitespace-nowrap cursor-pointer"
      >
        <Plus className="h-4 w-4" />
        Regel toevoegen
      </button>
    </div>
  );
}
