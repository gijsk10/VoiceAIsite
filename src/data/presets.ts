import type { EmotionPreset, PaceMode, ScriptBeat, SpeakerConfig, VocalCue, VoiceOption } from '../types';

export const VOICE_OPTIONS: VoiceOption[] = [
  {
    id: 'Puck',
    label: 'Puck',
    character: 'Energiek & vlot',
    bestFor: 'TikTok-hooks, tech, snelle feiten',
    sampleLine: 'Stop met scrollen! <breath> Dit verandert letterlijk hoe je elke video begint.',
    defaultStyle: 'Fast, upbeat, punchy creator energy, crisp smile in the voice',
  },
  {
    id: 'Kore',
    label: 'Kore',
    character: 'Helder & zelfverzekerd',
    bestFor: 'Uitleg, storytelling, scherpe dialoog',
    sampleLine: 'Eerlijk gezegd? |ja| Ik dacht eerst ook dat dit onmogelijk was, totdat ik het testte.',
    defaultStyle: 'Warm, articulate, confident modern storyteller with snappy timing',
  },
  {
    id: 'Charon',
    label: 'Charon',
    character: 'Laag & meeslepend',
    bestFor: 'Mysterie, docu-hooks, plottwists',
    sampleLine: 'Niemand keek naar het tweede bericht. <breath> En dat was hun grootste fout.',
    defaultStyle: 'Deep, calm, grounded suspense narrator with intimate authority',
  },
  {
    id: 'Fenrir',
    label: 'Fenrir',
    character: 'Krachtig & intens',
    bestFor: 'Hot takes, motivatie, drama',
    sampleLine: 'Nee, serieus! <gasp> Waarom doet iedereen alsof dit normaal is?!',
    defaultStyle: 'Bold, passionate, intense delivery with sharp emphasis',
  },
  {
    id: 'Zephyr',
    label: 'Zephyr',
    character: 'Speels & luchtig',
    bestFor: 'Humor, reacties, luchtige dialogen',
    sampleLine: 'Oké oké, <laugh> ik geef het toe: dit ging totaal niet volgens plan.',
    defaultStyle: 'Light, playful, breezy conversational tone with natural amusement',
  },
];

export const EMOTION_PRESETS: EmotionPreset[] = [
  { label: 'Explosieve hook', style: 'Fast breathless hook, excited upward energy, sharp emphasis to stop the scroll' },
  { label: 'Enthousiast', style: 'High energy, smiling bright tone, fast punchy momentum' },
  { label: 'Urgent', style: 'Rapid urgent delivery, leaning forward, sharp clear consonants' },
  { label: 'Geschrokken', style: 'Sudden disbelief, wide-eyed surprise, sharp pitch lift' },
  { label: 'Gefluisterd', style: 'Low hushed whisper, conspiratorial secret, intimate close-mic tension' },
  { label: 'Sarcasme', style: 'Dry sarcastic amusement, slight smirk, crisp ironic timing' },
  { label: 'Lachend', style: 'Lightly chuckling through the line, joyful playful energy' },
  { label: 'Warm', style: 'Warm genuine empathy, calm steady warmth, trustworthy voice' },
  { label: 'Spannend', style: 'Tight suspenseful delivery, controlled breath, dramatic anticipation' },
  { label: 'Rustig', style: 'Relaxed composed clarity, effortless conversational cadence' },
];

export const VOCAL_CUES: VocalCue[] = [
  { token: '<breath>', label: 'Adem', description: 'Korte natuurlijke ademhaal' },
  { token: '<laugh>', label: 'Lach', description: 'Korte lach of grinnik' },
  { token: '<gasp>', label: 'Gasp', description: 'Geschrokken inademing' },
  { token: '|ja|', label: '|ja|', description: 'Korte instemmende reactie' },
  { token: '|echt?|', label: '|echt?|', description: 'Verbaasde onderbreking' },
  { token: '|mhm|', label: '|mhm|', description: 'Luisterreactie in dialoog' },
];

export const PACE_OPTIONS: Array<{ id: PaceMode; label: string; hint: string }> = [
  { id: 'tiktok', label: 'TikTok Snel', hint: 'Korte beats, geen dode stiltes' },
  { id: 'normal', label: 'Normaal', hint: 'Vlot en natuurlijk gesprek' },
  { id: 'dramatic', label: 'Dramatisch', hint: 'Opbouw, spanning en adem' },
];

export interface SampleScript {
  id: string;
  label: string;
  kind: string;
  rawScript: string;
  title: string;
  speakers: SpeakerConfig[];
  beats: ScriptBeat[];
}

export const SAMPLE_SCRIPTS: SampleScript[] = [
  {
    id: 'tiktok-hook',
    label: 'Snelle solo-hook',
    kind: 'Monoloog',
    title: 'Waarom 90% in 3 seconden wegswiped',
    rawScript: `Stop even met scrollen! Weet je waarom bijna niemand jouw video afkijkt?
Het ligt niet aan je camera. En ook niet aan het algoritme.
Het ligt aan die eerste twee seconden stilte voordat je begint met praten.
Mensen beslissen binnen een oogwenk of je energie klopt.
Dus gooi dat "hoi allemaal" eruit. Start midden in de actie. Kijk maar wat er dan gebeurt.`,
    speakers: [
      { name: 'Verteller', voice: 'Puck', tone: 'Energieke creator-stem' },
    ],
    beats: [
      {
        id: 'b-hook-1',
        speaker: 'Verteller',
        text: 'Stop even met scrollen! <breath> Weet je waarom bijna niemand jouw video afkijkt?',
        emotion: 'Explosieve hook',
        style: 'Fast breathless hook, excited upward energy, sharp emphasis to stop the scroll',
      },
      {
        id: 'b-hook-2',
        speaker: 'Verteller',
        text: 'Het ligt niet aan je camera. En ook niet aan het algoritme.',
        emotion: 'Urgent',
        style: 'Crisp rapid delivery, confident myth-busting punch on each negation',
      },
      {
        id: 'b-hook-3',
        speaker: 'Verteller',
        text: '<gasp> Het ligt aan die eerste twee seconden stilte voordat je begint.',
        emotion: 'Geschrokken',
        style: 'Sudden reveal, tight lean-in emphasis, sharp rhythmic pacing',
      },
      {
        id: 'b-hook-4',
        speaker: 'Verteller',
        text: 'Mensen beslissen binnen één oogwenk of jouw energie klopt.',
        emotion: 'Warm',
        style: 'Direct honest clarity, punchy pace, engaging conviction',
      },
      {
        id: 'b-hook-5',
        speaker: 'Verteller',
        text: 'Dus gooi dat "hoi allemaal" eruit! <laugh> Start midden in de actie.',
        emotion: 'Lachend',
        style: 'Playful cheeky smirk, brisk upbeat tempo, crisp punchline finish',
      },
    ],
  },
  {
    id: 'dialogue-twist',
    label: 'Scherpe dialoog',
    kind: '2 sprekers',
    title: 'Als je vriend een dom idee heeft',
    rawScript: `Daan: Bro, ik ga morgen mijn baan opzeggen en een podcast over kaas beginnen.
Lotte: Wacht wat? Een podcast over kaas? Ben je serieus?
Daan: Ja man, ik heb al een microfoon besteld en alles!
Lotte: O nee, en wie gaat daar precies naar luisteren dan?
Daan: Nou... jij natuurlijk. Jij bent mijn eerste gast.
Lotte: Oh fantastisch, ik schuif meteen mijn agenda leeg.`,
    speakers: [
      { name: 'Daan', voice: 'Puck', tone: 'Overenthousiaste dromer' },
      { name: 'Lotte', voice: 'Kore', tone: 'Nuchtere, sarcastische vriendin' },
    ],
    beats: [
      {
        id: 'b-dlg-1',
        speaker: 'Daan',
        text: '<breath> Bro, ik zeg morgen mijn baan op voor een podcast over kaas.',
        emotion: 'Enthousiast',
        style: 'Hyper-confident, fast excited announcement, zero hesitation',
      },
      {
        id: 'b-dlg-2',
        speaker: 'Lotte',
        text: '<gasp> Wacht wat? |echt?| Ben je nou helemaal serieus?',
        emotion: 'Geschrokken',
        style: 'Disbelief, quick sharp pitch lift, comedic reaction timing',
      },
      {
        id: 'b-dlg-3',
        speaker: 'Daan',
        text: '|ja| man! Ik heb al een microfoon besteld en alles.',
        emotion: 'Enthousiast',
        style: 'Proud, breezy youthful energy, grinning while talking',
      },
      {
        id: 'b-dlg-4',
        speaker: 'Lotte',
        text: 'Oké, <laugh> en wie gaat daar precies naar luisteren dan?',
        emotion: 'Sarcasme',
        style: 'Dry amused skepticism, crisp snappy punchline',
      },
      {
        id: 'b-dlg-5',
        speaker: 'Daan',
        text: 'Nou... jij natuurlijk. Jij bent mijn allereerste gast!',
        emotion: 'Lachend',
        style: 'Cheeky playful grin, quick charming bounce',
      },
      {
        id: 'b-dlg-6',
        speaker: 'Lotte',
        text: 'Oh fantastisch, ik schuif meteen mijn hele agenda leeg.',
        emotion: 'Sarcasme',
        style: 'Deadpan sarcastic perfection, snappy ending beat',
      },
    ],
  },
  {
    id: 'mini-story',
    label: 'Mysterie mini-verhaal',
    kind: 'Monoloog',
    title: 'Het bericht om 03:14',
    rawScript: `Om drie uur veertien ging mijn telefoon af. Ik lag al uren te slapen.
Op het scherm stond één naam. Mijn eigen naam.
Ik opende het bericht met trillende handen.
Er stonden maar vier woorden in: kijk niet uit het raam.
En toen... hoorde ik heel zachtjes iets tegen het glas tikken.`,
    speakers: [
      { name: 'Verteller', voice: 'Charon', tone: 'Spannende nachtverteller' },
    ],
    beats: [
      {
        id: 'b-mys-1',
        speaker: 'Verteller',
        text: 'Om drie uur veertien ging mijn telefoon af. <breath> Ik sliep al uren.',
        emotion: 'Spannend',
        style: 'Low controlled suspense, tight forward pull, crisp late-night intimacy',
      },
      {
        id: 'b-mys-2',
        speaker: 'Verteller',
        text: 'Op het scherm stond één naam... mijn eigen naam.',
        emotion: 'Gefluisterd',
        style: 'Hushed chilling whisper, slow reveal on the last three words',
      },
      {
        id: 'b-mys-3',
        speaker: 'Verteller',
        text: '<gasp> Er stonden maar vier woorden in: kijk niet uit het raam.',
        emotion: 'Geschrokken',
        style: 'Tense startled urgency, close-mic breathlessness',
      },
      {
        id: 'b-mys-4',
        speaker: 'Verteller',
        text: 'En toen hoorde ik heel zachtjes iets tegen het glas tikken.',
        emotion: 'Gefluisterd',
        style: 'Spine-tingling quiet tension, razor-sharp ending',
      },
    ],
  },
];
