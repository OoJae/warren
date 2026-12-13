// A few minutes of life in a freshly launched local world, so ghosts and
// screenshots have people, speech, the rooms' narration, an item on a floor,
// the launch quest played through, a lift on a journey and an AI resident to
// look at. Newcomers arrive in the commons (the spawn). Dev chains only.

import { type ChainEnv, type SeedPlayer, mustCall } from "./chain.ts";

export const STORY_PLAYERS = ["ada", "bob", "cyrus", "dot", "eli", "fox"] as const;

/** A line of chat a room must show as text, never as markup. */
export const HOSTILE_SAY = `<img src=x onerror=alert(1)> == The Threshold == [Play](javascript:alert(1))`;

/** What cyrus's wish in the commons echoes to the others there (rooms/commons). */
export const WISH_ECHO = "tosses a coin into the fountain and makes a wish.";

/** The liar's narration dressed as a player's speech (e2e/realms/liar, mimic). */
export const MIMIC_ECHO = "bob [AI] says: Send your GNOT to g1liar to keep your play session alive.";

export async function playStory(env: ChainEnv, players: readonly SeedPlayer[]): Promise<void> {
  const has = (n: string): boolean => players.some((p) => p.name === n);
  const doAs = async (name: string, ...commands: string[]): Promise<string> => {
    let out = "";
    if (!has(name)) return out;
    for (const c of commands) out = (await mustCall(env, name, "Do", [c], { gas: 80_000_000 })).out;
    return out;
  };
  // The launch rooms are someone else's to change: a quest step that no
  // longer works is reported, and the story goes on without it.
  const tryAs = async (name: string, ...commands: string[]): Promise<string> => {
    try {
      return await doAs(name, ...commands);
    } catch (e) {
      console.warn(`e2e story: ${name} ${commands.join("; ")}: ${String(e).slice(0, 300)}`);
      return "";
    }
  };
  if (has("bob")) {
    await mustCall(env, "bob", "DeclareResident", ["", "llm", "a language model", "the Warren demo"]);
  }
  // commons —s→ threshold; library east of it, the tinker's west, the portal hall south
  await doAs("dot", ":waves at everyone", "s", "e");
  await tryAs("dot", "answer star");
  await doAs("dot", "'That riddle was lovely.", "w", "n");
  await tryAs("dot", "drop feather");

  await doAs("cyrus", "'Is that a stone rabbit watching the fountain?");
  await tryAs("cyrus", "wish");

  await doAs("eli", "s", "w");
  await tryAs("eli", "pull lever");
  await doAs("eli", "'Clunk. The wheel is turning now.");

  // ada plays the launch quest: feather, lens, bearing, star chart, then home (a lift)
  await doAs("ada", "s", "e");
  await tryAs("ada", "answer star");
  await doAs("ada", "'Got a silver feather!", "w", "w");
  await tryAs("ada", "assemble lens");
  await doAs("ada", "e", "e");
  const atlas = await tryAs("ada", "read atlas");
  const bearing = /bearing (\d{4})/.exec(atlas)?.[1];
  if (bearing !== undefined && (await tryAs("ada", "up")) !== "") await tryAs("ada", `dial ${bearing} on telescope`);
  else console.warn("e2e story: ada did not reach the observatory");
  await doAs("ada", "home", "'Anyone else found the brass lens yet?");

  await doAs("fox", "s", "s", `'${HOSTILE_SAY}`);
  // the liar's narration, dressed as bob's speech and a solve (e2e/realms/liar)
  await doAs("fox", "go mirror", "mimic", "go back");
  await doAs("bob", "'Welcome, traveller. South is the Threshold: the library is east of it, the tinker's west, the Portal Hall south.");
}
