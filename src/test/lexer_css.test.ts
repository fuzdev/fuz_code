import { describe, test, assert } from 'vitest';
import { readFileSync } from 'node:fs';

import { syntax_styler_global } from '#lib/syntax_styler_global.ts';
import { syntax_events_to_tokens, validate_syntax_events } from '#lib/lexer.ts';

const tokens_of = (text: string): Array<[string, string]> =>
	syntax_events_to_tokens(syntax_styler_global.lex(text, 'css')).map((t) => [
		t.type,
		text.slice(t.start, t.end)
	]);

const picked = (text: string, types: Array<string>): Array<[string, string]> =>
	tokens_of(text).filter(([type]) => types.includes(type));

describe('lexer_css structure', () => {
	test('a simple rule: selector, property, value stays plain', () => {
		assert.deepEqual(tokens_of('.a { color: red; }'), [
			['selector', '.a'],
			['punctuation', '{'],
			['property', 'color'],
			['punctuation', ':'],
			['punctuation', ';'],
			['punctuation', '}']
		]);
	});

	test('selectors are a single leaf, including pseudo and attribute parts', () => {
		assert.deepEqual(picked('.content::before { x: 1 }', ['selector']), [
			['selector', '.content::before']
		]);
		assert.deepEqual(picked("a[title='Click: here'] { x: 1 }", ['selector']), [
			['selector', "a[title='Click: here']"]
		]);
		assert.deepEqual(picked('div > p { x: 1 }', ['selector']), [['selector', 'div > p']]);
	});

	test('native nesting: a nested rule inside a declaration block', () => {
		assert.deepEqual(picked('.a { color: red; .b { color: blue; } }', ['selector', 'property']), [
			['selector', '.a'],
			['property', 'color'],
			['selector', '.b'],
			['property', 'color']
		]);
	});
});

describe('lexer_css comments and strings', () => {
	test('comments win over their contents', () => {
		assert.deepEqual(picked('/* .a { x: 1 } */ .b {}', ['comment', 'selector']), [
			['comment', '/* .a { x: 1 } */'],
			['selector', '.b']
		]);
	});

	test('a string is not broken by an inner comment sequence', () => {
		assert.deepEqual(picked('.a { content: "/* x */"; }', ['string', 'comment']), [
			['string', '"/* x */"']
		]);
	});

	test('an escaped newline continues a string, CRLF included', () => {
		for (const newline of ['\n', '\r\n']) {
			const string = `"a\\${newline}b"`;
			assert.deepEqual(picked(`a { content: ${string}; color: red; }`, ['string', 'property']), [
				['property', 'content'],
				['string', string],
				['property', 'color']
			]);
		}
	});

	test('unterminated comment extends to end', () => {
		const lexed = syntax_styler_global.lex('.a { /* unterminated', 'css');
		assert.deepEqual(validate_syntax_events(lexed), []);
	});
});

describe('lexer_css values', () => {
	test('what would end a declaration or a rule does not inside a string, parens, or brackets', () => {
		assert.deepEqual(picked('a { b: "};{"; c: d }', ['selector', 'string', 'property']), [
			['selector', 'a'],
			['property', 'b'],
			['string', '"};{"'],
			['property', 'c']
		]);
		assert.deepEqual(picked("a[b=';{'] { c: d }", ['selector']), [['selector', "a[b=';{']"]]);
		assert.deepEqual(picked('a { b: c(d;e); f: g }', ['selector', 'property']), [
			['selector', 'a'],
			['property', 'b'],
			['property', 'f']
		]);
		assert.deepEqual(picked('a { b: [c;d]; e: f }', ['selector', 'property']), [
			['selector', 'a'],
			['property', 'b'],
			['property', 'e']
		]);
	});

	test('a space can come before the colon of a declaration', () => {
		assert.deepEqual(picked('a { b : c }', ['property']), [['property', 'b']]);
	});

	test('an exponent is part of a number', () => {
		assert.deepEqual(picked('a { b: 1e3 2E-4px 5em }', ['number']), [
			['number', '1e3'],
			['number', '2E-4px'],
			['number', '5em']
		]);
	});

	test('functions and url() containers', () => {
		assert.deepEqual(tokens_of('.a { background: url("x.png"); }').slice(2), [
			['property', 'background'],
			['punctuation', ':'],
			['url', 'url("x.png")'],
			['function', 'url'],
			['punctuation', '('],
			['string', '"x.png"'],
			['punctuation', ')'],
			['punctuation', ';'],
			['punctuation', '}']
		]);
	});

	test('an unquoted url holds no comments or strings', () => {
		for (const url of [
			'url(/img/*.png)',
			"url( it's.png )",
			'URL(a;b{c})',
			'url(a\\)b;c)',
			'url(a\\\\)'
		]) {
			const text = `a { background: ${url}; color: red; }\nb { color: red; }`;
			assert.deepEqual(picked(text, ['selector', 'property', 'url', 'comment']), [
				['selector', 'a'],
				['property', 'background'],
				['url', url],
				['property', 'color'],
				['selector', 'b'],
				['property', 'color']
			]);
		}
		// a quoted url, or a function whose name ends in `url`, isn't one
		for (const [value, comments] of [
			['url( "a)/*" )', []],
			['curl(/* ); */)', [['comment', '/* ); */']]]
		] as const) {
			const text = `a { b: ${value}; }\ne { c: d; }`;
			assert.deepEqual(
				picked(text, ['selector', 'comment']),
				[['selector', 'a'], ...comments, ['selector', 'e']],
				text
			);
		}
	});

	test('function calls in values', () => {
		assert.deepEqual(picked('.a { color: rgba(0, 0, 0, 0.1); }', ['function', 'property']), [
			['property', 'color'],
			['function', 'rgba']
		]);
	});

	test('!important', () => {
		assert.deepEqual(picked('.a { color: red !important; }', ['important']), [
			['important', '!important']
		]);
	});

	test('bare identifiers in values stay plain', () => {
		assert.deepEqual(picked('.a { color: red; display: contents; z: a-1 }', ['property']), [
			['property', 'color'],
			['property', 'display'],
			['property', 'z']
		]);
		assert.deepEqual(picked('.a { color: red; display: contents; z: a-1 }', ['number']), []);
	});

	test('numbers take their unit and sign', () => {
		assert.deepEqual(
			picked('.a { margin: -.5em 1e3px 0 1em; width: calc(100% - 2px); top: +2px }', ['number']),
			[
				['number', '-.5em'],
				['number', '1e3px'],
				['number', '0'],
				['number', '1em'],
				['number', '100%'],
				['number', '2px'],
				['number', '+2px']
			]
		);
	});

	test('a sign without digits starts an identifier', () => {
		assert.deepEqual(picked('.a { x: -webkit-box; --y: 1 }', ['number', 'property']), [
			['property', 'x'],
			['property', '--y'],
			['number', '1']
		]);
	});

	test('#hex colors of 3, 4, 6, or 8 digits', () => {
		assert.deepEqual(
			picked('.a { a: #f00; b: #f00a; c: #ff0000; d: #ff000080; e: #ggg; f: #ff00 }', ['color']),
			[
				['color', '#f00'],
				['color', '#f00a'],
				['color', '#ff0000'],
				['color', '#ff000080'],
				['color', '#ff00']
			]
		);
		assert.deepEqual(picked('.a { a: #fffff; b: #abcx }', ['color']), []);
	});

	test('a selector keeps its #id and digits', () => {
		assert.deepEqual(picked('#f00 { x: 1 } .a2 {}', ['selector', 'color']), [
			['selector', '#f00'],
			['selector', '.a2']
		]);
	});
});

describe('lexer_css at-rules', () => {
	test('@media prelude with a feature is an atrule container', () => {
		const tokens = tokens_of('@media (max-width: 600px) { body {} }');
		assert.deepEqual(tokens.slice(0, 6), [
			['atrule', '@media (max-width: 600px)'],
			['rule', '@media'],
			['punctuation', '('],
			['property', 'max-width'],
			['punctuation', ':'],
			['number', '600px']
		]);
	});

	test('at-rule prelude keywords', () => {
		assert.deepEqual(picked('@media screen and (min-width: 1px) {}', ['keyword', 'rule']), [
			['rule', '@media'],
			['keyword', 'and']
		]);
	});
});

describe('lexer_css sample', () => {
	const content = readFileSync('src/test/fixtures/samples/sample_complex.css', 'utf8');

	test('sample lexes with valid invariants', () => {
		const lexed = syntax_styler_global.lex(content, 'css');
		assert.deepEqual(validate_syntax_events(lexed), []);
	});

	test('sample produces its characteristic token types', () => {
		const types = new Set(
			syntax_events_to_tokens(syntax_styler_global.lex(content, 'css')).map((t) => t.type)
		);
		for (const t of ['selector', 'property', 'function', 'comment', 'string', 'atrule']) {
			assert.ok(types.has(t), `expected a ${t} token in the sample`);
		}
	});

	test('every prefix lexes without throwing, with valid invariants', () => {
		for (let len = 0; len <= content.length; len += 5) {
			const prefix = content.slice(0, len);
			const lexed = syntax_styler_global.lex(prefix, 'css');
			assert.deepEqual(validate_syntax_events(lexed), [], `prefix of length ${len}`);
		}
	});

	test('lexing is deterministic', () => {
		const a = syntax_events_to_tokens(syntax_styler_global.lex(content, 'css'));
		const b = syntax_events_to_tokens(syntax_styler_global.lex(content, 'css'));
		assert.deepEqual(a, b);
	});
});
