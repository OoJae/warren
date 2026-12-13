import type { ReactNode } from "react";
import { usePlay } from "../session/store.ts";
import { chipState } from "../session/describe.ts";
import { usePlayer } from "../world/queries.ts";
import { cleanName } from "../text/sanitize.ts";
import { shortAddr } from "../text/format.ts";
import { useNow } from "./useNow.ts";

/**
 * Who is playing and how commands are signed (docs/design-web.md §5.9):
 * `● 4.21 GNOT left today · 6d 23h`, gold when low, ember when it cannot
 * play. It opens the session panel.
 */
export function SessionChip(): ReactNode {
  const play = usePlay();
  const me = usePlayer(play.master).data ?? null;
  const now = useNow();
  const st = chipState(play.mode, play.session, now);
  const label = `${me ? cleanName(me.name) : "Not joined"}: ${st.text}. Open the session panel.`;
  return (
    <button
      type="button"
      className={`chip chip-${st.tone}`}
      title={play.master ?? ""}
      aria-label={label}
      aria-haspopup="dialog"
      onClick={() => { play.openDialog("session"); }}
    >
      <span className={`chip-dot dot-${st.tone}`} aria-hidden="true" />
      <span className="chip-mode">
        <span className="chip-long">{st.text}</span>
        <span className="chip-short">{st.short}</span>
      </span>
      {me ? <span className="chip-name"><bdi>{cleanName(me.name)}</bdi></span> : <span className="chip-name muted">not joined</span>}
      <code className="chip-addr">{play.master ? shortAddr(play.master) : ""}</code>
      <span className="chip-caret" aria-hidden="true">▾</span>
    </button>
  );
}
