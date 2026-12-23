/**
 * Interactive read-only Obsidian board for `rpg world-audit`.
 * Displays causality findings ordered smallest-to-largest blast radius,
 * lets the GM pick canon-preserving rulings, and copies a `FEEDBACK` summary.
 */

import * as React from "react";
import { type AuditDomain, type AuditFinding, type WorldAuditReport } from "lib/domains/world-audit/types";

export interface WorldAuditBoardProps {
  report: WorldAuditReport;
  onOpenNote?: (path: string) => void;
}

const DOMAIN_LABELS: Record<AuditDomain | "all", string> = {
  all: "All domains",
  prose: "Prose",
  calories: "Calories",
  governance: "Governance",
  supply: "Supply",
  lore: "Living Lore",
};

const SEVERITY_LABELS: Record<AuditFinding["severity"], string> = {
  bad: "Needs ruling",
  ask: "Open call",
  ok: "Grounded split",
};

export function WorldAuditBoard({ report, onOpenNote }: WorldAuditBoardProps): React.ReactElement {
  const [domainFilter, setDomainFilter] = React.useState<AuditDomain | "all">("all");
  const [picks, setPicks] = React.useState<Record<string, string>>(() => {
    const init: Record<string, string> = {};
    for (const f of report.findings) {
      const rec = f.options.find((o) => o.recommended) ?? f.options[0];
      if (rec) init[f.id] = rec.label;
    }
    return init;
  });
  const [notes, setNotes] = React.useState<Record<string, string>>({});
  const [copied, setCopied] = React.useState(false);

  const visible = report.findings.filter((f) => domainFilter === "all" || f.domain === domainFilter);

  const copySummary = React.useCallback(() => {
    const lines = [`FEEDBACK world-audit (${report.root})`];
    report.findings.forEach((f, idx) => {
      const choice = picks[f.id] ?? f.options[0]?.label ?? "Unselected";
      const note = (notes[f.id] ?? "").trim().replace(/\s+/g, " ");
      lines.push(`#${idx + 1} ${choice}${note ? ` — ${note}` : ""}`);
    });
    const text = lines.join("\n");
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(text).then(() => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 2200);
      });
    }
  }, [notes, picks, report]);

  return (
    <section className="rpg-wa-board" aria-label="World Causality Audit Board">
      <header className="rpg-wa-header">
        <div className="rpg-wa-chips">
          <span className="rpg-wa-chip is-accent">{report.scannedNotes} notes read</span>
          <span className="rpg-wa-chip">{report.totalPopulation.toLocaleString()} total population</span>
          {report.scaleMiles ? <span className="rpg-wa-chip">{report.scaleMiles} mi / hex</span> : null}
          <span className="rpg-wa-chip">0 canon files modified</span>
        </div>
        <div className="rpg-wa-filters" role="group" aria-label="Filter findings by domain">
          {(Object.keys(DOMAIN_LABELS) as Array<AuditDomain | "all">).map((d) => (
            <button
              key={d}
              type="button"
              className={`rpg-wa-filter${domainFilter === d ? " is-active" : ""}`}
              onClick={() => setDomainFilter(d)}
            >
              {DOMAIN_LABELS[d]}
            </button>
          ))}
        </div>
      </header>

      <div className="rpg-wa-list">
        {visible.map((f) => {
          const num = report.findings.indexOf(f) + 1;
          const allOptions = [
            ...f.options,
            {
              id: "pause",
              label: "Pause — let's talk",
              summary: "Hold this card for discussion without blocking other rulings.",
            },
          ];
          const selected = picks[f.id] ?? allOptions[0]?.label ?? "";

          return (
            <article key={f.id} className="rpg-wa-card" aria-label={`Finding ${num}: ${f.title}`}>
              <div className="rpg-wa-card-top">
                <span className="rpg-wa-index">
                  #{num} · Blast {f.blastRadius}/5 · {f.domain}
                </span>
                <span className={`rpg-wa-badge is-${f.severity}`}>{SEVERITY_LABELS[f.severity]}</span>
              </div>
              <h4 className="rpg-wa-title">{f.title}</h4>
              <p className="rpg-wa-expected">{f.expected}</p>
              {f.notePaths.length > 0 ? (
                <div className="rpg-wa-links">
                  {f.notePaths.map((p) => (
                    <button key={p} type="button" className="rpg-wa-link" onClick={() => onOpenNote?.(p)}>
                      {p.split("/").pop()?.replace(/\.md$/i, "") ?? p}
                    </button>
                  ))}
                </div>
              ) : null}
              <dl className="rpg-wa-dl">
                <div className={`rpg-wa-dl-row is-${f.severity}`}>
                  <dt>Measured</dt>
                  <dd>{f.measured}</dd>
                </div>
                <div className="rpg-wa-dl-row">
                  <dt>Benchmark</dt>
                  <dd>{f.benchmark}</dd>
                </div>
                <div className="rpg-wa-dl-row is-ok">
                  <dt>Our call</dt>
                  <dd>{f.verdict}</dd>
                </div>
                <div className="rpg-wa-dl-row is-ask">
                  <dt>If changed</dt>
                  <dd>{f.impactIfChanged}</dd>
                </div>
              </dl>
              {f.imagePrompts && f.imagePrompts.length > 0 ? (
                <div className="rpg-wa-gemini-list">
                  {f.imagePrompts.map((ip) => (
                    <div key={ip.id} className="rpg-wa-gemini">
                      <div className="rpg-wa-gemini-head">
                        <span className="rpg-wa-badge is-ask">Gemini Image Prompt</span>
                        <code className="rpg-wa-gemini-target">{ip.targetPath}</code>
                      </div>
                      <p className="rpg-wa-opt-desc">{ip.prompt}</p>
                      <a
                        className="rpg-wa-gemini-btn"
                        href={`https://gemini.google.com/app?q=${encodeURIComponent(ip.prompt)}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() => {
                          if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
                            void navigator.clipboard.writeText(ip.prompt);
                          }
                        }}
                      >
                        Copy prompt &amp; open Gemini
                      </a>
                    </div>
                  ))}
                </div>
              ) : null}
              <div className="rpg-wa-options" role="radiogroup" aria-label={`Ruling for finding ${num}`}>
                {allOptions.map((opt) => {
                  const active = selected === opt.label;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      className={`rpg-wa-opt${active ? " is-selected" : ""}`}
                      onClick={() => setPicks((prev) => ({ ...prev, [f.id]: opt.label }))}
                    >
                      <span className="rpg-wa-opt-label">{opt.label}</span>
                      <span className="rpg-wa-opt-desc">{opt.summary}</span>
                    </button>
                  );
                })}
              </div>
              <input
                type="text"
                className="rpg-wa-note"
                placeholder={`Optional note for #${num}…`}
                value={notes[f.id] ?? ""}
                onChange={(e) => setNotes((prev) => ({ ...prev, [f.id]: e.target.value }))}
              />
            </article>
          );
        })}
      </div>

      <footer className="rpg-wa-footer">
        <span className="rpg-wa-status">{report.findings.length} non-destructive rulings ready</span>
        <button type="button" className="rpg-wa-copy" onClick={copySummary}>
          {copied ? "Copied feedback!" : "Copy rulings"}
        </button>
      </footer>
    </section>
  );
}
