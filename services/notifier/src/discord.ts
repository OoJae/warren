// Discord-compatible webhook messages. Players' words go into a channel
// people read, so they are neutralised before they get there:
//
//   - no pings: allowed_mentions is empty, so Discord resolves no @everyone,
//     @here, user or role mention whatever the text says; and every "@" in
//     players' words is followed by a zero-width space, so none even renders
//     as a mention;
//   - no links: masked links need [ ] ( ), which are escaped; a bare URL's
//     "://" is broken with a zero-width space, so it does not autolink; and
//     the message suppresses embeds, so even the notifier's own link (to
//     the room's gnoweb page) shows no preview;
//   - no markup: Markdown characters (* _ ~ ` | > # - < : and the backslash
//     itself) are backslash-escaped, so text cannot bold, spoil, quote, make
//     headings or code blocks, or form <@id>, <#channel> or <t:...> tags;
//   - one line each: line breaks, control, zero-width and bidi characters
//     are dropped first (feed's plainText), so a name cannot start a fake
//     second message;
//   - length caps: each piece of players' text has its own cap, and the
//     message stays under Discord's 2000 characters.

import { plainText } from "@warren/feed";
import type { Notice, Part } from "./notice.ts";

/** Discord's limit on a message's content. */
export const DISCORD_MAX = 2000;
const ZWSP = String.fromCodePoint(0x200b);

/** Players' text made inert for Discord: one line, capped, escaped, no mentions, no links. */
export function escapeDiscord(s: string, max = 200): string {
  return plainText(s, max)
    .replace(/[\\*_~`|>#\-<:[\]()!.]/g, (c) => `\\${c}`)
    .replace(/@/g, `@${ZWSP}`)
    .replace(/(?<=[a-z0-9])\\:\/\//gi, `\\:${ZWSP}//`);
}

function render(parts: readonly Part[]): string {
  return parts.map((p) => ("t" in p ? p.t : escapeDiscord(p.u, p.max ?? 200))).join("");
}

export interface DiscordPayload {
  readonly content: string;
  readonly username?: string;
  readonly allowed_mentions: { readonly parse: readonly never[] };
  /** 4: SUPPRESS_EMBEDS */
  readonly flags: number;
}

export function discordPayload(n: Notice, username?: string): DiscordPayload {
  const lines = [`**${n.headline}**`, render(n.parts)];
  const ref = `height ${String(n.height)}, tx ${n.tx}`;
  lines.push(n.url !== null ? `-# ${ref} - <${n.url}>` : `-# ${ref}`);
  let content = lines.join("\n");
  if (content.length > DISCORD_MAX) {
    let cut = DISCORD_MAX - 3;
    // do not split a surrogate pair
    const c = content.charCodeAt(cut);
    if (c >= 0xdc00 && c <= 0xdfff) cut--;
    content = `${content.slice(0, cut)}...`;
  }
  return {
    content,
    ...(username !== undefined ? { username: plainText(username, 80) } : {}),
    allowed_mentions: { parse: [] },
    flags: 4,
  };
}
