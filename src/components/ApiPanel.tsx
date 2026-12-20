import { useEffect, useState } from 'react';
import { Check, Copy, ExternalLink } from 'lucide-react';

interface HealthPayload {
  status: string;
  videoRendering: boolean;
  resolution: string;
  authRequired: boolean;
  voices: string[];
  docs: {
    llmsTxt: string;
    openApi: string;
  };
}

export function ApiPanel() {
  const [health, setHealth] = useState<HealthPayload | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const llmsUrl = `${origin}/llms.txt`;
  const openApiUrl = `${origin}/openapi.json`;
  const createVideoUrl = `${origin}/api/v1/create-video`;

  useEffect(() => {
    fetch('/api/v1/health')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: HealthPayload | null) => {
        if (data) setHealth(data);
      })
      .catch(() => undefined);
  }, []);

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 2000);
    } catch {
      // Fallback ignored in restricted clipboard contexts
    }
  };

  const authNote = health?.authRequired
    ? 'Authorization: Bearer <TEMPOVOICE_API_TOKEN>'
    : 'Geen extra API-token nodig (direct te gebruiken)';

  const claudePrompt = `Gebruik mijn geautomatiseerde video-studio op ${origin} om een complete 9:16 TikTok-video te maken.

1. Lees eerst de instructies op ${llmsUrl} (of ${openApiUrl}).
2. Stuur een POST-verzoek naar ${createVideoUrl} met JSON:
{
  "rawScript": "<plak hier het script>",
  "title": "<korte titel>",
  "paceMode": "tiktok",
  "mode": "auto",
  "language": "nl-NL",
  "captionStyle": "bold-hook",
  "jumpCuts": true,
  "speed": 1.05
}${health?.authRequired ? '\n3. Voeg header "Authorization: Bearer <TEMPOVOICE_API_TOKEN>" toe.' : ''}
${health?.authRequired ? '4.' : '3.'} Geef mij daarna de directe downloadlinks terug uit het antwoord (files.videoUrl, files.audioUrl en files.srtUrl).`;

  const curlExample = `curl -X POST "${createVideoUrl}" \\
  -H "Content-Type: application/json" \\${health?.authRequired ? '\n  -H "Authorization: Bearer $TEMPOVOICE_API_TOKEN" \\' : ''}
  -d '{
    "rawScript": "Stop even met scrollen! Dit verandert hoe je elke video maakt.",
    "title": "Stop met scrollen",
    "paceMode": "tiktok",
    "captionStyle": "bold-hook",
    "jumpCuts": true,
    "speed": 1.05
  }'`;

  const endpoints = [
    {
      method: 'GET',
      path: '/llms.txt',
      desc: 'Leesbare uitleg speciaal voor AI-agents zoals Claude.',
    },
    {
      method: 'GET',
      path: '/openapi.json',
      desc: 'Volledige OpenAPI 3.1-specificatie voor automatische koppelingen.',
    },
    {
      method: 'POST',
      path: '/api/v1/create-video',
      desc: 'Volledige pipeline: script regisseren, inspreken, jump-cuts en 9:16 MP4 renderen.',
    },
    {
      method: 'GET',
      path: '/api/v1/jobs/:id',
      desc: 'Status, duur, beats en downloadlinks van een aangemaakte video-job.',
    },
    {
      method: 'GET',
      path: '/api/v1/jobs/:id/video.mp4',
      desc: 'Directe download van de gerenderde 1080×1920 MP4-video.',
    },
    {
      method: 'GET',
      path: '/api/v1/jobs/:id/audio.wav',
      desc: '24 kHz mono WAV-voiceover (inclusief jump-cuts als actief).',
    },
    {
      method: 'GET',
      path: '/api/v1/jobs/:id/captions.srt',
      desc: 'Gesynchroniseerde SRT-ondertiteling (ook .ass beschikbaar).',
    },
  ];

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#242938] pb-5">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-[#F3F4F6]">
            Automatisering voor Claude & AI-agents
          </h1>
          <p className="mt-1 max-w-2xl text-sm text-[#9CA3AF]">
            Stuur je script rechtstreeks vanuit Claude, Make, n8n of een eigen script naar de cloud-API. De server regisseert, spreekt in, knipt stiltes weg en rendert een kant-en-klare 9:16 MP4-video zonder dat je laptop aan hoeft te staan.
          </p>
        </div>

        <div className="flex items-center gap-3 text-xs text-[#9CA3AF]">
          <span className="tabular-nums">{health?.resolution || '1080×1920 (9:16)'}</span>
          <span aria-hidden="true">·</span>
          <span>
            {health?.authRequired ? 'Bearer-beveiliging actief' : 'Open toegang (optioneel token via Secrets)'}
          </span>
        </div>
      </div>

      {/* Discovery links + quick copy */}
      <div className="grid gap-4 md:grid-cols-3">
        {[
          { key: 'llms', label: 'AI-instructies (llms.txt)', url: llmsUrl, hint: 'Geef deze link direct aan Claude' },
          { key: 'openapi', label: 'OpenAPI 3.1 schema', url: openApiUrl, hint: 'Voor MCP, n8n, Make of Custom Tools' },
          { key: 'create', label: 'Video-endpoint (POST)', url: createVideoUrl, hint: 'Één call → MP4 + WAV + SRT/ASS' },
        ].map((item) => (
          <div
            key={item.key}
            className="flex flex-col justify-between rounded-xl border border-[#242938] bg-[#141720] p-4"
          >
            <div>
              <p className="text-sm font-semibold text-[#F3F4F6]">{item.label}</p>
              <p className="mt-0.5 text-xs text-[#9CA3AF]">{item.hint}</p>
              <p className="mt-3 truncate font-mono text-xs text-[#D1D5DB]">{item.url}</p>
            </div>
            <div className="mt-4 flex items-center gap-2">
              <button
                type="button"
                onClick={() => void copyText(item.key, item.url)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#242938] bg-[#1B1F2B] px-3 py-1.5 text-xs font-medium text-[#F3F4F6] transition-colors hover:border-[#FF4D2D]/60 whitespace-nowrap cursor-pointer"
              >
                {copiedKey === item.key ? (
                  <Check className="h-3.5 w-3.5 text-[#FF4D2D]" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                {copiedKey === item.key ? 'Gekopieerd' : 'Kopieer link'}
              </button>
              {item.key !== 'create' && (
                <a
                  href={item.url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs text-[#9CA3AF] transition-colors hover:text-[#F3F4F6] whitespace-nowrap"
                >
                  Open
                  <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </div>
          </div>
        ))}
      </div>

      {/* Ready-to-paste Claude prompt */}
      <section className="rounded-2xl border border-[#242938] bg-[#141720] p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-semibold text-[#F3F4F6]">
              Klaar-voor-gebruik prompt voor Claude
            </h2>
            <p className="text-xs text-[#9CA3AF]">
              Kopieer en plak dit rechtstreeks in een chat met Claude (of een MCP-/tool-omgeving met web/HTTP-toegang).
            </p>
          </div>
          <button
            type="button"
            onClick={() => void copyText('prompt', claudePrompt)}
            className="inline-flex items-center gap-2 rounded-lg bg-[#FF4D2D] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#FF6347] whitespace-nowrap cursor-pointer"
          >
            {copiedKey === 'prompt' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
            {copiedKey === 'prompt' ? 'Prompt gekopieerd' : 'Kopieer prompt'}
          </button>
        </div>
        <pre className="mt-4 overflow-x-auto rounded-xl border border-[#242938] bg-[#0D0F14] p-4 font-mono text-xs leading-relaxed text-[#E5E7EB]">
          {claudePrompt}
        </pre>
      </section>

      {/* Endpoint reference table */}
      <section>
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="font-display text-base font-semibold text-[#F3F4F6]">Overzicht van endpoints</h2>
          <span className="text-xs text-[#9CA3AF]">{authNote}</span>
        </div>

        <div className="overflow-x-auto rounded-xl border border-[#242938] bg-[#141720]">
          <table className="w-full min-w-[600px] border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-[#242938] text-xs font-medium text-[#9CA3AF]">
                <th className="px-4 py-3 w-20">Methode</th>
                <th className="px-4 py-3">Pad</th>
                <th className="px-4 py-3">Beschrijving</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#242938]">
              {endpoints.map((ep) => (
                <tr key={ep.path} className="hover:bg-[#1B1F2B]/50 transition-colors">
                  <td className="px-4 py-3 font-mono text-xs font-semibold text-[#F59E0B]">{ep.method}</td>
                  <td className="px-4 py-3 font-mono text-xs text-[#F3F4F6] whitespace-nowrap">{ep.path}</td>
                  <td className="px-4 py-3 text-xs text-[#D1D5DB]">{ep.desc}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Curl example */}
      <section className="rounded-2xl border border-[#242938] bg-[#141720] p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-semibold text-[#F3F4F6]">Voorbeeldverzoek (cURL)</h2>
            <p className="text-xs text-[#9CA3AF]">
              Werkt vanuit elke cloud-omgeving, webhook, n8n, Make of GitHub Actions. Gegenereerde bestanden blijven 2 uur beschikbaar.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void copyText('curl', curlExample)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#242938] bg-[#1B1F2B] px-3 py-1.5 text-xs font-medium text-[#F3F4F6] transition-colors hover:border-[#3A4258] whitespace-nowrap cursor-pointer"
          >
            {copiedKey === 'curl' ? <Check className="h-3.5 w-3.5 text-[#FF4D2D]" /> : <Copy className="h-3.5 w-3.5" />}
            {copiedKey === 'curl' ? 'Gekopieerd' : 'Kopieer cURL'}
          </button>
        </div>
        <pre className="mt-4 overflow-x-auto rounded-xl border border-[#242938] bg-[#0D0F14] p-4 font-mono text-xs leading-relaxed text-[#E5E7EB]">
          {curlExample}
        </pre>
      </section>

      {/* Beveiligingstip */}
      <p className="text-xs text-[#9CA3AF]">
        Tip voor een publieke URL: wil je dat alleen jouw eigen Claude-koppeling video&apos;s kan aanmaken, voeg dan een optionele geheime waarde <span className="font-mono text-[#D1D5DB]">TEMPOVOICE_API_TOKEN</span> toe in <span className="text-[#D1D5DB]">Settings &gt; Secrets</span>. Alle <span className="font-mono text-[#D1D5DB]">/api/v1/*</span>-aanroepen vragen dan automatisch om dat token.
      </p>
    </div>
  );
}
