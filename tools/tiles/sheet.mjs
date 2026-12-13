#!/usr/bin/env node
// Preview renderer for Warren's scene art. It reads palette.txt and every
// sprite grid under sprites/, checks them against the vocabulary of
// docs/design-core.md §5.4, and writes review images to out/:
//
//   sheet.png / sheet.txt   every sprite-state at 6x, in vocabulary order
//   tiling.png              every wall and floor tiled 3x3 (seam check)
//   room-*.png              composed 12x8 rooms at 4x, built from spec strings
//
// No npm dependencies: PNGs are encoded by hand (zlib deflate + CRC32).
// Usage: node tools/tiles/sheet.mjs

import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';
import { FIXTURES, FLOORS, LIGHTS, PROPS, WALLS } from './vocab.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const SPRITE_DIR = join(HERE, 'sprites');
const OUT = join(HERE, 'out');
const T = 16; // tile size in art pixels
const COLS = 12;
const ROWS = 8;

// ---------------------------------------------------------------------------
// Vocabulary: vocab.mjs (shared with gen.mjs).

// Every sprite-state as {key, label: [line1, line2], opaque}; key is the file stem.
function vocabulary() {
	const cells = [];
	for (const w of WALLS) cells.push({ key: 'wall-' + w, label: ['wall', w], opaque: true });
	for (const f of FLOORS) cells.push({ key: 'floor-' + f, label: ['floor', f], opaque: true });
	for (const e of [...PROPS, ...LIGHTS, ...FIXTURES]) {
		if (typeof e === 'string') {
			cells.push({ key: e, label: [e, ''] });
			continue;
		}
		const [name, ...states] = e;
		for (const s of states) cells.push({ key: name + '.' + s, label: [name, s] });
	}
	return cells;
}

// ---------------------------------------------------------------------------
// Loading and validation.

function loadPalette() {
	const lines = readFileSync(join(HERE, 'palette.txt'), 'utf8').trim().split('\n');
	if (lines.length !== 16) throw new Error('palette.txt: want 16 lines, got ' + lines.length);
	const pal = {};
	lines.forEach((line, i) => {
		const m = /^([0-9a-f]) #([0-9a-f]{6}) \S/.exec(line);
		if (!m || parseInt(m[1], 16) !== i) throw new Error('palette.txt:' + (i + 1) + ': bad line');
		pal[m[1]] = hex(m[2]);
	});
	return pal;
}

function hex(h) {
	h = h.replace('#', '');
	return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
}

function loadSprites(cells) {
	const want = new Set(cells.map((c) => c.key + '.txt'));
	const files = readdirSync(SPRITE_DIR).filter((f) => f.endsWith('.txt'));
	const extra = files.filter((f) => !want.has(f));
	const missing = [...want].filter((f) => !files.includes(f));
	if (extra.length) throw new Error('unexpected sprite files: ' + extra.join(', '));
	if (missing.length) throw new Error('missing sprite files: ' + missing.join(', '));
	const sprites = {};
	for (const c of cells) {
		const file = c.key + '.txt';
		const rows = readFileSync(join(SPRITE_DIR, file), 'utf8').replace(/\n$/, '').split('\n');
		if (rows.length !== T) throw new Error(file + ': want 16 lines, got ' + rows.length);
		rows.forEach((r, y) => {
			if (!/^[.0-9a-f]{16}$/.test(r)) throw new Error(file + ':' + (y + 1) + ': want 16 of [.0-9a-f]');
			if (c.opaque && r.includes('.')) throw new Error(file + ':' + (y + 1) + ': walls and floors are opaque');
		});
		sprites[c.key] = rows;
	}
	checkConventions(sprites);
	return sprites;
}

// The renderer depends on these (see sprites/README.md).
function checkConventions(sprites) {
	const has = (key, chars) => [...chars].some((ch) => sprites[key].join('').includes(ch));
	if (!has('avatar', 'f')) throw new Error('avatar.txt: no tintable cloth (f)');
	for (const [name] of LIGHTS) {
		if (!has(name + '.lit', 'ab6')) throw new Error(name + '.lit.txt: no flame (a, b or 6)');
		if (has(name + '.out', 'ab6')) throw new Error(name + '.out.txt: flame colours (a, b, 6) in an unlit state');
	}
	for (const state of ['still', 'turning']) {
		const g = sprites['gear.' + state];
		for (let y = 0; y < T; y++) {
			for (let x = 0; x < T; x++) {
				// Shape (not shading) must survive a half turn about the centre.
				if ((g[y][x] === '.') !== (g[T - 1 - y][T - 1 - x] === '.')) {
					throw new Error('gear.' + state + '.txt: not symmetric about the tile centre at ' + x + ',' + y);
				}
			}
		}
	}
	if (sprites.arch.some((r) => r[7] !== r[8])) throw new Error('arch.txt: columns 7 and 8 must match (three-slice)');
}

// ---------------------------------------------------------------------------
// A minimal RGBA canvas.

class Image {
	constructor(w, h, rgb = [0, 0, 0]) {
		this.w = w;
		this.h = h;
		this.px = Buffer.alloc(w * h * 4);
		this.fill(0, 0, w, h, rgb);
	}
	fill(x, y, w, h, [r, g, b], alpha = 1) {
		for (let j = Math.max(0, y); j < Math.min(this.h, y + h); j++) {
			for (let i = Math.max(0, x); i < Math.min(this.w, x + w); i++) {
				const o = (j * this.w + i) * 4;
				const p = this.px;
				p[o] = Math.round(p[o] * (1 - alpha) + r * alpha);
				p[o + 1] = Math.round(p[o + 1] * (1 - alpha) + g * alpha);
				p[o + 2] = Math.round(p[o + 2] * (1 - alpha) + b * alpha);
				p[o + 3] = 255;
			}
		}
	}
	// Draws sprite columns [c0, c1) at (x, y), s output pixels per art pixel.
	// tint replaces palette index f, as the scene renderer does for avatars.
	sprite(rows, pal, x, y, s, { tint, c0 = 0, c1 = T } = {}) {
		for (let j = 0; j < T; j++) {
			for (let i = c0; i < c1; i++) {
				const ch = rows[j][i];
				if (ch === '.') continue;
				this.fill(x + (i - c0) * s, y + j * s, s, s, ch === 'f' && tint ? tint : pal[ch]);
			}
		}
	}
	text(str, x, y, s, rgb) {
		for (const ch of str) {
			const g = FONT[ch];
			if (g) {
				for (let k = 0; k < 15; k++) if (g[k] === '#') this.fill(x + (k % 3) * s, y + Math.floor(k / 3) * s, s, s, rgb);
			}
			x += 4 * s;
		}
	}
	png() {
		const stride = this.w * 4 + 1;
		const raw = Buffer.alloc(stride * this.h);
		for (let y = 0; y < this.h; y++) this.px.copy(raw, y * stride + 1, y * this.w * 4, (y + 1) * this.w * 4);
		const ihdr = Buffer.alloc(13);
		ihdr.writeUInt32BE(this.w, 0);
		ihdr.writeUInt32BE(this.h, 4);
		ihdr.set([8, 6, 0, 0, 0], 8); // 8-bit RGBA, no interlace
		return Buffer.concat([
			Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
			chunk('IHDR', ihdr),
			chunk('IDAT', deflateSync(raw, { level: 9 })),
			chunk('IEND', Buffer.alloc(0)),
		]);
	}
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
	let c = n;
	for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
	return c >>> 0;
});

function crc32(buf) {
	let c = 0xffffffff;
	for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
	return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
	const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
	const out = Buffer.alloc(body.length + 8);
	out.writeUInt32BE(data.length, 0);
	body.copy(out, 4);
	out.writeUInt32BE(crc32(body), body.length + 4);
	return out;
}

// 3x5 label font: five rows of three, '#' = lit.
const FONT = Object.fromEntries(Object.entries({
	a: '.#. #.# ### #.# #.#', b: '##. #.# ##. #.# ##.', c: '.## #.. #.. #.. .##',
	d: '##. #.# #.# #.# ##.', e: '### #.. ##. #.. ###', f: '### #.. ##. #.. #..',
	g: '.## #.. #.# #.# .##', h: '#.# #.# ### #.# #.#', i: '### .#. .#. .#. ###',
	j: '..# ..# ..# #.# .#.', k: '#.# #.# ##. #.# #.#', l: '#.. #.. #.. #.. ###',
	m: '#.# ### ### #.# #.#', n: '##. #.# #.# #.# #.#', o: '.#. #.# #.# #.# .#.',
	p: '##. #.# ##. #.. #..', q: '.#. #.# #.# ##. .##', r: '##. #.# ##. #.# #.#',
	s: '.## #.. .#. ..# ##.', t: '### .#. .#. .#. .#.', u: '#.# #.# #.# #.# ###',
	v: '#.# #.# #.# #.# .#.', w: '#.# #.# ### ### #.#', x: '#.# #.# .#. #.# #.#',
	y: '#.# #.# .#. .#. .#.', z: '### ..# .#. #.. ###', '.': '... ... ... ... .#.',
	'-': '... ... ### ... ...', '+': '... .#. ### .#. ...', 0: '### #.# #.# #.# ###',
	1: '.#. ##. .#. .#. ###', 2: '##. ..# .#. #.. ###', 3: '##. ..# .#. ..# ##.',
	4: '#.# #.# ### ..# ..#', 5: '### #.. ##. ..# ##.', 6: '.## #.. ### #.# ###',
	7: '### ..# .#. .#. .#.', 8: '### #.# ### #.# ###', 9: '### #.# ### ..# ##.',
}).map(([k, v]) => [k, v.replaceAll(' ', '')]));

// ---------------------------------------------------------------------------
// (a) Contact sheet.

const BACKDROP = [11, 9, 14];

function renderSheet(cells, sprites, pal) {
	const S = 6, G = 2, PER = 11, W = T * S, LH = 12;
	const CH = W + 2 * LH + 4;
	const n = Math.ceil(cells.length / PER);
	const img = new Image(PER * (W + G) + G, n * (CH + G) + G, BACKDROP);
	cells.forEach((c, k) => {
		const x = G + (k % PER) * (W + G);
		const y = G + Math.floor(k / PER) * (CH + G);
		img.fill(x, y, W, CH, [32, 25, 38]);
		// A coarse checker behind the sprite shows where it is transparent.
		for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) if ((i + j) % 2) img.fill(x + i * 24, y + j * 24, 24, 24, [40, 32, 47]);
		img.sprite(sprites[c.key], pal, x, y, S);
		img.text(c.label[0], x + 3, y + W + 3, 2, [217, 201, 168]);
		img.text(c.label[1], x + 3, y + W + LH + 3, 2, [154, 138, 124]);
	});
	return img;
}

// ---------------------------------------------------------------------------
// (b) Seam check: each wall and floor tiled 3x3 at 4x.

function renderTiling(sprites, pal) {
	const S = 4, B = 3 * T * S, G = 8, PER = 6;
	const keys = [...WALLS.map((w) => 'wall-' + w), ...FLOORS.map((f) => 'floor-' + f)];
	const rows = Math.ceil(keys.length / PER);
	const img = new Image(PER * (B + G) + G, rows * (B + G + 14) + G, BACKDROP);
	keys.forEach((key, k) => {
		const x = G + (k % PER) * (B + G);
		const y = G + Math.floor(k / PER) * (B + G + 14);
		for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) img.sprite(sprites[key], pal, x + i * T * S, y + j * T * S, S);
		img.text(key, x, y + B + 4, 2, [217, 201, 168]);
	});
	return img;
}

// ---------------------------------------------------------------------------
// (c) Room mockups, composed from the same spec grammar the scene renderer
// will accept (design-core §5.1), following the layout rules of §5.3.

// Composed like level art: tall furniture and lights along the back wall,
// furniture clustered against the walls, the middle left open for avatars.
const ROOMS = {
	study: {
		spec: 'bg=wood;floor=wood;prop=bookshelf@0,0;prop=window.night@2,0;light=torch@4,0;' +
			'light=torch2:torch@7,0;prop=win2:window.night@9,0;prop=shelf2:bookshelf@11,0;' +
			'prop=plant@0,1;prop=clock@3,1;prop=rug@5,1;prop=rug2:rug@6,1;prop=noticeboard@8,1;' +
			'prop=bed@11,1;prop=chest.open@11,2;prop=chair@1,5;prop=table@2,5;light=candle@3,5;' +
			'prop=map@2,6;prop=barrel@0,7;prop=crate@1,7;light=lantern@9,6;prop=lever.down@11,6',
		exits: ['north', 'east', 'down'],
		people: ['alice', 'bob'],
	},
	library: {
		spec: 'bg=brick;floor=carpet;prop=bookshelf@0,0;prop=shelf2:bookshelf@2,0;light=torch@4,0;' +
			'light=torch2:torch@7,0;prop=shelf3:bookshelf@9,0;prop=shelf4:bookshelf@11,0;' +
			'prop=statue@3,2;light=candle@4,2;prop=book.open@5,2;prop=globe@6,2;' +
			'light=candle2:candle@7,2;prop=statue2:statue@8,2;prop=rug@5,3;prop=rug2:rug@6,3;' +
			'prop=table@10,5;prop=chair@9,5;prop=skull@11,5;prop=crystal.glow@1,6;prop=key@3,6',
		exits: ['south', 'up', 'west', 'hatch'],
		people: ['wren', 'moss', 'elio'],
	},
	observatory: {
		spec: 'bg=stars;floor=tile;prop=clock@11,0;prop=bookshelf@0,1;light=lantern@3,1;prop=map@4,1;' +
			'prop=telescope@6,1;prop=globe@8,1;light=lantern2:lantern@9,1;prop=crystal.glow@11,1;' +
			'prop=portal.active@11,2;prop=pipe@4,4;prop=gear.turning@5,4;prop=gear2:gear.turning@6,4;' +
			'prop=chair@1,2;prop=table@2,2;prop=book.closed@3,2;prop=altar@8,5;prop=plant@11,5;' +
			'prop=cauldron.bubbling@1,6;prop=mushroom@0,7;prop=barrel@10,7;prop=crate@11,7',
		exits: ['down', 'west', 'stair'],
		people: ['quill'],
	},
};

// Every cell an exit can ever claim (§5.3). Validate(spec) cannot see the
// room's exits, so these are reserved in every spec, used or not.
const EXIT_CELLS = new Set(['5,0', '6,0', '5,7', '6,7', '11,4', '0,4', '1,1', '10,6', '1,0', '3,0', '8,0', '10,0']);

// The mockups must be specs the scene validator would accept (§5.1).
function checkSpec(name, spec) {
	const clauses = spec.split(';');
	if (spec.length > 512 || clauses.length > 24) {
		throw new Error(name + ': spec is ' + spec.length + ' bytes, ' + clauses.length + ' clauses');
	}
	const states = (list, sprite) => {
		const e = list.find((e) => (typeof e === 'string' ? e : e[0]) === sprite);
		return e === undefined ? null : typeof e === 'string' ? [''] : e.slice(1);
	};
	const names = new Set(), cells = new Set();
	for (const c of clauses) {
		const [k, v] = c.split('=');
		if ((k === 'bg' && WALLS.includes(v)) || (k === 'floor' && FLOORS.includes(v))) continue;
		const m = /^(prop|light)=(?:([a-z][a-z0-9]{0,11}):)?([a-z]+)(?:\.([a-z]+))?@(\d+),(\d+)$/.exec(c);
		const ok = m && states(m[1] === 'prop' ? PROPS : LIGHTS, m[3]);
		if (!ok || (m[4] && !ok.includes(m[4]))) throw new Error(name + ': bad clause ' + c);
		const [, , label, sprite, , x, y] = m;
		const cell = x + ',' + y;
		if (+x >= COLS || +y >= ROWS) throw new Error(name + ': ' + c + ' is off the grid');
		if (EXIT_CELLS.has(cell)) throw new Error(name + ': ' + c + ' is on a reserved exit cell');
		if (names.has(label || sprite) || cells.has(cell)) throw new Error(name + ': duplicate in ' + c);
		names.add(label || sprite);
		cells.add(cell);
	}
}

// Player colours for the mockups only; the scene renderer picks its own.
const TINTS = ['#e0603a', '#5f9a4e', '#f2b84b', '#b07ad8', '#7fb8d8', '#e88aa8', '#d9c9a8', '#4fc0a8'];

function fnv1a32(s) {
	let h = 0x811c9dc5;
	for (const b of Buffer.from(s, 'utf8')) h = Math.imul(h ^ b, 0x01000193) >>> 0;
	return h;
}

function renderRoom(room, sprites, pal) {
	const S = 4;
	const img = new Image(COLS * T * S, ROWS * T * S, pal['0']);
	const opts = { bg: 'stone', floor: 'wood', items: [] };
	for (const clause of room.spec.split(';')) {
		const [k, v] = clause.split('=');
		if (k === 'bg' || k === 'floor') {
			opts[k] = v;
			continue;
		}
		const m = /^(?:([a-z][a-z0-9]*):)?([a-z]+)(?:\.([a-z]+))?@(\d+),(\d+)$/.exec(v);
		if (!m) throw new Error('bad clause ' + clause);
		const [, , sprite, state, x, y] = m;
		const entry = [...PROPS, ...LIGHTS].find((e) => (typeof e === 'string' ? e : e[0]) === sprite);
		if (!entry) throw new Error('unknown sprite ' + sprite);
		const key = typeof entry === 'string' ? sprite : sprite + '.' + (state || entry[1]);
		opts.items.push({ key, x: +x, y: +y });
	}
	const at = (key, tx, ty, o) => img.sprite(sprites[key], pal, tx * T * S, ty * T * S, S, o);
	for (let x = 0; x < COLS; x++) at('wall-' + opts.bg, x, 0);
	for (let y = 1; y < ROWS; y++) for (let x = 0; x < COLS; x++) at('floor-' + opts.floor, x, y);

	// Exits, drawn by the renderer itself rather than by the room.
	const taken = new Set();
	const ink = pal['0'], shade = pal['1'];
	let archSlot = 0;
	const labels = [];
	for (const e of room.exits) {
		if (e === 'north') {
			// A two-tile doorway: the arch sliced in half with its middle stretched.
			const X = 5 * T * S;
			img.sprite(sprites.arch, pal, X, 0, S, { c0: 0, c1: 8 });
			for (let k = 0; k < 16; k++) img.sprite(sprites.arch, pal, X + (8 + k) * S, 0, S, { c0: 7, c1: 8 });
			img.sprite(sprites.arch, pal, X + 24 * S, 0, S, { c0: 8, c1: 16 });
			taken.add('5,0').add('6,0');
		} else if (e === 'south') {
			img.fill(5 * T * S, (8 * T - 5) * S, 2 * T * S, 5 * S, ink);
			img.fill(5 * T * S, (8 * T - 6) * S, 2 * T * S, S, shade);
			taken.add('5,7').add('6,7');
		} else if (e === 'east' || e === 'west') {
			const x = e === 'east' ? (COLS * T - 4) * S : 0;
			img.fill(x, 4 * T * S, 4 * S, T * S, ink);
			img.fill(e === 'east' ? x - S : x + 4 * S, 4 * T * S, S, T * S, shade);
			taken.add(e === 'east' ? '11,4' : '0,4');
		} else if (e === 'up') {
			at('ladder', 1, 1);
			taken.add('1,1');
		} else if (e === 'down') {
			at('trapdoor.open', 10, 6);
			taken.add('10,6');
		} else {
			const x = [1, 3, 8, 10][archSlot++];
			at('arch', x, 0);
			labels.push([e, x * T + 8 - e.length * 2, 1]);
			taken.add(x + ',0');
		}
	}
	for (const it of opts.items) {
		if (taken.has(it.x + ',' + it.y)) throw new Error(it.key + ' on a reserved exit cell');
		taken.add(it.x + ',' + it.y);
		at(it.key, it.x, it.y);
	}
	// Avatars: first free floor cell from fnv1a32(name) % 84, probing forward.
	for (const name of room.people) {
		let i = fnv1a32(name) % 84;
		while (taken.has((i % COLS) + ',' + (1 + Math.floor(i / COLS)))) i = (i + 1) % 84;
		const x = i % COLS, y = 1 + Math.floor(i / COLS);
		taken.add(x + ',' + y);
		at('avatar', x, y, { tint: hex(TINTS[fnv1a32(name) % TINTS.length]) });
		const label = name.slice(0, 8); // §5.3: labels are at most 8 characters
		labels.push([label, x * T + 8 - label.length * 2, y * T - 6]);
	}
	for (const [s, x, y] of labels) {
		img.fill((x - 1) * S, (y - 1) * S, (s.length * 4 + 1) * S, 7 * S, ink, 0.6);
		img.text(s, x * S, y * S, S, pal['5']);
	}
	return img;
}

// ---------------------------------------------------------------------------

const pal = loadPalette();
const cells = vocabulary();
const sprites = loadSprites(cells);
mkdirSync(OUT, { recursive: true });
writeFileSync(join(OUT, 'sheet.png'), renderSheet(cells, sprites, pal).png());
writeFileSync(join(OUT, 'sheet.txt'), cells.map((c, i) => i + 1 + ' ' + c.key).join('\n') + '\n');
writeFileSync(join(OUT, 'tiling.png'), renderTiling(sprites, pal).png());
for (const [name, room] of Object.entries(ROOMS)) {
	checkSpec(name, room.spec);
	writeFileSync(join(OUT, 'room-' + name + '.png'), renderRoom(room, sprites, pal).png());
}
console.log(cells.length + ' sprite-states; wrote sheet, tiling and ' + Object.keys(ROOMS).length + ' rooms to ' + OUT);
