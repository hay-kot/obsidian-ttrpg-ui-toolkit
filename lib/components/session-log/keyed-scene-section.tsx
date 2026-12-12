import type { KeyedSceneCf, KeyedSceneOptions } from "lib/domains/session-log/keyed-scene";

export interface KeyedSceneState extends KeyedSceneOptions {
  enabled: boolean;
}

export interface KeyedSceneSectionProps {
  value: KeyedSceneState;
  defaultTrigger: string;
  onChange: (next: KeyedSceneState) => void;
}

export function KeyedSceneSection({ value, defaultTrigger, onChange }: KeyedSceneSectionProps) {
  return (
    <fieldset className="placeholder-riders">
      <label className="placeholder-rider">
        <input
          type="checkbox"
          checked={value.enabled}
          onChange={(e) => onChange({ ...value, enabled: e.target.checked })}
        />
        <span className="placeholder-rider-name">Open as Keyed Scene</span>
        <small className="placeholder-hint">starts a new scene directly without rolling a Scene Check</small>
      </label>
      {value.enabled && (
        <>
          <div className="placeholder-party-inline">
            <label className="placeholder-field">
              <span className="placeholder-label">Scene #</span>
              <input
                type="text"
                className="placeholder-input"
                value={value.number}
                placeholder="04"
                onChange={(e) => onChange({ ...value, number: e.target.value })}
              />
            </label>
            <label className="placeholder-field">
              <span className="placeholder-label">Chaos Factor</span>
              <select
                className="placeholder-select"
                value={value.cf ?? "+1"}
                onChange={(e) => onChange({ ...value, cf: e.target.value as KeyedSceneCf })}
              >
                <option value="+1">+1 (out of control)</option>
                <option value="-1">−1 (in control)</option>
                <option value="">Unchanged</option>
              </select>
            </label>
          </div>
          <label className="placeholder-field">
            <span className="placeholder-label">Scene title</span>
            <input
              type="text"
              className="placeholder-input"
              value={value.title}
              placeholder="Stones in the Combe"
              onChange={(e) => onChange({ ...value, title: e.target.value })}
            />
          </label>
          <label className="placeholder-field">
            <span className="placeholder-label">
              Trigger<span className="placeholder-optional"> (optional)</span>
            </span>
            <input
              type="text"
              className="placeholder-input"
              value={value.trigger ?? ""}
              placeholder={defaultTrigger}
              onChange={(e) => onChange({ ...value, trigger: e.target.value })}
            />
          </label>
        </>
      )}
    </fieldset>
  );
}
