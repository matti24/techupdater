import type { DB } from './db.ts';
import { getPref, setPref, nowIso, run, one } from './db.ts';

export const SEED_VERSION = 3;

export const DEFAULT_TOPICS = [
  {
    id: 'boerse',
    name: 'Börse & Märkte',
    description: 'Marktbewegende Ereignisse: Fusionen, Zahlen, Prognosen, Börsengänge, Regulierung, Kursbewegungen, Aussagen von Entscheidern.',
    keywords: ['stock', 'stocks', 'shares', 'shareholders', 'investors', 'Wall Street', 'Nasdaq', 'NYSE', 'S&P 500', 'Dow Jones', 'earnings', 'quarterly results', 'revenue', 'guidance', 'forecast', 'profit', 'valuation', 'market cap', 'market value', 'IPO', 'merger', 'merge', 'acquisition', 'acquire', 'buyout', 'takeover', 'deal', 'stake', 'funding round', 'SEC', 'antitrust', 'tariffs', 'Federal Reserve', 'interest rates', 'downgrade', 'upgrade', 'price target', 'analysts', 'buyback', 'dividend', 'Aktie', 'Aktien', 'Börse', 'Übernahme', 'Fusion', 'Quartalszahlen', 'Börsengang'],
  },
  {
    id: 'ki-modelle',
    name: 'KI-Modelle',
    description: 'Foundation- und Frontier-Modelle, Releases, Fähigkeiten, Preise, Gewichte.',
    keywords: ['LLM', 'large language model', 'language model', 'foundation model', 'frontier model', 'GPT', 'ChatGPT', 'Claude', 'Gemini', 'Gemma', 'Llama', 'Mistral', 'Qwen', 'DeepSeek', 'Grok', 'multimodal', 'reasoning model', 'model weights', 'context window', 'fine-tuning', 'post-training', 'pretraining', 'diffusion model', 'transformer', 'inference'],
  },
  {
    id: 'coding-agenten',
    name: 'Coding-Agenten',
    description: 'Agenten, die Software schreiben, prüfen und ausführen.',
    keywords: ['coding agent', 'coding agents', 'agentic coding', 'Codex', 'Claude Code', 'Copilot', 'Cursor', 'Gemini CLI', 'OpenHands', 'Cline', 'Aider', 'opencode', 'SWE-bench', 'Terminal-Bench', 'software engineering agent', 'code generation', 'agent mode', 'Devin', 'Jules', 'code review agent', 'vibe coding'],
  },
  {
    id: 'developer-tools',
    name: 'Developer Tools',
    description: 'IDEs, CLIs, SDKs, Sprachen, Build- und CI-Werkzeuge, Protokolle.',
    keywords: ['IDE', 'VS Code', 'Visual Studio Code', 'CLI', 'SDK', 'API', 'debugger', 'compiler', 'Rust', 'TypeScript', 'Python', 'npm', 'package manager', 'CI/CD', 'GitHub Actions', 'developer', 'developers', 'devtools', 'terminal', 'MCP', 'Model Context Protocol', 'LSP', 'WebAssembly', 'Kubernetes'],
  },
  {
    id: 'open-source',
    name: 'Open Source',
    description: 'Offene Modelle, Lizenzen, Community-Projekte und Infrastruktur.',
    keywords: ['open source', 'open-source', 'open weights', 'open-weight', 'openly licensed', 'Apache 2.0', 'MIT license', 'GPL', 'Hugging Face', 'Ollama', 'llama.cpp', 'vLLM', 'PyTorch', 'Linux', 'OSS', 'self-hosted', 'transformers library'],
  },
  {
    id: 'chips',
    name: 'Chips',
    description: 'GPUs, Beschleuniger, Halbleiterfertigung, Speicher, Rechenzentren.',
    keywords: ['GPU', 'GPUs', 'TPU', 'NPU', 'chip', 'chips', 'semiconductor', 'semiconductors', 'TSMC', 'NVIDIA', 'AMD', 'Intel', 'Blackwell', 'Rubin', 'Hopper', 'H100', 'H200', 'B200', 'GB200', 'GB300', 'MI300', 'MI350', 'MI355', 'accelerator', 'ASIC', 'wafer', 'fab', 'HBM', '2nm', '3nm', 'CUDA', 'ROCm', 'RISC-V', 'data center', 'datacenter', 'supercomputer', 'Trainium', 'lithography', 'ASML'],
  },
  {
    id: 'robotik',
    name: 'Robotik',
    description: 'Humanoide, Manipulation, autonome Systeme, Embodied AI.',
    keywords: ['robot', 'robots', 'robotics', 'humanoid', 'humanoids', 'Optimus', 'Figure AI', 'Boston Dynamics', 'Unitree', 'manipulation', 'embodied', 'autonomous vehicle', 'self-driving', 'Waymo', 'drone', 'drones', 'LeRobot', 'VLA', 'vision-language-action', 'ROS', 'quadruped', 'gripper', 'Isaac'],
  },
];

type EntitySeed = {
  id: string;
  type: 'person' | 'org' | 'project';
  name: string;
  aliases?: string[];
  role: string;
  topics: string[];
  homepage?: string;
  github?: string;
  x_handle?: string;
  ticker?: string;
  cik?: string;
  watched?: boolean;
  suggested?: boolean;
  reason?: string;
  evidence?: { method: string; url: string }[];
};

// X handles are stored as *unverified* hints. They are only attributed after the X API confirms the account (see connectors/x.ts).
export const DEFAULT_ENTITIES: EntitySeed[] = [
  { id: 'openai', type: 'org', name: 'OpenAI', role: 'KI-Labor (GPT, Codex)', topics: ['ki-modelle', 'coding-agenten'], homepage: 'https://openai.com', github: 'openai', x_handle: 'OpenAI', watched: true, evidence: [{ method: 'Offizieller Feed', url: 'https://openai.com/news/rss.xml' }] },
  { id: 'anthropic', type: 'org', name: 'Anthropic', role: 'KI-Labor (Claude, Claude Code)', topics: ['ki-modelle', 'coding-agenten'], homepage: 'https://www.anthropic.com', github: 'anthropics', x_handle: 'AnthropicAI', watched: true, evidence: [{ method: 'GitHub-Organisation', url: 'https://github.com/anthropics' }] },
  { id: 'google-deepmind', type: 'org', name: 'Google DeepMind', aliases: ['DeepMind'], role: 'KI-Forschung (Gemini)', topics: ['ki-modelle', 'robotik'], homepage: 'https://deepmind.google', x_handle: 'GoogleDeepMind', watched: true, evidence: [{ method: 'Offizieller Feed', url: 'https://deepmind.google/blog/rss.xml' }] },
  { id: 'google', type: 'org', name: 'Google', role: 'Plattform- und KI-Anbieter', topics: ['ki-modelle', 'developer-tools', 'chips'], homepage: 'https://blog.google', github: 'google', watched: false },
  { id: 'meta', type: 'org', name: 'Meta', aliases: ['Meta AI', 'FAIR'], role: 'Llama, PyTorch, Forschung', topics: ['ki-modelle', 'open-source'], homepage: 'https://ai.meta.com', github: 'facebookresearch', x_handle: 'AIatMeta', watched: true },
  { id: 'microsoft', type: 'org', name: 'Microsoft', role: 'GitHub, VS Code, Azure', topics: ['developer-tools', 'ki-modelle'], homepage: 'https://www.microsoft.com', github: 'microsoft', watched: false },
  { id: 'github', type: 'org', name: 'GitHub', role: 'Copilot, Actions, Plattform', topics: ['coding-agenten', 'developer-tools'], homepage: 'https://github.com', github: 'github', x_handle: 'github', watched: true, evidence: [{ method: 'Offizieller Changelog', url: 'https://github.blog/changelog/feed/' }] },
  { id: 'nvidia', type: 'org', name: 'NVIDIA', role: 'GPUs, CUDA, Robotik-Plattformen', topics: ['chips', 'robotik'], homepage: 'https://www.nvidia.com', github: 'NVIDIA', x_handle: 'nvidia', watched: true, evidence: [{ method: 'Offizieller Feed', url: 'https://blogs.nvidia.com/feed/' }] },
  { id: 'amd', type: 'org', name: 'AMD', role: 'GPUs/CPUs, ROCm', topics: ['chips'], homepage: 'https://www.amd.com', github: 'ROCm', watched: false },
  { id: 'intel', type: 'org', name: 'Intel', role: 'CPUs, Foundry', topics: ['chips'], homepage: 'https://www.intel.com', watched: false },
  { id: 'tsmc', type: 'org', name: 'TSMC', role: 'Halbleiterfertigung', topics: ['chips'], homepage: 'https://www.tsmc.com', watched: false },
  { id: 'hugging-face', type: 'org', name: 'Hugging Face', role: 'Open-Source-Modelle und Bibliotheken', topics: ['open-source', 'ki-modelle', 'robotik'], homepage: 'https://huggingface.co', github: 'huggingface', x_handle: 'huggingface', watched: true, evidence: [{ method: 'Offizieller Feed', url: 'https://huggingface.co/blog/feed.xml' }] },
  { id: 'mistral', type: 'org', name: 'Mistral AI', aliases: ['Mistral'], role: 'Europäisches KI-Labor, offene Modelle', topics: ['ki-modelle', 'open-source'], homepage: 'https://mistral.ai', github: 'mistralai', x_handle: 'MistralAI', watched: true },
  { id: 'deepseek', type: 'org', name: 'DeepSeek', role: 'KI-Labor, offene Gewichte', topics: ['ki-modelle', 'open-source'], homepage: 'https://www.deepseek.com', github: 'deepseek-ai', watched: false },
  { id: 'xai', type: 'org', name: 'xAI', aliases: ['Grok'], role: 'KI-Labor (Grok)', topics: ['ki-modelle'], homepage: 'https://x.ai', watched: false },
  { id: 'cursor', type: 'org', name: 'Cursor', aliases: ['Anysphere'], role: 'KI-Code-Editor', topics: ['coding-agenten', 'developer-tools'], homepage: 'https://cursor.com', watched: false, evidence: [{ method: 'Offizieller Changelog', url: 'https://cursor.com/changelog/rss.xml' }] },
  { id: 'boston-dynamics', type: 'org', name: 'Boston Dynamics', role: 'Robotik (Atlas, Spot)', topics: ['robotik'], homepage: 'https://bostondynamics.com', watched: false },
  { id: 'figure', type: 'org', name: 'Figure AI', role: 'Humanoide Roboter', topics: ['robotik'], homepage: 'https://www.figure.ai', watched: false },
  { id: 'unitree', type: 'org', name: 'Unitree', role: 'Humanoide und Vierbeiner', topics: ['robotik'], homepage: 'https://www.unitree.com', watched: false },
  { id: 'tesla', type: 'org', name: 'Tesla', role: 'Optimus, autonomes Fahren', topics: ['robotik', 'chips'], homepage: 'https://www.tesla.com', watched: false },
  { id: 'waymo', type: 'org', name: 'Waymo', role: 'Autonomes Fahren', topics: ['robotik'], homepage: 'https://waymo.com', watched: false },
  // People: identity evidence = official homepage / GitHub profile. X handles remain unverified until the API confirms them.
  { id: 'sam-altman', type: 'person', name: 'Sam Altman', role: 'CEO OpenAI', topics: ['ki-modelle'], homepage: 'https://blog.samaltman.com', x_handle: 'sama', suggested: true, reason: 'Leitet OpenAI; kündigt Modell- und Produktentscheidungen oft selbst an. Aussagen sind Unternehmensperspektive, keine unabhängige Bestätigung.', evidence: [{ method: 'Persönlicher Blog', url: 'https://blog.samaltman.com' }] },
  { id: 'andrej-karpathy', type: 'person', name: 'Andrej Karpathy', role: 'KI-Forscher, ehem. OpenAI/Tesla, Eureka Labs', topics: ['ki-modelle', 'coding-agenten'], homepage: 'https://karpathy.ai', github: 'karpathy', x_handle: 'karpathy', suggested: true, reason: 'Praktiker mit eigener Code-Basis (nanoGPT, nanochat); ordnet Modell- und Agenten-Fortschritte technisch ein.', evidence: [{ method: 'Homepage', url: 'https://karpathy.ai' }, { method: 'GitHub-Profil', url: 'https://github.com/karpathy' }] },
  { id: 'yann-lecun', type: 'person', name: 'Yann LeCun', role: 'KI-Forscher (NYU), Turing-Preisträger', topics: ['ki-modelle', 'open-source', 'robotik'], homepage: 'http://yann.lecun.com', x_handle: 'ylecun', suggested: true, reason: 'Prominente Gegenposition zu reinen LLM-Skalierungsthesen; vertritt offene Modelle. Wichtig für faire Gegenpositionen.', evidence: [{ method: 'Homepage', url: 'http://yann.lecun.com' }] },
  { id: 'simon-willison', type: 'person', name: 'Simon Willison', role: 'Entwickler (Datasette), testet LLM-Tools praktisch', topics: ['coding-agenten', 'developer-tools', 'ki-modelle'], homepage: 'https://simonwillison.net', github: 'simonw', x_handle: 'simonw', suggested: true, reason: 'Dokumentiert reproduzierbare Experimente mit neuen Modellen und Agenten; unabhängig von Anbietern.', evidence: [{ method: 'Homepage', url: 'https://simonwillison.net' }, { method: 'GitHub-Profil', url: 'https://github.com/simonw' }] },
  { id: 'demis-hassabis', type: 'person', name: 'Demis Hassabis', role: 'CEO Google DeepMind', topics: ['ki-modelle', 'robotik'], x_handle: 'demishassabis', suggested: true, reason: 'Leitet Google DeepMind; Ankündigungen zu Gemini und Forschung. Unternehmensperspektive.', evidence: [{ method: 'Unternehmensseite', url: 'https://deepmind.google/about/' }] },
  { id: 'jeremy-howard', type: 'person', name: 'Jeremy Howard', role: 'fast.ai, Answer.AI', topics: ['open-source', 'developer-tools', 'ki-modelle'], homepage: 'https://www.fast.ai', github: 'jph00', x_handle: 'jeremyphoward', suggested: true, reason: 'Praxisorientierte, oft kritische Einordnung von Benchmarks und Open-Source-Modellen.', evidence: [{ method: 'GitHub-Profil', url: 'https://github.com/jph00' }] },
  { id: 'nathan-lambert', type: 'person', name: 'Nathan Lambert', role: 'Post-Training-Forscher (Ai2), Interconnects', topics: ['ki-modelle', 'open-source'], homepage: 'https://www.interconnects.ai', suggested: true, reason: 'Detaillierte Analysen zu offenen Modellen und Post-Training; eigene Forschung bei Ai2.', evidence: [{ method: 'Newsletter', url: 'https://www.interconnects.ai' }] },
  { id: 'jensen-huang', type: 'person', name: 'Jensen Huang', role: 'CEO NVIDIA', topics: ['chips', 'robotik'], suggested: true, reason: 'Produkt- und Roadmap-Ankündigungen von NVIDIA; Unternehmensperspektive.', evidence: [{ method: 'Unternehmensseite', url: 'https://nvidianews.nvidia.com/bios/jensen-huang' }] },
  { id: 'lisa-su', type: 'person', name: 'Lisa Su', role: 'CEO AMD', topics: ['chips'], suggested: true, reason: 'Roadmap-Aussagen zu AMD-Beschleunigern; Unternehmensperspektive.', evidence: [{ method: 'Unternehmensseite', url: 'https://www.amd.com/en/corporate/leadership/lisa-su.html' }] },
  { id: 'dario-amodei', type: 'person', name: 'Dario Amodei', role: 'CEO Anthropic', topics: ['ki-modelle'], homepage: 'https://darioamodei.com', suggested: true, reason: 'Leitet Anthropic; veröffentlicht längere Essays zu KI-Entwicklung. Unternehmensperspektive.', evidence: [{ method: 'Persönliche Website', url: 'https://darioamodei.com' }] },
];

type SourceSeed = {
  id: string;
  name: string;
  kind: string;
  url?: string;
  config?: Record<string, unknown>;
  publisher: string;
  role: 'primary' | 'research' | 'media' | 'analysis' | 'person' | 'community';
  entity_id?: string;
  topic_hints?: string[];
  enabled?: boolean;
  interval?: number;
  terms: string;
};

const RSS_TERMS = 'Öffentlicher Feed des Herausgebers. Gespeichert wird ein Textauszug für Analyse und Suche; angezeigt werden Kurzauszüge mit Link zum Original.';
const GH_TERMS = 'Öffentlicher GitHub-Atom-Feed (kein API-Token nötig). Release Notes gehören den Projekten; Anzeige als Auszug mit Link.';
const ARXIV_TERMS = 'arXiv API Terms of Use: Metadaten CC0, max. 1 Anfrage alle 3 Sekunden. PDFs werden nicht gespeichert, nur verlinkt.';

export const DEFAULT_SOURCES: SourceSeed[] = [
  { id: 'openai-news', name: 'OpenAI News', kind: 'rss', url: 'https://openai.com/news/rss.xml', publisher: 'OpenAI', role: 'primary', entity_id: 'openai', topic_hints: ['ki-modelle'], terms: RSS_TERMS, config: { maxItems: 25 } },
  { id: 'deepmind-blog', name: 'Google DeepMind Blog', kind: 'rss', url: 'https://deepmind.google/blog/rss.xml', publisher: 'Google DeepMind', role: 'primary', entity_id: 'google-deepmind', topic_hints: ['ki-modelle'], terms: RSS_TERMS },
  { id: 'google-ai-blog', name: 'Google – AI', kind: 'rss', url: 'https://blog.google/technology/ai/rss/', publisher: 'Google', role: 'primary', entity_id: 'google', terms: RSS_TERMS },
  { id: 'google-developers', name: 'Google Developers Blog', kind: 'rss', url: 'https://developers.googleblog.com/feeds/posts/default', publisher: 'Google', role: 'primary', entity_id: 'google', topic_hints: ['developer-tools'], terms: RSS_TERMS },
  { id: 'hf-blog', name: 'Hugging Face Blog', kind: 'rss', url: 'https://huggingface.co/blog/feed.xml', publisher: 'Hugging Face', role: 'primary', entity_id: 'hugging-face', topic_hints: ['open-source'], terms: RSS_TERMS, config: { maxItems: 25 } },
  { id: 'github-changelog', name: 'GitHub Changelog', kind: 'rss', url: 'https://github.blog/changelog/feed/', publisher: 'GitHub', role: 'primary', entity_id: 'github', topic_hints: ['developer-tools'], terms: RSS_TERMS },
  { id: 'github-blog', name: 'GitHub Blog', kind: 'rss', url: 'https://github.blog/feed/', publisher: 'GitHub', role: 'primary', entity_id: 'github', topic_hints: ['developer-tools'], terms: RSS_TERMS },
  { id: 'vscode-updates', name: 'VS Code Blog & Release Notes', kind: 'rss', url: 'https://code.visualstudio.com/feed.xml', publisher: 'Microsoft', role: 'primary', entity_id: 'microsoft', topic_hints: ['developer-tools'], terms: RSS_TERMS, config: { maxItems: 10 } },
  { id: 'cursor-changelog', name: 'Cursor Changelog', kind: 'rss', url: 'https://cursor.com/changelog/rss.xml', publisher: 'Cursor', role: 'primary', entity_id: 'cursor', topic_hints: ['coding-agenten'], terms: RSS_TERMS, config: { maxItems: 10 } },
  { id: 'nvidia-blog', name: 'NVIDIA Blog', kind: 'rss', url: 'https://blogs.nvidia.com/feed/', publisher: 'NVIDIA', role: 'primary', entity_id: 'nvidia', topic_hints: ['chips'], terms: RSS_TERMS },
  { id: 'nvidia-dev', name: 'NVIDIA Technical Blog', kind: 'rss', url: 'https://developer.nvidia.com/blog/feed', publisher: 'NVIDIA', role: 'primary', entity_id: 'nvidia', topic_hints: ['chips'], terms: RSS_TERMS, config: { maxItems: 20 } },
  { id: 'msr-blog', name: 'Microsoft Research Blog', kind: 'rss', url: 'https://www.microsoft.com/en-us/research/feed/', publisher: 'Microsoft', role: 'primary', entity_id: 'microsoft', terms: RSS_TERMS },
  { id: 'meta-engineering', name: 'Engineering at Meta', kind: 'rss', url: 'https://engineering.fb.com/feed/', publisher: 'Meta', role: 'primary', entity_id: 'meta', terms: RSS_TERMS },
  { id: 'aws-ml', name: 'AWS Machine Learning Blog', kind: 'rss', url: 'https://aws.amazon.com/blogs/machine-learning/feed/', publisher: 'Amazon Web Services', role: 'primary', terms: RSS_TERMS, enabled: false },
  { id: 'rust-blog', name: 'Rust Blog', kind: 'rss', url: 'https://blog.rust-lang.org/feed.xml', publisher: 'Rust Project', role: 'primary', topic_hints: ['developer-tools'], terms: RSS_TERMS },
  { id: 'ieee-robotics', name: 'IEEE Spectrum – Robotics', kind: 'rss', url: 'https://spectrum.ieee.org/feeds/topic/robotics.rss', publisher: 'IEEE Spectrum', role: 'media', topic_hints: ['robotik'], terms: RSS_TERMS, config: { maxItems: 20 } },
  { id: 'ieee-semis', name: 'IEEE Spectrum – Semiconductors', kind: 'rss', url: 'https://spectrum.ieee.org/feeds/topic/semiconductors.rss', publisher: 'IEEE Spectrum', role: 'media', topic_hints: ['chips'], terms: RSS_TERMS, config: { maxItems: 20 } },
  { id: 'robot-report', name: 'The Robot Report', kind: 'rss', url: 'https://www.therobotreport.com/feed/', publisher: 'The Robot Report', role: 'media', topic_hints: ['robotik'], terms: RSS_TERMS },
  { id: 'interconnects', name: 'Interconnects (Nathan Lambert)', kind: 'rss', url: 'https://www.interconnects.ai/feed', publisher: 'Interconnects', role: 'analysis', entity_id: 'nathan-lambert', topic_hints: ['ki-modelle'], terms: RSS_TERMS },
  { id: 'latent-space', name: 'Latent Space', kind: 'rss', url: 'https://latent.space/feed', publisher: 'Latent Space', role: 'analysis', terms: RSS_TERMS },
  { id: 'semianalysis', name: 'SemiAnalysis', kind: 'rss', url: 'https://newsletter.semianalysis.com/feed', publisher: 'SemiAnalysis', role: 'analysis', topic_hints: ['chips'], terms: `${RSS_TERMS} Teilweise Paywall – nur frei verfügbare Auszüge.` },
  { id: 'simon-willison', name: 'Simon Willison’s Weblog', kind: 'rss', url: 'https://simonwillison.net/atom/everything/', publisher: 'Simon Willison', role: 'person', entity_id: 'simon-willison', terms: RSS_TERMS, config: { maxItems: 30 } },
  { id: 'sam-altman-blog', name: 'Sam Altman – Blog', kind: 'rss', url: 'https://blog.samaltman.com/posts.atom', publisher: 'Sam Altman', role: 'person', entity_id: 'sam-altman', terms: RSS_TERMS, config: { maxAgeDays: 120 } },
  { id: 'lobsters-ai', name: 'Lobsters – AI', kind: 'rss', url: 'https://lobste.rs/t/ai.rss', publisher: 'Lobsters', role: 'community', terms: RSS_TERMS, enabled: false },
  { id: 'hackernews', name: 'Hacker News', kind: 'hackernews', publisher: 'Hacker News', role: 'community', terms: 'Offizielle HN-API (Firebase) und Algolia-Suche. Kommentare gehören den Autoren; Anzeige als Kurzzitat mit Link.', interval: 30, config: { minPoints: 40, windowHours: 48 } },
  ...(
    [
      ['anthropics/claude-code', 'anthropic', ['coding-agenten']],
      ['openai/codex', 'openai', ['coding-agenten']],
      ['google-gemini/gemini-cli', 'google', ['coding-agenten']],
      ['sst/opencode', undefined, ['coding-agenten', 'open-source']],
      ['cline/cline', undefined, ['coding-agenten', 'open-source']],
      ['All-Hands-AI/OpenHands', undefined, ['coding-agenten', 'open-source']],
      ['ollama/ollama', undefined, ['open-source']],
      ['vllm-project/vllm', undefined, ['open-source']],
      ['huggingface/transformers', 'hugging-face', ['open-source']],
      ['pytorch/pytorch', 'meta', ['open-source']],
      ['microsoft/vscode', 'microsoft', ['developer-tools']],
      ['modelcontextprotocol/modelcontextprotocol', undefined, ['developer-tools']],
      ['huggingface/lerobot', 'hugging-face', ['robotik', 'open-source']],
    ] as [string, string | undefined, string[]][]
  ).map(
    ([repo, entity, hints]): SourceSeed => ({
      id: `gh-${repo.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}`,
      name: `GitHub Releases: ${repo}`,
      kind: 'github',
      config: { repo, maxItems: 8 },
      publisher: `GitHub: ${repo}`,
      role: 'primary',
      entity_id: entity,
      topic_hints: hints,
      terms: GH_TERMS,
      interval: 60,
    }),
  ),
  { id: 'arxiv-coding-agents', name: 'arXiv: Coding-Agenten (cs.SE)', kind: 'arxiv', config: { query: 'cat:cs.SE AND (abs:"coding agent" OR abs:"software engineering agent" OR abs:"code generation" OR abs:"SWE-bench")', maxItems: 12 }, publisher: 'arXiv', role: 'research', topic_hints: ['coding-agenten'], terms: ARXIV_TERMS, interval: 360 },
  { id: 'arxiv-llm', name: 'arXiv: Sprachmodelle (cs.CL/cs.LG)', kind: 'arxiv', config: { query: '(cat:cs.CL OR cat:cs.LG) AND (ti:"language model" OR ti:LLM OR ti:reasoning)', maxItems: 12 }, publisher: 'arXiv', role: 'research', topic_hints: ['ki-modelle'], terms: ARXIV_TERMS, interval: 360 },
  { id: 'arxiv-robotics', name: 'arXiv: Robotik (cs.RO)', kind: 'arxiv', config: { query: 'cat:cs.RO AND (abs:humanoid OR abs:"vision-language-action" OR abs:"foundation model")', maxItems: 10 }, publisher: 'arXiv', role: 'research', topic_hints: ['robotik'], terms: ARXIV_TERMS, interval: 360 },
  { id: 'arxiv-hardware', name: 'arXiv: Hardware-Architektur (cs.AR)', kind: 'arxiv', config: { query: 'cat:cs.AR AND (abs:accelerator OR abs:GPU OR abs:LLM)', maxItems: 10 }, publisher: 'arXiv', role: 'research', topic_hints: ['chips'], terms: ARXIV_TERMS, interval: 360 },
  { id: 'x-watchlist', name: 'X – verifizierte Watchlist-Accounts', kind: 'x', publisher: 'X', role: 'person', terms: 'X Developer Agreement & Policy: nur Lesen über die offizielle API, gelöschte Posts werden per wöchentlichem Abgleich entfernt, Anzeige mit Autor und Link zum Original. Kostenpflichtig (Pay-per-use).', interval: 120 },
];

const SEC_EVIDENCE = (cik: string, name: string) => ({ method: 'SEC EDGAR (CIK geprüft)', url: `https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=${cik}`, result: `EDGAR-Firmenname „${name}“` });

/** Seed v2: market-relevant people and listed companies. Tickers/CIKs were checked against SEC EDGAR on 2026-11-26. */
export const MARKET_ENTITIES: (EntitySeed & { extraEvidence?: { method: string; url: string; result: string }[] })[] = [
  { id: 'elon-musk', type: 'person', name: 'Elon Musk', aliases: [], role: 'CEO Tesla & SpaceX, Gründer xAI', topics: ['boerse', 'ki-modelle', 'robotik', 'chips'], x_handle: 'elonmusk', watched: true, reason: 'Seine Aussagen (meist auf X) bewegen Tesla-, SpaceX- und KI-Märkte direkt. Ohne X-Zugang nur über Medienberichte erfasst.', evidence: [{ method: 'Unternehmensseite', url: 'https://www.tesla.com/elon-musk' }] },
  { id: 'tim-cook', type: 'person', name: 'Tim Cook', role: 'CEO Apple', topics: ['boerse'], x_handle: 'tim_cook', watched: true, reason: 'Apple-CEO; Aussagen zu Produkten, KI-Strategie und Lieferketten sind kursrelevant.', evidence: [{ method: 'Unternehmensseite', url: 'https://www.apple.com/leadership/tim-cook/' }] },
  { id: 'satya-nadella', type: 'person', name: 'Satya Nadella', role: 'CEO Microsoft', topics: ['boerse', 'ki-modelle'], x_handle: 'satyanadella', watched: true, reason: 'Microsoft-CEO; Aussagen zu KI-Investitionen und OpenAI-Partnerschaft.', evidence: [{ method: 'Unternehmensseite', url: 'https://news.microsoft.com/exec/satya-nadella/' }] },
  { id: 'sundar-pichai', type: 'person', name: 'Sundar Pichai', role: 'CEO Alphabet/Google', topics: ['boerse', 'ki-modelle'], x_handle: 'sundarpichai', watched: true, reason: 'Alphabet-CEO; Gemini-, Cloud- und Investitionsentscheidungen.', evidence: [{ method: 'Unternehmensseite', url: 'https://abc.xyz/' }] },
  { id: 'mark-zuckerberg', type: 'person', name: 'Mark Zuckerberg', role: 'CEO Meta', topics: ['boerse', 'ki-modelle', 'open-source'], watched: true, reason: 'Meta-CEO; Llama, KI-Investitionen, Infrastruktur. Postet vor allem auf Threads/Facebook – kein X-Handle hinterlegt.', evidence: [{ method: 'Unternehmensseite', url: 'https://about.meta.com/media-gallery/executives/mark-zuckerberg/' }] },
  { id: 'jeff-bezos', type: 'person', name: 'Jeff Bezos', role: 'Gründer Amazon, Blue Origin', topics: ['boerse'], x_handle: 'JeffBezos', watched: true, reason: 'Amazon-Gründer, Blue Origin – Raumfahrt-Konkurrenz zu SpaceX.', evidence: [] },
  { id: 'andy-jassy', type: 'person', name: 'Andy Jassy', role: 'CEO Amazon', topics: ['boerse'], x_handle: 'ajassy', watched: false, suggested: true, reason: 'Amazon-CEO; AWS- und KI-Investitionen.', evidence: [] },
  { id: 'robyn-denholm', type: 'person', name: 'Robyn Denholm', role: 'Vorsitzende des Tesla-Aufsichtsrats', topics: ['boerse'], watched: true, reason: 'Laut Berichten Verhandlungsführerin bei möglichen Tesla-SpaceX-Fusionsgesprächen.', evidence: [] },
  { id: 'cathie-wood', type: 'person', name: 'Cathie Wood', role: 'CEO ARK Invest', topics: ['boerse'], x_handle: 'CathieDWood', suggested: true, reason: 'Einflussreiche Tech-Investorin; Positionsänderungen werden breit berichtet. Meinung, keine Primärquelle.', evidence: [] },
  { id: 'bill-ackman', type: 'person', name: 'Bill Ackman', role: 'CEO Pershing Square', topics: ['boerse'], x_handle: 'BillAckman', suggested: true, reason: 'Aktivistischer Investor mit hoher Reichweite auf X. Meinung, keine Primärquelle.', evidence: [] },
  { id: 'chamath-palihapitiya', type: 'person', name: 'Chamath Palihapitiya', role: 'Investor, Social Capital', topics: ['boerse'], x_handle: 'chamath', suggested: true, reason: 'Tech-Investor, Podcast „All-In“. Meinung, keine Primärquelle.', evidence: [] },
  { id: 'marc-andreessen', type: 'person', name: 'Marc Andreessen', role: 'Mitgründer a16z', topics: ['boerse', 'ki-modelle'], x_handle: 'pmarca', suggested: true, reason: 'VC mit großem Einfluss auf KI-Startup-Finanzierung. Meinung, keine Primärquelle.', evidence: [] },
  { id: 'warren-buffett', type: 'person', name: 'Warren Buffett', role: 'Berkshire Hathaway', topics: ['boerse'], suggested: true, reason: 'Berkshire-Positionen (z. B. Apple) sind marktrelevant; keine eigenen Social-Media-Kanäle.', evidence: [] },
  { id: 'masayoshi-son', type: 'person', name: 'Masayoshi Son', role: 'CEO SoftBank', topics: ['boerse', 'chips'], suggested: true, reason: 'SoftBank: Großinvestor in OpenAI und Arm.', evidence: [] },
  { id: 'spacex', type: 'org', name: 'SpaceX', aliases: ['Space Exploration Technologies'], role: 'Raumfahrt, Starlink', topics: ['boerse', 'robotik'], homepage: 'https://www.spacex.com', watched: true, reason: 'Laut Berichten in Fusionsgesprächen mit Tesla. Ticker nicht hinterlegt (nicht verifiziert).', evidence: [{ method: 'Offizielle Website', url: 'https://www.spacex.com' }] },
  { id: 'tesla', type: 'org', name: 'Tesla', role: 'E-Autos, Energie, Robotik (Optimus)', topics: ['boerse', 'robotik', 'chips'], homepage: 'https://www.tesla.com', ticker: 'TSLA', cik: '0001318605', watched: true, extraEvidence: [SEC_EVIDENCE('0001318605', 'Tesla, Inc.')] },
  { id: 'apple', type: 'org', name: 'Apple', role: 'Hardware, Plattformen', topics: ['boerse', 'developer-tools'], homepage: 'https://www.apple.com', ticker: 'AAPL', cik: '0000320193', watched: true, extraEvidence: [SEC_EVIDENCE('0000320193', 'Apple Inc.')] },
  { id: 'amazon', type: 'org', name: 'Amazon', aliases: ['AWS', 'Amazon Web Services'], role: 'Cloud (AWS), Handel', topics: ['boerse', 'ki-modelle'], homepage: 'https://www.aboutamazon.com', ticker: 'AMZN', cik: '0001018724', watched: true, extraEvidence: [SEC_EVIDENCE('0001018724', 'AMAZON COM INC')] },
  { id: 'broadcom', type: 'org', name: 'Broadcom', role: 'Halbleiter, Netzwerk-ASICs', topics: ['boerse', 'chips'], homepage: 'https://www.broadcom.com', ticker: 'AVGO', cik: '0001730168', watched: true, extraEvidence: [SEC_EVIDENCE('0001730168', 'Broadcom Inc.')] },
  { id: 'oracle', type: 'org', name: 'Oracle', role: 'Cloud-Infrastruktur, Datenbanken', topics: ['boerse'], homepage: 'https://www.oracle.com', ticker: 'ORCL', cik: '0001341439', watched: true, extraEvidence: [SEC_EVIDENCE('0001341439', 'ORACLE CORP')] },
  { id: 'palantir', type: 'org', name: 'Palantir', role: 'Datenanalyse, KI-Plattformen', topics: ['boerse'], homepage: 'https://www.palantir.com', ticker: 'PLTR', cik: '0001321655', watched: true, extraEvidence: [SEC_EVIDENCE('0001321655', 'Palantir Technologies Inc.')] },
  { id: 'asml', type: 'org', name: 'ASML', role: 'Lithografie-Maschinen', topics: ['boerse', 'chips'], homepage: 'https://www.asml.com', ticker: 'ASML', watched: false },
  { id: 'softbank', type: 'org', name: 'SoftBank', role: 'Investor (OpenAI, Arm)', topics: ['boerse'], homepage: 'https://group.softbank', watched: false },
  { id: 'federal-reserve', type: 'org', name: 'Federal Reserve', role: 'US-Notenbank (Zinsen)', topics: ['boerse'], homepage: 'https://www.federalreserve.gov', watched: true },
];

/** Tickers/CIKs for companies that already existed in seed v1 (verified against SEC EDGAR). */
const ENTITY_UPDATES_V2: { id: string; ticker?: string; cik?: string; aliases?: string[]; edgarName?: string; watch?: boolean }[] = [
  { id: 'tesla', ticker: 'TSLA', cik: '0001318605', edgarName: 'Tesla, Inc.', watch: true },
  { id: 'nvidia', ticker: 'NVDA', cik: '0001045810', edgarName: 'NVIDIA CORP' },
  { id: 'microsoft', ticker: 'MSFT', cik: '0000789019', edgarName: 'MICROSOFT CORP', watch: true },
  { id: 'google', ticker: 'GOOGL', cik: '0001652044', aliases: ['Alphabet'], edgarName: 'Alphabet Inc.', watch: true },
  { id: 'meta', ticker: 'META', cik: '0001326801', edgarName: 'Meta Platforms, Inc.' },
  { id: 'amd', ticker: 'AMD', cik: '0000002488', edgarName: 'ADVANCED MICRO DEVICES INC', watch: true },
  { id: 'intel', ticker: 'INTC', cik: '0000050863', edgarName: 'INTEL CORP', watch: true },
  { id: 'tsmc', ticker: 'TSM', watch: true },
  { id: 'sam-altman', watch: true },
  { id: 'jensen-huang', watch: true },
  { id: 'lisa-su', watch: true },
];

const MEDIA_TERMS = 'Öffentlicher Feed eines Medienhauses. Gespeichert werden Schlagzeile und Kurzauszug; Volltexte nur beim Herausgeber (Link).';
const GNEWS_TERMS = 'Öffentlicher Google-News-RSS. Gespeichert werden nur Schlagzeile, Herausgeber, Datum und Link – keine Artikeltexte.';

export const MARKET_SOURCES: SourceSeed[] = [
  { id: 'gnews-watch-persons', name: 'Google News: Watchlist-Personen', kind: 'gnews', config: { fromWatchlist: 'persons', windowDays: 2, maxItems: 30 }, publisher: 'Google News', role: 'media', terms: GNEWS_TERMS, interval: 30 },
  { id: 'gnews-watch-companies', name: 'Google News: Watchlist-Unternehmen (Börse)', kind: 'gnews', config: { fromWatchlist: 'companies', windowDays: 2, maxItems: 30 }, publisher: 'Google News', role: 'media', topic_hints: ['boerse'], terms: GNEWS_TERMS, interval: 30 },
  { id: 'gnews-tech-deals', name: 'Google News: Tech-Deals, Börsengänge, Fusionen', kind: 'gnews', config: { query: '(merger OR acquisition OR IPO OR "takeover") (AI OR chip OR semiconductor OR tech OR software)', windowDays: 2, maxItems: 30 }, publisher: 'Google News', role: 'media', topic_hints: ['boerse'], terms: GNEWS_TERMS, interval: 60 },
  { id: 'cnbc-top', name: 'CNBC – US Top News and Analysis', kind: 'rss', url: 'https://www.cnbc.com/id/100003114/device/rss/rss.html', publisher: 'CNBC', role: 'media', terms: MEDIA_TERMS, interval: 30 },
  { id: 'cnbc-tech', name: 'CNBC – Tech', kind: 'rss', url: 'https://www.cnbc.com/id/19854910/device/rss/rss.html', publisher: 'CNBC', role: 'media', terms: MEDIA_TERMS, interval: 30 },
  { id: 'cnbc-investing', name: 'CNBC – Investing', kind: 'rss', url: 'https://www.cnbc.com/id/15839069/device/rss/rss.html', publisher: 'CNBC', role: 'media', topic_hints: ['boerse'], terms: MEDIA_TERMS, interval: 30 },
  { id: 'marketwatch', name: 'MarketWatch – Top Stories', kind: 'rss', url: 'https://feeds.content.dowjones.io/public/rss/mw_topstories', publisher: 'MarketWatch', role: 'media', topic_hints: ['boerse'], terms: MEDIA_TERMS, interval: 30 },
  { id: 'investing-stocks', name: 'Investing.com – Stock Market News', kind: 'rss', url: 'https://www.investing.com/rss/news_25.rss', publisher: 'Investing.com', role: 'media', topic_hints: ['boerse'], terms: MEDIA_TERMS, interval: 30 },
  { id: 'techcrunch', name: 'TechCrunch', kind: 'rss', url: 'https://techcrunch.com/feed/', publisher: 'TechCrunch', role: 'media', terms: MEDIA_TERMS },
  { id: 'electrek', name: 'Electrek', kind: 'rss', url: 'https://electrek.co/feed/', publisher: 'Electrek', role: 'media', terms: MEDIA_TERMS, config: { maxItems: 25, maxAgeDays: 10 } },
  { id: 'teslarati', name: 'Teslarati', kind: 'rss', url: 'https://www.teslarati.com/feed/', publisher: 'Teslarati', role: 'media', terms: MEDIA_TERMS },
  { id: 'sec-8k', name: 'SEC EDGAR – 8-K der Watchlist-Unternehmen', kind: 'sec', config: { form: '8-K', maxAgeDays: 45 }, publisher: 'SEC EDGAR', role: 'primary', topic_hints: ['boerse'], terms: 'SEC EDGAR Fair Access: max. 10 Anfragen/s, User-Agent mit Kontakt (SEC_CONTACT in .env empfohlen). Öffentliche Pflichtmitteilungen; verlinkt, nicht vollständig gespeichert.', interval: 60 },
];

/** Known gaps discovered during source research – shown in the status area so missing coverage is explicit. */
export const COVERAGE_GAPS = [
  { name: 'X (Twitter) – z. B. Posts von Elon Musk', checked: '2026-11-26', detail: 'Nur über die kostenpflichtige X API (Pay-per-use, ca. $0.005 je gelesenem Post). Ohne Token werden Aussagen auf X nur indirekt über Medienberichte erfasst und als „laut Medienbericht, Original nicht geprüft“ gekennzeichnet – es wird nicht gescrapt.' },
  { name: 'Kursdaten', checked: '2026-11-26', detail: 'Kein freier, verlässlicher Kursdienst ohne Registrierung gefunden (Stooq blockiert, Yahoo nur inoffiziell). Kursbewegungen werden aus Berichten erkannt, nicht aus Echtzeitkursen.' },
  { name: 'Anthropic News', checked: '2026-11-26', detail: 'Kein offizieller RSS/Atom-Feed (anthropic.com/news/rss.xml → 404). Teilweise abgedeckt über GitHub-Releases von anthropics/claude-code, Hacker News und – nach Einrichtung – X (@AnthropicAI).' },
  { name: 'Mistral AI News', checked: '2026-11-26', detail: 'Kein offizieller RSS-Feed (mistral.ai/news/rss.xml → 404). Abdeckung nur indirekt über Hacker News/Hugging Face.' },
  { name: 'AMD Newsroom', checked: '2026-11-26', detail: 'Kein öffentlicher RSS-Feed gefunden (404). Chips-Abdeckung über IEEE Spectrum, SemiAnalysis, NVIDIA und arXiv cs.AR; Pflichtmitteilungen über SEC EDGAR.' },
  { name: 'Tesla Investor Relations', checked: '2026-11-26', detail: 'Kein RSS-Feed (ir.tesla.com/rss → 404). Pflichtmitteilungen über SEC EDGAR (8-K), Berichterstattung über Medien.' },
  { name: 'Paywall-Medien (Bloomberg, Reuters, WSJ, FT)', checked: '2026-11-26', detail: 'Keine freien Feeds; erscheinen nur als Schlagzeilen über Google News.' },
];

/** Seed v3: people whose statements move tech markets, and which companies people speak for. */
const AFFILIATIONS: Record<string, string[]> = {
  'elon-musk': ['tesla', 'spacex', 'xai'],
  'jensen-huang': ['nvidia'],
  'tim-cook': ['apple'],
  'satya-nadella': ['microsoft'],
  'sundar-pichai': ['google'],
  'mark-zuckerberg': ['meta'],
  'andy-jassy': ['amazon'],
  'jeff-bezos': ['amazon'],
  'lisa-su': ['amd'],
  'sam-altman': ['openai'],
  'robyn-denholm': ['tesla'],
  'demis-hassabis': ['google-deepmind', 'google'],
  'dario-amodei': ['anthropic'],
  'masayoshi-son': ['softbank'],
};

const ENTITIES_V3: (typeof MARKET_ENTITIES)[number][] = [
  {
    id: 'donald-trump',
    type: 'person',
    name: 'Donald Trump',
    aliases: ['President Trump'],
    role: 'US-Präsident',
    topics: ['boerse'],
    x_handle: 'realDonaldTrump',
    watched: true,
    reason: 'Aussagen zu Zöllen, Exportkontrollen und einzelnen Tech-Konzernen bewegen Kurse. Postet vor allem auf Truth Social (kein offizieller Feed angebunden).',
    evidence: [{ method: 'Offizielle Website', url: 'https://www.whitehouse.gov' }],
  },
];

function seedV3(db: DB, now: string) {
  for (const e of ENTITIES_V3) insertEntity(db, e, now);
  for (const [id, orgs] of Object.entries(AFFILIATIONS)) run(db, 'UPDATE entities SET orgs=? WHERE id=?', JSON.stringify(orgs), id);
}

function insertEntity(db: DB, e: (typeof MARKET_ENTITIES)[number], now: string) {
  const verification = [...(e.evidence ?? []).map((v) => ({ ...v, result: 'Identität über offizielle Quelle belegt', at: '2026-11-26' })), ...(e.extraEvidence ?? []).map((v) => ({ ...v, at: '2026-11-26' }))];
  run(
    db,
    `INSERT OR IGNORE INTO entities(id,type,name,aliases,role,topics,homepage,github,x_handle,x_status,verification,watched,suggested,suggestion_reason,ticker,cik,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    e.id, e.type, e.name, JSON.stringify(e.aliases ?? []), e.role, JSON.stringify(e.topics), e.homepage ?? null, e.github ?? null, e.x_handle ?? null, e.x_handle ? 'unverified' : 'none', JSON.stringify(verification), e.watched ? 1 : 0, e.suggested || e.reason ? 1 : 0, e.reason ?? '', e.ticker ?? null, e.cik ?? null, now,
  );
}

function insertSource(db: DB, s: SourceSeed, now: string) {
  run(
    db,
    `INSERT OR IGNORE INTO sources(id,name,kind,url,config,publisher,role,entity_id,topic_hints,enabled,interval_minutes,terms_note,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    s.id, s.name, s.kind, s.url ?? '', JSON.stringify(s.config ?? {}), s.publisher, s.role, s.entity_id ?? null, JSON.stringify(s.topic_hints ?? []), s.enabled === false ? 0 : 1, s.interval ?? 60, s.terms, now,
  );
}

export function seed(db: DB) {
  const current = getPref<number>(db, 'seed_version', 0);
  if (current >= SEED_VERSION) return;
  const now = nowIso();
  if (current < 1) {
    DEFAULT_TOPICS.forEach((t, i) => run(db, `INSERT OR IGNORE INTO topics(id,name,description,keywords,enabled,sort,created_at) VALUES(?,?,?,?,1,?,?)`, t.id, t.name, t.description, JSON.stringify(t.keywords), i, now));
    for (const e of DEFAULT_ENTITIES) insertEntity(db, e, now);
    for (const s of DEFAULT_SOURCES) insertSource(db, s, now);
  }
  if (current < 2) {
    const t = DEFAULT_TOPICS[0];
    run(db, `INSERT OR IGNORE INTO topics(id,name,description,keywords,enabled,sort,created_at) VALUES(?,?,?,?,1,-1,?)`, t.id, t.name, t.description, JSON.stringify(t.keywords), now);
    for (const e of MARKET_ENTITIES) insertEntity(db, e, now);
    for (const u of ENTITY_UPDATES_V2) {
      const cur = one(db, 'SELECT * FROM entities WHERE id=?', u.id);
      if (!cur) continue;
      const ver = JSON.parse(cur.verification || '[]');
      if (u.cik && u.edgarName) ver.push({ ...SEC_EVIDENCE(u.cik, u.edgarName), at: '2026-11-26' });
      const aliases = [...new Set([...JSON.parse(cur.aliases || '[]'), ...(u.aliases ?? [])])];
      const topics = [...new Set([...JSON.parse(cur.topics || '[]'), 'boerse'])];
      run(db, `UPDATE entities SET ticker=COALESCE(ticker, ?), cik=COALESCE(cik, ?), aliases=?, topics=?, verification=?, watched=CASE WHEN ? THEN 1 ELSE watched END WHERE id=?`, u.ticker ?? null, u.cik ?? null, JSON.stringify(aliases), JSON.stringify(topics), JSON.stringify(ver), u.watch ? 1 : 0, u.id);
    }
    for (const s of MARKET_SOURCES) insertSource(db, s, now);
  }
  if (current < 3) seedV3(db, now);
  setPref(db, 'seed_version', SEED_VERSION);
}



