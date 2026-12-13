// The 3×5 pixel font the scene renderer writes labels in (player names, exit
// names, the "+N" badge). The letters and digits are the ones sheet.mjs draws
// its mockup labels with; the punctuation is added so that any name the
// renderer is handed has a glyph for every printable ASCII character a player
// is likely to type. Anything else is drawn as "?".
//
// Each glyph is five rows of three cells, '#' lit. Letters are single-case:
// the renderer folds A–Z onto a–z.

const GLYPHS = {
	a: '.#. #.# ### #.# #.#', b: '##. #.# ##. #.# ##.', c: '.## #.. #.. #.. .##',
	d: '##. #.# #.# #.# ##.', e: '### #.. ##. #.. ###', f: '### #.. ##. #.. #..',
	g: '.## #.. #.# #.# .##', h: '#.# #.# ### #.# #.#', i: '### .#. .#. .#. ###',
	j: '..# ..# ..# #.# .#.', k: '#.# #.# ##. #.# #.#', l: '#.. #.. #.. #.. ###',
	m: '#.# ### ### #.# #.#', n: '##. #.# #.# #.# #.#', o: '.#. #.# #.# #.# .#.',
	p: '##. #.# ##. #.. #..', q: '.#. #.# #.# ##. .##', r: '##. #.# ##. #.# #.#',
	s: '.## #.. .#. ..# ##.', t: '### .#. .#. .#. .#.', u: '#.# #.# #.# #.# ###',
	v: '#.# #.# #.# #.# .#.', w: '#.# #.# ### ### #.#', x: '#.# #.# .#. #.# #.#',
	y: '#.# #.# .#. .#. .#.', z: '### ..# .#. #.. ###',
	0: '### #.# #.# #.# ###', 1: '.#. ##. .#. .#. ###', 2: '##. ..# .#. #.. ###',
	3: '##. ..# .#. ..# ##.', 4: '#.# #.# ### ..# ..#', 5: '### #.. ##. ..# ##.',
	6: '.## #.. ### #.# ###', 7: '### ..# .#. .#. .#.', 8: '### #.# ### #.# ###',
	9: '### #.# ### ..# ##.',
	' ': '... ... ... ... ...', '.': '... ... ... ... .#.', ',': '... ... ... .#. #..',
	'-': '... ... ### ... ...', '+': '... .#. ### .#. ...', '_': '... ... ... ... ###',
	'?': '##. ..# .#. ... .#.', '!': '.#. .#. .#. ... .#.', ':': '... .#. ... .#. ...',
	"'": '.#. .#. ... ... ...', '"': '#.# #.# ... ... ...', '*': '... #.# .#. #.# ...',
	'<': '..# .#. #.. .#. ..#', '>': '#.. .#. ..# .#. #..', '&': '.#. #.# .#. #.# .##',
	'(': '.#. #.. #.. #.. .#.', ')': '.#. ..# ..# ..# .#.', '/': '..# ..# .#. #.. #..',
	'=': '... ### ... ### ...', '#': '#.# ### #.# ### #.#', '@': '.#. #.# ### #.. .##',
};

export const GLYPH_W = 3;
export const GLYPH_H = 5;
export const ADVANCE = 4; // one blank column between glyphs

// FONT maps each character to its rows: five strings of three '#'/'.' cells.
export const FONT = Object.fromEntries(
	Object.entries(GLYPHS).map(([ch, rows]) => {
		const r = rows.split(' ');
		if (r.length !== GLYPH_H || r.some((row) => !/^[#.]{3}$/.test(row))) {
			throw new Error('font.mjs: bad glyph ' + JSON.stringify(ch));
		}
		return [ch, r];
	}),
);
