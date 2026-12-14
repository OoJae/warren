// The scripted lamplighter: a deterministic brain that runs without a key.
// It is its own declared brain, never a stand-in for a model that cannot
// answer (that one says nothing instead). Same character, fewer words. In
// order:
//
//   1. answer a question, from what the rooms say and the travelogue's map
//      (directions to rooms it has seen, the exits here, the verbs this
//      room answers to), never with a puzzle's answer: one put to it by
//      name first, then the oldest it has something specific to say to;
//   2. greet newcomers, once;
//   3. on starting, look around;
//   4. on a first visit, light the room's lamp (an emote) and note the room;
//   5. after a quiet spell, walk on: to an unmapped room first, else to the
//      one seen longest ago;
//   6. otherwise wait.
//
// Under the quiet rule (it spoke last, twice in a row) it skips 1, 2 and 4.
// Pinned to a room, it is offered only 1 and 2 (the observer raises no
// other trigger).
//
// It never fails and never calls out: it is declared on chain as what it
// is (kind "scripted", model "none (scripted rules)"). Everything it says
// is one of the fixed phrases below filled in with room text, exits, map
// titles and player names; it never repeats what a player wrote.

import { MAX_TEXT, byteLength, clipText } from "../command.ts";
import { SCRIPTED_DECLARATION } from "../config.ts";
import { names, type ExitInfo, type Observation } from "../observe.ts";
import type { Brain, Decision, Persona } from "./types.ts";

const SOURCE = "scripted";

/** The fixed words of every line it can say, for the echo guard's list of the resident's own words. */
export function stockPhrases(me: Persona): string[] {
  return [
    "Welcome to the Warren", `I'm ${me.display}, the lamplighter.`, "answers to", "'help' lists the rest.",
    "Type 'help' to see what you can do.", "you are in", "from here go", "then", "the ways are",
    "has no way out that I know. Try 'home'.", "Try 'help', and examine what the room mentions. No spoilers from me.",
    "nothing here answers beyond the world's commands. Try 'help', or walk on:", "I only know what the rooms tell me.",
    "try 'look'.", "lights the lamp by the door and sketches", "into the travelogue.", "Try 'help'.",
  ];
}

function firstSentence(s: string): string {
  const m = /^(.+?[.!?])(\s|$)/u.exec(s.trim());
  return (m?.[1] ?? s).trim();
}

function list(xs: readonly string[]): string {
  if (xs.length <= 1) return xs.join("");
  return `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1] ?? ""}`;
}

function exitPhrase(e: ExitInfo): string {
  return e.title !== "" ? `${e.dir} to ${e.title}` : `${e.dir} (unmapped)`;
}

/** A room a line mentions, by slug or by its title without "The". */
function mentions(text: string, slug: string, title: string): boolean {
  const t = text.toLowerCase();
  const core = title.toLowerCase().replace(/^the\s+/u, "");
  return (slug.length >= 3 && new RegExp(`\\b${slug.replace(/[^a-z0-9]/gu, "")}\\b`, "u").test(t)) || (core.length >= 4 && t.includes(core));
}

/**
 * The answer to a question, built only from the observation: room text,
 * exits, verbs and the map. A question put to the resident by name always
 * gets one; a question to the room only when there is something specific
 * to say (null otherwise: the resident does not butt in on chatter).
 */
export function answer(q: { name: string; text: string }, obs: Observation, me: Persona): string | null {
  const r = obs.room;
  const who = q.name;
  const t = q.text.toLowerCase();
  const named = names(q.text, me.name);
  if (mentions(t, r.slug, r.title) && !/\bwhere\b.*\b(else|next)\b/u.test(t)) {
    return `${who}, you are in ${r.title}. ${firstSentence(r.blurb)}`;
  }
  for (const route of obs.routes) {
    if (mentions(t, route.slug, route.title)) {
      return `${who}, ${route.title}: from here go ${route.steps.join(", then ")}.`;
    }
  }
  const open = r.exits.filter((e) => !e.blocked);
  if (/\b(where|way|ways|exit|exits|lost|leave|out|map)\b/u.test(t)) {
    return open.length > 0
      ? `${who}, from ${r.title} the ways are: ${open.map(exitPhrase).join("; ")}.`
      : `${who}, ${r.title} has no way out that I know. Try 'home'.`;
  }
  const asksHelp = named ? /\b(stuck|hint|help|how|what|do|try|puzzle|quest|riddle)\b/u : /\b(stuck|hint|hints|help|puzzle|riddle)\b/u;
  if (asksHelp.test(t)) {
    return r.verbs.length > 0
      ? `${who}, ${r.title} answers to: ${list(r.verbs)}. Try 'help', and examine what the room mentions. No spoilers from me.`
      : `${who}, nothing here answers beyond the world's commands. Try 'help', or walk on: ${open.map((e) => e.dir).join(", ")}.`;
  }
  if (!named) return null;
  return `${who}, I only know what the rooms tell me. ${r.title}: ${firstSentence(r.blurb) || "try 'look'."}`;
}

/** A greeting that fits in one line: the longest tail that keeps it within the world's 140 bytes. */
export function greeting(names: readonly string[], obs: Observation, me: Persona): string {
  const r = obs.room;
  const head = `Welcome to the Warren, ${list(names.slice(0, 3))}! I'm ${me.display}, the lamplighter.`;
  const tails = [
    ...(r.verbs.length > 0 ? [`${r.title} answers to ${list(r.verbs.slice(0, 3))}; 'help' lists the rest.`] : []),
    "Type 'help' to see what you can do.",
    "Try 'help'.",
  ];
  for (const t of tails) {
    if (byteLength(`${head} ${t}`) <= MAX_TEXT) return `${head} ${t}`;
  }
  return head;
}

/** Where to walk: an unmapped room first, else the one seen longest ago; ties by exit order. */
export function pickExit(exits: readonly ExitInfo[]): ExitInfo | null {
  const open = exits.map((e, i) => ({ e, i })).filter((x) => !x.e.blocked);
  open.sort((a, b) => Number(a.e.visited) - Number(b.e.visited) || a.e.lastVisit.localeCompare(b.e.lastVisit) || a.i - b.i);
  return open[0]?.e ?? null;
}

export function decideScripted(obs: Observation, me: Persona): Decision {
  const act = (command: string, why: string, note = ""): Decision => ({ command, note, source: SOURCE, why });
  const speak = (verb: "say" | "emote", text: string, why: string, note = ""): Decision =>
    obs.quiet ? act("", `quiet rule held back: ${why}`) : act(`${verb} ${clipText(text)}`, why, note);

  // Under the quiet rule nothing is said or emoted; questions and newcomers wait.
  if (!obs.quiet) {
    // Questions put to the resident by name first, then the oldest it can answer.
    const ordered = [...obs.questions.filter((x) => names(x.text, me.name)), ...obs.questions.filter((x) => !names(x.text, me.name))];
    for (const q of ordered) {
      const a = answer(q, obs, me);
      if (a !== null) return speak("say", a, `answer ${q.name}`);
    }
    if (obs.newcomers.length > 0) return speak("say", greeting(obs.newcomers, obs, me), `greet ${obs.newcomers.join(", ")}`);
  }
  if (obs.triggers.includes("startup")) return act("look", "first look around");
  if (obs.triggers.includes("first-visit") && !obs.quiet) {
    const r = obs.room;
    const note = clipText(`${r.title}: exits ${r.exits.map((e) => e.dir).join(", ") || "none"}${r.verbs.length > 0 ? `; answers to ${r.verbs.join(", ")}` : ""}.`);
    return speak("emote", `lights the lamp by the door and sketches ${r.title} into the travelogue.`, "light a new room's lamp", note);
  }
  if (obs.wanderDue && obs.triggers.includes("wander")) {
    const e = pickExit(obs.room.exits);
    if (e) return act(`go ${e.dir}`, e.visited ? `walk on to ${e.title || e.to}` : "map an unvisited room");
  }
  return act("", obs.quiet ? "quiet rule: waiting for someone else to speak" : "nothing calls for me");
}

export function scriptedBrain(me: Persona): Brain {
  return { name: SOURCE, kind: "scripted", declaration: SCRIPTED_DECLARATION, decide: (obs) => Promise.resolve(decideScripted(obs, me)) };
}
