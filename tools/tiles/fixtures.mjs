// Parity fixtures for the scene renderer. gen.mjs renders every SCENES entry
// with web/src/scene/scene.ts and validates every SPECS entry with it, then
// writes scene/v1/parity_gen_test.gno, which asserts that the Gno renderer
// agrees byte for byte. Add a fixture whenever a renderer rule changes.

// The scene the gas filetest draws (§5.3: bg, floor, 8 props, 2 lights,
// 4 exits, 3 people). Keep scene/v1/z_typical_filetest.gno in step.
export const TYPICAL = {
	spec: 'bg=brick;floor=wood;prop=bookshelf@0,0;prop=window@2,0;prop=table@3,3;prop=chair@2,3;' +
		'prop=chest@9,2;prop=lever@7,5;prop=rug@5,4;prop=plant@11,1;light=torch@4,0;light=candle@3,4',
	state: 'lever=down;chest=open',
	exits: ['north', 'east', 'down', 'hatch'],
	people: ['alice', 'bob', 'carol'],
};

// The world's built-in spawn room, The Threshold (design-core §9.1).
export const THRESHOLD = 'bg=stone;floor=stone;light=torch@2,0;light=t2:torch@9,0;prop=banner@4,0;' +
	'prop=b2:banner@7,0;prop=signpost@4,3;prop=fountain@7,3;prop=rug@5,5;prop=r2:rug@6,5;prop=plant@0,1;' +
	'prop=p2:plant@11,1;prop=noticeboard@2,2;prop=barrel@11,6;prop=crate@0,6;light=lantern@9,2';

// A spec of exactly MaxSpec bytes and MaxClauses clauses.
function maxSpec() {
	const cells = ['0,0', '2,0', '4,0', '7,0', '9,0', '11,0', '0,1', '2,1', '3,1', '4,1', '5,1', '6,1',
		'7,1', '8,1', '9,1', '10,1', '11,1', '0,2', '1,2', '2,2', '3,2', '4,2'];
	const sprites = ['bookshelf', 'banner', 'window.night', 'clock', 'noticeboard', 'bookshelf',
		'plant', 'barrel', 'crate', 'globe', 'telescope', 'statue', 'altar', 'anvil', 'well', 'bed',
		'fountain', 'signpost', 'mushroom', 'rock', 'skull', 'map'];
	const clauses = ['bg=stars', 'floor=carpet'];
	sprites.forEach((s, i) => clauses.push(`prop=n${i}:${s}@${cells[i]}`));
	// Pad the names out to exactly 512 bytes.
	let spec = clauses.join(';');
	for (let i = 0; spec.length < 512; i = (i + 1) % sprites.length) {
		const c = clauses[i + 2];
		const name = c.slice(5, c.indexOf(':'));
		if (name.length < 12) clauses[i + 2] = c.replace(name + ':', name + 'x:');
		spec = clauses.join(';');
	}
	if (spec.length !== 512 || clauses.length !== 24) throw new Error('fixtures: max spec is ' + spec.length);
	return spec;
}

export const SCENES = [
	{ name: 'empty', spec: '' },
	{ name: 'typical', ...TYPICAL },
	{
		name: 'gallery-a',
		spec: 'bg=wood;floor=stone;prop=window@0,0;prop=bookshelf@2,0;prop=noticeboard@4,0;' +
			'prop=lever@2,2;prop=chest@3,2;prop=door@4,2;prop=book@5,2;prop=crystal@6,2;prop=cauldron@7,2;' +
			'prop=gear@8,2;prop=portal@9,2;prop=table@2,3;prop=chair@3,3;prop=rug@4,3;prop=barrel@5,3;' +
			'prop=crate@6,3;prop=fountain@7,3;prop=telescope@8,3;prop=globe@9,3;prop=plant@2,5;' +
			'prop=signpost@3,5;prop=anvil@4,5',
	},
	{
		name: 'gallery-b',
		spec: 'bg=cave;floor=moss;prop=banner@0,0;prop=clock@2,0;light=torch@4,0;prop=pipe@2,2;' +
			'prop=bed@3,2;prop=statue@4,2;prop=altar@5,2;prop=skull@6,2;prop=key@7,2;prop=map@8,2;' +
			'prop=mushroom@2,4;prop=rock@3,4;prop=well@4,4;light=candle@5,4;light=lantern@6,4',
		people: ['wren'],
	},
	{
		name: 'gallery-c',
		spec: 'bg=hedge;floor=sand;prop=window.night@0,0;light=torch.out@2,0;prop=lever.down@2,2;' +
			'prop=chest.open@3,2;prop=door.open@4,2;prop=book.open@5,2;prop=crystal.glow@6,2;' +
			'prop=cauldron.bubbling@7,2;prop=gear.turning@8,2;prop=portal.active@9,2;' +
			'light=candle.out@3,4;light=lantern.out@4,4',
	},
	{
		name: 'exits',
		spec: 'bg=stone;floor=tile;prop=table@4,3',
		exits: ['north', 'south', 'east', 'west', 'up', 'down', 'hatch', 'portal', 'cellar', 'tower',
			'attic', 'north', '', 'hatch'],
	},
	{ name: 'exits-named', spec: 'floor=stone', exits: ['in', 'out', 'northeast', '<&>"\''] },
	{
		name: 'state',
		spec: 'prop=lever@2,2;prop=chest@3,2;light=lamp:candle@4,2;prop=gear@5,2;prop=table@6,2;light=torch@7,0',
		state: 'lever=down;chest=open;nope=up;gear=spinning;lamp=out;;=;table=open;lever;torch=out;lever=up',
	},
	{
		name: 'state-pairs',
		spec: 'prop=lever@2,2',
		state: Array(24).fill('lever=up').join(';') + ';lever=down',
	},
	{ name: 'people-3', spec: 'bg=wood;floor=wood;prop=rug@5,4', people: ['alice', 'bob', 'carol'] },
	{
		name: 'people-9',
		spec: 'bg=stone;floor=stone',
		people: ['<b>&\'"', 'Zoë', 'ALICE', 'x', '', 'a-very-long-name-indeed', 'bob', 'carol', 'dave'],
	},
	{
		name: 'people-tricky',
		spec: 'floor=sand',
		people: ['evil‮name', 'tab\tname', 'nul\u0000name', '\u{1f407}rabbit', 'ok', 'zero​width',
			'dup', 'dup'],
	},
	{
		name: 'crowd',
		spec: 'bg=hedge;floor=moss;prop=well@5,3',
		people: Array.from({ length: 30 }, (_, i) => 'p' + i),
		exits: ['south'],
	},
	{
		name: 'full-floor',
		// Every free floor cell but a few is taken, so avatars probe far.
		spec: 'prop=a:rock@0,1;prop=b:rock@2,1;prop=c:rock@3,1;prop=d:rock@4,1;prop=e:rock@5,1;' +
			'prop=f:rock@6,1;prop=g:rock@7,1;prop=h:rock@8,1;prop=i:rock@9,1;prop=j:rock@10,1;' +
			'prop=k:rock@11,1;prop=l:rock@0,2;prop=m:rock@1,2;prop=n:rock@2,2;prop=o:rock@3,2;' +
			'prop=p:rock@4,2;prop=q:rock@5,2;prop=r:rock@6,2;prop=s:rock@7,2;prop=t:rock@8,2;' +
			'prop=u:rock@9,2;prop=v:rock@10,2;prop=w:rock@11,2',
		people: ['alice', 'bob', 'carol', 'dave', 'erin', 'frank', 'grace', 'heidi'],
	},
	{ name: 'max', spec: maxSpec(), exits: ['north', 'south', 'east', 'west', 'up', 'down'] },
	{ name: 'invalid', spec: 'prop=dragon@1,1', exits: ['north'], people: ['alice'] },
	// The art team's mockup rooms (tools/tiles/sheet.mjs).
	{
		name: 'study',
		spec: 'bg=wood;floor=wood;prop=bookshelf@0,0;prop=window.night@2,0;light=torch@4,0;' +
			'light=torch2:torch@7,0;prop=win2:window.night@9,0;prop=shelf2:bookshelf@11,0;' +
			'prop=plant@0,1;prop=clock@3,1;prop=rug@5,1;prop=rug2:rug@6,1;prop=noticeboard@8,1;' +
			'prop=bed@11,1;prop=chest.open@11,2;prop=chair@1,5;prop=table@2,5;light=candle@3,5;' +
			'prop=map@2,6;prop=barrel@0,7;prop=crate@1,7;light=lantern@9,6;prop=lever.down@11,6',
		exits: ['north', 'east', 'down'],
		people: ['alice', 'bob'],
	},
	{
		name: 'library',
		spec: 'bg=brick;floor=carpet;prop=bookshelf@0,0;prop=shelf2:bookshelf@2,0;light=torch@4,0;' +
			'light=torch2:torch@7,0;prop=shelf3:bookshelf@9,0;prop=shelf4:bookshelf@11,0;' +
			'prop=statue@3,2;light=candle@4,2;prop=book.open@5,2;prop=globe@6,2;' +
			'light=candle2:candle@7,2;prop=statue2:statue@8,2;prop=rug@5,3;prop=rug2:rug@6,3;' +
			'prop=table@10,5;prop=chair@9,5;prop=skull@11,5;prop=crystal.glow@1,6;prop=key@3,6',
		exits: ['south', 'up', 'west', 'hatch'],
		people: ['wren', 'moss', 'elio'],
	},
	{
		name: 'observatory',
		spec: 'bg=stars;floor=tile;prop=clock@11,0;prop=bookshelf@0,1;light=lantern@3,1;prop=map@4,1;' +
			'prop=telescope@6,1;prop=globe@8,1;light=lantern2:lantern@9,1;prop=crystal.glow@11,1;' +
			'prop=portal.active@11,2;prop=pipe@4,4;prop=gear.turning@5,4;prop=gear2:gear.turning@6,4;' +
			'prop=chair@1,2;prop=table@2,2;prop=book.closed@3,2;prop=altar@8,5;prop=plant@11,5;' +
			'prop=cauldron.bubbling@1,6;prop=mushroom@0,7;prop=barrel@10,7;prop=crate@11,7',
		exits: ['down', 'west', 'stair'],
		people: ['quill'],
	},
	// The world's built-in spawn room, exactly as design-core §9.1 gives
	// it (the world ships THRESHOLD; keep the two in step), first as a
	// newcomer finds it and then with company and all four compass exits.
	{ name: 'threshold-alone', spec: THRESHOLD, people: ['alice'] },
	{
		name: 'threshold',
		spec: THRESHOLD,
		exits: ['north', 'south', 'east', 'west'],
		people: ['alice', 'bob', 'carol', 'dave', 'erin'],
	},
	// Labels at the canvas edges keep a pixel of floor outside their pill:
	// these names land in columns 0 and 11 of an empty room.
	{ name: 'edges', spec: '', exits: ['attic', 'cellar', 'longname', 'pantry'], people: ['quintessa', 'evangeline', 'octavia', 'yolanda'] },
	// The probe passes over cells under pieces and exits, so labels cover
	// floor rather than a prop's base.
	{
		name: 'under-props',
		spec: 'prop=fountain@4,3;prop=statue@5,3;prop=well@6,3;prop=plant@7,3;prop=bed@4,5;prop=chair@5,5;' +
			'prop=table@6,5;prop=anvil@7,5;prop=window@4,0;prop=banner@7,0',
		exits: ['north', 'up'],
		people: ['alice', 'bob', 'carol', 'dave', 'erin', 'frank', 'grace', 'heidi'],
	},
	// The folk and creatures, in every state.
	{
		name: 'creatures',
		spec: 'bg=hedge;floor=moss;prop=warden@3,3;prop=cat@5,3;prop=c2:cat.awake@7,3;prop=owl@2,5;' +
			'prop=o2:owl.asleep@4,5;prop=frog@6,5;prop=mole@8,5;prop=wisp@9,3;light=lantern@2,3;prop=w2:warden.asleep@10,5',
		state: 'warden=asleep;cat=awake;c2=asleep;o2=awake;frog=awake;w2=awake',
		exits: ['north'],
		people: ['wren'],
	},
	// The commons as the world ships it, with its warden at the fountain.
	{
		name: 'commons',
		spec: 'bg=brick;floor=wood;prop=window@0,0;light=torch@2,0;prop=banner@4,0;prop=b2:banner@7,0;' +
			'light=t2:torch@9,0;prop=plant@0,1;prop=noticeboard@2,1;prop=clock@9,1;prop=fountain@5,3;' +
			'prop=warden@6,3;light=lantern@3,3;prop=table@2,5;prop=chair@1,5;prop=rug@5,6;prop=r2:rug@6,6;' +
			'prop=cat@0,6;prop=owl@11,3',
		exits: ['south', 'east', 'west'],
		people: ['ada', 'bob', 'wren'],
	},
	// Identity: who stands where, and in which colour, is a function of the
	// names drawn, whatever their order. One person stands at home; two, and
	// then twelve (eight drawn), in either order.
	{ name: 'person-1', spec: 'floor=tile;prop=table@4,3', people: ['ada'] },
	{ name: 'people-2', spec: 'floor=tile;prop=table@4,3', people: ['ada', 'bob'] },
	{ name: 'people-2-swapped', spec: 'floor=tile;prop=table@4,3', people: ['bob', 'ada'] },
	{
		name: 'people-12',
		spec: THRESHOLD,
		people: ['ada', 'bob', 'cyrus', 'dot', 'eli', 'fox', 'gus', 'hal', 'ivy', 'jo', 'kit', 'lou'],
	},
	{
		name: 'people-12-swapped',
		spec: THRESHOLD,
		people: ['hal', 'gus', 'fox', 'eli', 'dot', 'cyrus', 'bob', 'ada', 'lou', 'kit', 'jo', 'ivy'],
	},
	// A home under a prop: its owner stands beside it.
	{ name: 'home-taken', spec: 'prop=rock@11,7', people: ['alice'] },
	// Every exit drawn: twelve named exits take all twelve exit cells; with
	// north and south too, the last free cell shows the rest as "+N more".
	{
		name: 'exits-twelve',
		spec: 'bg=brick;floor=wood;prop=table@4,3',
		exits: ['attic', 'cellar', 'pantry', 'tower', 'garden', 'stable', 'well', 'forge', 'mill', 'crypt', 'loft',
			'vault'],
	},
	{
		name: 'exits-more',
		spec: 'bg=stars;floor=tile;light=torch@0,0;prop=p1:portal.active@2,0;prop=p2:portal@4,0;prop=p3:portal@7,0;' +
			'prop=p4:portal.active@9,0;light=t2:torch@11,0;prop=rug@5,1;prop=r2:rug@6,1;prop=crystal.glow@0,2;' +
			'prop=c2:crystal@11,2;light=lantern@3,2;light=l2:lantern@8,2;prop=signpost@5,3;prop=c3:crystal@2,4;' +
			'prop=c4:crystal.glow@9,4;prop=p5:portal@2,6;prop=p6:portal.active@6,5;prop=p7:portal@9,6;' +
			'prop=statue@0,6;prop=s2:statue@11,6',
		exits: ['north', 'hog', 'mossden', 'library', 'starfall', 'cellar', 'tinkerage', 'bakery', 'gallery', 'vault',
			'orchard', 'south', 'attic'],
		people: ['fox', 'ada'],
	},
	// Separators, invisible formatting and markup in every name a scene shows.
	{
		name: 'hostile-text',
		spec: 'floor=tile',
		exits: ['line\u2028break', 'para\u2029', '<a href="x">', 'word\u2060join', 'east'],
		people: ['a\u2028b', 'c\u2029d', 'e\u2066f\u2069', '\u2064g', '&amp;', '"\'<>', '\u00e9\u00e8', '\ufdd0x', 'over'],
	},
];

// Specs whose validate() verdicts the Gno validator must reproduce exactly.
export const SPECS = [
	'',
	'bg=stone',
	'floor=wood',
	'bg=stone;floor=stone;prop=signpost@3,3;light=torch@2,0;light=torch@9,0',
	'bg=nope',
	'floor=lava',
	'bg=stone;bg=brick',
	'floor=wood;floor=wood',
	'wall=stone',
	'BG=stone',
	'bg=Stone',
	'bg stone',
	'bg=stone; floor=wood',
	'bg=stone\n',
	'bg=stoné',
	'bg=stone;;floor=wood',
	'bg=stone;',
	';',
	'=',
	'prop',
	'prop=',
	'prop=chest',
	'prop=chest@3',
	'prop=chest@3,3',
	'prop=chest.open@3,3',
	'prop=chest.ajar@3,3',
	'prop=chest.@3,3',
	'prop=table.open@3,3',
	'prop=dragon@3,3',
	'prop=candle@3,3',
	'light=candle@3,3',
	'light=candle.out@3,3',
	'light=chest@3,3',
	'light=lamp:torch.lit@0,0',
	'prop=chest@12,3',
	'prop=chest@3,8',
	'prop=chest@a,b',
	'prop=chest@,3',
	'prop=chest@3,',
	'prop=chest@03,3',
	'prop=chest@100,3',
	'prop=chest@3,3,4',
	'prop=chest@3,3@4',
	'prop=chest:a@3,3',
	'prop=a.b:chest@3,3',
	'prop=:chest@3,3',
	'prop=1a:chest@3,3',
	'prop=abcdefghijkl:chest@3,3',
	'prop=abcdefghijklm:chest@3,3',
	'prop=chest@5,0',
	'prop=chest@6,0',
	'prop=chest@1,0',
	'prop=chest@3,0',
	'prop=chest@8,0',
	'prop=chest@10,0',
	'prop=chest@0,4',
	'prop=chest@11,4',
	'prop=chest@1,1',
	'prop=chest@10,6',
	'prop=chest@5,7',
	'prop=chest@6,7',
	'prop=warden.asleep@3,3;prop=cat.awake@4,3;prop=owl@5,3;prop=frog@6,3;prop=mole@7,3;prop=wisp@8,3',
	'prop=cat.sleeping@3,3',
	'prop=frog.awake@3,3',
	'light=wisp@3,3',
	'prop=chest@3,3;prop=crate@3,3',
	'prop=chest@3,3;prop=chest@4,3',
	'prop=a:chest@3,3;prop=a:crate@4,3',
	'prop=chest@3,3;prop=chest2:chest@4,3',
	'prop=x=y@1,2',
	'prop=chest@3,3;x',
	'prop=chest@3,3;bg=stone;floor=wood',
	'prop=chest@3;3',
	'light=torch@2,0;light=torch@9,0',
	'a'.repeat(513),
	'bg=stone;' + 'x'.repeat(504),
	Array(25).fill('bg=stone').join(';'),
	Array(24).fill('').join(';'),
	...SCENES.map((s) => s.spec),
];
