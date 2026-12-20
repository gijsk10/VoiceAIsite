export type PaceMode = 'tiktok' | 'normal' | 'dramatic';

export type ScriptLanguage = 'auto' | 'nl-NL' | 'en-US';

export type VoiceId = 'Puck' | 'Kore' | 'Charon' | 'Fenrir' | 'Zephyr';

export type CaptionStyle = 'bold-hook' | 'subtitle' | 'dialogue';

export interface ScriptBeat {
  id: string;
  speaker: string;
  text: string;
  emotion: string;
  style: string;
}

export interface SpeakerConfig {
  name: string;
  voice: VoiceId;
  tone: string;
}

export interface VoiceOption {
  id: VoiceId;
  label: string;
  character: string;
  bestFor: string;
  sampleLine: string;
  defaultStyle: string;
}

export interface EmotionPreset {
  label: string;
  style: string;
}

export interface VocalCue {
  token: string;
  label: string;
  description: string;
}

export interface BeatTiming {
  beatId: string;
  speaker: string;
  text: string;
  cleanWords: string[];
  emotion: string;
  startSec: number;
  endSec: number;
  wordTimings: Array<{
    word: string;
    startSec: number;
    endSec: number;
  }>;
}

export interface DirectScriptResponse {
  title: string;
  mode: 'monologue' | 'dialogue';
  beats: Array<{
    speaker: string;
    text: string;
    emotion: string;
    style: string;
  }>;
  speakers: Array<{
    name: string;
    suggestedVoice: VoiceId;
    tone: string;
  }>;
}

export interface SynthesizeSpeechResponse {
  audioBase64: string;
  mimeType: string;
  sampleRate: number;
}
