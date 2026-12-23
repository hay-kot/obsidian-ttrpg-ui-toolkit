/**
 * Causality-first worldbuilding audit types (The Grainbound framework).
 * Read-only over existing vault atlas notes and merged hex maps.
 */

export type AuditSeverity = "ok" | "ask" | "bad";

export type AuditDomain = "prose" | "calories" | "governance" | "supply" | "lore";

export interface WorldAuditInputNote {
  path: string;
  name: string;
  content: string;
}

export interface WorldAuditHex {
  q: number;
  r: number;
  terrain?: string;
  height?: number;
  paths: string[];
  regions: string[];
}

export interface WorldAuditMark {
  at: [number, number];
  text: string;
  link?: string;
}

export interface WorldAuditMapSummary {
  note: string;
  title?: string;
  level?: number;
  scaleMiles: number;
  hexes: WorldAuditHex[];
  marks: WorldAuditMark[];
}

export interface AuditOption {
  id: string;
  label: string;
  summary: string;
  recommended?: boolean;
}

export interface AuditVisualSpec {
  key: string;
  caption: string;
  mapNote: string;
  level?: number;
  around?: [number, number];
  radius?: number;
  marks?: string[];
  filename: string;
}

export interface AuditImagePrompt {
  id: string;
  label: string;
  targetPath: string;
  prompt: string;
}

export interface AuditFinding {
  id: string;
  blastRadius: number;
  domain: AuditDomain;
  severity: AuditSeverity;
  title: string;
  notePaths: string[];
  expected: string;
  measured: string;
  benchmark: string;
  verdict: string;
  impactIfChanged: string;
  visual?: AuditVisualSpec;
  imagePrompts?: AuditImagePrompt[];
  options: AuditOption[];
}

export interface SettlementSummary {
  name: string;
  path?: string;
  realm?: string;
  population?: number;
  arableAcres?: number;
  isCapital?: boolean;
  coords?: [number, number];
  onRiver?: boolean;
  coastal?: boolean;
}

export interface RealmSummary {
  name: string;
  path: string;
  ruler?: string;
  capital?: string;
  capitalPop?: number;
  ruralPop?: number;
  urbanPop?: number;
  totalPop: number;
  urbanSharePct: number;
  hexCount?: number;
  duchies: string[];
  exports: string[];
  dressRules: string[];
  religion?: string;
  recentEvents?: string;
  settlements: SettlementSummary[];
}

export interface HistoricalEventSummary {
  name: string;
  path: string;
  yearsAgo?: number;
  pastGrandparentLine: boolean;
  summary: string;
}

export interface WorldAuditReport {
  root: string;
  mapNote?: string;
  scaleMiles?: number;
  scannedNotes: number;
  totalPopulation: number;
  hasLongLivedLineages: boolean;
  realms: RealmSummary[];
  settlements: SettlementSummary[];
  events: HistoricalEventSummary[];
  findings: AuditFinding[];
}
