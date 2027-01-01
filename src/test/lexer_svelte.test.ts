import { describe, test, assert } from 'vitest';
import { readFileSync } from 'node:fs';

import { syntax_styler_global } from '#lib/syntax_styler_global.ts';
import { SyntaxStyler } from '#lib/syntax_styler.ts';
import { lexer_svelte } from '#lib/lexer_svelte.ts';
import { syntax_events_to_tokens, validate_syntax_events } from '#lib/lexer.ts';

const tokens_of = (text: string): Array<[string, string]> =>
	syntax_events_to_tokens(syntax_styler_global.lex(text, 'svelte')).map((t) => [
		t.type,
		text.slice(t.start, t.end)
	]);

const picked = (text: string, types: Array<string>): Array<[string, string]> =>
	tokens_of(text).filter(([type]) => types.includes(type));

describe('lexer_svelte embedded regions', () => {
	test('lexing again through pooled machines gives the same events', () => {
		const text =
			'<script lang="ts">let n = 0x_ff;</script>\n' +
			'{#each items as item, i (item.id)}<p class:on={i > 1}>{item.name ?? `x${i}`}</p>{/each}\n' +
			'<style>p { color: red; }</style>';
		const first = tokens_of(text);
		syntax_styler_global.lex('{a}{b}{c}', 'svelte');
		syntax_styler_global.lex(
			'```ts\nlet x = 1;\n```\n```sh\necho $HOME <<EOF_LONG_DELIMITER\nx\nEOF_LONG_DELIMITER\n```',
			'md'
		);
		assert.deepEqual(tokens_of(text), first);
		assert.deepEqual(validate_syntax_events(syntax_styler_global.lex(text, 'svelte')), []);
	});
});

describe('lexer_svelte expressions', () => {
	test('a plain expression', () => {
		assert.deepEqual(tokens_of('{x}'), [
			['svelte_expression', '{x}'],
			['punctuation', '{'],
			['lang_ts', 'x'],
			['punctuation', '}']
		]);
	});

	test('an empty expression coalesces its braces', () => {
		assert.deepEqual(tokens_of('{}'), [
			['svelte_expression', '{}'],
			['punctuation', '{}']
		]);
	});

	test('braces inside strings do not close the expression', () => {
		assert.deepEqual(tokens_of("{'}'}"), [
			['svelte_expression', "{'}'}"],
			['punctuation', '{'],
			['lang_ts', "'}'"],
			['string', "'}'"],
			['punctuation', '}']
		]);
	});

	test('nested braces balance to any depth', () => {
		const text = '{f({a: {b: {c: 1}}})}';
		const tokens = tokens_of(text);
		assert.deepEqual(tokens[0], ['svelte_expression', text]);
		assert.deepEqual(tokens.at(-1), ['punctuation', '}']);
	});

	test('a brace inside a regex or template does not close the expression', () => {
		for (const text of [
			'{x && /}/.test(x)}',
			'{a.replace(/[{}]/g, "")}',
			'{`a${`}`}b`}',
			'{@const m = /}/}',
			'{#if /}/.test(s)}',
			'{#each xs.filter((x) => /}/.test(x)) as x}',
			'{#await load(/}/) then v}'
		]) {
			const tokens = tokens_of(text + ' {y}');
			assert.deepEqual(tokens[0], ['svelte_expression', text], text);
			assert.deepEqual(validate_syntax_events(syntax_styler_global.lex(text, 'svelte')), []);
		}
	});

	test('a token ending in whitespace stays inside the ts interior', () => {
		// the comment keeps its trailing space, so `lang_ts` can't be trimmed past it
		assert.deepEqual(tokens_of('{a // c \n}'), [
			['svelte_expression', '{a // c \n}'],
			['punctuation', '{'],
			['lang_ts', 'a // c '],
			['comment', '// c '],
			['punctuation', '}']
		]);
	});

	test('a malformed closing tag stays inside its braces', () => {
		// `/i}…/` would read as a regex if ts looked for the brace itself
		assert.deepEqual(picked('{/i}</div>{x}', ['svelte_expression']), [
			['svelte_expression', '{/i}'],
			['svelte_expression', '{x}']
		]);
		assert.deepEqual(picked('{ /a:b}</div>{x}', ['svelte_expression']), [
			['svelte_expression', '{ /a:b}'],
			['svelte_expression', '{x}']
		]);
		assert.deepEqual(picked('<a b={/c}></a>{x}', ['svelte_expression']), [
			['svelte_expression', '{/c}'],
			['svelte_expression', '{x}']
		]);
	});

	test('a styler without ts leaves the interior plain and still finds the brace', () => {
		const styler = new SyntaxStyler();
		styler.add_lang(lexer_svelte);
		const text = "{f('}')} {y}";
		const tokens = syntax_events_to_tokens(styler.lex(text, 'svelte')).map((t) => [
			t.type,
			text.slice(t.start, t.end)
		]);
		assert.deepEqual(tokens.slice(0, 4), [
			['svelte_expression', "{f('}')}"],
			['punctuation', '{'],
			['lang_ts', "f('}')"],
			['punctuation', '}']
		]);
	});

	test('an unterminated expression extends to the end', () => {
		const text = '{#if x';
		assert.deepEqual(validate_syntax_events(syntax_styler_global.lex(text, 'svelte')), []);
		assert.deepEqual(picked(text, ['special_keyword']), [['special_keyword', '#if']]);
	});

	test('expressions and tags lex across probe-starved prefixes', () => {
		// the window's `<`/`{` probes are cached (`MarkupProbeCache`) — a run of
		// constructs without one probe char must not lose the construct after it
		assert.deepEqual(picked('<b>a</b><b>a</b>{x}', ['svelte_expression']), [
			['svelte_expression', '{x}']
		]);
		assert.deepEqual(picked('{x}{y}<b>a</b>', ['tag']), [
			['tag', '<b>'],
			['tag', '<b'],
			['tag', '</b>'],
			['tag', '</b']
		]);
	});
});

describe('lexer_svelte blocks', () => {
	test('open, else, and close blocks', () => {
		assert.deepEqual(tokens_of('{#if x}'), [
			['svelte_expression', '{#if x}'],
			['block', '{#if x}'],
			['punctuation', '{'],
			['special_keyword', '#if'],
			['lang_ts', 'x'],
			['punctuation', '}']
		]);
		assert.deepEqual(picked('{:else}', ['special_keyword']), [['special_keyword', ':else']]);
		assert.deepEqual(picked('{:else if y}', ['special_keyword', 'lang_ts']), [
			['special_keyword', ':else if'],
			['lang_ts', 'y']
		]);
		assert.deepEqual(picked('{/if}', ['block', 'special_keyword']), [
			['block', '{/if}'],
			['special_keyword', '/if']
		]);
	});

	test('key blocks', () => {
		assert.deepEqual(tokens_of('{#key x}'), [
			['svelte_expression', '{#key x}'],
			['block', '{#key x}'],
			['punctuation', '{'],
			['special_keyword', '#key'],
			['lang_ts', 'x'],
			['punctuation', '}']
		]);
		assert.deepEqual(picked('{/key}', ['block', 'special_keyword']), [
			['block', '{/key}'],
			['special_keyword', '/key']
		]);
	});

	test('`:else if` is one keyword whatever the whitespace in it', () => {
		assert.deepEqual(picked('{:else  if x}', ['special_keyword', 'lang_ts']), [
			['special_keyword', ':else  if'],
			['lang_ts', 'x']
		]);
		assert.deepEqual(picked('{:else\n\tif x}', ['special_keyword']), [
			['special_keyword', ':else\n\tif']
		]);
		assert.deepEqual(picked('{:else  iffy}', ['special_keyword']), [['special_keyword', ':else']]);
	});

	test('snippet blocks lex their signature as ts', () => {
		assert.deepEqual(picked('{#snippet greet(name: string)}', ['special_keyword', 'function']), [
			['special_keyword', '#snippet'],
			['function', 'greet']
		]);
	});

	test('an unknown sigil word stays a plain expression', () => {
		assert.deepEqual(picked('{#nope x}', ['block', 'each', 'special_keyword']), []);
		assert.deepEqual(tokens_of('{#nope x}')[0], ['svelte_expression', '{#nope x}']);
	});
});

describe('lexer_svelte each', () => {
	test('the expression before `as` is lexed as ts', () => {
		assert.deepEqual(tokens_of('{#each thing_keys as [k, v] (key(k))}').slice(0, 6), [
			['svelte_expression', '{#each thing_keys as [k, v] (key(k))}'],
			['each', '{#each thing_keys as [k, v] (key(k))}'],
			['punctuation', '{'],
			['special_keyword', '#each'],
			['lang_ts', 'thing_keys'],
			['keyword', 'as']
		]);
	});

	test('`as` inside brackets or identifiers does not split', () => {
		assert.deepEqual(picked('{#each has_as as base}', ['keyword']), [['keyword', 'as']]);
		assert.deepEqual(picked('{#each f([x as y]) as z}', ['keyword']).length, 1);
	});

	test('`as` is found by the ts lexer, so only a real top-level `as` splits', () => {
		// a regex or a member named `as` before it, and `as` names after it
		assert.deepEqual(
			picked('{#each a.as.filter((x) => /as }/.test(x)) as as}', ['keyword', 'lang_ts']),
			[
				['lang_ts', 'a.as.filter((x) => /as }/.test(x))'],
				['keyword', 'as'],
				['lang_ts', 'as']
			]
		);
		assert.deepEqual(picked('{#each as x}', ['keyword', 'lang_ts']), [
			['keyword', 'as'],
			['lang_ts', 'x']
		]);
		assert.deepEqual(
			validate_syntax_events(syntax_styler_global.lex('{#each xs as', 'svelte')),
			[]
		);
	});

	test('the last `as` splits, after any type assertions', () => {
		const split_of = (text: string): Array<string> => {
			const tokens = syntax_events_to_tokens(syntax_styler_global.lex(text, 'svelte'));
			assert.deepEqual(validate_syntax_events(syntax_styler_global.lex(text, 'svelte')), []);
			return tokens.filter((t) => t.type === 'lang_ts').map((t) => text.slice(t.start, t.end));
		};
		for (const [expression, context] of [
			['items as Item[]', 'item'],
			['items satisfies Item[]', 'item (item.id)'],
			['items satisfies Map<string, Item>[]', '[k, v], i (k)'],
			['items as readonly Item[]', 'item'],
			['items as {a: Item}[]', 'item'],
			['items as [Item, Item][]', '[a, b]'],
			['items as unknown as Item[]', 'item, i (item.id)'],
			['items as Map<string, Item>', '[k, v]'],
			['items as (() => void)[]', 'item'],
			['items as Array<{a: 1}>', '{ a = b as c }'],
			["items as Array<'}'>", 'item'],
			['items', 'as'],
			['items as Item[]', 'as'],
			['items', 'item, as (as.id)'],
			['items', 'item (item as Key)'],
			['items', 'item /* same as before */'],
			['items', 'item (/[(]/.test(item) ? a : b)'],
			['items', 'item (`)` as Key)'],
			['as', 'item'],
			['a | as', 'item']
		] as const) {
			assert.deepEqual(
				split_of(`{#each ${expression} as ${context}} b as c{/each}`),
				[expression, context],
				`${expression} as ${context}`
			);
		}
		// not an `as` that nothing follows yet
		assert.deepEqual(split_of('{#each items as item as}'), ['items', 'item as']);
		assert.deepEqual(
			picked('{#each items as Item[] as item}', ['special_keyword', 'type_assertion', 'keyword']),
			[
				['special_keyword', '#each'],
				['special_keyword', 'as'],
				['type_assertion', 'Item'],
				['keyword', 'as']
			]
		);
	});

	test('a type assertion ends at its tag', () => {
		const types = ['type_name', 'type_assertion', 'capitalized_identifier', 'lang_ts'];
		for (const [tag, ts, type] of [
			['{#await p as Promise<A> then v}', 'p as Promise<A>', 'A'],
			['{#await p as {a: A} then v}', 'p as {a: A}', 'A'],
			['{#await p satisfies A[] then v}', 'p satisfies A[]', 'A'],
			['{@const x = y as {a: A}}', 'x = y as {a: A}', 'A'],
			['<B c={d as [A]}>', 'd as [A]', 'A'],
			['{a as A}', 'a as A', 'A'],
			['{a as [A}', 'a as [A', 'A']
		] as const) {
			const text = `${tag}{X}`;
			const tokens = picked(text, types);
			assert.deepInclude(tokens, ['lang_ts', ts], text);
			assert.ok(
				tokens.some(([t, s]) => s === type && t.startsWith('type_')),
				text
			);
			assert.deepInclude(tokens, ['capitalized_identifier', 'X'], text);
		}
	});

	test('a styler without ts still splits at `as`', () => {
		const styler = new SyntaxStyler();
		styler.add_lang(lexer_svelte);
		const text = '{#each xs as x}';
		const tokens = syntax_events_to_tokens(styler.lex(text, 'svelte'))
			.map((t) => [t.type, text.slice(t.start, t.end)])
			.filter(([type]) => type === 'keyword' || type === 'lang_ts');
		assert.deepEqual(tokens, [
			['lang_ts', 'xs'],
			['keyword', 'as'],
			['lang_ts', 'x']
		]);
	});

	test('the name before a key is not a call', () => {
		const types = ['function', 'keyword', 'punctuation'];
		for (const [text, fns] of [
			['{#each a as b (b.id)}', []],
			['{#each a as b, i (i)}', []],
			['{#each a as b , i  (i)}', []],
			['{#each a as {b, c} (b)}', []],
			['{#each a as b (f(b))}', [['function', 'f']]],
			['{#each f(a) as b (b)}', [['function', 'f']]]
		] as const) {
			const picks = picked(text, types);
			assert.deepEqual(
				picks.filter(([type]) => type === 'function'),
				fns as any,
				text
			);
			assert.deepInclude(picks, ['keyword', 'as'], text);
			assert.deepEqual(validate_syntax_events(syntax_styler_global.lex(text, 'svelte')), []);
		}
	});

	test('a render tag with an optional call is a call', () => {
		assert.deepEqual(picked('{@render a?.()}', ['function']), [['function', 'a']]);
	});

	test('a close-each is a block', () => {
		assert.deepEqual(picked('{/each}', ['block', 'each']), [['block', '{/each}']]);
	});
});

describe('lexer_svelte await', () => {
	test('`then` splits two ts interiors', () => {
		assert.deepEqual(
			picked('{#await promise then value}', ['special_keyword', 'keyword', 'lang_ts']),
			[
				['special_keyword', '#await'],
				['lang_ts', 'promise'],
				['keyword', 'then'],
				['lang_ts', 'value']
			]
		);
	});

	test('a `.then` call is not the `then` split', () => {
		assert.deepEqual(picked('{#await api.load().then(parse)}', ['keyword', 'lang_ts']), [
			['lang_ts', 'api.load().then(parse)']
		]);
	});

	test('a `.then` call is not the `then` split in a styler without ts', () => {
		const styler = new SyntaxStyler();
		styler.add_lang(lexer_svelte);
		for (const promise of ['p.then(f)', 'p. then(f)']) {
			const text = `{#await ${promise} then v}`;
			const tokens = syntax_events_to_tokens(styler.lex(text, 'svelte'))
				.map((t) => [t.type, text.slice(t.start, t.end)])
				.filter(([type]) => type === 'keyword' || type === 'lang_ts');
			assert.deepEqual(
				tokens,
				[
					['lang_ts', promise],
					['keyword', 'then'],
					['lang_ts', 'v']
				],
				text
			);
		}
	});

	test(':then and :catch are special keywords', () => {
		assert.deepEqual(picked('{:then v}', ['special_keyword']), [['special_keyword', ':then']]);
		assert.deepEqual(picked('{:catch e}', ['special_keyword']), [['special_keyword', ':catch']]);
	});
});

describe('lexer_svelte at-directives', () => {
	test('directive structure', () => {
		assert.deepEqual(tokens_of('{@render children()}').slice(0, 5), [
			['svelte_expression', '{@render children()}'],
			['at_directive', '{@render children()}'],
			['punctuation', '{'],
			['at_keyword', '@render'],
			['lang_ts', 'children()']
		]);
	});

	test('nested braces and comments inside directives', () => {
		const text = '{@attach f(() => {\n\t// arg\n})}';
		assert.deepEqual(validate_syntax_events(syntax_styler_global.lex(text, 'svelte')), []);
		assert.deepEqual(picked(text, ['at_keyword', 'comment']), [
			['at_keyword', '@attach'],
			['comment', '// arg']
		]);
	});
});

describe('lexer_svelte declaration tags', () => {
	test('`{const …}` and `{let …}` wrap a declaration_tag with a keyword lead', () => {
		assert.deepEqual(tokens_of('{const area = w * h}').slice(0, 5), [
			['svelte_expression', '{const area = w * h}'],
			['declaration_tag', '{const area = w * h}'],
			['punctuation', '{'],
			['keyword', 'const'],
			['lang_ts', 'area = w * h']
		]);
		assert.deepEqual(picked('{let name = user.name}', ['declaration_tag', 'keyword']), [
			['declaration_tag', '{let name = user.name}'],
			['keyword', 'let']
		]);
	});

	test('a `const`/`let`-prefixed identifier is not a declaration tag', () => {
		assert.deepEqual(picked('{const_value + 1}', ['declaration_tag']), []);
		assert.deepEqual(tokens_of('{const_value + 1}')[0], ['svelte_expression', '{const_value + 1}']);
	});

	test('declaration tags are top-level only, not in attribute position', () => {
		// `full` is false in tag/attribute context — the leading `const` stays a
		// plain ts keyword with no declaration_tag container
		assert.deepEqual(picked('<a b={const x}>', ['declaration_tag']), []);
		assert.deepEqual(picked('<a b={const x}>', ['keyword']), [['keyword', 'const']]);
	});

	test('an unterminated declaration tag stays valid', () => {
		const text = '{const x =';
		assert.deepEqual(validate_syntax_events(syntax_styler_global.lex(text, 'svelte')), []);
		assert.deepEqual(picked(text, ['declaration_tag', 'keyword']), [
			['declaration_tag', '{const x ='],
			['keyword', 'const']
		]);
	});

	test('the legacy `{@const}` stays an at_directive, not a declaration tag', () => {
		assert.deepEqual(picked('{@const x = 1}', ['at_directive', 'declaration_tag', 'at_keyword']), [
			['at_directive', '{@const x = 1}'],
			['at_keyword', '@const']
		]);
	});
});

describe('lexer_svelte attribute comments', () => {
	test('line and block comments between attributes emit comment leaves', () => {
		assert.deepEqual(picked('<div a="1" // note\n\t/* block */ b="2">', ['comment', 'attr_name']), [
			['attr_name', 'a'],
			['comment', '// note'],
			['comment', '/* block */'],
			['attr_name', 'b']
		]);
	});

	test('multiple inline block comments, and an unterminated one extends to the end', () => {
		assert.deepEqual(picked('<span /* a */ /* b */ x>', ['comment']), [
			['comment', '/* a */'],
			['comment', '/* b */']
		]);
		const text = '<div /* open';
		assert.deepEqual(validate_syntax_events(syntax_styler_global.lex(text, 'svelte')), []);
		assert.deepEqual(picked(text, ['comment']), [['comment', '/* open']]);
	});

	test('a line comment runs to the newline, swallowing a same-line `>`', () => {
		// js line-comment semantics — the tag closes on the next line
		assert.deepEqual(picked('<div // c >\n>', ['comment', 'punctuation']), [
			['punctuation', '<'],
			['comment', '// c >'],
			['punctuation', '>']
		]);
	});

	test('a block comment is opaque — an inner `>` does not close the tag', () => {
		const text = '<div /* a > b */ c="1">';
		assert.deepEqual(validate_syntax_events(syntax_styler_global.lex(text, 'svelte')), []);
		assert.deepEqual(picked(text, ['comment', 'attr_name']), [
			['comment', '/* a > b */'],
			['attr_name', 'c']
		]);
	});
});

describe('lexer_svelte tags', () => {
	test('an expression-valued attribute', () => {
		assert.deepEqual(tokens_of('<a b={x}>').slice(3, 9), [
			['attr_name', 'b'],
			['attr_value', '={x}'],
			['punctuation', '='],
			['svelte_expression', '{x}'],
			['punctuation', '{'],
			['lang_ts', 'x']
		]);
	});

	test('shorthand and spread expressions in attribute position', () => {
		assert.deepEqual(picked('<button {onclick}>', ['svelte_expression']), [
			['svelte_expression', '{onclick}']
		]);
		assert.deepEqual(picked('<a {...rest}>', ['svelte_expression', 'operator']), [
			['svelte_expression', '{...rest}'],
			['operator', '...']
		]);
	});

	test('at-directives in attribute position', () => {
		assert.deepEqual(picked("<span {@attach f('p')}>", ['at_keyword', 'string']), [
			['at_keyword', '@attach'],
			['string', "'p'"]
		]);
	});

	test('directives keep their namespace prefix', () => {
		assert.deepEqual(tokens_of('<input bind:value />').slice(3, 5), [
			['attr_name', 'bind:value'],
			['namespace', 'bind:']
		]);
		assert.deepEqual(picked('<div class:active={c}>', ['attr_name', 'namespace']), [
			['attr_name', 'class:active'],
			['namespace', 'class:']
		]);
	});

	test('directive modifiers get punctuation pipes', () => {
		const tokens = picked('<div transition:fade|local|global={x}>', [
			'attr_name',
			'namespace',
			'punctuation'
		]);
		// skip the tag punctuation `<` at index 0
		assert.deepEqual(tokens.slice(1, 5), [
			['attr_name', 'transition:fade|local|global'],
			['namespace', 'transition:'],
			['punctuation', '|'],
			['punctuation', '|']
		]);
	});

	test('quoted values interleave text and expressions', () => {
		assert.deepEqual(picked('<a class="a {b} c">', ['attr_value', 'svelte_expression']), [
			['attr_value', '="a {b} c"'],
			['svelte_expression', '{b}']
		]);
	});

	test('a quote or a delimiter in an expression does not end its value', () => {
		const text = '<a class="{x ? "a" : "b"} c" b>{y}</a>';
		assert.deepEqual(validate_syntax_events(syntax_styler_global.lex(text, 'svelte')), []);
		assert.deepEqual(picked(text, ['attr_name', 'attr_value', 'svelte_expression', 'string']), [
			['attr_name', 'class'],
			['attr_value', '="{x ? "a" : "b"} c"'],
			['svelte_expression', '{x ? "a" : "b"}'],
			['string', '"a"'],
			['string', '"b"'],
			['attr_name', 'b'],
			['svelte_expression', '{y}']
		]);
		assert.deepEqual(picked("<a b='{'}'}{'c'}' d>", ['attr_name', 'attr_value']), [
			['attr_name', 'b'],
			['attr_value', "='{'}'}{'c'}'"],
			['attr_name', 'd']
		]);
		assert.deepEqual(picked('<a b=c{x > "d"}e f>', ['attr_name', 'attr_value']), [
			['attr_name', 'b'],
			['attr_value', '=c{x > "d"}e'],
			['attr_name', 'f']
		]);
	});

	test('a half-typed expression in a quoted value ends at its quote', () => {
		for (const half of ['{', '{x', "{x ? 'd' :"]) {
			const text = `<a b="c ${half}" d="e" f={g}>"h"</a>\n<i>{j}</i>`;
			assert.deepEqual(validate_syntax_events(syntax_styler_global.lex(text, 'svelte')), []);
			assert.deepEqual(picked(text, ['attr_name', 'attr_value', 'svelte_expression']), [
				['attr_name', 'b'],
				['attr_value', `="c ${half}"`],
				['svelte_expression', half],
				['attr_name', 'd'],
				['attr_value', '="e"'],
				['attr_name', 'f'],
				['attr_value', '={g}'],
				['svelte_expression', '{g}'],
				['svelte_expression', '{j}']
			]);
		}
		// one that goes on to the next line isn't half-typed
		assert.deepEqual(picked('<a b="{x ? "c"\n: "d"}" e>', ['attr_name', 'attr_value']), [
			['attr_name', 'b'],
			['attr_value', '="{x ? "c"\n: "d"}"'],
			['attr_name', 'e']
		]);
	});

	test('an unquoted value runs through its expressions and ends at `=` or `/>`', () => {
		for (const text of ['<a b={x}{y}px c>', '<a b=c{x}/>', '<a b={x}/>', '<a b=c=d>', '<a b=/>']) {
			assert.deepEqual(validate_syntax_events(syntax_styler_global.lex(text, 'svelte')), []);
		}
		assert.deepEqual(picked('<a b={x}{y}px c>', ['attr_name', 'attr_value']), [
			['attr_name', 'b'],
			['attr_value', '={x}{y}px'],
			['attr_name', 'c']
		]);
		assert.deepEqual(picked('<a b=c{x}/>', ['attr_value']), [['attr_value', '=c{x}']]);
		assert.deepEqual(picked('<a b={x}/>', ['attr_value']), [['attr_value', '={x}']]);
		assert.deepEqual(picked('<a b=/x/y/>', ['attr_value']), [['attr_value', '=/x/y']]);
		// a leading `/` is the value, even before a `>`
		assert.deepEqual(picked('<a b=/>', ['attr_value']), [['attr_value', '=/']]);
		assert.deepEqual(picked('<a b=c=d>', ['attr_name', 'attr_value']), [
			['attr_name', 'b'],
			['attr_value', '=c'],
			['attr_name', 'd']
		]);
	});

	test('an unquoted value ends at a `<`, a quote, or a backtick', () => {
		for (const c of ['<', '"', "'", '`']) {
			assert.deepEqual(picked(`<a b=c${c}d>`, ['attr_value']), [['attr_value', '=c']], c);
		}
	});

	test('a value that starts with a regex runs to its own brace', () => {
		assert.deepEqual(picked('<a b={/}/.test(y)} c={d}>', ['svelte_expression', 'regex']), [
			['svelte_expression', '{/}/.test(y)}'],
			['regex', '/}/'],
			['svelte_expression', '{d}']
		]);
		assert.deepEqual(picked('<a b="{/"/.test(x)}" c>t</a>', ['attr_value', 'attr_name']), [
			['attr_name', 'b'],
			['attr_value', '="{/"/.test(x)}"'],
			['attr_name', 'c']
		]);
		// a malformed closing tag still ends at its brace
		assert.deepEqual(picked('<p {/i} title="a/b">', ['svelte_expression', 'attr_name']), [
			['svelte_expression', '{/i}'],
			['attr_name', 'title']
		]);
		for (const tag of ['{/if }', '{ /if}']) {
			const text = `<p ${tag}</p>{x}`;
			assert.deepEqual(
				picked(text, ['svelte_expression']),
				[
					['svelte_expression', tag],
					['svelte_expression', '{x}']
				],
				text
			);
		}
	});

	test('an unterminated quoted value, or an expression in one, extends to the end', () => {
		for (const text of ['<a b="c {d} e>', '<a b="c {d e>']) {
			assert.deepEqual(validate_syntax_events(syntax_styler_global.lex(text, 'svelte')), []);
			assert.deepEqual(picked(text, ['attr_value']), [['attr_value', text.slice(4)]]);
		}
	});

	test('style and on* attributes are ordinary in svelte', () => {
		assert.deepEqual(
			picked('<div style="color:red" onclick="f()">', ['special_attr', 'value']),
			[]
		);
	});
});

describe('lexer_svelte regions', () => {
	test('script embeds ts', () => {
		assert.deepEqual(picked('<script>let x = 1;</script>', ['script', 'lang_ts', 'keyword']), [
			['script', 'let x = 1;'],
			['lang_ts', 'let x = 1;'],
			['keyword', 'let']
		]);
	});

	test('style embeds css', () => {
		assert.deepEqual(picked('<style>a{color:red}</style>', ['style', 'lang_css', 'property']), [
			['style', 'a{color:red}'],
			['lang_css', 'a{color:red}'],
			['property', 'color']
		]);
	});

	test('a self-closing script or style has no content', () => {
		for (const tag of ['<script src="x" />', '<style />', '<script src={x}/>']) {
			const text = `<svelte:head>${tag}<p>{y}</p></svelte:head>`;
			assert.deepEqual(picked(text, ['script', 'style']), [], text);
			assert.deepEqual(picked(text, ['svelte_expression']).at(-1), ['svelte_expression', '{y}']);
		}
		// neither ends in a `/>` of its own
		for (const tag of ['<script src=/>', '<script /* a */>']) {
			assert.deepEqual(picked(`${tag}let a</script>`, ['script']), [['script', 'let a']], tag);
		}
	});

	test('`Script` and `Style` are components', () => {
		assert.deepEqual(picked('<Script src="x">{a}</Script>', ['script', 'svelte_expression']), [
			['svelte_expression', '{a}']
		]);
		assert.deepEqual(picked('<Style>{a}</Style>', ['style', 'svelte_expression']), [
			['svelte_expression', '{a}']
		]);
	});

	test('textarea keeps expressions live', () => {
		assert.deepEqual(picked('<textarea>{value}</textarea>', ['svelte_expression']), [
			['svelte_expression', '{value}']
		]);
	});

	test('comments swallow expressions', () => {
		assert.deepEqual(tokens_of('<!-- comment {b} -->'), [['comment', '<!-- comment {b} -->']]);
	});
});

describe('lexer_svelte malformed-input resilience', () => {
	// a `|` before the `:` in an attribute name is malformed, but must still
	// produce a valid (non-overlapping) event stream — the pipe belongs to the
	// namespace span, not a separate modifier punctuation leaf
	test('a pipe before the namespace colon stays valid', () => {
		assert.deepEqual(
			validate_syntax_events(syntax_styler_global.lex('<div a|b:c></div>', 'svelte')),
			[]
		);
	});

	// `@`/`#`/`$` at an embedded ts window's edge (the each/await `as`/`then`
	// split boundary) must not read or emit past the window
	test('an at-sign at an embed boundary stays valid', () => {
		for (const text of ['{#each a@as b}', '{#await x@then y}', '{#each a#as b}']) {
			assert.deepEqual(validate_syntax_events(syntax_styler_global.lex(text, 'svelte')), [], text);
		}
	});
});

describe('lexer_svelte sample', () => {
	const content = readFileSync('src/test/fixtures/samples/sample_complex.svelte', 'utf8');

	test('lexes the sample with valid invariants', () => {
		assert.deepEqual(validate_syntax_events(syntax_styler_global.lex(content, 'svelte')), []);
	});

	test('sample produces its characteristic token types', () => {
		const types = new Set(
			syntax_events_to_tokens(syntax_styler_global.lex(content, 'svelte')).map((t) => t.type)
		);
		for (const t of [
			'tag',
			'svelte_expression',
			'lang_ts',
			'attr_name',
			'block',
			'at_directive',
			'declaration_tag'
		]) {
			assert.ok(types.has(t), `expected a ${t} token in the sample`);
		}
	});

	test('every prefix lexes without throwing, with valid invariants', () => {
		for (let len = 0; len <= content.length; len += 11) {
			const prefix = content.slice(0, len);
			const lexed = syntax_styler_global.lex(prefix, 'svelte');
			assert.deepEqual(validate_syntax_events(lexed), [], `prefix of length ${len}`);
		}
	});

	test('lexing is deterministic', () => {
		const a = syntax_events_to_tokens(syntax_styler_global.lex(content, 'svelte'));
		const b = syntax_events_to_tokens(syntax_styler_global.lex(content, 'svelte'));
		assert.deepEqual(a, b);
	});
});
