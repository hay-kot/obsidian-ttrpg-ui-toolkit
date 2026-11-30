/**
 * Links to the rules in the vault. `RuleLink` is a link to a rules note: a click opens it (a new tab with
 * Cmd/Ctrl), a hover previews it, as any internal link does. `RoleLink` previews one role's section of a note.
 */

import * as React from "react";
import { createPortal } from "react-dom";
import type { App } from "obsidian";
import { roleSection } from "../../domains/session-log/travel-roles";
import { Markdown } from "../markdown";

const appOf = (): App | undefined => (globalThis as unknown as { app?: App }).app;

export interface RuleLinkProps {
  /** The note's path in the vault, without `.md`. */
  note: string;
  /** The note the link is in, so the link resolves from it. */
  sourcePath: string;
  children: React.ReactNode;
}

export function RuleLink({ note, sourcePath, children }: RuleLinkProps) {
  const open = (e: React.MouseEvent) => {
    e.preventDefault();
    void appOf()?.workspace.openLinkText(note, sourcePath, e.metaKey || e.ctrlKey);
  };
  const preview = (e: React.MouseEvent) => {
    appOf()?.workspace.trigger("hover-link", {
      event: e.nativeEvent,
      source: "preview",
      hoverParent: { hoverPopover: null },
      targetEl: e.currentTarget,
      linktext: note,
      sourcePath,
    });
  };
  return (
    <a
      className="internal-link placeholder-rule-link"
      href={note}
      data-href={note}
      onClick={open}
      onMouseOver={preview}
    >
      {children}
    </a>
  );
}

export interface RoleLinkProps {
  /** The role, as the note heads its section (`Leader`; any case). */
  role: string;
  /** The rules note that holds the roles' sections. */
  note: string;
  sourcePath: string;
  /** What to say when the vault has no such note or section. */
  fallback: string;
  children: React.ReactNode;
}

/**
 * A link to a role's part of the rules: hovered (or focused, or tapped on a touch screen) it shows that
 * role's section of the note, read from the vault, in a preview of its own; clicked with a mouse it opens
 * the note. Obsidian's own hover preview can't reach it: the note keeps its roles inside a rule block,
 * whose headings Obsidian doesn't index.
 */
export function RoleLink({ role, note, sourcePath, fallback, children }: RoleLinkProps) {
  const [open, setOpen] = React.useState(false);
  const [section, setSection] = React.useState<string | null>(null);
  const [at, setAt] = React.useState<{
    left: number;
    top?: number;
    bottom?: number;
    width: number;
    maxHeight: number;
  } | null>(null);
  const anchor = React.useRef<HTMLAnchorElement>(null);
  const pop = React.useRef<HTMLDivElement>(null);
  const closing = React.useRef<number | undefined>(undefined);
  // When a finger last pressed the link: that press's focus and click are a tap's, not a hover's or a key's.
  const touchedAt = React.useRef(-Infinity);
  const byTouch = () => performance.now() - touchedAt.current < 800;
  const id = React.useId();

  // The section, read once when first shown.
  React.useEffect(() => {
    if (!open || section !== null) return;
    const app = appOf();
    const file = app?.metadataCache.getFirstLinkpathDest(note, sourcePath);
    if (!app || !file) {
      setSection("");
      return;
    }
    void app.vault.cachedRead(file).then((text) => setSection(roleSection(text, role) ?? ""));
  }, [open, section, note, sourcePath, role]);

  // Placed under the link, or over it when the room is above; as wide as the window allows.
  React.useLayoutEffect(() => {
    if (!open || !anchor.current) return;
    const r = anchor.current.getBoundingClientRect();
    const width = Math.min(448, window.innerWidth - 16);
    const left = Math.max(8, Math.min(r.left, window.innerWidth - width - 8));
    // Under the link when there's room there, else over it; never past the window's edge (it scrolls inside).
    const below = window.innerHeight - r.bottom - 14;
    const above = r.top - 14;
    setAt(
      below >= 260 || below >= above
        ? { left, top: r.bottom + 6, width, maxHeight: below }
        : { left, bottom: window.innerHeight - r.top + 6, width, maxHeight: above }
    );
  }, [open]);

  // Escape closes the preview before it closes the card; a tap elsewhere closes it too.
  React.useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      setOpen(false);
    };
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!anchor.current?.contains(t) && !pop.current?.contains(t)) setOpen(false);
    };
    window.addEventListener("keydown", onKey, true);
    document.addEventListener("pointerdown", onDown, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      document.removeEventListener("pointerdown", onDown, true);
    };
  }, [open]);

  const show = () => {
    window.clearTimeout(closing.current);
    setOpen(true);
  };
  // A tap's own trailing mouse and focus events don't close what it opened: a tap elsewhere, Escape or a
  // second tap does.
  const hide = () => {
    if (byTouch()) return;
    window.clearTimeout(closing.current);
    closing.current = window.setTimeout(() => setOpen(false), 250);
  };
  React.useEffect(() => () => window.clearTimeout(closing.current), []);

  const onClick = (e: React.MouseEvent) => {
    e.preventDefault();
    // A finger can't hover: a tap shows the preview (its own link opens the note).
    if (byTouch()) {
      setOpen((o) => !o);
      return;
    }
    void appOf()?.workspace.openLinkText(note, sourcePath, e.metaKey || e.ctrlKey);
  };

  return (
    <>
      <a
        ref={anchor}
        className="internal-link placeholder-rule-link placeholder-role-link"
        href={note}
        data-href={note}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onPointerDown={(e) => {
          if (e.pointerType !== "mouse") touchedAt.current = performance.now();
        }}
        onMouseEnter={() => {
          if (!byTouch()) show();
        }}
        onMouseLeave={hide}
        // A tap focuses the link too: the tap's click opens the preview, not the focus.
        onFocus={() => {
          if (!byTouch()) show();
        }}
        onBlur={(e) => {
          if (!pop.current?.contains(e.relatedTarget as Node)) hide();
        }}
        onClick={onClick}
      >
        {children}
      </a>
      {open &&
        at &&
        createPortal(
          <div
            ref={pop}
            id={id}
            role="dialog"
            aria-label={`The ${role}, in the rules`}
            className="rpg-role-preview"
            style={{
              left: at.left,
              width: at.width,
              maxHeight: Math.min(at.maxHeight, 448),
              ...(at.top != null ? { top: at.top } : { bottom: at.bottom }),
            }}
            onMouseEnter={show}
            onMouseLeave={hide}
          >
            <strong className="rpg-role-preview-title">{role}</strong>
            {section === null ? (
              <p className="rpg-role-preview-wait">Reading the rules…</p>
            ) : section ? (
              <Markdown source={section} sourcePath={sourcePath} className="rpg-role-preview-body" />
            ) : (
              <p>{fallback}</p>
            )}
            <RuleLink note={note} sourcePath={sourcePath}>
              Open the Roles rules
            </RuleLink>
          </div>,
          document.body
        )}
    </>
  );
}
