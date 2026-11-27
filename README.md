# Tech Signal Radar

Ein lokaler Research-Workspace, der öffentliche Aussagen relevanter Unternehmen, Projekte und Personen aus der Tech-Branche einsammelt, zu Ereignissen gruppiert, nachvollziehbar einordnet und mit überprüfbaren Quellen anzeigt.

- **Börse & Aussagen (Hauptinfo):** marktbewegende Ereignisse (Fusionen, Quartalszahlen, Prognosen, Börsengänge, Regulierung, Führungswechsel, Kursbewegungen) mit Tickern, Aussagen von Tech- und Börsen-Entscheidern (z. B. Elon Musk, Jensen Huang, Tim Cook) mit klarer Herkunft („eigener Kanal ✓“ vs. „laut Medienbericht · Original nicht geprüft“) und SEC-Pflichtmitteilungen (8-K). Steht auch als erster Block im Briefing.
- **Briefing** „seit Ihrem letzten Besuch“: zuerst **höchstens fünf wesentliche Entwicklungen** (gewichtet nach Ereignistyp, Watchlist und Beleglage – nicht nach Artikelmenge), dann weitere Börsenereignisse und Aussagen, neue Fakten zu bekannten Meldungen, Diskussionen, Originalquellen; Statistik und Datenlage stehen am Ende.
- **Unternehmens- und Personenansicht** (`#/entity/NVDA` oder `#/entity/nvidia`): jüngste wesentliche Ereignisse, Aussagen der Person bzw. der Personen des Unternehmens, Primärquellen (SEC-Dokumente, eigene Kanäle) und – falls angebunden – Kurs. Jeder Klick auf ein Unternehmen oder einen Ticker (Börse, Feed, Detail, Watchlist, Zeitleiste) führt hierher.
- **Signal-Feed** mit Clustern pro Ereignis, Aussagecharakter (Release, Ankündigung, Forschung, Benchmark, Meinung, unbestätigt, Bericht), Beleglage und begründeter Relevanz.
- **Detail- und Quellenansicht**: Quelleninhalt, KI-/Auszugs-Zusammenfassung und Schlussfolgerung sichtbar getrennt; jede Aussage mit Verweis auf die konkrete Quelle.
- **Diskussionen** (ohne KI: belegte Einwände mit Wortlaut und Quelle), **Zeitleiste** pro Thema und pro Unternehmen/Person, **Recherche** (Fragen an den Datenbestand mit Belegen und Zeitraum), **Watchlist** mit Identitätsbelegen, **Quellen & Status** mit Kosten.

## Gestaltung

Die Oberfläche folgt sieben Mustern aus etablierten Nachrichten- und Finanzangeboten, umgesetzt als eigenes System (Tokens und Komponenten in `web/src/styles.css`, Abschnitt „Design v5“):

| Muster | Vorbild | Umsetzung |
|---|---|---|
| Klare Leitmeldung | FT, The Verge | Briefing und Börse: eine große Leitmeldung, darunter Nr. 2–5 als nummerierte Liste ohne Kartenrahmen |
| „Darum wichtig:“ | Axios | ein belegter Satz aus einer Quelle; fehlt er, entfällt die Zeile |
| „Mehr:“-Zeile | Techmeme, Google News „Vollständige Berichterstattung“ | Herausgeber unter der Meldung, alle Quellen in der Detailansicht |
| Aussage → Fundstelle | Quartr | Inhalt zuerst, dann Sprecher, Rolle, Anlass, Datumsart und „Beleg ↗“ |
| Ticker als Einstieg | TradingView, Stock Analysis | Name + Ticker + Tabs (Ereignisse · Aussagen · Primärquellen); jeder Ticker-Klick führt dorthin |
| Kompakte Listen | Hacker News, Finviz | Feed-Zeilen mit Titel und einer Metazeile; Watchlist als vergleichbare Tabelle |
| Ruhige zweite Spalte | Bloomberg | Aussagen und SEC rechts; mobil eine fixierte Segmentleiste Ereignisse · Aussagen · SEC |

Farben haben eine feste Bedeutung: Blau = interaktiv/aktiv/Fokus, Grün = Primärquelle, Bernstein = Einzelbericht bzw. Medienwiedergabe, Rot/Grün in Zahlen nur für beobachtete Kurse. Ereignistypen sind Textzeilen, keine farbigen Etiketten. Die Detailansicht beginnt mit „Neuester Stand“, „Darum wichtig“, „Aussage“ und „Bester Beleg“; Quellenauszug, alle Quellen, Gewichtung und Verlauf sind aufklappbar.

## Schnellstart

Voraussetzung: **Node.js ≥ 24** (nutzt das eingebaute SQLite mit FTS5 und natives TypeScript).

```powershell
npm install
npm run build          # Frontend bauen
npm start              # http://127.0.0.1:5317
```

Beim Start läuft der Hintergrund-Scheduler; der erste Abruf aller Quellen beginnt nach wenigen Sekunden (ca. 1 Minute). Manuell: Button „Jetzt aktualisieren“ (Shift + R) oder `npm run ingest`.

Optional: `copy .env.example .env` und KI bzw. X konfigurieren (siehe unten). Entwicklung mit Hot Reload: `npm run dev` (UI auf http://127.0.0.1:5173). Tests: `npm test`.

## Quellen (Stand der Recherche: 26.11.2026)

| Quelle | Zugang | Status | Kosten / Bedingungen |
|---|---|---|---|
| Offizielle Blogs & Release Notes: OpenAI News, Google DeepMind, Google AI, Google Developers, Hugging Face, GitHub Blog & Changelog, VS Code, Cursor Changelog, NVIDIA Blog & Technical Blog, Microsoft Research, Engineering at Meta, Rust Blog | RSS/Atom | ✅ funktioniert | kostenlos; Speicherung eines Textauszugs, Anzeige als Kurzauszug mit Link |
| Fachmedien & Analysen: IEEE Spectrum (Robotik, Halbleiter), The Robot Report, Interconnects, Latent Space, SemiAnalysis (teils Paywall) | RSS/Atom | ✅ | kostenlos (nur frei verfügbare Auszüge) |
| Personen: Simon Willison (Blog), Sam Altman (Blog) | Atom | ✅ | kostenlos |
| GitHub-Releases: claude-code, codex, gemini-cli, opencode, cline, OpenHands, ollama, vLLM, transformers, PyTorch, VS Code, MCP, LeRobot | öffentlicher `releases.atom` | ✅ | kein Token nötig, keine API-Rate-Limits des REST-API |
| arXiv (cs.SE, cs.CL/LG, cs.RO, cs.AR) | arXiv API | ✅ | Terms of Use: max. 1 Anfrage/3 s (eingehalten), Metadaten CC0, PDFs nur verlinkt |
| Hacker News | Algolia-Suche + offizielle Firebase-API (Top-Kommentare) | ✅ | kostenlos |
| **Börse:** CNBC (Top News, Tech, Investing), MarketWatch, Investing.com, TechCrunch, Electrek, Teslarati | RSS | ✅ | kostenlos; Schlagzeile + Kurzauszug |
| **Google News (Suche):** Watchlist-Personen, Watchlist-Unternehmen, Tech-Deals | öffentlicher RSS | ✅ | kostenlos; nur Schlagzeile, Herausgeber, Datum, Link. Der echte Herausgeber (Reuters, Bloomberg, Forbes …) wird pro Artikel geführt – wichtig für die Unabhängigkeitsprüfung |
| **SEC EDGAR 8-K** der Watchlist-Unternehmen (CIKs am 26.11.2026 gegen EDGAR geprüft) | Atom | ✅ | kostenlos; Fair Access ≤ 10 Anfragen/s, User-Agent mit Kontakt (`SEC_CONTACT`) |
| Kursdaten | Finnhub oder Alpha Vantage (optional) | ⚠️ **benötigt kostenlosen Schlüssel** | ohne Schlüssel keine Kurse; Stooq blockiert, Yahoo nur inoffiziell und daher nicht genutzt. Kursbewegungen erscheinen dann nur als Medienangabe |
| **X** | offizielle X API v2 | ⚠️ **benötigt Zugang** | **Pay-per-use** (ca. $0.005 pro gelesenem Post, $0.010 pro Profilabruf, laut docs.x.com). Kein Scraping. |
| Anthropic News, Mistral News, AMD Newsroom | – | ❌ kein offizieller Feed (404) | als Datenlücke im Statusbereich ausgewiesen; teilweise über GitHub/HN abgedeckt |

Alle Quellen lassen sich unter **Quellen & Status** aktivieren, deaktivieren, löschen (inkl. aller gespeicherten Inhalte) oder ergänzen (RSS-URL, GitHub-Repository, arXiv-Suchanfrage). Neue Feeds werden vor dem Speichern abgerufen und validiert.

### X verbinden

1. Developer-Account unter https://console.x.com anlegen, App erstellen, Guthaben aufladen (Pay-per-use).
2. In `.env`: `X_BEARER_TOKEN=…` und ein Monatslimit `X_MONTHLY_BUDGET_USD=5`.
3. Neustart. Der Connector liest nur Accounts der Watchlist mit hinterlegtem Handle.

Identitäten: Handles sind zunächst **unverifiziert**. Vor jeder Zuordnung prüft der Connector per `users/by` den Anzeigenamen gegen den Watchlist-Eintrag; bei Abweichung wird nichts zugeordnet. Gelöschte Posts werden wöchentlich über die API erkannt und entfernt (X Developer Agreement). Es gibt keine Schreibzugriffe (keine Posts, Likes oder Nachrichten). Kosten werden pro Abruf protokolliert; bei erreichtem Budget stoppt der Connector mit sichtbarem Status.

## Börse & Aussagen – wie es funktioniert

Die Ansicht **Börse & Aussagen** (`#/markets`) ist die Hauptinfo: oben höchstens fünf neue oder wesentlich aktualisierte Ereignisse seit dem letzten Besuch (gibt es keine, steht dort ausdrücklich „zuletzt wichtig“), darunter Statuszeile und darunter die Bereiche **Ereignisse** (mit Typfilter), **Aussagen** und **SEC**. Jede Karte beantwortet in wenigen Zeilen: *Was ist neu (höchstens ein Update)? Wen betrifft es (klickbare Unternehmen/Ticker)? Wer hat was gesagt? Welcher belegte Zusammenhang besteht (wörtlicher Satz aus einer Quelle – sonst entfällt die Zeile)? Was ist der beste verfügbare Beleg (Direktlink)?* Möglicher Börsenbezug (Ticker) und beobachtete Kursbewegung (nur mit Kursdaten) sind getrennt. Eine Statuszeile zeigt den letzten erfolgreichen Abruf, Quellenprobleme in verständlicher Form sowie ob X und Kursdaten angebunden sind.

- **Ereignistyp** nur aus der Schlagzeile (Artikeltexte erwähnen Zölle, Deals usw. nebenbei) bzw. aus SEC-Item-Nummern: Fusion/Übernahme, Quartalszahlen, Prognose, Börsengang, Regulierung/Recht, Führungswechsel, Investition, Finanzierung/Bewertung, Produktentscheidung, Kursbewegung, Makro. „Merger“ zählt nur mit Unternehmensbezug (Deal, Aktionäre, Milliarden, zwei Unternehmen); „merges Chat and Work“ ist eine *Produktentscheidung*. Angebotsseiten (Black Friday, Deals) und Kommentar-/Anlageartikel („Should you buy…“, Fragen, Prognosen) erzeugen kein eigenes Ereignis, bleiben aber als Einordnung an der Meldung.
- **Ein Ereignis, eine Karte:** Gleiche Schlagzeile vom selben Herausgeber über mehrere Feeds = ein Beitrag („auch erschienen in“). Berichte verschiedener Medien zum selben Sachverhalt werden derselben Karte zugeordnet – über identische/nahezu gleiche Schlagzeilen, gleiche Unternehmen + Ereignistyp, gleiche seltene Namen + gleiche Fakten (z. B. „$500 Million“ = „$500M“), denselben Sprecher oder den **Ergebnistag** (Prognose + CEO-Aussage + Kursreaktion desselben Unternehmens innerhalb von 36 h). Ein späteres, eigenständiges Ereignis desselben Unternehmens bekommt eine eigene Karte.
- **Rundschauen** („Key facts: Tesla merger talks; revenue +161%; …“) werden zerlegt; der Teil zum selben Vorgang hängt die Rundschau als Quelle an das Ereignis, ohne es nach oben zu holen. **IPO** und **Rating-Aktionen** (S&P, Moody's, Fitch) eines Unternehmens bilden innerhalb weniger Tage ein Ereignis.
- **Fortschritt statt Scheinfortschritt:** Eine weitere Quelle ohne neue Fakten erscheint nur in der Quellenliste („Weitere Quelle ohne neue Fakten“). Als *Neue Fakten* gelten neue Beträge/Kennungen, ein neuer Ereignistyp (z. B. Kursbewegung) oder eine neue Aussage einer beobachteten bzw. zum Unternehmen gehörenden Person. Nicht als neue Fakten zählen Analysten-Einschätzungen, Bewertungs- und Prognosezahlen („could be 36% undervalued“), Rundschauen und Indexnamen („S&P 500“). Nur neue Fakten setzen den Zeitpunkt „letzter neuer Sachverhalt“, nach dem das Briefing sortiert – im Verlauf mit Quellenwortlaut, z. B. *Neue Angabe „pays $410 million in cash“*.
- **Aussagen:** Sprecher ist das grammatische Subjekt („Trump says … Huang“ → Trump; Huang steht unter „spricht über“) oder die Person hinter „…, said Jensen Huang“. Angezeigt wird zuerst der **Inhalt** (Originalzitat oder „Kurzfassung laut Medienbericht“), dann Sprecher, Rolle, Anlass (Earnings Call, Mitarbeiterversammlung, Interview …), Datum mit Art („Aussage vom“ vs. „Bericht vom“), Beleglage und Direktlink zum besten Beleg. Mehrere Berichte über dieselbe Aussage (gleiches Zitat oder gleicher Inhalt desselben Sprechers innerhalb von 4 Tagen) werden gebündelt und zählen als ein Ursprung; die Aussage ist mit dem Ereignis verknüpft, das die meisten Berichte hält. Ein **Originalzitat** wird nur gezeigt, wenn das Original vorliegt (eigener Kanal, z. B. Blog oder per X API); sonst steht „laut Medienbericht · Original nicht geprüft“.
- **Beleglage zum konkreten Sachverhalt:** z. B. „Durch SEC-Pflichtmitteilung belegt“, „Offizielle Mitteilung“, „Mehrere Medien berichten über Gespräche/Pläne – keine offizielle Bestätigung“, „3 Medien, ein gemeinsamer Ursprung (Financial Times)“. Berichte, die sich auf dieselbe Ursprungsquelle berufen („according to the Financial Times“, „reportedly“), zählen nur einmal.
- **Kurse:** nur mit angebundenem Kursanbieter (`QUOTES_PROVIDER=finnhub|alphavantage`, kostenloser Schlüssel) – mit Anbieter, Zeitstempel und Verzögerungshinweis. Ohne Kursdaten werden Kursbewegungen nur als Medienangabe mit Quelle und Zeit gezeigt. Aus zeitlicher Nähe wird keine Ursache abgeleitet.
- **Watchlist:** u. a. Elon Musk, Donald Trump, Tim Cook, Satya Nadella, Sundar Pichai, Mark Zuckerberg, Jeff Bezos, Jensen Huang, Lisa Su, Sam Altman, Robyn Denholm sowie Tesla, SpaceX, NVIDIA, Apple, Microsoft, Alphabet, Amazon, Meta, AMD, Intel, TSMC, Broadcom, Oracle, Palantir. Personen sind ihren Unternehmen zugeordnet (z. B. Huang → NVIDIA), damit CEO-Aussagen am Ergebnistag beim richtigen Ereignis landen.
- **SEC-Belege:** Zu jeder 8-K wird einmalig die EDGAR-Indexseite gelesen; verlinkt werden direkt das 8-K-Dokument und die Pressemitteilung (EX-99.x) statt nur der Index.
- **Weitere Einstiege:** Feed-Schnellfilter „Meine Watchlist“ und „Primärquellen“; Watchlist-Spalten „Letztes wichtiges Ereignis“ und „Letzte belegte Aussage“; Themen-Editor mit Vorschau passender Meldungen (Treffer nur im Text sind als mögliche Fehlzuordnung markiert).
- **Stabile Links:** `npm run recluster` gruppiert mit neuen Regeln neu und behält dabei Meldungs-IDs, Lesezeichen und Gelesen-Status; zusammengelegte IDs leiten auf die neue Meldung weiter (z. B. alte `?c=`-Links).

## KI (optional)

Ohne KI arbeitet die App vollständig, aber **ehrlich gekennzeichnet**: Zusammenfassungen sind wörtliche Quellenauszüge, die Einordnung ist regelbasiert, Positions-/Widerspruchsanalyse und Positionswechsel werden nicht behauptet.

```ini
# OpenAI
LLM_PROVIDER=openai
LLM_API_KEY=sk-…
LLM_MODEL=gpt-4.1-mini
LLM_INPUT_PRICE_PER_MTOK=0.40
LLM_OUTPUT_PRICE_PER_MTOK=1.60
LLM_DAILY_BUDGET_USD=1

# Anthropic
LLM_PROVIDER=anthropic
LLM_API_KEY=…
LLM_MODEL=claude-haiku-4-5

# Lokal und kostenlos, z. B. Ollama
LLM_PROVIDER=openai-compatible
LLM_BASE_URL=http://127.0.0.1:11434/v1
LLM_MODEL=llama3.1
```

Preise bitte aus der aktuellen Preisliste des Anbieters eintragen – sie sind die Grundlage für Kostenanzeige und Tagesbudget. Weitere Limits: `LLM_MAX_CLUSTERS_PER_RUN`, `LLM_MAX_INPUT_CHARS_PER_ITEM`.

## Wie Gruppierung, Einordnung und Belege entstehen

1. **Abruf** (`server/connectors`): modulare Connectoren (RSS/Atom, GitHub, arXiv, HN, X). Ein gemeinsamer Fetcher sorgt für Timeouts, Größenlimit, Retries mit Backoff (inkl. `Retry-After`), höfliche Rate-Limits pro Host und Conditional GET (ETag/Last-Modified). Fehlschläge werden mit Fehlertext, Fehlerzähler und nächstem Versuch protokolliert.
2. **Speichern & Deduplizieren** (`pipeline/ingest.ts`): kanonische URLs (Tracking-Parameter, arXiv-Versionen, twitter→x), gleiche URL aus zwei Feeds = ein Beitrag („auch erschienen in“). Geänderte Inhalte werden als **Revision** gespeichert (alte Fassung bleibt einsehbar), neue arXiv-Versionen als Update erkannt.
3. **Anreichern** (`pipeline/classify.ts`): Themen über sichtbare Suchbegriffe, erwähnte Personen/Unternehmen, Aussagecharakter mit Begründung („Formulierung ‚now available‘“). **Autorenschaft** nur über belegte Kanäle (offizieller Feed, eigene Website, verifizierter X-Account) – Namensnennungen gelten als Erwähnung, HN-Nutzernamen nie als Identität.
4. **Gruppieren** (`pipeline/cluster.ts`, inkrementell): gleiche verlinkte Originalquelle, Release-Serien eines Repositorys, TF-IDF-Ähnlichkeit plus Produktkennungen (z. B. `gpt-6.2`, `gemini-4-neon`). Konflikte wie „Gemini 4 Neon“ vs. „Gemini 4 Hydrogen“ oder „1.144“ vs. „1.145“ verhindern Fehlzusammenführungen; Serienbeiträge desselben Herausgebers bleiben getrennt.
5. **Neuigkeitswert** pro Quelle im Cluster: Erstmeldung, neue Details (neue Zahlen/Kennungen), Korrektur, Wiederholung, Reaktion. Nahezu textgleiche Übernahmen (Pressemitteilungen) werden als „übernommene Mitteilung“ markiert und **zählen nicht als unabhängige Bestätigung**.
6. **Beleglage**: *Primärquelle* (offizieller Kanal/Repository/Paper), *unabhängig bestätigt* (≥ 2 unabhängige Herausgeber), *umstritten* (ausdrücklicher Widerspruch), *unklar* – mit dem Hinweis, dass fehlende Bestätigung nicht „falsch“ bedeutet.
7. **Zusammenfassen** (`pipeline/analyze.ts`): mit KI über ein striktes JSON-Schema (zod). Jede Aussage trägt Quellen-IDs; IDs außerhalb des Clusters werden verworfen, Positionsinhaber werden aus den eigenen Daten abgeleitet (nicht vom Modell). Ergebnisse sind per Inhalts-Hash gecacht – unveränderte Cluster werden nie erneut analysiert. Ohne KI: extraktiv.
8. **Relevanz** (`pipeline/rank.ts`): keine Blackbox-Zahl, sondern Gründe – Themenpassung (mit Treffern), Watchlist, Neuigkeitswert seit dem letzten Besuch, Qualität/Direktheit der Quelle, konkrete Verfügbarkeit, unabhängige Bestätigung, gedämpfte Community-Resonanz (Popularität ist nicht Relevanz), Aktualität.
9. **Recherche** (`research/qa.ts`): Zeitraum-, Themen-, Personen- und Absichtserkennung, Volltextsuche (SQLite FTS5/BM25), Antwort nur aus gefundenen Belegen mit Zeitraum. Reichen die Daten nicht, steht das ausdrücklich da (inkl. Grund, z. B. „X-Connector nicht verbunden“). KI-Absätze ohne gültige Belege werden verworfen.

## Sicherheit & Datenschutz

- Externe Inhalte sind **Daten, keine Anweisungen**: Quellen werden im Prompt in `<quelle>`-Blöcke gekapselt, das Systemprompt verbietet das Befolgen von Anweisungen; Ausgaben werden schema-validiert und als Text gerendert (keine Modell-URLs als Links). Anweisungsähnliche Texte werden markiert.
- **SSRF-Schutz**: nur http(s), keine Zugangsdaten in URLs, DNS-Auflösung wird geprüft (private, Loopback-, Link-Local-, CGNAT-, Multicast-Bereiche blockiert) – auch nach Weiterleitungen.
- Server bindet an `127.0.0.1`, prüft den Host-Header (DNS-Rebinding) und verlangt für ändernde Anfragen einen eigenen Header (CSRF). Restriktive CSP.
- Zugangsdaten nur in `.env` (nicht im Repo, nie an den Browser ausgeliefert).
- Löschungen: einzelner Beitrag („Inhalt löschen“), ganze Quelle inkl. aller Inhalte, automatische Entfernung gelöschter X-Posts.

## Architektur

```
server/
  index.ts, cli.ts           Start, CLI (ingest, recluster)
  config.ts, db.ts, seed.ts  Konfiguration, SQLite-Schema (+FTS5), Startdaten
  net/fetcher.ts             sicherer HTTP-Client
  connectors/                rss/github/arxiv (feeds.ts), hackernews.ts, x.ts, markets.ts (Google News, SEC 8-K), quotes.ts (Kurse)
  pipeline/                  ingest, classify, market, cluster, analyze, rank, discussions, maintenance (stabile Neugruppierung)
  ai/provider.ts             OpenAI / Anthropic / OpenAI-kompatibel, Budget, Cache, Kosten
  research/qa.ts             Fragen an den Datenbestand
  jobs/runner.ts             Hintergrundjobs (Scheduler, Sperre, Fortschritt)
  http/app.ts                REST-API (Fastify) + Auslieferung des Frontends
web/                         React + Vite (Briefing, Börse & Aussagen, Feed, Detail, Zeitleiste, Recherche, Watchlist, Status, Themen)
tests/                       node:test – Pipeline, Abruf/Fehler, KI-Validierung, Recherche
```

## Tastenkürzel

`j`/`k` navigieren · `Enter`/`o` öffnen · `Esc` schließen · `b` Lesezeichen · `m` gelesen/ungelesen · `u` Original öffnen · `/` Suche · `g` + `b/m/f/d/t/r/w/s/e` Bereiche · `Shift+R` aktualisieren · `?` Hilfe

## Bekannte Einschränkungen

- Ohne KI sind Zusammenfassungen Auszüge und Gegenpositionen werden nur bei ausdrücklichen Einwänden/Dementis erkannt; Positionswechsel werden dann gar nicht ausgewiesen.
- Clustering ist heuristisch (konservativ eingestellt: lieber zwei Meldungen als eine falsche Zusammenführung).
- Einige Feeds liefern nur Titel/Kurzbeschreibung; dann wird der beste Text einer anderen Quelle zitiert und benannt.
- In dieser Umgebung schlug `www.latent.space` per TLS fehl; die Quelle nutzt daher `latent.space/feed`.
- Earnings-Call-Transkripte und Truth Social sind nicht angebunden; Aussagen daraus erscheinen nur als Medienwiedergabe („Original nicht geprüft“).
- Die Gewichtung der Wesentlichkeit (`server/pipeline/rank.ts`, `computeMateriality`) ist regelbasiert und transparent, aber nicht an Nutzerverhalten kalibriert.
