import type { Claim, Verification, Reason } from '../types';

export const CLAIM_LABEL: Record<Claim, string> = {
  release: 'Verfügbarer Release',
  announcement: 'Ankündigung',
  research: 'Forschungsergebnis',
  benchmark: 'Benchmark',
  opinion: 'Meinung',
  unconfirmed: 'Unbestätigt',
  report: 'Bericht',
};

export const CLAIM_HINT: Record<Claim, string> = {
  release: 'Laut Quelle bereits verfügbar bzw. veröffentlicht',
  announcement: 'Angekündigt – Verfügbarkeit nicht ausdrücklich belegt',
  research: 'Forschungsergebnis / Preprint, nicht begutachtet',
  benchmark: 'Leistungsvergleich – Methodik prüfen',
  opinion: 'Einschätzung oder Meinung einer Person',
  unconfirmed: 'Behauptung ohne Primärbeleg im Datenbestand – nicht automatisch falsch',
  report: 'Bericht einer Sekundärquelle',
};

export function ClaimBadge({ claim, compact }: { claim: Claim | null | undefined; compact?: boolean }) {
  const c = (claim ?? 'report') as Claim;
  return (
    <span className={`claim claim-${c}`} title={CLAIM_HINT[c]}>
      {compact && c === 'release' ? 'Release' : CLAIM_LABEL[c]}
    </span>
  );
}

export const VERIFICATION: Record<Verification, { label: string; hint: string; icon: string }> = {
  confirmed: { label: 'Primärquelle', hint: 'Durch eine offizielle bzw. direkte Quelle belegt (z. B. Herausgeber, Repository, Paper). Keine unabhängige Prüfung der Inhalte.', icon: '●' },
  corroborated: { label: 'Unabhängig bestätigt', hint: 'Mindestens zwei voneinander unabhängige Herausgeber berichten darüber (übernommene Pressetexte zählen nicht).', icon: '◆' },
  disputed: { label: 'Umstritten', hint: 'Mindestens eine Quelle widerspricht ausdrücklich.', icon: '▲' },
  unclear: { label: 'Unklar', hint: 'Keine Primärquelle und keine unabhängige Bestätigung im Datenbestand. Das bedeutet nicht, dass die Meldung falsch ist.', icon: '○' },
};

export function VerificationBadge({ v }: { v: Verification }) {
  const x = VERIFICATION[v] ?? VERIFICATION.unclear;
  return (
    <span className={`verif verif-${v}`} title={x.hint}>
      <span aria-hidden>{x.icon}</span> {x.label}
    </span>
  );
}

export const NOVELTY: Record<string, { label: string; hint: string }> = {
  new: { label: 'Erstmeldung', hint: 'Erste Quelle zu diesem Ereignis' },
  update: { label: 'Neue Details', hint: 'Enthält Informationen, die in früheren Quellen fehlten' },
  correction: { label: 'Korrektur', hint: 'Korrigiert oder aktualisiert frühere Angaben' },
  repeat: { label: 'Wiederholung', hint: 'Keine wesentlichen neuen Informationen' },
  reaction: { label: 'Reaktion', hint: 'Diskussion oder Kommentar' },
  release: { label: 'Neuer Release', hint: 'Weitere Version derselben Software' },
};

export function NoveltyBadge({ n }: { n: string | null }) {
  if (!n) return null;
  const x = NOVELTY[n] ?? { label: n, hint: '' };
  return (
    <span className={`nov nov-${n}`} title={x.hint}>
      {x.label}
    </span>
  );
}

export const ROLE_LABEL: Record<string, string> = {
  primary: 'Offizielle Quelle',
  research: 'Forschung',
  media: 'Fachmedium',
  analysis: 'Analyse',
  person: 'Person',
  community: 'Community',
};

export function TierBadge({ tier }: { tier: 'hoch' | 'mittel' | 'niedrig' }) {
  return <span className={`tier tier-${tier}`}>{tier === 'hoch' ? 'Hohe Relevanz' : tier === 'mittel' ? 'Mittlere Relevanz' : 'Geringe Relevanz'}</span>;
}

export function ReasonList({ reasons, dense }: { reasons: Reason[]; dense?: boolean }) {
  if (dense) {
    const shown = reasons.filter((r) => r.effect !== 'neutral' || r.factor === 'confirmation').slice(0, 4);
    return (
      <span className="reasons-inline">
        {shown.map((r, i) => (
          <span key={i} className={`ri ri-${r.effect}`} title={r.detail}>
            {r.label}
          </span>
        ))}
      </span>
    );
  }
  return (
    <ul className="reasons">
      {reasons.map((r, i) => (
        <li key={i} className={`reason reason-${r.effect}`}>
          <span className="reason-mark" aria-hidden>
            {r.effect === 'up' ? '+' : r.effect === 'down' ? '−' : '·'}
          </span>
          <div>
            <strong>{r.label}</strong>
            <span className="reason-detail">{r.detail}</span>
          </div>
        </li>
      ))}
    </ul>
  );
}

export function Cite({ ids, index, onJump }: { ids: number[]; index: Map<number, number>; onJump?: (id: number) => void }) {
  return (
    <span className="cites">
      {ids.map((id) => (
        <button key={id} type="button" className="cite" onClick={() => onJump?.(id)} title="Zur Quelle springen">
          {index.get(id) ?? '?'}
        </button>
      ))}
    </span>
  );
}

export function Empty({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="empty">
      <strong>{title}</strong>
      {children && <div>{children}</div>}
    </div>
  );
}

export function ExternalLink({ href, children, className }: { href: string; children: React.ReactNode; className?: string }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer nofollow" className={className}>
      {children}
    </a>
  );
}
