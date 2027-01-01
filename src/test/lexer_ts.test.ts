import { describe, test, assert } from 'vitest';
import { readFileSync } from 'node:fs';

import { syntax_styler_global } from '#lib/syntax_styler_global.ts';
import { SyntaxStyler } from '#lib/syntax_styler.ts';
import { lexer_ts } from '#lib/lexer_ts.ts';
import {
	lex_syntax,
	syntax_events_to_tokens,
	token_type,
	validate_syntax_events,
	type SyntaxLang
} from '#lib/lexer.ts';

/**
 * Lexes `text` as ts and returns `[type, text]` pairs.
 * Containers appear before their children with their full span text.
 */
const tokens_of = (text: string): Array<[string, string]> =>
	syntax_events_to_tokens(syntax_styler_global.lex(text, 'ts')).map((t) => [
		t.type,
		text.slice(t.start, t.end)
	]);

/**
 * Like `tokens_of` but only `[type, text]` of the named types — for targeted
 * assertions that ignore surrounding punctuation/operators.
 */
const picked = (text: string, types: Array<string>): Array<[string, string]> =>
	tokens_of(text).filter(([type]) => types.includes(type));

describe('lexer_ts keywords', () => {
	test('main and special keywords', () => {
		assert.deepEqual(picked('if (x) return new Foo();', ['keyword', 'special_keyword']), [
			['special_keyword', 'if'],
			['special_keyword', 'return'],
			['keyword', 'new']
		]);
	});

	test('keywords after member access are properties, not keywords', () => {
		assert.deepEqual(picked('a.delete(); b?.new;', ['keyword', 'special_keyword']), []);
		// and `a.delete()` is a function call
		assert.deepEqual(picked('a.delete();', ['function']), [['function', 'delete']]);
	});

	test('contextual keywords', () => {
		assert.deepEqual(picked('async () => x; const get = 1; get x() {}', ['keyword']), [
			['keyword', 'async'],
			['keyword', 'const'],
			['keyword', 'get']
		]);
	});

	test('null and undefined are keywords, true/false booleans, NaN a number', () => {
		assert.deepEqual(tokens_of('null undefined true NaN'), [
			['keyword', 'null'],
			['keyword', 'undefined'],
			['boolean', 'true'],
			['number', 'NaN']
		]);
	});
});

describe('lexer_ts strings and templates', () => {
	test('string properties in object literals', () => {
		assert.deepEqual(picked('{"a": 1, \'b\': 2}', ['string_property', 'string']), [
			['string_property', '"a"'],
			['string_property', "'b'"]
		]);
	});

	test('ternary strings are not properties', () => {
		assert.deepEqual(picked('x ? "a" : "b"', ['string_property', 'string']), [
			['string', '"a"'],
			['string', '"b"']
		]);
	});

	test('strings containing // are not comments', () => {
		assert.deepEqual(picked('const a = "x // y";', ['string', 'comment']), [
			['string', '"x // y"']
		]);
	});

	test('template strings with interpolation', () => {
		const tokens = tokens_of('`a${b}c`');
		assert.deepEqual(tokens, [
			['template_string', '`a${b}c`'],
			['template_punctuation', '`'],
			['string', 'a'],
			['interpolation', '${b}'],
			['interpolation_punctuation', '${'],
			['interpolation_punctuation', '}'],
			['string', 'c'],
			['template_punctuation', '`']
		]);
	});

	test('nested templates in interpolations', () => {
		const text = '`a${`b${c}`}d`';
		const lexed = syntax_styler_global.lex(text, 'ts');
		assert.deepEqual(validate_syntax_events(lexed), []);
		const types = syntax_events_to_tokens(lexed).map((t) => t.type);
		assert.strictEqual(types.filter((t) => t === 'template_string').length, 2);
	});

	test('unterminated template extends to end', () => {
		const lexed = syntax_styler_global.lex('`abc', 'ts');
		assert.deepEqual(validate_syntax_events(lexed), []);
		const tokens = syntax_events_to_tokens(lexed);
		assert.strictEqual(tokens[0]!.type, 'template_string');
		assert.strictEqual(tokens[0]!.end, 4);
	});

	test('nested braces inside an interpolation are depth-tracked', () => {
		assert.deepEqual(picked('`${ {a: 1} }`', ['interpolation']), [
			['interpolation', '${ {a: 1} }']
		]);
	});

	test('interpolation spans a regex literal containing `}`', () => {
		// the interpolation's end is discovered during real tokenization, so the
		// `}` inside the regex body cannot close it early
		const text = '`${/}/.test(x)}`';
		assert.deepEqual(validate_syntax_events(syntax_styler_global.lex(text, 'ts')), []);
		assert.deepEqual(picked(text, ['interpolation', 'regex']), [
			['interpolation', '${/}/.test(x)}'],
			['regex', '/}/']
		]);
	});

	test('a malformed interpolation interior propagates to the template end', () => {
		// an unterminated block comment consumes the closing `}` and backtick,
		// so the damage extends editor-style instead of being contained
		const text = '`${/* oops}` and more';
		const lexed = syntax_styler_global.lex(text, 'ts');
		assert.deepEqual(validate_syntax_events(lexed), []);
		const comment = syntax_events_to_tokens(lexed).find((t) => t.type === 'comment');
		assert.ok(comment);
		assert.strictEqual(comment.end, text.length);
	});
});

describe('lexer_ts regex vs division', () => {
	test('regex literal in expression position', () => {
		assert.deepEqual(picked('const re = /ab+c/gi;', ['regex', 'regex_source', 'regex_flags']), [
			['regex', '/ab+c/gi'],
			['regex_source', 'ab+c'],
			['regex_flags', 'gi']
		]);
	});

	test('division is not a regex', () => {
		assert.deepEqual(picked('const x = a / b / c;', ['regex']), []);
	});

	test('regex after return keyword', () => {
		assert.deepEqual(picked('return /x/;', ['regex']), [['regex', '/x/']]);
	});

	test('regex with slash in character class', () => {
		assert.deepEqual(picked('x = /[/]/;', ['regex']), [['regex', '/[/]/']]);
	});

	test('a slash after a postfix `++` or `--` is division, after a prefix one a regex', () => {
		assert.deepEqual(picked('a++ / b / c; a[0]-- / b / c;', ['regex']), []);
		assert.deepEqual(picked('x = ++/a/.lastIndex;', ['regex']), [['regex', '/a/']]);
	});

	test('a slash after a postfix `!` is division, after a prefix one a regex', () => {
		assert.deepEqual(picked('w! / 2 + h! / 2; m.get(k)! / a / b; a[0]! / b / c;', ['regex']), []);
		for (const text of ['x = !/a/.test(b);', 'x\n!/a/.test(b)', 'if (x) !/a/.test(b);']) {
			assert.deepEqual(picked(text, ['regex']), [['regex', '/a/']], text);
		}
	});

	test('a regex never spans lines, even past a backslash', () => {
		assert.deepEqual(picked('x = /a\\\nb/', ['regex']), []);
	});

	test('a slash that starts no regex leaves a later one on its line', () => {
		// to the first `/`, the `[` opens a class that never closes
		for (const text of ['x = /[ = /a/', 'x = /[] + [ = /a/']) {
			assert.deepEqual(picked(text, ['regex']), [['regex', '/a/']], text);
		}
		assert.deepEqual(picked('x = /[ = /[a]\ny = /b/', ['regex']), [['regex', '/b/']]);
	});

	test('a failed regex scan in one brace root hides no regex from the next', () => {
		// each case embeds two windows of the text, and the first holds a `/` that starts no regex
		const cases: Array<{
			text: string;
			first: [number, number];
			second: [number, number];
			regex: string;
		}> = [
			{ text: '=/[}{/a/}', first: [0, 9], second: [5, 9], regex: '/a/' },
			{ text: '/a/ + /[', first: [5, 8], second: [0, 8], regex: '/a/' }, // going back
			{ text: '/a/ + /[', first: [0, 8], second: [0, 8], regex: '/a/' }, // the same window again
			{ text: 'x + /a/ + /[}', first: [0, 13], second: [4, 13], regex: '/a/' }, // from inside the first
			{ text: '=/[}=/[a]/', first: [0, 8], second: [4, 10], regex: '/[a]/' } // a longer window
		];
		for (const { text, first, second, regex } of cases) {
			const host: SyntaxLang = {
				id: 'test_host',
				lex: (l) => {
					l.embed_to_brace('ts', ...first);
					l.events_len = 0;
					l.embed_to_brace('ts', ...second);
				}
			};
			const lexed = lex_syntax(text, host, new Map([['ts', lexer_ts]]));
			const regexes = syntax_events_to_tokens(lexed).filter((t) => t.type === 'regex');
			assert.deepEqual(
				regexes.map((t) => text.slice(t.start, t.end)),
				[regex],
				text
			);
		}
	});
});

describe('lexer_ts identifiers', () => {
	test('class contexts', () => {
		assert.deepEqual(picked('class Foo extends Bar {}', ['class_name']), [
			['class_name', 'Foo'],
			['class_name', 'Bar']
		]);
		assert.deepEqual(picked('new a.b.Thing()', ['class_name']), [
			['class_name', 'a'],
			['class_name', 'b'],
			['class_name', 'Thing']
		]);
	});

	test('constants and capitalized identifiers', () => {
		assert.deepEqual(tokens_of('MAX_VALUE Foo'), [
			['constant', 'MAX_VALUE'],
			['capitalized_identifier', 'Foo']
		]);
	});

	test('a single uppercase letter is capitalized, not a constant', () => {
		assert.deepEqual(picked('f(T, K); ID', ['constant', 'capitalized_identifier']), [
			['capitalized_identifier', 'T'],
			['capitalized_identifier', 'K'],
			['constant', 'ID']
		]);
	});

	test('function calls and function-valued variables', () => {
		assert.deepEqual(picked('foo(); const f = (a) => a;', ['function', 'function_variable']), [
			['function', 'foo'],
			['function_variable', 'f']
		]);
	});

	test('an `x` after a digit keeps a constant one', () => {
		assert.deepEqual(picked('A_2x = MASK_0xFF + Ax', ['constant', 'capitalized_identifier']), [
			['constant', 'A_2x'],
			['constant', 'MASK_0xFF'],
			['capitalized_identifier', 'Ax']
		]);
	});

	test('a private function-valued field is one like a public one', () => {
		assert.deepEqual(
			picked('class A { #b = () => c; d = () => e; #f = g }', ['function_variable']),
			[
				['function_variable', '#b'],
				['function_variable', 'd']
			]
		);
	});

	test('optional and non-null calls are calls', () => {
		assert.deepEqual(picked('a?.(b); a.b?.(c); a!(b); a.b!(c);', ['function']), [
			['function', 'a'],
			['function', 'b'],
			['function', 'a'],
			['function', 'b']
		]);
		assert.deepEqual(picked('a?.b; a ? (b) : c; a != (b); a!;', ['function']), []);
	});

	test('a ternary branch before an arrow function is not a function-valued variable', () => {
		assert.deepEqual(picked('x = a ? b : (c) => d', ['function_variable']), []);
		assert.deepEqual(picked('x = a ? {b: (c) => d} : e', ['function_variable']), [
			['function_variable', 'b']
		]);
	});

	test('a reserved word that names a property is not a keyword', () => {
		const types = ['keyword', 'special_keyword', 'boolean', 'null', 'builtin'];
		for (const text of [
			'({class: a, for: b, default: c, from: d, as: e})',
			'f({default: [a, {if: b}]})',
			'({class: async () => {}})',
			'a = {null: b, true: c}'
		]) {
			assert.deepEqual(
				picked(text, types).filter(([, t]) => t !== 'async'),
				[],
				text
			);
		}
		assert.deepEqual(picked('let a: {class: A; for?: B, null: C};', types), [['keyword', 'let']]);
		assert.deepEqual(picked('let a: [from: A, as?: B];', types), [['keyword', 'let']]);
		assert.deepEqual(picked('interface A { default: B; delete?: C }', types), [
			['keyword', 'interface']
		]);
		assert.deepEqual(picked('const {class: a} = b;', types), [['keyword', 'const']]);
	});

	test('a reserved word before a colon that names no property stays a keyword', () => {
		for (const [text, type, word] of [
			['x = a ? this : b', 'keyword', 'this'],
			['x = {a: b ? null : c}', 'keyword', 'null'],
			['f(a ? true : b)', 'boolean', 'true'],
			['function f(this: A) {}', 'keyword', 'this'],
			['switch (a) { default: b }', 'special_keyword', 'default'],
			['type A = B extends C ? null : D', 'keyword', 'null'],
			['type A = B extends C ? undefined : D', 'keyword', 'undefined']
		] as const) {
			assert.deepInclude(picked(text, [type]), [type, word], text);
		}
	});

	test('contextual words are names where they stand as one', () => {
		const types = ['keyword', 'special_keyword'];
		for (const text of [
			'from = a; f(from); from.b;',
			'from(a)',
			'is(a, b); of(c); satisfies(d);',
			'as = b; as.c; f(as); [as]; as && b; as || b;',
			'f(readonly); readonly = a; readonly(b); readonly[0]; readonly.c;',
			'declare(a); abstract, override; accessor = b;',
			'using(a); using = b; using.c; using[d];',
			'object = a; type = b; module.exports = c;'
		]) {
			assert.deepEqual(picked(text, types), [], text);
		}
		assert.deepEqual(picked('const {interface, readonly, type} = a', types), [
			['keyword', 'const']
		]);
		for (const word of ['type', 'get', 'module', 'readonly', 'using']) {
			assert.deepEqual(
				picked(`for (const ${word} of a) {}`, types),
				[
					['special_keyword', 'for'],
					['keyword', 'const'],
					['keyword', 'of']
				],
				word
			);
		}
	});

	test('contextual words are keywords where they work as one', () => {
		for (const [text, type, word] of [
			["import a from 'b'", 'special_keyword', 'from'],
			['export * from "b"', 'special_keyword', 'from'],
			['import a from', 'special_keyword', 'from'],
			["import * as a from 'b'", 'special_keyword', 'as'],
			['export {default as a}', 'special_keyword', 'as'],
			['a as (B | C)', 'special_keyword', 'as'],
			['a as\n\t| B', 'special_keyword', 'as'],
			['a() as [B]', 'special_keyword', 'as'],
			['a satisfies {b: C}', 'keyword', 'satisfies'],
			['for (a of (b)) {}', 'keyword', 'of'],
			['for (const {a} of (b)) {}', 'keyword', 'of'],
			['for (const a of [b]) {}', 'keyword', 'of'],
			['const f = (a: any): a is B => c', 'keyword', 'is'],
			['type of = 1', 'keyword', 'type'],
			['class A { readonly a = 1 }', 'keyword', 'readonly'],
			["class A { readonly 'a' = 1 }", 'keyword', 'readonly'],
			['class A { readonly [a]: B }', 'keyword', 'readonly'],
			['let a: readonly [A, B]', 'keyword', 'readonly'],
			['let a: readonly {b: C}[]', 'keyword', 'readonly'],
			['let a: readonly (B | C)[]', 'keyword', 'readonly'],
			['a as readonly (B | C)[]', 'keyword', 'readonly'],
			['interface A { readonly 1: a }', 'keyword', 'readonly'],
			['interface A { readonly as: B }', 'keyword', 'readonly'],
			['class A { override b() {} }', 'keyword', 'override'],
			['class A { accessor b = 1 }', 'keyword', 'accessor'],
			['class A { async #b() {} }', 'keyword', 'async'],
			['class A { async [b]() {} }', 'keyword', 'async'],
			['const f = async <T>(a: T) => a', 'keyword', 'async'],
			['using a = b', 'keyword', 'using'],
			['await using a = b', 'keyword', 'using'],
			['for (using a of b) {}', 'keyword', 'using'],
			["declare module 'a' {}", 'keyword', 'module'],
			["declare module 'a' {}", 'keyword', 'declare']
		] as const) {
			assert.deepInclude(picked(text, [type]), [type, word], text);
		}
		assert.deepEqual(picked('async<T>(a)', ['keyword']), []);
		assert.deepEqual(picked('let a: {readonly(): B}', ['keyword', 'function']), [
			['keyword', 'let'],
			['function', 'readonly']
		]);
	});

	test('`object` is a builtin only in a type', () => {
		assert.deepEqual(picked('let a: object | null; let b: Record<string, object>;', ['builtin']), [
			['builtin', 'object'],
			['builtin', 'string'],
			['builtin', 'object']
		]);
		assert.deepEqual(
			picked('object.a; f(object); let a: {object: B}; ({object: a});', ['builtin']),
			[]
		);
	});

	test('generic function calls', () => {
		const tokens = tokens_of('foo<Bar>(x)');
		assert.deepEqual(tokens[0], ['generic_function', 'foo<Bar>']);
		assert.deepEqual(picked('foo<Bar>(x)', ['function', 'type_name']), [
			['function', 'foo'],
			['type_name', 'Bar']
		]);
	});

	test('comparisons are not generics', () => {
		assert.deepEqual(picked('a < b; c > d;', ['generic_function']), []);
		assert.deepEqual(picked('a < b; c > d;', ['operator']), [
			['operator', '<'],
			['operator', '>']
		]);
	});

	test('comparisons across statement or interpolation boundaries are not generics', () => {
		// an unbalanced `)`/`}`/`]` between `<` and `>` rejects the generic scan
		assert.deepEqual(picked('if (a < b) { } x > (c);', ['generic_function']), []);
		const text = '`${a < b} ${c > (d)}`';
		assert.deepEqual(picked(text, ['generic_function']), []);
		assert.deepEqual(picked(text, ['interpolation']), [
			['interpolation', '${a < b}'],
			['interpolation', '${c > (d)}']
		]);
	});

	test('balanced object and tuple types stay inside generics', () => {
		assert.deepEqual(picked('foo<{a: B}>(x); bar<[C, D]>(y);', ['generic_function']), [
			['generic_function', 'foo<{a: B}>'],
			['generic_function', 'bar<[C, D]>']
		]);
	});

	test('object type members and function types stay inside generics', () => {
		for (const [text, generic] of [
			['foo<{a: string; b: B}>(x)', 'foo<{a: string; b: B}>'],
			['foo<() => void>(x)', 'foo<() => void>'],
			['foo<Map<A, (b: B) => C>>(x)', 'foo<Map<A, (b: B) => C>>'],
			['foo<A extends B ? C : D>(x)', 'foo<A extends B ? C : D>'],
			['foo<(a?: A) => B>(x)', 'foo<(a?: A) => B>'],
			['foo<A, // or B?\n\tC>(x)', 'foo<A, // or B?\n\tC>'],
			['foo<A /* a || b > */, C>(x)', 'foo<A /* a || b > */, C>']
		] as const) {
			assert.deepEqual(picked(text, ['generic_function']), [['generic_function', generic]], text);
		}
		assert.deepEqual(picked('new Foo<{a: A; b: () => B}>(x)', ['class_name', 'type_name']), [
			['class_name', 'Foo'],
			['type_name', 'A'],
			['type_name', 'B']
		]);
	});

	test('comparisons around brackets are not a generic call', () => {
		for (const text of [
			'a < f(() => { b; return c > (d); })',
			'a < (b > (c))',
			'i < n && xs.every((x) => { return x; }) && m > (k)',
			'i < n && xs.every((x) => x) && m > (k)',
			'i < n || xs.some((x) => x) || m > (k)',
			'i < n ? xs.map((x) => x) : m > (k)',
			'a < b ? c => d : e > (f)',
			'f({a: i < n, b: m > (k)})',
			'f({a: i < n, b: (x) => x, c: m > (k)})'
		]) {
			assert.deepEqual(picked(text, ['generic_function']), [], text);
		}
	});

	test('operators that no type has rule out a generic call', () => {
		for (const text of [
			'f(a <= b, c > (d))',
			'f(a < b + 1, c > (d))',
			'f(a<n-1, c>(d))',
			'f(a < b.length-1, c > (d))',
			'f(a < b[0]-1, c > (d))',
			'f(a < (b)-1, c > (d))',
			'a < b - c > (d)',
			'a < b * 2 > (d)',
			'a < b / 2 > (d)',
			'a < b % 2 > (d)',
			'a < b ^ c > (d)',
			'a < b == c > (d)',
			'a < b != c > (d)'
		]) {
			assert.deepEqual(picked(text, ['generic_function']), [], text);
		}
		for (const generic of [
			'f<-1>',
			'f<-.5>',
			'f<A | -1>',
			'f<<T>() => void>',
			'f<A | (B & C)>',
			'f<{-readonly [K in A]+?: B}>',
			'f</* a + b */ A>'
		]) {
			const text = `${generic}(x)`;
			assert.deepEqual(picked(text, ['generic_function']), [['generic_function', generic]], text);
		}
	});

	test('lowercase builtins', () => {
		assert.deepEqual(picked('console.log(x); const s: unknown = 1;', ['builtin']), [
			['builtin', 'console'],
			['builtin', 'unknown'] // inside the type annotation region
		]);
	});
});

describe('lexer_ts type syntax', () => {
	test('type alias declarations', () => {
		assert.deepEqual(picked('type Foo = Bar;', ['keyword', 'class_name']), [
			['keyword', 'type'],
			['class_name', 'Foo']
		]);
	});

	test('a `type` in an import starts no alias', () => {
		const types = ['type_name', 'capitalized_identifier'];
		for (const text of [
			"import {type A} from 'x'\nconst b = Foo.bar()",
			"import {type A as b, c} from 'x'\nconst b = Foo.bar()",
			"import type A from 'x'\nconst b = Foo.bar()"
		]) {
			assert.deepEqual(picked(text, types), [['capitalized_identifier', 'Foo']], text);
		}
		for (const text of [
			'export type A = Foo',
			'type A<T> = Foo',
			'type A /* c */ = Foo',
			'import type A = Foo'
		]) {
			assert.deepEqual(picked(text, types).at(-1), ['type_name', 'Foo'], text);
		}
	});

	test('import type', () => {
		assert.deepEqual(picked("import type {A} from 'b';", ['import_type_keyword']), [
			['import_type_keyword', 'type']
		]);
	});

	test('type assertions with as and satisfies', () => {
		assert.deepEqual(picked('x as Foo; y satisfies Baz;', ['type_assertion']), [
			['type_assertion', 'Foo'],
			['type_assertion', 'Baz']
		]);
	});

	test('what continues a builtin after `as` is a type', () => {
		const types = ['builtin', 'type_name', 'type_assertion', 'capitalized_identifier'];
		assert.deepEqual(picked('x as Promise<Foo | Bar>; X', types), [
			['capitalized_identifier', 'Promise'],
			['type_name', 'Foo'],
			['type_name', 'Bar'],
			['capitalized_identifier', 'X']
		]);
		assert.deepEqual(picked('x as string | Foo; X', types), [
			['builtin', 'string'],
			['type_name', 'Foo'],
			['capitalized_identifier', 'X']
		]);
		// a lowercase builtin takes no type arguments, so this compares
		assert.deepEqual(picked('x as number < X', types), [
			['builtin', 'number'],
			['capitalized_identifier', 'X']
		]);
		// a `?` with no `extends` before it is a ternary's
		assert.deepEqual(picked('x as string[] ? A : B', types), [
			['builtin', 'string'],
			['capitalized_identifier', 'A'],
			['capitalized_identifier', 'B']
		]);
		// even after a conditional type
		assert.deepEqual(picked('type T = A extends B ? C : D; x as string[] ? E : F', types), [
			['type_name', 'A'],
			['type_name', 'C'],
			['type_name', 'D'],
			['builtin', 'string'],
			['capitalized_identifier', 'E'],
			['capitalized_identifier', 'F']
		]);
		// even after a type whose `extends` got no `?`
		assert.deepEqual(picked('type T = A extends B; x as string[] ? E : F', types), [
			['type_name', 'A'],
			['builtin', 'string'],
			['capitalized_identifier', 'E'],
			['capitalized_identifier', 'F']
		]);
		assert.deepEqual(picked('x as string[] extends A ? B : C; X', types), [
			['builtin', 'string'],
			['type_name', 'B'],
			['type_name', 'C'],
			['capitalized_identifier', 'X']
		]);
		// one `extends` takes one `?`
		assert.deepEqual(picked('x as string[] extends A ? B : C ? E : F', types), [
			['builtin', 'string'],
			['type_name', 'B'],
			['type_name', 'C'],
			['capitalized_identifier', 'E'],
			['capitalized_identifier', 'F']
		]);
	});

	// every name that is a type starts with an `A`, and every other capitalized one with an `X`
	const AS_TYPES = ['builtin', 'type_name', 'type_assertion', 'class_name'];
	const AS_VALUES = ['capitalized_identifier', 'constant', 'type_annotation'];
	const assert_as_types = (text: string): void => {
		const names = text.match(/\b[AX]\w*/g)!;
		assert.deepEqual(
			picked(text, AS_TYPES).flatMap(([, name]) => (/^[AX]/.test(name) ? [name] : [])),
			names.filter((name) => name.startsWith('A')),
			text
		);
		assert.deepEqual(
			picked(text, AS_VALUES).map(([, name]) => name),
			names.filter((name) => name.startsWith('X')),
			text
		);
		assert.deepEqual(validate_syntax_events(syntax_styler_global.lex(text, 'ts')), [], text);
	};

	test('a whole type follows `as` and `satisfies`', () => {
		for (const type of [
			'A',
			'{a: A; b(): Ab} | Ac',
			'[A, b?: Ab, ...Ac[]]',
			'(A | Ab)[]',
			'| A | Ab',
			'readonly A[]',
			'keyof A',
			'keyof typeof A',
			"(typeof A)[number]['b']",
			"import('a').A<Ab>",
			"import('a')<A>",
			'a.object<A>',
			'a.A.Ab<Ac>',
			'null | A',
			'(a: A, b?: Ab) => Ac',
			'new (a: A) => Ab',
			'<Aa>(a: Aa) => Ab',
			'A extends Ab ? Ac : Ad',
			'{[Aa in keyof Ab as Ac<Aa>]: Ab[Aa]}',
			'`a` | A',
			'-1 | A',
			'/* c */ {a: A}',
			'// c\n[A]',
			'A /* c */ <Ab>'
		]) {
			assert_as_types(`x as ${type}; X`);
			assert_as_types(`x satisfies ${type}; X`);
			assert_as_types(`f(x as ${type}, X)`);
			assert_as_types(`x = a ? b as ${type} : X`);
			assert_as_types(`\`\${x as ${type}}\` + X`);
			assert_as_types(`x as unknown as ${type}; X`);
			assert_as_types(`x as ${type} satisfies A; X`);
		}
	});

	test('a type after `as` ends where the expression goes on', () => {
		for (const text of [
			'a as A && b < X',
			'a as A[] || X',
			'a as {a: A} ?? X',
			'a as any ?? X',
			'a as A ? X : Xb',
			'a as A[] ? X : Xb',
			'(a as A)(X)',
			'(a as {a: A}).b(X)',
			'(a as A[])[X]',
			'a as A === X',
			'a as A > X',
			'a as {a: A} + X',
			'a as [A] < X',
			'a as {a: A} < X',
			'a as A<Ab> < X',
			'a as A | number < X',
			'a as null < X',
			'a as undefined < X',
			'a as (A | Ab) < X',
			'a as A in X',
			'a as A[] in X',
			'a as A instanceof b && X',
			'a as {a: A} / X / 2',
			'a as A\n[X]',
			'a as A[]\n[X] = b',
			'a as A\n/X/.test(b)',
			'a as string\n(X)',
			'a as A\nis(X)',
			'a as A[]\nX()',
			'for (const a of b as A[]) { X }',
			'for (const a in b as A) { X }',
			'if (a as A) { X }',
			'case_: switch (a) { case b as A: { X } }',
			'a = b as A, X',
			'({a: b as {c: A}, d: X})',
			'const f = (a) => a as [A]\nconst b = X',
			'a as const\nX',
			'x = a ? b as const : X'
		]) {
			assert_as_types(text);
		}
		// what is after the type is a value, so this divides
		assert.deepEqual(picked('a as {b: c} / 2 / 3', ['regex']), []);
		assert.deepEqual(picked('a as {b: c}\n/re/.test(d)', ['regex']), []);
	});

	test('`as const` is a keyword, and ends at the `const`', () => {
		const types = ['keyword', 'special_keyword', 'function', 'type_assertion'];
		for (const text of ['a as const;', 'x = a ? b as const : c', 'case_: f(a as const)']) {
			assert.deepInclude(picked(text, types), ['keyword', 'const'], text);
			assert.deepEqual(picked(text, ['type_assertion']), [], text);
		}
		assert.deepEqual(picked('a as const satisfies (A | B)', types), [
			['special_keyword', 'as'],
			['keyword', 'const'],
			['keyword', 'satisfies']
		]);
	});

	test('`as object` is a builtin', () => {
		for (const text of ['f(a as object)', 'a as object | null', 'x = a ? b as object : c']) {
			assert.deepEqual(picked(text, ['builtin', 'type_assertion']), [['builtin', 'object']], text);
		}
	});

	test('a half-typed `as` takes in no statement', () => {
		for (const text of [
			'a as\nclass B { c: A }',
			'a as\ninterface B { c: A }',
			'a as\ntype B = {c: A}',
			'a as\nexport class B { c: A }',
			'a as\nreturn {b: X}',
			'a as\nconst b: A = X',
			'a as\nfunction f(b: A): A { X }'
		]) {
			const names = picked(text, ['type_name', 'capitalized_identifier']).map(([, name]) => name);
			assert.deepEqual(names, text.match(/\b[AX]\b/g), text);
		}
		assert.deepEqual(picked('a as\nreturn /re/.test(b)', ['regex']), [['regex', '/re/']]);
	});

	test('a statement on a new line ends a half-typed type', () => {
		const types = ['type_name', 'capitalized_identifier', 'type_annotation'];
		for (const open of [
			'a as {',
			'a as [b',
			'a as {c: d<e',
			'let a: {',
			'let a: (b: c',
			'let a:'
		]) {
			for (const [statement, expected] of [
				['const b = X', []],
				['let b = X', []],
				['return X', []],
				['return {b: X}', []],
				['throw X', []],
				['await b(X)', []],
				['enum b { X }', []],
				['export default X', []],
				["import {X} from 'a'", []],
				['type b = A; X', []],
				['function b(c: A) { X }', [': A']],
				['async function b(c: A) { X }', [': A']],
				['declare const b: A; X', [': A']],
				['interface b { c: A } X', [': A']],
				['class b { c: A } X', [': A']]
			] as Array<[string, Array<string>]>) {
				const text = `${open}\n\t${statement}`;
				const tokens = picked(text, types).filter(([, s]) => /[AX]$/.test(s) && s.length < 4);
				assert.deepEqual(
					tokens,
					[
						...expected.map((s) => ['type_annotation', s]),
						...(statement.includes('A') ? [['type_name', 'A']] : []),
						['capitalized_identifier', 'X']
					],
					text
				);
			}
		}
	});

	test('a type goes on at a word on a new line that names or starts a part of it', () => {
		const members = 'async await class const declare enum export function import interface let';
		for (const word of `${members} return throw type var`.split(' ')) {
			assert_as_types(`x as {\n${word}: A\n${word}?: Ab\nreadonly ${word}: Ac\n}; X`);
			assert_as_types(`x as {\n${word}(a: A): Ab\n${word}?(): Ac\n${word}<Aa>(a: Aa): Ad\n}; X`);
			assert_as_types(`x as {\n${word}\na: A\n}; X`);
			assert_as_types(`x as (\n${word}: A,\n${word}?: Ab\n) => Ac; X`);
			assert_as_types(`x as [\n${word}: A,\n${word}?: Ab\n]; X`);
		}
		for (const type of [
			"\nimport('a').A",
			"\n| import('a').A\n| typeof\nimport('b').Ab",
			"{\na:\nimport('a').A\nb: Ab\n}",
			'{\nnew (a: A): Ab\n(a: Ac): Ad\n[a: A]: Ab\nget a(): A\nset a(b: Ab)\n}',
			'abstract\nnew () => A',
			'<\nconst Aa extends A,\nconst Ab\n>(a: Aa) => Ab',
			'<\n// c\nconst Aa\n>(a: Aa) => A',
			'(type: A) =>\ntype is Ab',
			'{a: b extends A ?\ntype extends Ab ? A : Ac : Ad}',
			'{[\ntype in keyof A]: Ab}'
		]) {
			assert_as_types(`x as ${type}; X`);
		}
	});

	test('a word after a `.` in a type is a name', () => {
		for (const text of [
			'let a = b as z.infer<typeof c>',
			'let a: z.infer<typeof c>',
			'type D = z.infer<typeof c>',
			'let a: z.extends'
		]) {
			assert.deepEqual(
				picked(`${text}\nclass B { c: A }`, ['class_name', 'type_name']).slice(-2),
				[
					['class_name', 'B'],
					['type_name', 'A']
				],
				text
			);
			assert.deepEqual(picked(`${text}\nd = () => 1`, ['function_variable']), [
				['function_variable', 'd']
			]);
		}
	});

	test('the `as` of a mapped type asserts', () => {
		assert.deepEqual(picked('type T = {[K in keyof A as Foo<K>]: B}', ['type_assertion']), [
			['type_assertion', 'Foo']
		]);
	});

	test('an `as` with no operand is a variable', () => {
		for (const text of [
			'as[X]',
			'f(as[0], X)',
			'if (as < X) {}',
			'(as - X)',
			'for (const as of [X]) {}',
			'for (const as in X) {}'
		]) {
			assert.deepEqual(
				picked(text, ['type_name', 'type_assertion', 'capitalized_identifier']),
				[['capitalized_identifier', 'X']],
				text
			);
		}
		assert.deepEqual(picked('as[0]; as < b; as - b;', ['special_keyword']), []);
		assert.deepEqual(picked('class A { as<T>(a: T) {} }', ['function']), [['function', 'as']]);
		// `as [` is a mapped type's, where what is before it can end in a `>`
		assert.deepEqual(
			picked('type T = {[K in Exclude<A, B> as [C]]: D}', ['special_keyword', 'function']),
			[['special_keyword', 'as']]
		);
	});

	test('a line break ends a type before `is`, `in`, `as`, and `extends`', () => {
		for (const word of ['is', 'in', 'as', 'extends']) {
			const text = `interface A {\n\ta: B\n\t${word}: ID\n}`;
			assert.deepEqual(
				picked(text, ['type']),
				[
					['type', 'B'],
					['type', 'ID']
				],
				text
			);
		}
	});

	test('an infix word after a line break calls what it names', () => {
		const types = ['keyword', 'special_keyword', 'function', 'type_name'];
		assert.deepEqual(picked('a = b\nsatisfies(c, D)', types), [['function', 'satisfies']]);
		assert.deepEqual(picked('a = b\nis(c, D)', types), [['function', 'is']]);
		// an `of` is still the loop's
		assert.deepEqual(picked('for (const a\n\tof (b)) {}', types), [
			['special_keyword', 'for'],
			['keyword', 'const'],
			['keyword', 'of']
		]);
	});

	test('a `}` that opens nothing ends a half-typed type', () => {
		for (const type of ['[A', '(A', 'A<Ab', '(a: A']) {
			assert.deepEqual(
				picked(`\`\${x as ${type}}\`; X`, ['interpolation', 'capitalized_identifier']),
				[
					['interpolation', `\${x as ${type}}`],
					['capitalized_identifier', 'X']
				],
				type
			);
		}
		assert.deepEqual(picked('`${(a: [A}`; X', ['interpolation']), [['interpolation', '${(a: [A}']]);
		// even where the lex before left a type with open braces at the same depth, whose frame
		// is used again
		picked('`${x as ' + '{'.repeat(99), []);
		assert.deepEqual(picked('`${x as [A}`', ['interpolation']), [['interpolation', '${x as [A}']]);
	});

	test('a `[` on a new line after a complete type starts a statement', () => {
		const types = ['builtin', 'type_name', 'type_assertion', 'capitalized_identifier'];
		assert.deepEqual(picked('x as any\n[Foo] = X', types), [
			['builtin', 'any'],
			['capitalized_identifier', 'Foo'],
			['capitalized_identifier', 'X']
		]);
		assert.deepEqual(picked('let x: A\n[Foo] = X', types), [
			['type_name', 'A'],
			['capitalized_identifier', 'Foo'],
			['capitalized_identifier', 'X']
		]);
		// or an index signature
		assert.deepEqual(picked('interface A { b: B\n[key: string]: C }', ['type']), [
			['type', 'B'],
			['type', 'string'],
			['type', 'C']
		]);
		// where a type must follow, it opens a tuple
		assert.deepEqual(picked('let x: A |\n[Foo] = X', types), [
			['type_name', 'A'],
			['type_name', 'Foo'],
			['capitalized_identifier', 'X']
		]);
	});

	test('`unique symbol` and import types are whole types', () => {
		for (const [text, type] of [
			['let x: unique symbol;', 'unique symbol'],
			["let x: import('a').B<C> = c;", "import('a').B<C>"],
			["let x: typeof import('a') = c;", "typeof import('a')"],
			["const f = (): typeof import('a') => X;", "typeof import('a')"],
			['let x: A\nunique(x)', 'A'],
			["let x: A\nimport('a')", 'A']
		] as const) {
			assert.deepEqual(picked(text, ['type']), [['type', type]], text);
		}
		assert.deepEqual(picked("let x: import('a').B<C> = D;", ['type_name']), [
			['type_name', 'B'],
			['type_name', 'C']
		]);
	});

	test('a modifier or `new` on the next line is not part of the type above it', () => {
		assert.deepEqual(picked('class C {\n\ta: A\n\treadonly b: B\n}', ['type']), [
			['type', 'A'],
			['type', 'B']
		]);
		assert.deepEqual(picked('let x: A\nabstract class D {}', ['type', 'class_name']), [
			['type', 'A'],
			['class_name', 'D']
		]);
		assert.deepEqual(picked('let x: A\nnew B()', ['type', 'class_name']), [
			['type', 'A'],
			['class_name', 'B']
		]);
		// where a type must follow, it starts one
		for (const type of ['readonly A[]', 'keyof typeof a', 'A |\nkeyof B', 'abstract new () => A']) {
			assert.deepEqual(picked(`let x: ${type};`, ['type']), [['type', type]], type);
		}
	});

	test('a generic function type runs past its type parameters', () => {
		for (const type of [
			'<A>(a: A) => B',
			'new <A>(a: A) => B',
			'<A extends x.C>(a: A) => B',
			'<A extends Map<K, V>>(a: A) => B'
		]) {
			assert.deepEqual(picked(`let f: ${type} = X;`, ['type']), [['type', type]], type);
		}
		assert.deepEqual(picked('type T = <A>(a: A) => B', ['type_name']), [
			['type_name', 'A'],
			['type_name', 'A'],
			['type_name', 'B']
		]);
		// type arguments end the type
		assert.deepEqual(picked('let x: A<b.C>\n(X)', ['type']), [['type', 'A<b.C>']]);
	});

	test('a grouped return type ends before the arrow function it belongs to', () => {
		for (const type of ['(A | B)', '(new () => A)', '(typeof a)', '(A[])', '(keyof A)']) {
			assert.deepEqual(picked(`const f = (): ${type} => {X.Y}`, ['type']), [['type', type]], type);
		}
		// a parameter list goes on into the type
		for (const type of [
			'() => A',
			'(a: A) => B',
			'(a?: A) => B',
			'(...a: A) => B',
			'({a}: A) => B'
		]) {
			assert.deepEqual(picked(`let f: ${type} = X;`, ['type']), [['type', type]], type);
		}
	});

	test('a `>` right before a `=` closes type arguments', () => {
		for (const [text, type] of [
			['let a: A<B>= c', 'A<B>'],
			['let a: A<B<C>>= c', 'A<B<C>>']
		] as const) {
			assert.deepEqual(picked(text, ['type']), [['type', type]], text);
		}
		assert.deepEqual(picked('a >= b; a >>= c', ['operator']), [
			['operator', '>='],
			['operator', '>>=']
		]);
	});

	test('an inline `type` import with a comment after it declares no alias', () => {
		assert.deepEqual(
			picked("import {type A /* c */} from 'x'\nconst b = Foo.c", [
				'type_name',
				'capitalized_identifier'
			]),
			[['capitalized_identifier', 'Foo']]
		);
		assert.deepEqual(picked('type A /* c */ = Foo', ['type_name']), [['type_name', 'Foo']]);
		assert.deepEqual(picked('type A // c\n<T> = Foo', ['type_name']).at(-1), ['type_name', 'Foo']);
	});

	test('a `(…)` after a `|` and a comment is a grouped type', () => {
		assert.deepEqual(picked('(a): A | /* b */ (B) => c', ['type']), [['type', 'A | /* b */ (B)']]);
	});

	test('`keyof` goes on at a `{`', () => {
		assert.deepEqual(picked('let a: keyof {b: C};', ['type']), [['type', 'keyof {b: C}']]);
	});

	test('a half-typed type reads the same whatever was lexed before it', () => {
		const text = 'let a: [b) => c';
		const first = tokens_of(text);
		tokens_of('let a: (b: B) => c'); // a parameter list, in the same pooled frame
		assert.deepEqual(tokens_of(text), first);
		assert.deepEqual(picked(text, ['type']), [['type', '[b)']]);
	});

	test('a grouped generic function type is a return type, not a parameter list', () => {
		assert.deepEqual(picked('const f = (): (<T>(a: T) => T) => { X }', ['type']), [
			['type', '(<T>(a: T) => T)']
		]);
	});

	test('annotations without an initializer are types', () => {
		const types = ['type_name', 'constant', 'capitalized_identifier'];
		for (const [text, expected] of [
			['let c: ID;', [['type_name', 'ID']]],
			[
				'function f(x: T, y?: U): R {}',
				[
					['type_name', 'T'],
					['type_name', 'U'],
					['type_name', 'R']
				]
			],
			[
				'let m: Map<K, Array<V>>;',
				[
					['type_name', 'Map'],
					['type_name', 'K'],
					['type_name', 'Array'],
					['type_name', 'V']
				]
			],
			[
				'class C { a: A; b!: B; m(): R { return X; } }',
				[
					['type_name', 'A'],
					['type_name', 'B'],
					['type_name', 'R'],
					['capitalized_identifier', 'X']
				]
			],
			[
				'interface I { a: A; f(x: B): C }',
				[
					['type_name', 'A'],
					['type_name', 'B'],
					['type_name', 'C']
				]
			],
			['const {a, b}: Props = $props();', [['type_name', 'Props']]],
			[
				'const f = (x: A): B => X;',
				[
					['type_name', 'A'],
					['type_name', 'B'],
					['capitalized_identifier', 'X']
				]
			],
			[
				'let f: (a: A) => B = g; X',
				[
					['type_name', 'A'],
					['type_name', 'B'],
					['capitalized_identifier', 'X']
				]
			],
			[
				'const f = (): A | (() => B) => { X }',
				[
					['type_name', 'A'],
					['type_name', 'B'],
					['capitalized_identifier', 'X']
				]
			],
			[
				'const f = (): ((a: A) => B) => { X }',
				[
					['type_name', 'A'],
					['type_name', 'B'],
					['capitalized_identifier', 'X']
				]
			],
			[
				'type F = Map<K, V> | null\nconst Q = X',
				[
					['type_name', 'Map'],
					['type_name', 'K'],
					['type_name', 'V'],
					['capitalized_identifier', 'Q'],
					['capitalized_identifier', 'X']
				]
			],
			[
				'x = y as Foo<T> | Bar; X',
				[
					['type_name', 'T'],
					['type_name', 'Bar'],
					['capitalized_identifier', 'X']
				]
			]
		] as Array<[string, Array<[string, string]>]>) {
			assert.deepEqual(picked(text, types), expected, text);
		}
	});

	test('annotations in blocks after words that are not a name', () => {
		for (const text of [
			'export default (a: ID) => a',
			"export {default} from 'a'\nconst b: ID = 1",
			'switch (a) { case 1: { const b: ID = 1 } }',
			'switch (a) { default: { let b: ID } }',
			'try {} catch { const a: ID = 1 }',
			'try {} catch (e) { const a: ID = 1 }',
			'class A { static { const a: ID = 1 } }',
			'interface A { b?(): ID }',
			"interface A { 'b-c': ID }",
			"interface A { 'b-c'?: ID }",
			'interface A { default: ID }',
			'class A { [key: ID] = 1 }'
		]) {
			assert.deepEqual(
				picked(text, ['type_annotation', 'type_name', 'constant']),
				[
					['type_annotation', ': ID'],
					['type_name', 'ID']
				],
				text
			);
		}
	});

	test('a colon that is not an annotation stays an operator', () => {
		for (const text of [
			'a ? B : C',
			'f(a ? B : C, {k: V})',
			'({a: FOO, b: BAR})',
			'const {name: user_name = 1} = user;',
			'switch (x) { case FOO: break; default: X }',
			'outer: for (;;) {}',
			'// c\nouter: for (;;) {}',
			'if (a) {} else outer: for (;;) {}',
			'do outer: for (;;) {} while (a)',
			'x = {a: 1, f() { return a ? B : C; }}',
			"x = {'a-b': B}",
			"x = {default: {a: B, 'c': C}}",
			'x = [a ? b : C]',
			'export default a ? B : C'
		]) {
			assert.deepEqual(picked(text, ['type_annotation', 'type_name']), [], text);
		}
	});

	test('type annotations with initializers', () => {
		const tokens = tokens_of('const x: Map<string, Foo> = y;');
		const annotation = tokens.find(([type]) => type === 'type_annotation');
		assert.ok(annotation);
		assert.deepEqual(picked('const x: Map<string, Foo> = y;', ['type_name']), [
			['type_name', 'Map'],
			['type_name', 'Foo']
		]);
	});

	test('object literal colons are not annotations', () => {
		assert.deepEqual(picked('const o = {a: b};', ['type_annotation']), []);
	});

	test('an annotation colon is an operator', () => {
		const tokens = tokens_of('const x: T = y; f(a?: U) {}');
		assert.deepEqual(
			tokens.filter(([, text]) => text === ':').map(([type]) => type),
			['operator', 'operator']
		);
	});

	test('bigint is a builtin type', () => {
		assert.deepEqual(picked('let a: number | bigint;', ['builtin']), [
			['builtin', 'number'],
			['builtin', 'bigint']
		]);
	});
});

describe('lexer_ts module renames', () => {
	test('an `as` that renames a binding is not a type assertion', () => {
		for (const text of [
			"import {a as B, c as d} from 'x';",
			"import * as ns from 'x';",
			"import D, {a as B} from 'x';",
			"import type {A as B} from 'x';",
			'export {a as B, c as default};',
			"export * as ns from 'x';",
			"export type * as ns from 'x';"
		]) {
			assert.deepEqual(picked(text, ['type_assertion']), [], text);
		}
	});

	test('a comment between the `*` and the `as` changes nothing', () => {
		assert.deepEqual(
			picked("import * /* a */ as Ns from 'b';", ['type_assertion', 'class_name']),
			[]
		);
	});

	test('`as` outside a specifier list still asserts', () => {
		for (const text of [
			'const x = y as Foo;',
			'export const o = {a: b as Foo};',
			'export default {a: b as Foo};',
			"import x from 'y'; const z = {a: q as Foo};",
			'const r = a * b as Foo;'
		]) {
			assert.deepEqual(picked(text, ['type_assertion']), [['type_assertion', 'Foo']], text);
		}
	});
});

describe('lexer_ts decorators and misc', () => {
	test('decorators', () => {
		assert.deepEqual(tokens_of('@component'), [
			['decorator', '@component'],
			['at', '@'],
			['function', 'component']
		]);
	});

	test('hashbang', () => {
		assert.deepEqual(tokens_of('#!/usr/bin/env node\nx')[0], ['hashbang', '#!/usr/bin/env node']);
	});

	test('numeric formats', () => {
		assert.deepEqual(picked('0xff 0b10 1_000n 1.5e-3 .5', ['number']), [
			['number', '0xff'],
			['number', '0b10'],
			['number', '1_000n'],
			['number', '1.5e-3'],
			['number', '.5']
		]);
	});

	test('spread and optional chaining operators', () => {
		assert.deepEqual(picked('f(...a); b?.c ?? d;', ['operator']), [
			['operator', '...'],
			['operator', '?.'],
			['operator', '??']
		]);
	});

	test('a `?.` before a digit is a ternary and a number', () => {
		assert.deepEqual(tokens_of('(a?.5:b)'), [
			['punctuation', '('],
			['operator', '?'],
			['number', '.5'],
			['operator', ':'],
			['punctuation', ')']
		]);
	});
});

describe('lexer_ts sample', () => {
	const content = readFileSync('src/test/fixtures/samples/sample_complex.ts', 'utf8');

	test('sample lexes with valid invariants', () => {
		const lexed = syntax_styler_global.lex(content, 'ts');
		assert.deepEqual(validate_syntax_events(lexed), []);
	});

	test('sample produces its characteristic token types', () => {
		const types = new Set(
			syntax_events_to_tokens(syntax_styler_global.lex(content, 'ts')).map((t) => t.type)
		);
		for (const t of ['keyword', 'string', 'comment', 'number', 'function', 'operator']) {
			assert.ok(types.has(t), `expected a ${t} token in the sample`);
		}
	});

	test('every prefix lexes without throwing, with valid invariants', () => {
		for (let len = 0; len <= content.length; len += 13) {
			const prefix = content.slice(0, len);
			const lexed = syntax_styler_global.lex(prefix, 'ts');
			const issues = validate_syntax_events(lexed);
			assert.deepEqual(issues, [], `prefix of length ${len}`);
		}
	});

	test('lexing is deterministic', () => {
		const a = syntax_events_to_tokens(syntax_styler_global.lex(content, 'ts'));
		const b = syntax_events_to_tokens(syntax_styler_global.lex(content, 'ts'));
		assert.deepEqual(a, b);
	});
});

describe('lexer_ts deep nesting', () => {
	test('deeply nested template interpolations tokenize fully without overflowing the stack', () => {
		const depth = 20000;
		const input = '`${'.repeat(depth) + '1' + '}`'.repeat(depth);
		const lexed = syntax_styler_global.lex(input, 'ts');
		assert.deepEqual(validate_syntax_events(lexed), []);
		const types = syntax_events_to_tokens(lexed).map((t) => t.type);
		assert.equal(types.filter((t) => t === 'template_string').length, depth);
		assert.equal(types.filter((t) => t === 'interpolation').length, depth);
	});

	test('shallow nested templates tokenize their interiors', () => {
		const types = tokens_of('`a${`b${c}d`}e`').map(([type]) => type);
		assert.equal(types.filter((t) => t === 'template_string').length, 2);
		assert.equal(types.filter((t) => t === 'interpolation').length, 2);
	});
});

describe('lexer_ts as an embedded guest', () => {
	// a host lexer embeds ts over `[0, split)` then emits its own token for the
	// tail. Built-in embedders trim ts regions to a whitespace/delimiter
	// boundary, but the public `Lexer.embed` API lets a custom lexer end the
	// window mid-construct — where an unbounded number/spread peek used to read
	// and emit one char past `split`, producing an out-of-window (invalid) span.
	const T_TAIL = token_type('comment');
	const embed_ts = (text: string, split: number) => {
		const host: SyntaxLang = {
			id: 'ts_embed_host',
			lex: (l) => {
				l.embed('ts', 0, split);
				if (l.end > split) l.leaf(T_TAIL, split, l.end);
			}
		};
		const styler = new SyntaxStyler();
		styler.add_lang(lexer_ts);
		styler.add_lang(host);
		return styler.lex(text, 'ts_embed_host');
	};

	// each split lands mid-construct: after `e`/`e+`, inside `0x`, mid-`..`
	for (const [text, split] of [
		['9e+5', 2],
		['9e-5', 2],
		['0xff', 1],
		['0n', 1],
		['a...', 3],
		['1.5', 2]
	] as Array<[string, number]>) {
		test(`stays within its window: ${JSON.stringify(text)} @ ${split}`, () => {
			const lexed = embed_ts(text, split);
			// the guest must not emit past `split` — else it overlaps the host tail
			assert.deepEqual(validate_syntax_events(lexed), []);
			for (const t of syntax_events_to_tokens(lexed)) {
				assert.ok(
					!(t.start < split && t.end > split),
					`token ${t.type} [${t.start},${t.end}) crosses the embed boundary ${split}`
				);
			}
		});
	}

	test('a spread fully inside the window is still recognized', () => {
		const lexed = embed_ts('...x', 4);
		assert.deepEqual(validate_syntax_events(lexed), []);
		assert.ok(
			syntax_events_to_tokens(lexed).some((t) => t.type === 'operator' && t.end - t.start === 3)
		);
	});
});
