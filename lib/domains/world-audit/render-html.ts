/**
 * Self-contained mobile-first HTML feedback form renderer for `rpg world audit --html`.
 * Uses container queries, system fonts, relative image paths (for Optimus Cloud inlining),
 * preselected recommendations, >=48px radio chips, `Pause — let's talk`, 16px textareas,
 * localStorage persistence, and a sticky Copy answer bar.
 */

import { type AuditFinding, type WorldAuditReport } from "./types";

export interface RenderWorldAuditHtmlOptions {
  title?: string;
  topicId?: string;
  renderedImages?: Set<string>;
}

function esc(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function severityLabel(severity: AuditFinding["severity"]): string {
  if (severity === "bad") return "Needs ruling";
  if (severity === "ok") return "Grounded split";
  return "Open call";
}

export function renderWorldAuditFeedbackHtml(report: WorldAuditReport, opts: RenderWorldAuditHtmlOptions = {}): string {
  const isLocalScale = report.scaleMiles !== undefined && report.scaleMiles <= 5;
  const title = opts.title ?? `World Causality Audit — ${report.root.split("/").pop() ?? report.root}`;
  const topicId = opts.topicId ?? (isLocalScale ? "session-audit" : "world-audit");
  const storageKey = `rpg-world-audit:${topicId}:${report.root}:${report.mapNote ?? ""}`;
  const badCount = report.findings.filter((f) => f.severity === "bad").length;
  const askCount = report.findings.filter((f) => f.severity === "ask").length;
  const okCount = report.findings.filter((f) => f.severity === "ok").length;

  const realmRows = report.realms
    .map(
      (r) => `<tr>
        <td><strong>${esc(r.name)}</strong><span class="sub-cell">${esc(r.capital ?? "—")}</span></td>
        <td class="num">${(r.capitalPop ?? 0).toLocaleString()}</td>
        <td class="num">${r.totalPop.toLocaleString()}</td>
        <td class="num"><span class="status-pill is-${r.urbanSharePct > 22 ? "bad" : r.urbanSharePct > 16 ? "ask" : "ok"}">${r.urbanSharePct}%</span></td>
      </tr>`
    )
    .join("\n");

  const cardsHtml = report.findings
    .map((f, idx) => {
      const qNum = idx + 1;
      const hasImage = f.visual && (!opts.renderedImages || opts.renderedImages.has(f.visual.filename));
      const allOptions = [
        ...f.options,
        {
          id: "pause",
          label: "Pause — let's talk",
          summary: "Hold this item for desktop discussion while applying the rest of your rulings.",
          recommended: false,
        },
      ];
      const defaultIdx = Math.max(
        0,
        allOptions.findIndex((o) => o.recommended)
      );

      const chipsHtml = allOptions
        .map((opt, optIdx) => {
          const inputId = `q${qNum}-opt${optIdx}`;
          const checked = optIdx === defaultIdx ? " checked" : "";
          const pauseClass = opt.id === "pause" ? " is-pause" : "";
          return `<label class="chip${pauseClass}" for="${inputId}">
            <input type="radio" id="${inputId}" name="q${qNum}" value="${esc(opt.label)}" data-default="${optIdx === defaultIdx ? "1" : "0"}"${checked}>
            <span class="chip-body">
              <span class="chip-title">${esc(opt.label)}</span>
              <span class="chip-desc">${esc(opt.summary)}</span>
            </span>
          </label>`;
        })
        .join("\n");

      const figHtml =
        hasImage && f.visual
          ? `<figure class="shot-box">
              <button type="button" class="shot-btn" data-zoom-src="${esc(f.visual.filename)}" data-zoom-alt="${esc(f.visual.caption)}" aria-label="Zoom map for question ${qNum}">
                <img src="${esc(f.visual.filename)}" alt="${esc(f.visual.caption)}">
              </button>
              <figcaption>${esc(f.visual.caption)} · <span>Pinch to zoom or tap map to enlarge</span></figcaption>
            </figure>`
          : "";

      const geminiHtml =
        f.imagePrompts && f.imagePrompts.length > 0
          ? `<div class="gemini-list" role="region" aria-label="Gemini image prompts for question ${qNum}">
              ${f.imagePrompts
                .map((ip, ipIdx) => {
                  const pKey = `q${qNum}-img${ipIdx}`;
                  const geminiUrl = `https://gemini.google.com/app?q=${encodeURIComponent(ip.prompt)}`;
                  return `<div class="gemini-box" data-prompt-key="${pKey}" data-target-path="${esc(ip.targetPath)}">
                    <div class="gemini-head">
                      <span class="gemini-badge">Gemini Image Prompt</span>
                      <span class="gemini-target">Save as <code>${esc(ip.targetPath)}</code></span>
                    </div>
                    <label class="note-label" for="${pKey}-text">${esc(ip.label)} — edit prompt if needed, then tap Open Gemini (copies prompt automatically)</label>
                    <textarea id="${pKey}-text" class="note-input gemini-prompt" rows="5">${esc(ip.prompt)}</textarea>
                    <div class="gemini-actions">
                      <a class="gemini-open-btn" id="${pKey}-open" href="${esc(geminiUrl)}" target="_blank" rel="noopener noreferrer">Copy prompt &amp; open Gemini</a>
                      <button type="button" class="gemini-sub-btn" data-copy-prompt="${pKey}-text">Copy prompt</button>
                      <button type="button" class="gemini-sub-btn gemini-share-btn" data-share-prompt="${pKey}-text" hidden>Share to app…</button>
                    </div>
                    <label class="chip gemini-done-chip" for="${pKey}-done">
                      <input type="checkbox" id="${pKey}-done" data-done-target="${esc(ip.targetPath)}">
                      <span class="chip-body">
                        <span class="chip-title">Generated in Gemini</span>
                        <span class="chip-desc">Marks <code>${esc(ip.targetPath)}</code> as ready in your copied feedback answer.</span>
                      </span>
                    </label>
                  </div>`;
                })
                .join("\n")}
            </div>`
          : "";

      return `<article class="audit-card" id="card-${qNum}" data-q="${qNum}" aria-label="Question ${qNum}: ${esc(f.title)}">
        <div class="card-inner">
          <div class="card-top">
            <span class="q-index">#${qNum} · Blast ${f.blastRadius}/5 · ${esc(f.domain)}</span>
            <span class="status-pill is-${f.severity}">${esc(severityLabel(f.severity))}</span>
          </div>
          <h2>${esc(f.title)}</h2>
          <p class="expected">${esc(f.expected)}</p>
          ${figHtml}
          <dl class="evidence" aria-label="Audit evidence for question ${qNum}">
            <div class="ev-row is-${f.severity}">
              <dt>Automated check</dt>
              <dd>${esc(f.measured)}</dd>
            </div>
            <div class="ev-row">
              <dt>Grainbound benchmark</dt>
              <dd>${esc(f.benchmark)}</dd>
            </div>
            <div class="ev-row is-ok">
              <dt>Our call</dt>
              <dd>${esc(f.verdict)}</dd>
            </div>
            <div class="ev-row is-ask">
              <dt>Impact if changed</dt>
              <dd>${esc(f.impactIfChanged)}</dd>
            </div>
          </dl>
          ${geminiHtml}
          <fieldset class="choices" aria-label="Your ruling for question ${qNum}">
            <legend>Choose ruling (canon notes stay untouched unless you ask to apply)</legend>
            <div class="chip-list">
              ${chipsHtml}
            </div>
            <label class="note-label" for="note-${qNum}">Optional note for #${qNum}</label>
            <textarea id="note-${qNum}" class="note-input" rows="2" placeholder="Add a tweak, name, or veto reason…"></textarea>
          </fieldset>
        </div>
      </article>`;
    })
    .join("\n");

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <title>${esc(title)}</title>
  <style>
    :root {
      color-scheme: light dark;
      --bg: #f6f4ef;
      --surface: #ffffff;
      --surface-subtle: #f0ece3;
      --ink: #1d1b18;
      --muted: #5e584f;
      --border: #d8d1c5;
      --accent: #9a4419;
      --accent-soft: #fbeee6;
      --ok-bg: #e7f4ec;
      --ok-ink: #165b33;
      --ok-border: #9bd0b0;
      --ask-bg: #fdf3dc;
      --ask-ink: #7c4d05;
      --ask-border: #e6c274;
      --bad-bg: #fbe8e6;
      --bad-ink: #8c2318;
      --bad-border: #e3a29b;
      --shadow: 0 2px 10px rgba(25, 20, 15, 0.06);
    }
    @media (prefers-color-scheme: dark) {
      :root {
        --bg: #141311;
        --surface: #1e1c19;
        --surface-subtle: #282520;
        --ink: #f1ede6;
        --muted: #b4aba0;
        --border: #3a352e;
        --accent: #f08c55;
        --accent-soft: #332219;
        --ok-bg: #162b20;
        --ok-ink: #7ee2a8;
        --ok-border: #2b5a3f;
        --ask-bg: #2f2512;
        --ask-ink: #f5ca69;
        --ask-border: #664f1f;
        --bad-bg: #321a18;
        --bad-ink: #f99b91;
        --bad-border: #6b2f2a;
        --shadow: 0 4px 16px rgba(0, 0, 0, 0.35);
      }
    }
    *, *::before, *::after {
      box-sizing: border-box;
    }
    html, body {
      margin: 0;
      padding: 0;
      background: var(--bg);
      color: var(--ink);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      line-height: 1.5;
      overflow-x: hidden;
      -webkit-text-size-adjust: 100%;
    }
    .shell {
      max-width: 760px;
      margin: 0 auto;
      padding: calc(16px + env(safe-area-inset-top, 0px)) calc(14px + env(safe-area-inset-right, 0px)) calc(108px + env(safe-area-inset-bottom, 0px)) calc(14px + env(safe-area-inset-left, 0px));
      display: grid;
      gap: 18px;
    }
    header.hero {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 14px;
      padding: 18px;
      box-shadow: var(--shadow);
      container-type: inline-size;
    }
    .eyebrow {
      font-size: 0.78rem;
      font-weight: 700;
      letter-spacing: 0.05em;
      text-transform: uppercase;
      color: var(--accent);
      margin: 0 0 4px;
    }
    header.hero h1 {
      font-size: 1.35rem;
      line-height: 1.25;
      margin: 0 0 8px;
    }
    .hero-lead {
      margin: 0 0 14px;
      color: var(--muted);
      font-size: 0.95rem;
    }
    .kpi-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 8px;
      margin-bottom: 14px;
    }
    @container (min-width: 500px) {
      .kpi-grid {
        grid-template-columns: repeat(4, minmax(0, 1fr));
      }
    }
    .kpi {
      background: var(--surface-subtle);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 8px 10px;
    }
    .kpi-val {
      display: block;
      font-size: 1.08rem;
      font-weight: 700;
      font-variant-numeric: tabular-nums;
    }
    .kpi-lbl {
      display: block;
      font-size: 0.76rem;
      color: var(--muted);
    }
    .table-wrap {
      overflow-x: auto;
      border: 1px solid var(--border);
      border-radius: 10px;
    }
    table.realm-table {
      width: 100%;
      border-collapse: collapse;
      font-size: 0.85rem;
    }
    table.realm-table th,
    table.realm-table td {
      padding: 8px 10px;
      border-bottom: 1px solid var(--border);
      text-align: left;
    }
    table.realm-table tr:last-child td {
      border-bottom: none;
    }
    table.realm-table th {
      background: var(--surface-subtle);
      color: var(--muted);
      font-weight: 600;
      font-size: 0.76rem;
      text-transform: uppercase;
      letter-spacing: 0.03em;
    }
    table.realm-table td.num,
    table.realm-table th.num {
      text-align: right;
      font-variant-numeric: tabular-nums;
    }
    .sub-cell {
      display: block;
      font-size: 0.75rem;
      color: var(--muted);
    }
    main.cards {
      display: grid;
      gap: 18px;
    }
    .audit-card {
      container-type: inline-size;
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 14px;
      box-shadow: var(--shadow);
    }
    .card-inner {
      padding: 16px;
      display: grid;
      gap: 12px;
    }
    @container (min-width: 540px) {
      .card-inner {
        padding: 20px;
      }
    }
    .card-top {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      flex-wrap: wrap;
    }
    .q-index {
      font-size: 0.78rem;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--muted);
      font-variant-numeric: tabular-nums;
    }
    .status-pill {
      display: inline-flex;
      align-items: center;
      padding: 2px 9px;
      border-radius: 999px;
      font-size: 0.75rem;
      font-weight: 700;
      border: 1px solid transparent;
      font-variant-numeric: tabular-nums;
    }
    .status-pill.is-ok {
      background: var(--ok-bg);
      color: var(--ok-ink);
      border-color: var(--ok-border);
    }
    .status-pill.is-ask {
      background: var(--ask-bg);
      color: var(--ask-ink);
      border-color: var(--ask-border);
    }
    .status-pill.is-bad {
      background: var(--bad-bg);
      color: var(--bad-ink);
      border-color: var(--bad-border);
    }
    .audit-card h2 {
      margin: 0;
      font-size: 1.12rem;
      line-height: 1.3;
    }
    .expected {
      margin: 0;
      font-size: 0.94rem;
      color: var(--muted);
    }
    .shot-box {
      margin: 0;
      border: 1px solid var(--border);
      border-radius: 10px;
      overflow: hidden;
      background: var(--surface-subtle);
    }
    .shot-btn {
      display: block;
      width: 100%;
      padding: 0;
      border: 0;
      background: #f6f2e9;
      cursor: zoom-in;
    }
    .shot-btn img {
      display: block;
      width: 100%;
      height: auto;
    }
    .shot-box figcaption {
      padding: 7px 10px;
      font-size: 0.78rem;
      color: var(--muted);
      border-top: 1px solid var(--border);
    }
    .shot-box figcaption span {
      font-weight: 600;
      color: var(--accent);
    }
    dl.evidence {
      margin: 0;
      display: grid;
      gap: 8px;
    }
    .ev-row {
      padding: 9px 11px;
      border-radius: 9px;
      background: var(--surface-subtle);
      border-left: 4px solid var(--border);
    }
    .ev-row.is-ok {
      background: var(--ok-bg);
      border-left-color: var(--ok-ink);
    }
    .ev-row.is-ask {
      background: var(--ask-bg);
      border-left-color: var(--ask-ink);
    }
    .ev-row.is-bad {
      background: var(--bad-bg);
      border-left-color: var(--bad-ink);
    }
    @container (min-width: 540px) {
      .ev-row {
        display: grid;
        grid-template-columns: 150px minmax(0, 1fr);
        gap: 10px;
        align-items: baseline;
      }
    }
    dl.evidence dt {
      font-size: 0.76rem;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.03em;
      color: var(--muted);
      margin-bottom: 2px;
    }
    .ev-row.is-ok dt { color: var(--ok-ink); }
    .ev-row.is-ask dt { color: var(--ask-ink); }
    .ev-row.is-bad dt { color: var(--bad-ink); }
    dl.evidence dd {
      margin: 0;
      font-size: 0.9rem;
    }
    fieldset.choices {
      margin: 0;
      padding: 0;
      border: 0;
      min-width: 0;
      display: grid;
      gap: 8px;
    }
    fieldset.choices legend {
      padding: 0;
      margin-bottom: 6px;
      font-size: 0.82rem;
      font-weight: 700;
      color: var(--muted);
    }
    .chip-list {
      display: grid;
      gap: 8px;
    }
    label.chip {
      display: flex;
      align-items: flex-start;
      gap: 10px;
      min-height: 52px;
      padding: 11px 12px;
      border-radius: 10px;
      border: 1.5px solid var(--border);
      background: var(--surface);
      cursor: pointer;
      user-select: none;
    }
    label.chip:has(input:checked) {
      border-color: var(--accent);
      background: var(--accent-soft);
    }
    label.chip.is-pause:has(input:checked) {
      border-color: var(--ask-ink);
      background: var(--ask-bg);
    }
    label.chip input[type="radio"] {
      margin-top: 3px;
      width: 18px;
      height: 18px;
      flex: 0 0 18px;
      accent-color: var(--accent);
    }
    .chip-body {
      display: grid;
      gap: 2px;
      min-width: 0;
    }
    .chip-title {
      font-size: 0.93rem;
      font-weight: 700;
      line-height: 1.3;
    }
    .chip-desc {
      font-size: 0.83rem;
      color: var(--muted);
      line-height: 1.38;
    }
    .note-label {
      font-size: 0.8rem;
      font-weight: 600;
      color: var(--muted);
      margin-top: 2px;
    }
    .note-input {
      width: 100%;
      font-family: inherit;
      font-size: 16px;
      line-height: 1.4;
      padding: 9px 11px;
      border-radius: 9px;
      border: 1px solid var(--border);
      background: var(--surface-subtle);
      color: var(--ink);
      resize: vertical;
    }
    .gemini-list {
      display: grid;
      gap: 10px;
    }
    .gemini-box {
      display: grid;
      gap: 8px;
      padding: 12px;
      border-radius: 11px;
      border: 1.5px solid var(--accent);
      background: var(--accent-soft);
    }
    .gemini-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      flex-wrap: wrap;
    }
    .gemini-badge {
      display: inline-flex;
      align-items: center;
      padding: 2px 9px;
      border-radius: 999px;
      font-size: 0.74rem;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      background: var(--accent);
      color: #ffffff;
    }
    @media (prefers-color-scheme: dark) {
      .gemini-badge {
        color: #141311;
      }
    }
    .gemini-target {
      font-size: 0.8rem;
      color: var(--muted);
    }
    .gemini-prompt {
      background: var(--surface);
      font-size: 16px;
    }
    .gemini-actions {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
    }
    .gemini-open-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-height: 48px;
      padding: 0 16px;
      border-radius: 10px;
      background: var(--accent);
      color: #ffffff;
      text-decoration: none;
      font-size: 0.92rem;
      font-weight: 700;
      flex: 1 1 220px;
      text-align: center;
    }
    @media (prefers-color-scheme: dark) {
      .gemini-open-btn {
        color: #141311;
      }
    }
    .gemini-sub-btn {
      min-height: 48px;
      padding: 0 14px;
      border-radius: 10px;
      border: 1px solid var(--border);
      background: var(--surface);
      color: var(--ink);
      font-family: inherit;
      font-size: 0.88rem;
      font-weight: 600;
      cursor: pointer;
    }
    label.chip.gemini-done-chip input[type="checkbox"] {
      margin-top: 3px;
      width: 18px;
      height: 18px;
      flex: 0 0 18px;
      accent-color: var(--accent);
    }
    .general-box {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 14px;
      padding: 16px;
      box-shadow: var(--shadow);
      display: grid;
      gap: 10px;
    }
    .general-box h2 {
      margin: 0;
      font-size: 1.02rem;
    }
    details.raw-preview {
      border-top: 1px solid var(--border);
      padding-top: 10px;
    }
    details.raw-preview summary {
      cursor: pointer;
      font-size: 0.84rem;
      font-weight: 600;
      color: var(--muted);
    }
    #answer-preview {
      margin-top: 8px;
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 16px;
    }
    footer.sticky-bar {
      position: fixed;
      left: 0;
      right: 0;
      bottom: 0;
      z-index: 20;
      background: var(--surface);
      border-top: 1px solid var(--border);
      padding: 10px calc(14px + env(safe-area-inset-right, 0px)) calc(10px + env(safe-area-inset-bottom, 0px)) calc(14px + env(safe-area-inset-left, 0px));
      box-shadow: 0 -4px 16px rgba(0, 0, 0, 0.08);
    }
    .bar-inner {
      max-width: 760px;
      margin: 0 auto;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
    }
    .bar-status {
      font-size: 0.84rem;
      color: var(--muted);
      font-variant-numeric: tabular-nums;
    }
    .bar-status strong {
      color: var(--ink);
    }
    .copy-btn {
      min-height: 48px;
      padding: 0 20px;
      border-radius: 10px;
      border: 0;
      background: var(--accent);
      color: #ffffff;
      font-family: inherit;
      font-size: 0.95rem;
      font-weight: 700;
      cursor: pointer;
      white-space: nowrap;
    }
    @media (prefers-color-scheme: dark) {
      .copy-btn {
        color: #141311;
      }
    }
    dialog#zoom-dialog {
      max-width: 96vw;
      max-height: 92vh;
      padding: 0;
      border: 1px solid var(--border);
      border-radius: 12px;
      background: var(--surface);
      color: var(--ink);
    }
    dialog#zoom-dialog::backdrop {
      background: rgba(0, 0, 0, 0.72);
    }
    .zoom-wrap {
      display: grid;
      gap: 8px;
      padding: 10px;
    }
    .zoom-wrap img {
      max-width: 100%;
      max-height: 80vh;
      width: auto;
      height: auto;
      margin: 0 auto;
      display: block;
      background: #f6f2e9;
      border-radius: 6px;
    }
    .zoom-bar {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 10px;
      font-size: 0.84rem;
      color: var(--muted);
    }
    .zoom-close {
      min-height: 40px;
      padding: 0 14px;
      border-radius: 8px;
      border: 1px solid var(--border);
      background: var(--surface-subtle);
      color: var(--ink);
      font-weight: 600;
      cursor: pointer;
    }
  </style>
</head>
<body>
  <div class="shell">
    <header class="hero" aria-label="Audit overview">
      <p class="eyebrow">The Grainbound · Non-Destructive World Audit</p>
      <h1>${esc(title)}</h1>
      <p class="hero-lead">Read-only causality pass across <code>${esc(report.root)}</code>. Zero canon files were modified; cards are ordered from smallest to largest blast radius with our recommended call preselected.</p>
      <div class="kpi-grid" role="group" aria-label="Audit metrics">
        <div class="kpi"><span class="kpi-val">${report.scannedNotes}</span><span class="kpi-lbl">Notes audited</span></div>
        <div class="kpi"><span class="kpi-val">${isLocalScale ? `${report.scaleMiles} mi/hex` : report.totalPopulation.toLocaleString()}</span><span class="kpi-lbl">${isLocalScale ? `${report.settlements.length} mapped settlements` : "Total population"}</span></div>
        <div class="kpi"><span class="kpi-val">${badCount} need call · ${askCount} open</span><span class="kpi-lbl">${okCount} grounded</span></div>
        <div class="kpi"><span class="kpi-val">0 edited</span><span class="kpi-lbl">Canon preserved</span></div>
      </div>
      ${
        report.realms.length > 0
          ? `<div class="table-wrap" role="region" aria-label="Realm demographic summary">
              <table class="realm-table">
                <thead>
                  <tr>
                    <th>Realm</th>
                    <th class="num">Capital</th>
                    <th class="num">Total</th>
                    <th class="num">Urban</th>
                  </tr>
                </thead>
                <tbody>
                  ${realmRows}
                </tbody>
              </table>
            </div>`
          : ""
      }
    </header>

    <main class="cards" aria-label="Audit rulings">
      ${cardsHtml}

      <section class="general-box" aria-label="General feedback and manual copy">
        <h2>General note</h2>
        <label class="note-label" for="general-note">Anything else about Slitters / Caulkin canon or how you want rulings recorded (e.g. session prep vs. atlas notes)?</label>
        <textarea id="general-note" class="note-input" rows="3" placeholder="Optional overall guidance…"></textarea>
        <details class="raw-preview">
          <summary>Plain-text answer (fallback copy)</summary>
          <textarea id="answer-preview" class="note-input" rows="9" readonly aria-label="Plain-text feedback summary"></textarea>
        </details>
      </section>
    </main>
  </div>

  <footer class="sticky-bar" aria-label="Copy feedback bar">
    <div class="bar-inner">
      <div class="bar-status" id="bar-status"><strong>${report.findings.length} rulings ready</strong> · defaults preselected</div>
      <button type="button" class="copy-btn" id="copy-btn">Copy answer</button>
    </div>
  </footer>

  <dialog id="zoom-dialog" aria-label="Enlarged map">
    <div class="zoom-wrap">
      <img id="zoom-img" alt="">
      <div class="zoom-bar">
        <span id="zoom-caption"></span>
        <button type="button" class="zoom-close" id="zoom-close">Close</button>
      </div>
    </div>
  </dialog>

  <script>
    (function () {
      var STORAGE_KEY = ${JSON.stringify(storageKey)};
      var TOPIC_ID = ${JSON.stringify(topicId)};
      var CONTEXT_PATH = ${JSON.stringify(report.root)};
      var cards = Array.prototype.slice.call(document.querySelectorAll(".audit-card"));
      var generalEl = document.getElementById("general-note");
      var previewEl = document.getElementById("answer-preview");
      var statusEl = document.getElementById("bar-status");
      var copyBtn = document.getElementById("copy-btn");

      function loadSaved() {
        try {
          var raw = localStorage.getItem(STORAGE_KEY);
          if (!raw) return;
          var data = JSON.parse(raw);
          if (data && typeof data === "object") {
            cards.forEach(function (card) {
              var q = card.getAttribute("data-q");
              var savedChoice = data["q" + q];
              if (savedChoice) {
                var radios = card.querySelectorAll('input[type="radio"]');
                radios.forEach(function (r) {
                  if (r.value === savedChoice) r.checked = true;
                });
              }
              var noteEl = document.getElementById("note-" + q);
              if (noteEl && typeof data["n" + q] === "string") {
                noteEl.value = data["n" + q];
              }
              card.querySelectorAll(".gemini-box").forEach(function (box) {
                var pKey = box.getAttribute("data-prompt-key");
                var pText = document.getElementById(pKey + "-text");
                var pOpen = document.getElementById(pKey + "-open");
                var pDone = document.getElementById(pKey + "-done");
                if (pText && typeof data["gp:" + pKey] === "string") {
                  pText.value = data["gp:" + pKey];
                }
                if (pOpen && pText) {
                  pOpen.href = "https://gemini.google.com/app?q=" + encodeURIComponent(pText.value.trim());
                }
                if (pDone && typeof data["gd:" + pKey] === "boolean") {
                  pDone.checked = data["gd:" + pKey];
                }
              });
            });
            if (generalEl && typeof data.general === "string") {
              generalEl.value = data.general;
            }
          }
        } catch (_e) {}
      }

      function buildSummary() {
        var lines = ["FEEDBACK " + TOPIC_ID + " (" + CONTEXT_PATH + ")"];
        var customized = 0;
        var paused = 0;
        var state = {};
        cards.forEach(function (card) {
          var q = card.getAttribute("data-q");
          var checked = card.querySelector('input[type="radio"]:checked');
          var choice = checked ? checked.value : "Unselected";
          var isDefault = checked ? checked.getAttribute("data-default") === "1" : false;
          var noteEl = document.getElementById("note-" + q);
          var note = noteEl ? noteEl.value.trim().replace(/\\s+/g, " ") : "";
          var genImgs = [];
          card.querySelectorAll(".gemini-box").forEach(function (box) {
            var pKey = box.getAttribute("data-prompt-key");
            var pText = document.getElementById(pKey + "-text");
            var pOpen = document.getElementById(pKey + "-open");
            var pDone = document.getElementById(pKey + "-done");
            if (pText) {
              state["gp:" + pKey] = pText.value;
              if (pOpen) {
                pOpen.href = "https://gemini.google.com/app?q=" + encodeURIComponent(pText.value.trim());
              }
            }
            if (pDone) {
              state["gd:" + pKey] = Boolean(pDone.checked);
              if (pDone.checked) {
                genImgs.push(pDone.getAttribute("data-done-target") || "image");
              }
            }
          });
          var extraParts = [];
          if (genImgs.length > 0) extraParts.push("[image generated: " + genImgs.join(", ") + "]");
          if (note) extraParts.push(note);
          if (!isDefault || extraParts.length > 0) customized++;
          if (choice.indexOf("Pause") === 0) paused++;
          lines.push("#" + q + " " + choice + (extraParts.length > 0 ? " — " + extraParts.join(" · ") : ""));
          state["q" + q] = choice;
          state["n" + q] = noteEl ? noteEl.value : "";
        });
        var gen = generalEl ? generalEl.value.trim().replace(/\\s+/g, " ") : "";
        if (gen) lines.push("note: " + gen);
        state.general = generalEl ? generalEl.value : "";
        try {
          localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
        } catch (_e) {}
        var text = lines.join("\\n");
        if (previewEl) previewEl.value = text;
        if (statusEl) {
          var tail = paused > 0 ? " · " + paused + " paused" : customized > 0 ? " · " + customized + " customized" : " · defaults ready";
          statusEl.innerHTML = "<strong>" + cards.length + " of " + cards.length + " ready</strong>" + tail;
        }
        return text;
      }

      document.addEventListener("change", buildSummary);
      document.addEventListener("input", buildSummary);

      copyBtn.addEventListener("click", function () {
        var text = buildSummary();
        function done() {
          copyBtn.textContent = "Copied! Paste in chat";
          setTimeout(function () {
            copyBtn.textContent = "Copy answer";
          }, 2400);
        }
        function fallback() {
          var details = document.querySelector("details.raw-preview");
          if (details) details.open = true;
          if (previewEl) {
            previewEl.focus();
            previewEl.select();
            try {
              document.execCommand("copy");
              done();
              return;
            } catch (_e) {}
          }
          copyBtn.textContent = "Open fallback box above";
        }
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text).then(done, fallback);
        } else {
          fallback();
        }
      });

      var dialog = document.getElementById("zoom-dialog");
      var zoomImg = document.getElementById("zoom-img");
      var zoomCap = document.getElementById("zoom-caption");
      var zoomClose = document.getElementById("zoom-close");
      document.querySelectorAll(".shot-btn").forEach(function (btn) {
        btn.addEventListener("click", function () {
          if (!dialog || !dialog.showModal) return;
          zoomImg.src = btn.getAttribute("data-zoom-src") || "";
          zoomImg.alt = btn.getAttribute("data-zoom-alt") || "";
          zoomCap.textContent = btn.getAttribute("data-zoom-alt") || "";
          dialog.showModal();
        });
      });
      if (zoomClose && dialog) {
        zoomClose.addEventListener("click", function () {
          dialog.close();
        });
        dialog.addEventListener("click", function (ev) {
          if (ev.target === dialog) dialog.close();
        });
      }

      function copyTextRaw(val, onDone) {
        function legacyCopy() {
          var tmp = document.createElement("textarea");
          tmp.value = val;
          tmp.setAttribute("readonly", "");
          tmp.style.position = "fixed";
          tmp.style.opacity = "0";
          document.body.appendChild(tmp);
          tmp.select();
          try {
            document.execCommand("copy");
            if (onDone) onDone();
          } catch (_e) {}
          document.body.removeChild(tmp);
        }
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(val).then(function () {
            if (onDone) onDone();
          }, legacyCopy);
        } else {
          legacyCopy();
        }
      }

      document.querySelectorAll(".gemini-box").forEach(function (box) {
        var pKey = box.getAttribute("data-prompt-key");
        var pText = document.getElementById(pKey + "-text");
        var pOpen = document.getElementById(pKey + "-open");
        if (pOpen && pText) {
          pOpen.addEventListener("click", function () {
            var val = pText.value.trim();
            pOpen.href = "https://gemini.google.com/app?q=" + encodeURIComponent(val);
            copyTextRaw(val, function () {
              var orig = pOpen.textContent;
              pOpen.textContent = "Prompt copied! Paste in Gemini if needed";
              setTimeout(function () {
                pOpen.textContent = orig;
              }, 3200);
            });
          });
        }
      });

      document.querySelectorAll("[data-copy-prompt]").forEach(function (btn) {
        btn.addEventListener("click", function () {
          var targetId = btn.getAttribute("data-copy-prompt");
          var pText = document.getElementById(targetId);
          if (!pText) return;
          copyTextRaw(pText.value.trim(), function () {
            var orig = btn.textContent;
            btn.textContent = "Copied!";
            setTimeout(function () {
              btn.textContent = orig;
            }, 2000);
          });
        });
      });

      if (navigator.share) {
        document.querySelectorAll(".gemini-share-btn").forEach(function (btn) {
          btn.hidden = false;
          btn.addEventListener("click", function () {
            var targetId = btn.getAttribute("data-share-prompt");
            var pText = document.getElementById(targetId);
            if (!pText) return;
            navigator.share({ text: pText.value.trim() }).catch(function () {});
          });
        });
      }

      loadSaved();
      buildSummary();
    })();
  </script>
</body>
</html>
`;
}
