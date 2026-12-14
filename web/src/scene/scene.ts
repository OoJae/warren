// Package scene draws Warren's rooms: 12×8 tiles of original 16-pixel art,
// described by a short spec a room hands the world when it registers
// (docs/design-core.md §5).
//
// This is a line-for-line port of gno/p/nym-warren001/scene/v1/scene.gno:
// same functions (camelCased), same order, same output bytes. The generated
// parity test (scene/v1/parity_gen_test.gno) renders fixtures with this file
// and asserts that the Gno renderer agrees, byte for byte. Change both files
// together, then run node tools/tiles/gen.mjs.
//
// The art and the vocabulary (sprites_gen.ts) are generated from the sprite
// grids in tools/tiles/ by tools/tiles/gen.mjs. The Gno file's shape is set
// by gas and storage (see its package comment); this port keeps that shape
// so the two can be read side by side.

import {
	artAvatar,
	artArch,
	artDoorway,
	artExitEast,
	artExitSouth,
	artExitWest,
	artLadder,
	artLights,
	artOf,
	artProps,
	artTrapdoor,
	find,
	floorList,
	floorWood,
	glow,
	glyph,
	ids,
	numArt,
	pieceList,
	wallList,
	wallStone,
} from './sprites_gen.ts';

// The room is Cols × Rows tiles of Tile pixels. Row 0 is the back wall.
export const Cols = 12, Rows = 8, Tile = 16;

export const MaxSpec = 512; // bytes in a spec
export const MaxClauses = 24; // clauses in a spec
export const MaxName = 12; // bytes in a prop name
export const MaxPairs = 24; // name=state pairs in a scene state
export const MaxPeople = 8; // avatars drawn; the rest show as a "+N" badge

// exitCells marks, row by row, every cell an exit may be drawn on (§5.3):
// the arches at x = 1, 3, 8, 10 and the north doorway at 5–6 in the back
// wall, the ladder (up), the west and east edges, the trapdoor (down) and
// the south edge. A spec cannot know which exits its room will get, so no
// prop may stand on any of them.
const exitCells = '.x.x.xx.x.x.' +
	'.x..........' +
	'............' +
	'............' +
	'x..........x' +
	'............' +
	'..........x.' +
	'.....xx.....';

// ---------------------------------------------------------------------------
// API

// validate returns "" if spec is a valid scene spec, or the reason it is not.
export function validate(spec: string): string {
	const r = new Room();
	return r.parse(spec);
}

// props returns the names of the props and lights of spec, in spec order,
// or null if spec is invalid.
export function props(spec: string): string[] | null {
	const r = new Room();
	if (r.parse(spec) !== '') {
		return null;
	}
	const names: string[] = new Array(r.pieces.length);
	for (let i = 0; i < r.pieces.length; i++) {
		names[i] = r.pieces[i].name;
	}
	return names;
}

// validState reports whether spec is valid and places a prop or light named
// prop whose sprite has the given state.
export function validState(spec: string, prop: string, state: string): boolean {
	const r = new Room();
	if (r.parse(spec) !== '') {
		return false;
	}
	const i = r.names.get(prop);
	return i !== undefined && r.stateOf(i, state) >= 0;
}

// states returns the states of a prop or light sprite, the default first,
// or null if it has none or is not in the vocabulary.
export function states(sprite: string): string[] | null {
	const [art, , states] = find(sprite);
	if (art < artProps || states === '' || sprite.indexOf('.') >= 0) {
		return null;
	}
	return states.split(', ');
}

// sprites returns, sorted, every sprite a prop= or light= clause can place.
export function sprites(): string[] { return pieceList.split(', '); }

// walls returns the bg= choices; the first is the default.
export function walls(): string[] { return wallList.split(', '); }

// floors returns the floor= choices; the first is the default.
export function floors(): string[] { return floorList.split(', '); }

// svg draws a room as a standalone SVG document. spec is the room's scene
// spec (an invalid one draws as the bare default room), state its scene
// state ("name=state;..."; pairs that name no piece or no state of it are
// ignored), exits its exit names, and people the display names of the
// players present, of whom the first MaxPeople are drawn.
export function svg(spec: string, state: string, exits: string[], people: string[]): string {
	const r = new Room();
	if (r.parse(spec) !== '') {
		r.parse(''); // an invalid spec draws as the bare default room
	}
	r.apply(state);
	const c = new Canvas();
	c.exits(exits);
	c.pieces(r);
	c.people(people, r);

	// The document: the definitions the drawing used, the wall and floor,
	// the body, and the labels.
	const head = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 192 128" width="576" height="384" shape-rendering="crispEdges"><defs>';
	const ground = '</defs><rect width="192" height="16" fill="url(#bg)"/><rect y="16" width="192" height="112" fill="url(#floor)"/>';
	const warmGlow = '<radialGradient id="warm"><stop offset="0" stop-color="#f2b84b" stop-opacity=".45"/><stop offset="1" stop-color="#f2b84b" stop-opacity="0"/></radialGradient>';
	const coolGlow = '<radialGradient id="cool"><stop offset="0" stop-color="#7fb8d8" stop-opacity=".4"/><stop offset="1" stop-color="#7fb8d8" stop-opacity="0"/></radialGradient>';
	const [, wall] = artOf(r.wall);
	const [, floor] = artOf(r.floor);
	let s = head + wall + floor;
	// Pools of light under lit lamps (warm) and live crystals and portals
	// (cool).
	if (c.warm) {
		s += warmGlow;
	}
	if (c.cool) {
		s += coolGlow;
	}
	s += c.defs + ground + c.body;
	if (c.pills !== '') {
		s += '<path fill="#14101a" fill-opacity=".6" d="' + c.pills + '"/>';
	}
	if (c.text !== '') {
		s += '<path fill="#d9c9a8" d="' + c.text + '"/>';
	}
	if (c.badge !== '') {
		s += '<path fill="#f2b84b" d="' + c.badge + '"/>';
	}
	return s + '</svg>';
}

// A Placed is a piece as svg draws it: its name, the sprite state drawn (an
// id of sprites_gen.ts: "lever.down", "chair"), whether it pools light ('w'
// warm, 'c' cool, '.' none) and its cell.
export type Placed = { name: string; id: string; glow: string; cell: number };

// layout returns what svg draws, as data, for renderers other than svg (the
// front page draws rooms in voxels): the wall and floor by name, and each
// piece in its state. Like svg, an invalid spec lays out as the bare default
// room, and state pairs that name no piece or no state are ignored.
export function layout(spec: string, state: string): { wall: string; floor: string; pieces: Placed[] } {
	const r = new Room();
	if (r.parse(spec) !== '') {
		r.parse('');
	}
	r.apply(state);
	return {
		wall: walls()[r.wall - wallStone],
		floor: floors()[r.floor - floorWood],
		pieces: r.pieces.map((p) => ({ name: p.name, id: ids[p.art + p.state], glow: glow[p.art + p.state], cell: p.cell })),
	};
}

// ---------------------------------------------------------------------------
// Parsing

// A piece is a prop or light the spec places.
type Piece = {
	name: string;
	sprite: string;
	art: number; // the art of the sprite's first state (see sprites_gen.ts)
	state: number; // the state it is in; 0, the default, if it has none
	cell: number; // y*Cols + x
};

// A room is a parsed spec.
class Room {
	wall = wallStone; // art
	floor = floorWood;
	bg = false; // set by the spec, rather than defaulted
	fl = false;
	pieces: Piece[] = [];
	count = 0; // pieces.length
	names = new Map<string, number>(); // index into pieces, by name
	taken: boolean[] = new Array(Cols * Rows).fill(false); // cells holding a piece

	// parse makes r the room spec describes. It returns "" if spec is valid,
	// otherwise the reason (and r is then whatever the clauses before the bad
	// one made it).
	//
	// The scan spends one comparison on each letter, which is most of a spec,
	// and checks nothing else: every byte lands in a token that must match the
	// vocabulary exactly, so the lookups in clause reject anything the scan
	// let through, and only then is the reason worked out. The separators
	// = : @ and the last . are noted, as offsets into the clause.
	parse(spec: string): string {
		this.wall = wallStone;
		this.floor = floorWood;
		this.bg = false;
		this.fl = false;
		this.pieces = [];
		this.count = 0;
		this.names = new Map<string, number>();
		this.taken = new Array(Cols * Rows).fill(false);
		if (utf8.encode(spec).length > MaxSpec) {
			return 'longer than 512 bytes';
		}
		if (spec === '') {
			return '';
		}
		let n = 1, start = 0, eq = -1, colon = -1, at = -1, dot = -1;
		for (let i = 0; i < spec.length; i++) {
			const c = spec[i];
			if (c >= 'a') {
				continue;
			}
			switch (c) {
				case ';': {
					const why = this.clause(spec.slice(start, i), eq, colon, at, dot);
					if (why !== '') {
						return clauseN(n) + why;
					}
					if (n === MaxClauses) {
						return 'more than 24 clauses';
					}
					n = n + 1, start = i + 1, eq = -1, colon = -1, at = -1, dot = -1;
					break;
				}
				case '=':
					if (eq >= 0) {
						return clauseN(n) + 'unexpected "="';
					}
					eq = i - start;
					break;
				case ':':
					if (colon >= 0) {
						return clauseN(n) + 'unexpected ":"';
					}
					colon = i - start;
					break;
				case '@':
					if (at >= 0) {
						return clauseN(n) + 'unexpected "@"';
					}
					at = i - start;
					break;
				case '.':
					dot = i - start;
					break;
			}
		}
		const why = this.clause(spec.slice(start), eq, colon, at, dot);
		if (why !== '') {
			return clauseN(n) + why;
		}
		return '';
	}

	// clause applies one clause, s, whose separators are at eq, colon, at and
	// dot. A bg= or floor= clause is looked up whole: "bg=brick" is in the
	// vocabulary, "bg=lava" is not.
	clause(s: string, eq: number, colon: number, at: number, dot: number): string {
		if (s === '') {
			return 'empty clause';
		}
		if (eq < 0) {
			return either(junk(s), 'want key=value');
		}
		const key = s.slice(0, eq), val = s.slice(eq + 1);
		switch (key) {
			case 'bg': {
				const [w] = find(s);
				if (w < 0) {
					return either(junk(val), 'unknown wall ' + quote(val) + ' (want ' + wallList + ')');
				}
				if (this.bg) {
					return 'bg is set twice';
				}
				this.wall = w, this.bg = true;
				return '';
			}
			case 'floor': {
				const [f] = find(s);
				if (f < 0) {
					return either(junk(val), 'unknown floor ' + quote(val) + ' (want ' + floorList + ')');
				}
				if (this.fl) {
					return 'floor is set twice';
				}
				this.floor = f, this.fl = true;
				return '';
			}
			case 'prop':
			case 'light':
				return this.place(key, s, eq, colon, at, dot);
		}
		return either(junk(key), 'unknown key ' + quote(key) + ' (want bg, floor, prop or light)');
	}

	// place applies a prop= or light= clause: key=[name:]sprite[.state]@x,y.
	place(key: string, s: string, eq: number, colon: number, at: number, dot: number): string {
		if (at < 0 || colon > at) {
			return either(junk(s), 'want ' + key + '=[name:]sprite[.state]@x,y');
		}
		let from = eq + 1, name = '';
		if (colon >= 0) {
			name = s.slice(eq + 1, colon), from = colon + 1;
			if (!isName(name)) {
				return either(junk(name), 'bad name ' + quote(name) + ' (want a letter, then up to 11 letters or digits)');
			}
		}
		const tok = s.slice(from, at);
		const [art, state] = find(tok);
		if (art < 0) {
			return unknown(tok);
		}
		let sprite = tok; // the name of the sprite, without the state
		if (dot > from && dot < at) {
			sprite = s.slice(from, dot);
		}
		const light = key === 'light';
		if (light !== (art >= artLights)) {
			if (light) {
				return sprite + ' is not a light (write prop=' + sprite + '@x,y)';
			}
			return sprite + ' is a light (write light=' + sprite + '@x,y)';
		}
		// The cell is x,y with x in 0..11 and y in 0..7, written without
		// leading zeros: "3,4", "11,7".
		const pos = s.slice(at + 1);
		let cell = -1;
		const n = pos.length;
		if (n === 3) {
			const x = pos.charCodeAt(0) - 48, y = pos.charCodeAt(2) - 48; // '0'
			if (x >= 0 && x <= 9 && y >= 0 && y <= 7 && pos[1] === ',') {
				cell = y * Cols + x;
			}
		} else if (n === 4) {
			const x = pos.charCodeAt(1) - 48, y = pos.charCodeAt(3) - 48;
			if (x >= 0 && x <= 1 && y >= 0 && y <= 7 && pos[0] === '1' && pos[2] === ',') {
				cell = y * Cols + 10 + x;
			}
		}
		if (cell < 0) {
			return either(junk(pos), 'cell ' + quote(pos) + ' is off the 12x8 grid');
		}
		if (exitCells[cell] === 'x') {
			return 'cell ' + pos + ' is kept for exits';
		}
		if (this.taken[cell]) {
			return 'cell ' + pos + ' is already taken';
		}
		if (name === '') {
			name = sprite;
		}
		if (this.names.has(name)) {
			return 'name ' + quote(name) + ' is already used (tell them apart with ' + key + '=name:' + sprite + '@x,y)';
		}
		this.taken[cell] = true;
		this.names.set(name, this.count);
		this.pieces.push({ name: name, sprite: sprite, art: art, state: state, cell: cell });
		this.count++;
		return '';
	}

	// stateOf returns the index of state among the states of piece i's
	// sprite, or -1 if its sprite has no such state.
	stateOf(i: number, state: string): number {
		const [art, st] = find(this.pieces[i].sprite + '.' + state);
		if (art < 0) {
			return -1;
		}
		return st;
	}

	// apply overrides the state of each piece named in state, a
	// "name=state;..." list of at most MaxPairs pairs. Pairs that name no
	// piece, or a state its sprite lacks, are ignored: the world validates
	// every change it stores.
	apply(state: string): void {
		let start = 0, eq = -1, pairs = 0;
		for (let i = 0; i < state.length; i++) {
			const c = state[i];
			if (c >= 'a') {
				continue;
			}
			switch (c) {
				case '=':
					if (eq < 0) {
						eq = i;
					}
					break;
				case ';':
					this.set(state, start, eq, i);
					if (++pairs === MaxPairs) {
						return;
					}
					start = i + 1, eq = -1;
					break;
			}
		}
		this.set(state, start, eq, state.length);
	}

	// set applies the pair state[start:end], whose '=' is at eq (or -1).
	set(state: string, start: number, eq: number, end: number): void {
		if (eq < 0) {
			return;
		}
		const i = this.names.get(state.slice(start, eq));
		if (i === undefined) {
			return;
		}
		const st = this.stateOf(i, state.slice(eq + 1, end));
		if (st >= 0) {
			this.pieces[i].state = st;
		}
	}
}

// unknown says why tok, the sprite[.state] of a clause, names nothing.
function unknown(tok: string): string {
	const why = junk(tok);
	if (why !== '') {
		return why;
	}
	let what = tok, state = '';
	const i = tok.indexOf('.');
	if (i >= 0) {
		what = tok.slice(0, i), state = tok.slice(i + 1);
	}
	const [art, , states] = find(what);
	if (art < 0) {
		return 'unknown sprite ' + quote(what);
	}
	if (states === '') {
		return what + ' has no states';
	}
	return what + ' has no state ' + quote(state) + ' (want ' + states + ')';
}

// isName reports whether s is a letter followed by up to 11 letters or digits.
function isName(s: string): boolean {
	if (s === '' || s.length > MaxName || s[0] < 'a' || s[0] > 'z') {
		return false;
	}
	for (const c of s) {
		if ((c < 'a' || c > 'z') && (c < '0' || c > '9')) {
			return false;
		}
	}
	return true;
}

// junk returns why tok holds a character no spec may hold, or "".
function junk(tok: string): string {
	for (const c of tok) {
		if (c >= 'a' && c <= 'z' || c >= '0' && c <= '9' || c === '=' || c === ':' || c === '.' || c === '@' || c === ',') {
			continue;
		}
		if (c === ' ') {
			return 'spaces are not allowed';
		}
		if (c > ' ' && c < '\x7f') {
			return 'unexpected ' + quote(c);
		}
		return 'unexpected character';
	}
	return '';
}

// ---------------------------------------------------------------------------
// Drawing

// A canvas collects a drawing. Art is defined once, in <defs>, in the order
// it is first used; body holds the <use>s; the labels are paths drawn last,
// so that they sit on top of everything.
class Canvas {
	used: boolean[] = new Array(numArt).fill(false);
	ids: string[] = new Array(numArt).fill(''); // the element ids of the art used
	defs = ''; // the definitions of the art used
	body = '';
	warm = false;
	cool = false;
	pills = ''; // label backgrounds
	text = ''; // label lettering
	badge = ''; // the "+N" lettering
	near: boolean[] = new Array(Cols * Rows).fill(false); // cells whose label would hit another

	// use draws art a in cell. attrs are extra attributes; a non-empty title
	// (already escaped) names the element for screen readers and hover.
	use(a: number, cell: number, attrs: string, title: string): void {
		if (!this.used[a]) {
			this.used[a] = true;
			const [id, def] = artOf(a);
			this.ids[a] = id;
			this.defs += def;
		}
		const at = '<use href="#' + this.ids[a] + '" x="' + num(cell % Cols * Tile) + '" y="' + num(Math.floor(cell / Cols) * Tile) + '"' + attrs;
		if (title === '') {
			this.body += at + '/>';
			return;
		}
		this.body += at + '><title>' + title + '</title></use>';
	}

	// exits draws the exits. A compass exit has its own place: north a
	// doorway in the back wall, south, east and west openings at the edges,
	// up a ladder and down a trapdoor. Every other exit is an arch labelled
	// with its name, on the first free slot of: the back-wall arches at x = 1,
	// 3, 8 and 10; then the cells of the compass exits the room lacks: west,
	// east, up, down, south (two arches) and north (two). Every slot is an exit
	// cell, which no prop may take, so an arch never lands on a piece. With
	// more named exits than free slots, the last slot is a gold "+N more"
	// arch instead, its title naming the N exits not drawn. Repeated names are
	// drawn once.
	//
	// Labels in one row are lettered within bands cut at the midpoints
	// between the arches drawn in that row, so two long names side by side
	// never run together; a label too long for its band is cut short (the
	// title keeps the whole name). The cells beside an arch on the floor are
	// marked near, so that people stand clear of its label.
	exits(exits: string[]): void {
		// The slots, in the order they fill, and for each the compass exit
		// (north, south, east, west, up, down) whose place it takes, or -1.
		const nslots = 12;
		const slots = [1, 3, 8, 10, 4 * Cols, 4 * Cols + 11, 1 * Cols + 1, 6 * Cols + 10, 7 * Cols + 5, 7 * Cols + 6, 5, 6];
		const needs = [-1, -1, -1, -1, 3, 2, 4, 5, 1, 1, 0, 0];
		const done = [false, false, false, false, false, false]; // north, south, east, west, up, down
		const named: string[] = new Array(nslots).fill('');
		let k = 0; // named exits kept
		let extra = 0; // and named exits beyond them
		for (const e of exits) {
			let at = -1;
			switch (e) {
				case 'north':
					at = 0;
					break;
				case 'south':
					at = 1;
					break;
				case 'east':
					at = 2;
					break;
				case 'west':
					at = 3;
					break;
				case 'up':
					at = 4;
					break;
				case 'down':
					at = 5;
					break;
				case '':
					continue;
			}
			if (at >= 0) {
				if (!done[at]) {
					done[at] = true;
					switch (at) {
						case 0:
							this.use(artDoorway, 5, '', '');
							break;
						case 1:
							this.use(artExitSouth, 7 * Cols + 5, '', '');
							break;
						case 2:
							this.use(artExitEast, 4 * Cols + 11, '', '');
							break;
						case 3:
							this.use(artExitWest, 4 * Cols, '', '');
							break;
						case 4:
							this.use(artLadder, 1 * Cols + 1, '', '');
							break;
						default:
							this.use(artTrapdoor, 6 * Cols + 10, '', '');
					}
				}
				continue;
			}
			let dup = false;
			for (let j = 0; j < k; j++) {
				if (named[j] === e) {
					dup = true;
					break;
				}
			}
			if (dup) {
				continue;
			}
			if (k === nslots) {
				extra++;
				continue;
			}
			named[k] = e;
			k++;
		}
		// The free slots, and what goes on them.
		const free: number[] = new Array(nslots).fill(0);
		let f = 0;
		for (let i = 0; i < nslots; i++) {
			if (needs[i] < 0 || !done[needs[i]]) {
				free[f] = slots[i];
				f++;
			}
		}
		let shown = k;
		if (k + extra > f) {
			shown = f - 1;
		}
		const arch: boolean[] = new Array(Cols * Rows).fill(false);
		for (let i = 0; i < shown; i++) {
			arch[free[i]] = true;
		}
		if (shown < k + extra) {
			arch[free[shown]] = true;
		}
		for (let i = 0; i <= shown && i < k + extra; i++) {
			const cell = free[i];
			const x = cell % Cols, row = cell - x; // row: the row's first cell
			// The band: between the midpoints with the nearest arches drawn
			// to the left and right in this row, less two pixels either side,
			// so that two names never read as one.
			let lo = 1, hi = Cols * Tile - 1;
			for (let j = x - 1; j >= 0; j--) {
				if (arch[row + j]) {
					lo = (x + j) * Tile / 2 + Tile / 2 + 2;
					break;
				}
			}
			for (let j = x + 1; j < Cols; j++) {
				if (arch[row + j]) {
					hi = (x + j) * Tile / 2 + Tile / 2 - 2;
					break;
				}
			}
			if (row > 0) {
				// An arch on the floor: keep people from its sides.
				if (x > 0) {
					this.near[cell - 1] = true;
				}
				if (x < Cols - 1) {
					this.near[cell + 1] = true;
				}
			}
			const top = row / Cols * Tile + 2;
			if (i < shown) {
				this.use(artArch, cell, '', esc(named[i], 16));
				this.label(named[i], x * Tile + 8, top, lo, hi, false);
				continue;
			}
			// The rest, behind one arch.
			const more = k + extra - shown;
			let title = num(more) + ' more exits: ';
			for (let j = shown; j < k; j++) {
				if (j > shown) {
					title += ', ';
				}
				title += esc(named[j], 16);
			}
			this.use(artArch, cell, '', title);
			this.label('+' + num(more) + ' more', x * Tile + 8, top, lo, hi, true);
		}
	}

	// pieces draws the props and lights in spec order, over pools of light
	// under every lit lamp and live portal or crystal. Sprites stay inside
	// their own cells, so the order never hides anything.
	pieces(r: Room): void {
		// glowDur staggers the breathing of the pools so that two lamps never
		// pulse together.
		const glowDur = ['2.3s', '2.9s', '3.4s', '2.6s'];
		for (let i = 0; i < r.pieces.length; i++) {
			const p = r.pieces[i];
			const x = p.cell % Cols * Tile, y = Math.floor(p.cell / Cols) * Tile;
			// A lamp's flame sits high in its tile; a crystal or portal glows
			// from the middle.
			let pool: string;
			switch (glow[p.art + p.state]) {
				case 'w':
					this.warm = true;
					pool = '" cy="' + num(y + 6) + '" r="22" fill="url(#warm)';
					break;
				case 'c':
					this.cool = true;
					pool = '" cy="' + num(y + 8) + '" r="18" fill="url(#cool)';
					break;
				default:
					continue;
			}
			this.body += '<circle cx="' + num(x + 8) + pool + '"><animate attributeName="opacity" values="1;.7;1" dur="' +
				glowDur[Math.floor((x + y) / Tile) % 4] + '" repeatCount="indefinite"/></circle>';
		}
		for (let i = 0; i < r.pieces.length; i++) {
			this.use(r.pieces[i].art + r.pieces[i].state, r.pieces[i].cell, '', '');
		}
	}

	// people draws an avatar for each of the first MaxPeople names, and a
	// "+N" badge for the rest.
	//
	// Who stands where depends only on who is drawn. Each name has a home,
	// floor cell Cols + fnv1a32(name) % 84, and a tint, tints[(fnv1a32(name)
	// >> 16) % 12], and nothing else; the people are placed in the order of
	// their hashes (then of the list), so the order they are listed in
	// changes nothing. Two people can share a tint: the name labels tell them
	// apart.
	//
	// A name label is wider than a cell and sits over the bottom of the cell
	// above, so players drawn side by side would have their names run
	// together, one drawn under another would hide that one's feet, and one
	// drawn under a prop would hide the prop's base. So someone stands at
	// home only if it is free, clear of everyone placed before (and of the
	// sides of a floor arch), and under neither a piece nor an exit; if not,
	// at the first such cell around home, nearest first, out to two cells;
	// failing that, the first such cell after home across the floor. A room
	// too crowded for that gets the first cell found clear of everyone, then
	// the first free cell, and with no free cell at all, home.
	people(people: string[], r: Room): void {
		// tints are the avatar colours: bright, so a player stands out from
		// the avatar's dark hood and outline on every floor.
		const tints = ['#e0603a', '#5f9a4e', '#f2b84b', '#b07ad8', '#7fb8d8', '#e88aa8', '#d9c9a8', '#4fc0a8',
			'#a6d64e', '#4f86e0', '#d45fb4', '#f2efe6'];
		// around lists the cells within two of home, nearest first, then
		// same row first, then the row behind, then left to right: x and y as
		// letters, 'c' meaning 0.
		const around = 'ccbcdccbcdbbdbbdddaceccaceabebadedbadabedeaaeaaeee';
		const floor = (Rows - 1) * Cols;
		const all = people.length;
		let n = all;
		if (n > MaxPeople) {
			// The "+N" badge takes the bottom-right cell.
			r.taken[Cols * Rows - 1] = true;
			n = MaxPeople;
		}
		// Nobody stands on an exit cell: count them as taken from here on.
		for (const e of [1, 3, 5, 6, 8, 10, Cols + 1, 4 * Cols, 4 * Cols + 11, 6 * Cols + 10, 7 * Cols + 5, 7 * Cols + 6]) {
			r.taken[e] = true;
		}
		// The people drawn, by hash.
		const hs: number[] = new Array(MaxPeople).fill(0);
		const order: number[] = new Array(MaxPeople).fill(0);
		for (let i = 0; i < n; i++) {
			const h = fnv1a32(people[i]);
			let j = i;
			for (; j > 0 && hs[j - 1] > h; j--) {
				hs[j] = hs[j - 1];
				order[j] = order[j - 1];
			}
			hs[j] = h;
			order[j] = i;
		}
		for (let i = 0; i < n; i++) {
			const h = hs[i];
			const home = Cols + h % floor;
			const hx = home % Cols, hy = Math.floor(home / Cols);
			let at = -1, best = -1, fit = 0;
			// The 25 cells around home, then the whole floor from home on.
			for (let k = 0; k < 25 + floor; k++) {
				let cell = 0;
				if (k < 25) {
					const x = hx + around.charCodeAt(2 * k) - 0x63; // 'c'
					if (x < 0) {
						continue;
					}
					if (x >= Cols) {
						continue;
					}
					const y = hy + around.charCodeAt(2 * k + 1) - 0x63;
					if (y < 1) {
						continue;
					}
					if (y >= Rows) {
						continue;
					}
					cell = y * Cols + x;
				} else {
					cell = Cols + (home - Cols + k - 25) % floor;
				}
				if (r.taken[cell]) {
					continue;
				}
				if (!this.near[cell]) {
					if (!r.taken[cell - Cols]) {
						at = cell;
						break;
					}
					if (fit < 2) {
						best = cell;
						fit = 2;
					}
				}
				if (fit < 1) {
					best = cell;
					fit = 1;
				}
			}
			if (at < 0) {
				at = best;
			}
			if (at < 0) {
				at = home;
			}
			r.taken[at] = true;
			// Mark the eight cells around this one, minding the side walls
			// and the bottom row (at is never in the top one).
			let lo = at - 1;
			let hi = at + 1;
			if (at % Cols === 0) {
				lo = at;
			}
			if (at % Cols === Cols - 1) {
				hi = at;
			}
			for (let j = lo; j <= hi; j++) {
				this.near[j - Cols] = true;
				this.near[j] = true;
				if (j < (Rows - 1) * Cols) {
					this.near[j + Cols] = true;
				}
			}
			const name = people[order[i]];
			this.use(artAvatar, at, ' color="' + tints[(h >>> 16) % 12] + '"', esc(name, 16));
			this.label(name, at % Cols * Tile + 8, Math.floor(at / Cols) * Tile - 6, 1, Cols * Tile - 1, false);
		}
		if (all > MaxPeople) {
			this.label('+' + num(all - MaxPeople), 184, 120, 1, Cols * Tile - 1, true);
		}
	}

	// label letters s in the pixel font, as many characters as fit the
	// columns [lo, hi) up to 8, centred on cx with its top at y, on a dark
	// pill one pixel larger all round. The pill stays within [lo, hi) and a
	// pixel inside the canvas, so that a label at the edge still shows its
	// whole outline rather than reading as cut off. gold letters the "+N"
	// badges.
	label(s: string, cx: number, y: number, lo: number, hi: number, gold: boolean): void {
		let max = Math.floor((hi - lo - 1) / 4);
		if (max > 8) {
			max = 8;
		}
		const [d, n] = lettering(s, max);
		if (n === 0) {
			return;
		}
		const w = 4 * n - 1;
		let x = cx - Math.floor(w / 2);
		if (x > hi - 1 - w) {
			x = hi - 1 - w;
		}
		if (x < lo + 1) {
			x = lo + 1;
		}
		if (y > Rows * Tile - 7) {
			y = Rows * Tile - 7;
		}
		if (y < 2) {
			y = 2;
		}
		const pill = num(w + 2);
		this.pills += 'M' + num(x - 1) + ' ' + num(y - 1) + 'h' + pill + 'v7h-' + pill;
		if (gold) {
			this.badge += 'M' + num(x) + ' ' + num(y) + d;
			return;
		}
		this.text += 'M' + num(x) + ' ' + num(y) + d;
	}
}

// ---------------------------------------------------------------------------
// Text

// lettering returns path data that letters the first max characters of s in
// the label font, starting at the current point, and how many it lettered.
// Capitals are drawn as small letters and characters without a glyph as "?".
function lettering(s: string, max: number): [string, number] {
	let d = '', n = 0;
	for (const ch of s) {
		let r = ch.codePointAt(0)!;
		if (r < 0x61 || r > 0x7a) { // not 'a'..'z'
			if ((r < 0x20 || r > 0x7e) && dropped(r)) {
				continue;
			}
			if (r >= 0x41 && r <= 0x5a) { // 'A'..'Z'
				r += 0x20; // 'a' - 'A'
			}
		}
		if (n === max) {
			break;
		}
		d += glyph(r);
		n++;
	}
	return [d, n];
}

// esc returns the first max characters of s as XML character data: & < > "
// and ' become references, and characters XML forbids or that could spoof
// the text around them are dropped.
function esc(s: string, max: number): string {
	// Most names are short and plain (letters, digits, ? @ [ \ ] ^ _ `
	// { | } ~), and pass as they are.
	if (s.length <= max && /^[0-9?-~]*$/.test(s)) {
		return s;
	}
	let out = '', n = 0;
	for (const ch of s) {
		const r = ch.codePointAt(0)!;
		if ((r < 0x20 || r > 0x7e) && dropped(r)) {
			continue;
		}
		if (n === max) {
			break;
		}
		n++;
		switch (ch) {
			case '&':
				out += '&amp;';
				break;
			case '<':
				out += '&lt;';
				break;
			case '>':
				out += '&gt;';
				break;
			case '"':
				out += '&quot;';
				break;
			case "'":
				out += '&#39;';
				break;
			default:
				out += ch;
		}
	}
	return out;
}

// dropped reports whether r must not reach the SVG: control characters
// (XML forbids them, and one would stop the whole image from loading),
// invalid UTF-8 (decoded as U+FFFD) and lone surrogates (which only this
// port can meet), noncharacters, the line and paragraph separators (which
// kit.Clean keeps), and the invisible format characters that reorder or
// hide text.
function dropped(r: number): boolean {
	return r < 0x20 || r >= 0x7f && r <= 0x9f || r === 0xfffd || (r & 0xfffe) === 0xfffe ||
		r >= 0xfdd0 && r <= 0xfdef || r === 0x061c || r === 0xfeff || r >= 0xd800 && r <= 0xdfff ||
		r >= 0x200b && r <= 0x200f || r >= 0x2028 && r <= 0x202e || r >= 0x2060 && r <= 0x2069;
}

// quote wraps s in double quotes for an error message, cut to 24 bytes.
// Messages only quote tokens that junk has passed, which are ASCII.
function quote(s: string): string {
	if (s.length > 24) {
		s = s.slice(0, 24) + '...';
	}
	return '"' + s + '"';
}

function clauseN(n: number): string { return 'clause ' + num(n) + ': '; }

function either(a: string, b: string): string {
	if (a !== '') {
		return a;
	}
	return b;
}

// ---------------------------------------------------------------------------
// Numbers and slices

const utf8 = new TextEncoder();

// fnv1a32 is the 32-bit FNV-1a hash of s's UTF-8 bytes.
export function fnv1a32(s: string): number {
	let h = 2166136261;
	for (const c of utf8.encode(s)) {
		h = Math.imul(h ^ c, 16777619) >>> 0;
	}
	return h;
}

// num formats v in decimal.
function num(v: number): string {
	return String(v);
}
