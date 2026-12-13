// The scene vocabulary (docs/design-core.md §5.4), shared by gen.mjs and
// sheet.mjs. An entry is a name or [name, ...states]; the first state is the
// default. Walls and floors share names (stone, wood), so their sprite files
// carry a "wall-" / "floor-" prefix. Adding a sprite: add it here, draw its
// grid(s) in sprites/, run sheet.mjs to look at it and gen.mjs to generate
// the tables; a new sprite costs the scene package no storage deposit (its
// art is code, see gen.mjs).

export const WALLS = ['stone', 'brick', 'wood', 'cave', 'hedge', 'stars'];

export const FLOORS = ['wood', 'stone', 'moss', 'tile', 'carpet', 'sand'];

export const PROPS = [
	['lever', 'up', 'down'], ['chest', 'closed', 'open'], ['door', 'closed', 'open'],
	['book', 'closed', 'open'], ['crystal', 'dim', 'glow'], ['window', 'day', 'night'],
	['cauldron', 'cold', 'bubbling'], ['gear', 'still', 'turning'],
	['portal', 'dormant', 'active'],
	'bookshelf', 'table', 'chair', 'rug', 'barrel', 'crate', 'fountain', 'telescope',
	'globe', 'plant', 'signpost', 'noticeboard', 'anvil', 'pipe', 'clock', 'bed',
	'statue', 'altar', 'skull', 'key', 'map', 'banner', 'mushroom', 'rock', 'well',
	// Folk and creatures. The warden keeps the commons (a keeper with a
	// ledger and a lantern, never to be taken for a player); the rest are the
	// warren's small residents.
	['warden', 'awake', 'asleep'], ['cat', 'asleep', 'awake'], ['owl', 'awake', 'asleep'],
	'frog', 'mole', 'wisp',
];

export const LIGHTS = [['candle', 'lit', 'out'], ['torch', 'lit', 'out'], ['lantern', 'lit', 'out']];

// Art the renderer draws by itself; no spec can place these.
export const FIXTURES = ['ladder', ['trapdoor', 'closed', 'open'], 'arch', 'avatar'];
