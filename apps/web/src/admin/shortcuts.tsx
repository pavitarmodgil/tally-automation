/** Single-key shortcuts for the order desk, and the "?" help sheet that lists them. */
import { useEffect, useRef, useState } from "react";
import { Keyboard } from "lucide-react";
import { Button, Sheet } from "../components/ui.tsx";

export interface Shortcut {
  /** KeyboardEvent.key: "j", "Enter", "?" … */
  key: string;
  label: string;
  run: () => void;
  /** Hidden and inactive when false (e.g. no permission, wrong status). */
  enabled?: boolean;
}

function typingInField(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable;
}

/**
 * Listens for the given single keys, plus "?" for help. Ignored while typing in a field,
 * with Ctrl/Cmd/Alt held, or while a dialog or sheet is open.
 */
export function useShortcuts(shortcuts: Shortcut[]): {
  helpOpen: boolean;
  setHelpOpen: (v: boolean) => void;
} {
  const [helpOpen, setHelpOpen] = useState(false);
  const latest = useRef(shortcuts);
  latest.current = shortcuts;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || typingInField(e.target))
        return;
      if (document.querySelector('[role="dialog"]')) return;
      // "?" is Shift+/ on most layouts; some report the key as "/" with Shift held.
      if (e.key === "?" || (e.key === "/" && e.shiftKey)) {
        e.preventDefault();
        setHelpOpen(true);
        return;
      }
      const hit = latest.current.find((s) => s.key === e.key && s.enabled !== false);
      if (!hit) return;
      e.preventDefault();
      hit.run();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
  return { helpOpen, setHelpOpen };
}

const KEY_NAMES: Record<string, string> = { Enter: "Enter", "?": "?" };

export function ShortcutsButton({ onClick }: { onClick: () => void }) {
  return (
    <Button size="sm" variant="ghost" onClick={onClick} aria-label="Keyboard shortcuts (press ?)">
      <Keyboard size={16} aria-hidden="true" /> <kbd>?</kbd>
    </Button>
  );
}

export function ShortcutHelp({
  shortcuts,
  open,
  onClose,
}: {
  shortcuts: Shortcut[];
  open: boolean;
  onClose: () => void;
}) {
  if (!open) return null;
  const shown = [
    ...shortcuts.filter((s) => s.enabled !== false),
    { key: "?", label: "Show this list", run: () => {} },
  ];
  return (
    <Sheet title="Keyboard shortcuts" onClose={onClose}>
      <dl className="kv shortcuts">
        {shown.map((s) => (
          <div key={s.key} className="contents">
            <dt>
              <kbd>{KEY_NAMES[s.key] ?? s.key}</kbd>
            </dt>
            <dd>{s.label}</dd>
          </div>
        ))}
      </dl>
      <p className="small muted">Shortcuts don't fire while you're typing in a field.</p>
    </Sheet>
  );
}
