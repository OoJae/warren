#!/usr/bin/env node
// Brand generator (docs/brand.md). Reads palette.txt, the sprite grids under
// sprites/ and the brand grids under brand/, and writes:
//
//   web/src/brand/brand_gen.ts          the palette, its light and shade
//                                       steps, the mark and the wordmark
//   web/src/landing/voxel/grids_gen.ts  every sprite grid, for the voxel
//                                       renderer of the landing page
//   web/public/brand/*.svg              mark, wordmark, lockups, favicon
//   web/public/brand/*.png              touch icon, 32 px favicon, social card
//
// Usage: node tools/tiles/brand.mjs [--check]
//   --check writes nothing and exits 1 if any generated file is stale. A PNG
//   is compared by its pixels, not its bytes: zlib's output may differ from
//   one platform to another, its input does not.
//
// No npm dependencies (PNGs are written with node:zlib). Like gen.mjs it is
// pure: the same grids always give the same files.

import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { crc32, deflateSync, inflateSync } from 'node:zlib';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..', '..');
const SPRITES = join(HERE, 'sprites');
const BRAND = join(HERE, 'brand');
const OUT_BRAND_TS = join(ROOT, 'web', 'src', 'brand', 'brand_gen.ts');
const OUT_GRIDS_TS = join(ROOT, 'web', 'src', 'landing', 'voxel', 'grids_gen.ts');
const OUT_PUBLIC = join(ROOT, 'web', 'public', 'brand');

// ---------------------------------------------------------------------------
// The palette's steps. One step darker is how a face turned from the light
// is shaded (the voxel renderer's only shading); one step lighter, warm or
// cool, is how a pool of lamplight or crystal light lifts what it falls on.
// Steps stay inside the 16 colours: the 3D art never mixes a colour.

const DARK = '0012345178971c1e'; // index i darkens to DARK[i]
const WARM = '123456689a6addf6'; // lamps
const COOL = '1e345668956adff6'; // crystals and portals

// The Commons, as the launch deployed it (gno/r/nym-warren001/rooms/commons),
// for the social card.
const COMMONS = 'bg=brick;floor=wood;prop=window@0,0;light=torch@2,0;prop=map@4,0;prop=clock@7,0;' +
	'light=t2:torch@9,0;prop=w2:window@11,0;prop=noticeboard@2,1;prop=warden@3,1;prop=pot:cauldron.bubbling@10,1;' +
	'light=lantern@3,3;prop=fountain@5,3;prop=statue@6,3;light=l2:lantern@8,3;prop=table@2,5;prop=chair@1,5;' +
	'prop=c3:chair@3,5;prop=tb2:table@9,5;prop=c2:chair@8,5;prop=c4:chair@10,5';

// 4×4 ordered dither, the pools' only falloff.
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

// ---------------------------------------------------------------------------
// Loading.

function loadPalette() {
	const lines = readFileSync(join(HERE, 'palette.txt'), 'utf8').trim().split('\n');
	if (lines.length !== 16) throw new Error('palette.txt: want 16 lines');
	return lines.map((l, i) => {
		const m = /^([0-9a-f]) (#[0-9a-f]{6}) (\S.*)$/.exec(l);
		if (!m || parseInt(m[1], 16) !== i) throw new Error('palette.txt:' + (i + 1) + ': bad line');
		return { hex: m[2], name: m[3].trim() };
	});
}

// grid reads a w×h grid of [.0-9a-f] (or [.#] for a one-colour grid).
function grid(path, w, h, chars) {
	const rows = readFileSync(path, 'utf8').replace(/\n$/, '').split('\n');
	if (rows.length !== h) throw new Error(relative(ROOT, path) + ': want ' + h + ' lines, got ' + rows.length);
	rows.forEach((r, y) => {
		if (r.length !== w || ![...r].every((c) => chars.includes(c))) {
			throw new Error(relative(ROOT, path) + ':' + (y + 1) + ': want ' + w + ' of [' + chars + ']');
		}
	});
	return rows;
}

function loadSprites() {
	const out = {};
	for (const f of readdirSync(SPRITES).filter((f) => f.endsWith('.txt')).sort()) {
		out[f.slice(0, -4)] = grid(join(SPRITES, f), 16, 16, '.0123456789abcdef');
	}
	return out;
}

// ---------------------------------------------------------------------------
// Pictures: a picture is {w, h, px} with px a Uint8Array of palette indexes,
// 255 for transparent.

const CLEAR = 255;

function picture(w, h, fill = CLEAR) {
	return { w, h, px: new Uint8Array(w * h).fill(fill) };
}

// blit draws rows (palette chars, '.' clear; or '#' as colour ink) at x, y,
// each pixel scale×scale.
function blit(p, rows, x, y, scale = 1, ink = 0) {
	rows.forEach((r, j) => {
		[...r].forEach((c, i) => {
			if (c === '.') return;
			const v = c === '#' ? ink : parseInt(c, 16);
			for (let yy = 0; yy < scale; yy++) {
				for (let xx = 0; xx < scale; xx++) {
					const px = x + i * scale + xx, py = y + j * scale + yy;
					if (px >= 0 && py >= 0 && px < p.w && py < p.h) p.px[py * p.w + px] = v;
				}
			}
		});
	});
}

function rect(p, x, y, w, h, v) {
	for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) p.px[j * p.w + i] = v;
}

// ---------------------------------------------------------------------------
// The Commons, drawn as the chain draws it (wall, floor, pieces), with its
// lamps' pools dithered in palette steps rather than blended: the brand's
// light (docs/brand.md, "Light").

function scenePicture(sg, sprites) {
	const walls = sg.wallList.split(', '), floors = sg.floorList.split(', ');
	let wall = 'stone', floor = 'wood';
	const pieces = [];
	for (const clause of COMMONS.split(';')) {
		const eq = clause.indexOf('=');
		const key = clause.slice(0, eq);
		if (key === 'bg') wall = walls[sg.find(clause)[0]];
		else if (key === 'floor') floor = floors[sg.find(clause)[0] - sg.floorWood];
		else {
			const body = clause.slice(eq + 1);
			const at = body.indexOf('@');
			const tok = body.slice(body.indexOf(':') + 1, at);
			const [art, state] = sg.find(tok);
			if (art < 0) throw new Error('COMMONS: unknown ' + tok);
			const [x, y] = body.slice(at + 1).split(',').map(Number);
			pieces.push({ key: sg.ids[art + state], glow: sg.glow[art + state], x, y });
		}
	}
	const p = picture(192, 128);
	for (let i = 0; i < 12; i++) blit(p, sprites['wall-' + wall], i * 16, 0);
	for (let j = 1; j < 8; j++) for (let i = 0; i < 12; i++) blit(p, sprites['floor-' + floor], i * 16, j * 16);
	for (const q of pieces) {
		if (q.glow !== 'w' && q.glow !== 'c') continue;
		const cx = q.x * 16 + 8, cy = q.y * 16 + (q.glow === 'w' ? 6 : 8), r = q.glow === 'w' ? 22 : 18;
		const step = q.glow === 'w' ? WARM : COOL;
		for (let y = Math.max(0, cy - r); y < Math.min(128, cy + r); y++) {
			for (let x = Math.max(0, cx - r); x < Math.min(192, cx + r); x++) {
				const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
				const t = (r - d) / (r * 0.55); // 1 at the heart, 0 at the rim
				if (t > BAYER[(y % 4) * 4 + (x % 4)] / 16) p.px[y * 192 + x] = parseInt(step[p.px[y * 192 + x]], 16);
			}
		}
	}
	for (const q of pieces) {
		if (!sprites[q.key]) throw new Error('no sprite ' + q.key);
		blit(p, sprites[q.key], q.x * 16, q.y * 16);
	}
	return p;
}

// ---------------------------------------------------------------------------
// Text in the renderer's own 3×5 label font (sprites_gen.ts glyph): each
// glyph is path data of unit rectangles, which letter() fills by the nonzero
// rule, pixel centre by pixel centre. Capitals come out as small letters, as
// they do in a room's labels.

function letter(sg, p, text, x0, y0, scale, v) {
	let d = '';
	for (const ch of text.toLowerCase()) d += sg.glyph(ch.codePointAt(0));
	const subpaths = [];
	let x = 0, y = 0, cur = null;
	for (const [, cmd, args] of d.matchAll(/([mhv])\s*(-?\d+(?:\s+-?\d+)?)/g)) {
		const n = args.trim().split(/\s+/).map(Number);
		if (cmd === 'm') {
			x += n[0];
			y += n[1];
			cur = null;
			continue;
		}
		if (!cur) subpaths.push(cur = [[x, y]]);
		if (cmd === 'h') x += n[0];
		else y += n[0];
		cur.push([x, y]);
	}
	const edges = [];
	for (const sp of subpaths) {
		for (let i = 0; i < sp.length; i++) {
			const [ax, ay] = sp[i], [bx, by] = sp[(i + 1) % sp.length];
			if (ax === bx && ay !== by) edges.push([ax, Math.min(ay, by), Math.max(ay, by), by > ay ? 1 : -1]);
		}
	}
	for (let gy = 0; gy < 5; gy++) {
		for (let gx = 0; gx < x + 4; gx++) {
			let wind = 0;
			for (const [ex, lo, hi, dir] of edges) if (ex > gx + 0.5 && lo < gy + 0.5 && hi > gy + 0.5) wind += dir;
			if (wind !== 0) rect(p, x0 + gx * scale, y0 + gy * scale, scale, scale, v);
		}
	}
	return x * scale; // the width lettered
}

// ---------------------------------------------------------------------------
// Output: SVG (one path per colour, row runs) and indexed PNG.

function svg(p, pal, title) {
	const runs = new Map();
	for (let y = 0; y < p.h; y++) {
		for (let x = 0; x < p.w;) {
			const v = p.px[y * p.w + x];
			let e = x + 1;
			while (e < p.w && p.px[y * p.w + e] === v) e++;
			if (v !== CLEAR) runs.set(v, (runs.get(v) ?? '') + 'M' + x + ' ' + y + 'h' + (e - x) + 'v1h-' + (e - x) + 'z');
			x = e;
		}
	}
	let s = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + p.w + ' ' + p.h + '" width="' + p.w + '" height="' + p.h +
		'" shape-rendering="crispEdges" role="img" aria-label="' + title + '"><title>' + title + '</title>';
	for (const [v, d] of [...runs].sort((a, b) => a[0] - b[0])) s += '<path fill="' + pal[v] + '" d="' + d + '"/>';
	return s + '</svg>\n';
}

function chunk(type, data) {
	const len = Buffer.alloc(4);
	len.writeUInt32BE(data.length);
	const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
	const crc = Buffer.alloc(4);
	crc.writeUInt32BE(crc32(td) >>> 0);
	return Buffer.concat([len, td, crc]);
}

// raw is the PNG's filtered scanlines before compression: what --check compares.
function raw(p, bg) {
	const out = Buffer.alloc((p.w + 1) * p.h);
	for (let y = 0; y < p.h; y++) {
		out[y * (p.w + 1)] = 0;
		for (let x = 0; x < p.w; x++) {
			const v = p.px[y * p.w + x];
			out[y * (p.w + 1) + 1 + x] = v === CLEAR ? bg : v;
		}
	}
	return out;
}

function png(p, pal, bg = 0) {
	const ihdr = Buffer.alloc(13);
	ihdr.writeUInt32BE(p.w, 0);
	ihdr.writeUInt32BE(p.h, 4);
	ihdr[8] = 8; // bits
	ihdr[9] = 3; // indexed
	const plte = Buffer.from(pal.flatMap((h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16))));
	return Buffer.concat([
		Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
		chunk('IHDR', ihdr), chunk('PLTE', plte), chunk('IDAT', deflateSync(raw(p, bg), { level: 9 })), chunk('IEND', Buffer.alloc(0)),
	]);
}

// pngRaw returns an existing PNG's scanlines, or null if it has none to read.
function pngRaw(buf) {
	const idat = [];
	for (let o = 8; o + 8 <= buf.length;) {
		const n = buf.readUInt32BE(o), type = buf.toString('ascii', o + 4, o + 8);
		if (type === 'IDAT') idat.push(buf.subarray(o + 8, o + 8 + n));
		o += 12 + n;
	}
	try {
		return inflateSync(Buffer.concat(idat));
	} catch {
		return null;
	}
}

// ---------------------------------------------------------------------------
// TypeScript tables.

function brandTs(colours, mark32, mark16, word) {
	const list = (rows) => '[\n' + rows.map((r) => "\t'" + r + "',").join('\n') + '\n]';
	return `// Code generated by tools/tiles/brand.mjs. DO NOT EDIT.

// The 16 colours of every sprite (tools/tiles/palette.txt), by index.
export const palette: readonly string[] = ${JSON.stringify(colours.map((c) => c.hex))};
export const paletteNames: readonly string[] = ${JSON.stringify(colours.map((c) => c.name))};

// One step darker: the shade of a face turned from the light. One step
// lighter: what a lamp's (warm) or a crystal's (cool) pool lifts a colour to.
export const darkStep = '${DARK}';
export const warmStep = '${WARM}';
export const coolStep = '${COOL}';

// The mark: a W dug as tunnels through soil, its left chamber lit
// (tools/tiles/brand/mark-32.txt, mark-16.txt). Palette indexes, '.' clear.
export const mark32: readonly string[] = ${list(mark32)};
export const mark16: readonly string[] = ${list(mark16)};

// WARREN, '#' inked (tools/tiles/brand/wordmark.txt).
export const wordmark: readonly string[] = ${list(word)};
`;
}

function gridsTs(sprites) {
	let s = `// Code generated by tools/tiles/brand.mjs. DO NOT EDIT.

// Every sprite grid (tools/tiles/sprites), keyed as its file is named: walls
// and floors as wall-<name> and floor-<name>, the rest as their sprite-state
// ids (lever.up, torch.lit). 256 palette indexes a grid, row by row; '.' is
// clear. The voxel renderer builds its geometry from these.
export const grids: Readonly<Partial<Record<string, string>>> = {
`;
	for (const [k, rows] of Object.entries(sprites)) s += "\t'" + k + "': '" + rows.join('') + "',\n";
	return s + '};\n';
}

// ---------------------------------------------------------------------------

async function main() {
	const check = process.argv.includes('--check');
	const colours = loadPalette();
	const pal = colours.map((c) => c.hex);
	const sg = await import(pathToFileURL(join(ROOT, 'web', 'src', 'scene', 'sprites_gen.ts')).href);
	for (const [name, steps] of [['DARK', DARK], ['WARM', WARM], ['COOL', COOL]]) {
		if (!/^[0-9a-f]{16}$/.test(steps)) throw new Error(name + ': want 16 palette indexes, got ' + steps);
	}
	const sprites = loadSprites();
	const mark32 = grid(join(BRAND, 'mark-32.txt'), 32, 32, '.0123456789abcdef');
	const mark16 = grid(join(BRAND, 'mark-16.txt'), 16, 16, '.0123456789abcdef');
	const word = grid(join(BRAND, 'wordmark.txt'), 60, 9, '.#');
	const WHITE = 6, INK = 0;

	const mk = (rows, w, h) => {
		const p = picture(w, h);
		blit(p, rows, 0, 0);
		return p;
	};
	const pMark32 = mk(mark32, 32, 32), pMark16 = mk(mark16, 16, 16);
	const wordIn = (ink) => {
		const p = picture(60, 9);
		blit(p, word, 0, 0, 1, ink);
		return p;
	};
	// Lockups keep one pixel size: the 16 px mark beside the wordmark, the
	// 32 px mark above it.
	const horizontal = (ink) => {
		const p = picture(16 + 6 + 60, 16);
		blit(p, mark16, 0, 0);
		blit(p, word, 22, 4, 1, ink);
		return p;
	};
	const stacked = (ink) => {
		const p = picture(60, 32 + 6 + 9);
		blit(p, mark32, 14, 0);
		blit(p, word, 0, 38, 1, ink);
		return p;
	};
	// Social card, 1200×630: the stacked lockup at 6×, the line under it in
	// the room labels' font, and the Commons at 3× in a carved frame (dark
	// wood, wood, brass), on the soil.
	const card = picture(1200, 630, INK);
	for (let y = 0; y < 630; y += 62) for (let x = (y / 62) % 2 ? 31 : 0; x < 1200; x += 62) rect(card, x, y, 4, 2, 1); // specks
	const top = 128;
	blit(card, mark32, 108 + 14 * 6, top, 6);
	blit(card, word, 108, top + 38 * 6, 6, WHITE);
	letter(sg, card, 'every room is a program', 108, top + 47 * 6 + 30, 3, 5);
	letter(sg, card, 'someone deployed.', 108, top + 47 * 6 + 54, 3, 5);
	letter(sg, card, 'gno.land/r/nym-warren001/world/v1', 108, top + 47 * 6 + 96, 2, 3);
	const scene = scenePicture(sg, sprites);
	const sx = 1200 - 108 - 576, sy = (630 - 384) / 2;
	rect(card, sx - 12, sy - 12, 600, 408, 7);
	rect(card, sx - 9, sy - 9, 594, 402, 8);
	rect(card, sx - 6, sy - 6, 588, 396, 9);
	rect(card, sx - 3, sy - 3, 582, 390, 7);
	for (let y = 0; y < 384; y++) for (let x = 0; x < 576; x++) card.px[(sy + y) * 1200 + sx + x] = scene.px[Math.floor(y / 3) * 192 + Math.floor(x / 3)];
	const touch = picture(180, 180, INK);
	blit(touch, mark32, 10, 10, 5);
	const fav32 = picture(32, 32);
	blit(fav32, mark16, 0, 0, 2);

	const files = [
		[OUT_BRAND_TS, brandTs(colours, mark32, mark16, word)],
		[OUT_GRIDS_TS, gridsTs(sprites)],
		[join(OUT_PUBLIC, 'mark.svg'), svg(pMark32, pal, 'Warren')],
		[join(OUT_PUBLIC, 'mark-16.svg'), svg(pMark16, pal, 'Warren')],
		[join(OUT_PUBLIC, 'favicon.svg'), svg(pMark16, pal, 'Warren')],
		[join(OUT_PUBLIC, 'wordmark.svg'), svg(wordIn(WHITE), pal, 'Warren')],
		[join(OUT_PUBLIC, 'wordmark-ink.svg'), svg(wordIn(INK), pal, 'Warren')],
		[join(OUT_PUBLIC, 'lockup.svg'), svg(horizontal(WHITE), pal, 'Warren')],
		[join(OUT_PUBLIC, 'lockup-ink.svg'), svg(horizontal(INK), pal, 'Warren')],
		[join(OUT_PUBLIC, 'lockup-stacked.svg'), svg(stacked(WHITE), pal, 'Warren')],
	];
	const pngs = [
		[join(OUT_PUBLIC, 'touch-icon.png'), touch],
		[join(OUT_PUBLIC, 'favicon-32.png'), fav32],
		[join(OUT_PUBLIC, 'social.png'), card],
	];

	const stale = [];
	const write = (path, data) => {
		if (check) {
			stale.push(relative(ROOT, path));
			return;
		}
		mkdirSync(dirname(path), { recursive: true });
		writeFileSync(path, data);
		console.log('wrote ' + relative(ROOT, path));
	};
	for (const [path, text] of files) {
		if (!existsSync(path) || readFileSync(path, 'utf8') !== text) write(path, text);
	}
	for (const [path, p] of pngs) {
		const old = existsSync(path) ? pngRaw(readFileSync(path)) : null;
		if (!old || !old.equals(raw(p, INK))) write(path, png(p, pal));
	}
	if (stale.length) {
		console.error('stale generated files (run node tools/tiles/brand.mjs):\n  ' + stale.join('\n  '));
		process.exit(1);
	}
	console.log(`${Object.keys(sprites).length} sprite grids, ${files.length} files, ${pngs.length} pictures; ${check ? 'all generated files are current' : 'done'}`);
}

await main();
