import type { ReactNode } from "react";
import { Svg } from "../../brand/Mark.tsx";
import { Sprite } from "../../brand/Sprite.tsx";
import { pixelPaths } from "../../brand/pixels.ts";
import { WORLD_PATH } from "../../config/networks.ts";
import { STEPS } from "./content.ts";

// Pixel arrowheads, drawn in the connector's colour: one points along the
// wide layout's row, the other down the phone's column.
const RIGHT = pixelPaths(["#...", "##..", "###.", "####", "###.", "##..", "#..."]);
const DOWN = pixelPaths(["#######", ".#####.", "..###..", "...#..."]);

type Kind = "next" | "down" | "up";

/** A connector of 2 px segments: straight to the next step, or one step down into the room's realm and back up. */
function Wire({ kind, at }: { kind: Kind; at: number }): ReactNode {
  return (
    <span className={`hw-wire hw-wire-${kind} hw-l${String(at)}`}>
      <span className="hw-seg hw-seg-a" />
      {kind === "next" ? null : (
        <>
          <span className="hw-seg hw-seg-b" />
          <span className="hw-seg hw-seg-c" />
        </>
      )}
      <Svg className="hw-arrow hw-arrow-r" w={4} h={7} scale={2} paths={RIGHT} />
      <Svg className="hw-arrow hw-arrow-d" w={7} h={4} scale={2} paths={DOWN} />
    </span>
  );
}

const WIRES: readonly Kind[] = ["next", "next", "down", "up", "next"];

/**
 * The six steps as two layers of the burrow: the world's realm above, the
 * room's below. The command steps down into the room's realm at 04 and back
 * up at 05 (world.gno: turn.callRoom). The numbered list after it says the
 * same in words, so the drawing is hidden from assistive technology and its
 * caption carries the summary.
 */
export function Flow(): ReactNode {
  return (
    <figure className="hw-flow-fig" aria-labelledby="hw-flow-cap">
      <div className="hw-flow" aria-hidden="true">
        <div className="hw-band hw-band-world">
          <span className="mk-label">The world&apos;s realm</span>
          <code className="hw-band-path">{WORLD_PATH}</code>
        </div>
        <div className="hw-band hw-band-room">
          <span className="mk-label">The room&apos;s realm</span>
          {/* world.gno: turn.callRoom (newCtx in, kit.Reply out, locked while it runs) */}
          <span className="hw-band-note">
            Gets a <code>kit.Ctx</code>, returns a <code>kit.Reply</code>. The world holds its lock meanwhile.
          </span>
        </div>
        {STEPS.map((s, i) => (
          <StepTile key={s.n} n={s.n} sprite={s.sprite} short={s.short} fn={s.fn} at={i + 1} wire={WIRES[i]} />
        ))}
      </div>
      <figcaption id="hw-flow-cap" className="hw-flow-cap">
        One command is one transaction. The world&apos;s code runs in its own realm; at step 04 it calls into the room&apos;s realm,
        and at 05 the room&apos;s reply comes back to the world to be checked before anything is applied.
      </figcaption>
    </figure>
  );
}

function StepTile({ n, sprite, short, fn, at, wire }: { n: string; sprite: string; short: string; fn: string; at: number; wire: Kind | undefined }): ReactNode {
  return (
    <>
      <div className={`hw-tile hw-t${String(at)}${at === 4 ? " hw-tile-room" : ""}`}>
        <Sprite name={sprite} scale={4} className="hw-tile-sprite" />
        <span className="hw-tile-text">
          <span className="mk-label">{n}</span>
          <span className="hw-tile-name">{short}</span>
          <code className="hw-tile-fn">{fn}</code>
        </span>
      </div>
      {wire ? <Wire kind={wire} at={at} /> : null}
    </>
  );
}
