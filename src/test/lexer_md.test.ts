import { describe, test, assert } from 'vitest';
import { readFileSync } from 'node:fs';

import { syntax_styler_global } from '#lib/syntax_styler_global.ts';
import { syntax_events_to_tokens, validate_syntax_events } from '#lib/lexer.ts';

const tokens_of = (text: string): Array<[string, string]> =>
	syntax_events_to_tokens(syntax_styler_global.lex(text, 'md')).map((t) => [
		t.type,
		text.slice(t.start, t.end)
	]);

const picked = (text: string, types: Array<string>): Array<[string, string]> =>
	tokens_of(text).filter(([type]) => types.includes(type));

describe('lexer_md blocks', () => {
	test('headings with inline content', () => {
		assert.deepEqual(tokens_of('## Head `x`'), [
			['heading', '## Head `x`'],
			['punctuation', '##'],
			['inline_code', '`x`'],
			['punctuation', '`'],
			['content', 'x'],
			['punctuation', '`']
		]);
	});

	test('not headings: no space, 7 hashes, empty', () => {
		assert.deepEqual(picked('#hashtag', ['heading']), []);
		assert.deepEqual(picked('####### seven', ['heading']), []);
		assert.deepEqual(picked('## ', ['heading']), []);
	});

	test('blockquotes get the inline scan', () => {
		assert.deepEqual(tokens_of('> quote with **bold**'), [
			['blockquote', '> quote with **bold**'],
			['punctuation', '>'],
			['bold', '**bold**'],
			['punctuation', '**'],
			['punctuation', '**']
		]);
	});

	test('list items span their line with an indent-aware marker', () => {
		assert.deepEqual(tokens_of('  - item _em_'), [
			['list', '  - item _em_'],
			['punctuation', '  -'],
			['italic', '_em_'],
			['punctuation', '_'],
			['punctuation', '_']
		]);
		assert.deepEqual(picked('* starred', ['list']), [['list', '* starred']]);
	});

	test('horizontal rules', () => {
		assert.deepEqual(tokens_of('---'), [['hr', '---']]);
		assert.deepEqual(tokens_of('*****'), [['hr', '*****']]);
		assert.deepEqual(tokens_of('___'), [['hr', '___']]);
		assert.deepEqual(picked('--', ['hr']), []);
	});
});

describe('lexer_md fences', () => {
	test('a known language embeds inside a lang container', () => {
		assert.deepEqual(tokens_of('```ts\nlet x = 1;\n```').slice(0, 4), [
			['fenced_code', '```ts\nlet x = 1;\n```'],
			['code_fence', '```ts'],
			['lang_ts', '\nlet x = 1;\n'],
			['keyword', 'let']
		]);
	});

	test('info words match exactly — json is json, tsx is unknown', () => {
		assert.deepEqual(picked('```json\n{"a": 1}\n```', ['lang_json', 'property']), [
			['lang_json', '\n{"a": 1}\n'],
			['property', '"a"']
		]);
		assert.deepEqual(picked('```tsx\nlet x = 1;\n```', ['lang_ts', 'keyword']), []);
	});

	test('extra info after the language word is tolerated', () => {
		assert.deepEqual(picked('```ts twoslash\nlet x = 1;\n```', ['keyword']), [['keyword', 'let']]);
	});

	test('unknown or absent info leaves content plain', () => {
		assert.deepEqual(tokens_of('```python\nprint(1)\n```'), [
			['fenced_code', '```python\nprint(1)\n```'],
			['code_fence', '```python'],
			['code_fence', '```']
		]);
	});

	test('a longer closing fence closes a shorter opener', () => {
		assert.deepEqual(picked('```\nplain\n`````', ['code_fence']), [
			['code_fence', '```'],
			['code_fence', '`````']
		]);
	});

	test('a shorter closing fence does not close a longer opener', () => {
		assert.deepEqual(picked('````python\na\n```\nb\n````', ['code_fence']), [
			['code_fence', '````python'],
			['code_fence', '````']
		]);
	});

	test('spaces and tabs may follow a closing fence, and nothing else', () => {
		for (const [close, br] of [
			['```  ', '\n'],
			['````\t ', '\n'],
			['``` ', '\r\n']
		] as const) {
			const text = `\`\`\`ts${br}let x;${br}${close}${br}# h`;
			assert.deepEqual(validate_syntax_events(syntax_styler_global.lex(text, 'md')), []);
			assert.deepEqual(picked(text, ['code_fence', 'lang_ts', 'heading']), [
				['code_fence', '```ts'],
				['lang_ts', `${br}let x;${br}`],
				['code_fence', close],
				['heading', '# h']
			]);
		}
		assert.deepEqual(picked('```\na\n``` b\n# h', ['code_fence', 'heading']), [
			['code_fence', '```']
		]);
	});

	test('markdown fences self-embed', () => {
		assert.deepEqual(picked('````md\n# inner\n````', ['lang_md', 'heading']), [
			['lang_md', '\n# inner\n'],
			['heading', '# inner']
		]);
	});

	test('a line whose backticks close on it is not a fence', () => {
		assert.deepEqual(picked('```js```\n\n# after', ['fenced_code', 'inline_code', 'heading']), [
			['inline_code', '```js```'],
			['heading', '# after']
		]);
		assert.deepEqual(picked('```ts a`b\n# after', ['fenced_code', 'heading']), [
			['heading', '# after']
		]);
	});

	test('an unterminated fence extends to the end', () => {
		const text = '```ts\nlet x = 1;';
		assert.deepEqual(validate_syntax_events(syntax_styler_global.lex(text, 'md')), []);
		assert.deepEqual(picked(text, ['fenced_code', 'keyword']), [
			['fenced_code', text],
			['keyword', 'let']
		]);
	});

	test('a fence in a list item has the tokens of one at column 0', () => {
		for (const before of [
			'- a\n\n  ',
			'* a\n  ',
			'+ a\n\n  ',
			'1. a\n   ',
			'10) a\n\n    ',
			'-\ta\n\n\t'
		]) {
			const pad = /[ \t]*$/.exec(before)![0];
			const text = `${before}\`\`\`ts\n${pad}let x;\n\n${pad}\`\`\`\n${pad}b \`c\``;
			assert.deepEqual(validate_syntax_events(syntax_styler_global.lex(text, 'md')), []);
			const tokens = tokens_of(text);
			const at = tokens.findIndex(([type]) => type === 'fenced_code');
			assert.deepEqual(
				tokens.slice(at, at + 6),
				[
					['fenced_code', `\`\`\`ts\n${pad}let x;\n\n${pad}\`\`\``],
					['code_fence', '```ts'],
					['lang_ts', `\n${pad}let x;\n\n`],
					['keyword', 'let'],
					['punctuation', ';'],
					['code_fence', '```']
				],
				text
			);
			assert.deepEqual(picked(text, ['inline_code']), [['inline_code', '`c`']]);
		}
	});

	test('a fence is indented up to three spaces past its list item', () => {
		const is_fence = (text: string): boolean => picked(text, ['fenced_code']).length > 0;
		assert.ok(is_fence('   ```\na'));
		assert.ok(!is_fence('    ```\na'));
		assert.ok(!is_fence('\t```\na'));
		assert.ok(is_fence('- a\n\n     ```\n     b'));
		assert.ok(!is_fence('- a\n\n      ```\n      b'));
		assert.ok(is_fence('- a\n  - b\n\n       ```\n       c'));
		// past an item that starts with indented code, and one with no text
		assert.ok(is_fence('-      a\n\n    ```\n    b'));
		assert.ok(is_fence('-\n     ```\n     b'));
		// a list number has up to nine digits
		assert.ok(is_fence('123456789. a\n\n             ```\n             b'));
		assert.ok(!is_fence('1234567890. a\n\n             ```\n             b'));
		// so does its close
		assert.deepEqual(picked('```\na\n    ```\nb\n   ```\n# h', ['fenced_code', 'heading']), [
			['fenced_code', '```\na\n    ```\nb\n   ```'],
			['heading', '# h']
		]);
	});

	test('the list item a fence is in', () => {
		const is_fence = (before: string): boolean =>
			picked(`${before}    ~~~\n    b`, ['code_fence']).some(([, text]) => text === '~~~');
		assert.ok(is_fence('- a\n'));
		assert.ok(is_fence('1. a\n2. b\n\n'));
		assert.ok(is_fence('- a\n  - b\n  c\n\n'));
		// a line left of the item's content ends it
		assert.ok(!is_fence('- a\n\nb\n\n'));
		assert.ok(!is_fence('- a\n# h\n'));
		assert.ok(!is_fence('1. a\n\n```\n```\n\n'));
		// a marker in indented code is code
		assert.ok(!is_fence('a\n\n     - b\n'));
	});

	test('an unterminated fence in a list item ends with the item', () => {
		for (const br of ['\n', '\r\n']) {
			for (const after of ['- b', '# h', 'text', ' ```']) {
				const text = ['- a', '', '  ```ts', '  /* b', '', `${after} \`c`, '`'].join(br);
				assert.deepEqual(validate_syntax_events(syntax_styler_global.lex(text, 'md')), []);
				const fences = picked(text, ['fenced_code', 'comment']);
				assert.deepEqual(fences.slice(0, 2), [
					['fenced_code', `\`\`\`ts${br}  /* b`],
					['comment', '/* b']
				]);
			}
		}
		// up to the outer item's content
		assert.deepEqual(picked('- a\n  - b\n    ```\n    c\n  d', ['fenced_code']), [
			['fenced_code', '```\n    c']
		]);
		// with no code, and at the end of the text
		assert.deepEqual(picked('- a\n  ```ts\nb', ['fenced_code', 'lang_ts']), [
			['fenced_code', '```ts']
		]);
		assert.deepEqual(picked('- a\n  ```ts\n  b\n', ['fenced_code']), [
			['fenced_code', '```ts\n  b\n']
		]);
	});

	test('tildes open a fence that only tildes close', () => {
		const text = '~~~ts a`b\nlet x;\n```\n~~~~\n# h';
		assert.deepEqual(picked(text, ['code_fence', 'keyword', 'heading']), [
			['code_fence', '~~~ts a`b'],
			['keyword', 'let'],
			['code_fence', '~~~~'],
			['heading', '# h']
		]);
		assert.deepEqual(picked('```\n~~~\n```', ['code_fence']), [
			['code_fence', '```'],
			['code_fence', '```']
		]);
	});

	test('blanks may come before the info word', () => {
		for (const open of ['``` ts', '```\t ts x', '~~~ ts']) {
			const text = `${open}\nlet x;\n${open.slice(0, 3)}`;
			assert.deepEqual(picked(text, ['code_fence', 'lang_ts'])[1], ['lang_ts', '\nlet x;\n'], open);
		}
	});

	test('an embedded language stays in an indented fence', () => {
		for (const [lang, code] of [
			['sh', '  cat <<EOF\n  a\n  EOF'],
			['svelte', '  <script>\n    let a = `'],
			['html', '  <style>\n  a {'],
			['md', '  ```ts\n  let a;']
		]) {
			const text = `- a\n\n  \`\`\`\`${lang}\n${code}\n  \`\`\`\`\n\n# h`;
			assert.deepEqual(validate_syntax_events(syntax_styler_global.lex(text, 'md')), []);
			assert.deepEqual(
				picked(text, ['fenced_code', 'heading']).filter(([, t]) => !t.startsWith('```ts')),
				[
					['fenced_code', text.slice(5 + 2, -5)],
					['heading', '# h']
				]
			);
		}
		const svelte = '- a\n\n  ```svelte\n  <script>\n    let b;\n  </script>\n  <b>c</b>\n  ```';
		assert.deepEqual(picked(svelte, ['lang_ts', 'keyword']), [
			['lang_ts', '\n    let b;\n  '],
			['keyword', 'let']
		]);
	});

	test('deep self-embed cascades stay valid without overflowing the stack', () => {
		// each unterminated ```md fence embeds the rest of the document as
		// markdown — the embed depth cap bounds the cascade
		const input = '```md\n'.repeat(4000);
		assert.deepEqual(validate_syntax_events(syntax_styler_global.lex(input, 'md')), []);
	});
});

describe('lexer_md inline', () => {
	test('emphasis forms', () => {
		assert.deepEqual(picked('a **b** _c_ *d* __e__ ~~f~~', ['bold', 'italic', 'strikethrough']), [
			['bold', '**b**'],
			['italic', '_c_'],
			['italic', '*d*'],
			['bold', '__e__'],
			['strikethrough', '~~f~~']
		]);
	});

	test('space-adjacent delimiters do not match', () => {
		assert.deepEqual(picked('not ** bold **, not _ italic _', ['bold', 'italic']), []);
	});

	test('underscore forms require word boundaries', () => {
		assert.deepEqual(picked('snake_case_name and _real_', ['italic']), [['italic', '_real_']]);
	});

	test('inline code is non-empty', () => {
		assert.deepEqual(picked('a `b` c', ['inline_code', 'content']), [
			['inline_code', '`b`'],
			['content', 'b']
		]);
		assert.deepEqual(picked('not `` empty', ['inline_code']), []);
	});

	test('a code span closes at a run of as many backticks', () => {
		const types = ['inline_code', 'content', 'punctuation'];
		assert.deepEqual(picked('a ``b`c`` d', types), [
			['inline_code', '``b`c``'],
			['punctuation', '``'],
			['content', 'b`c'],
			['punctuation', '``']
		]);
		assert.deepEqual(picked('```js``` and `x`', ['inline_code']), [
			['inline_code', '```js```'],
			['inline_code', '`x`']
		]);
		// one with no closing run is text, and hides no span after it
		assert.deepEqual(picked('a ``b `c` d', ['inline_code']), [['inline_code', '`c`']]);
	});

	test('an escaped backtick splits a run', () => {
		// the opener is the run of two after the escaped one
		assert.deepEqual(picked('\\```a``b``` c', ['inline_code']), [['inline_code', '``a``']]);
		// a failed search for a length holds only from where it started
		assert.deepEqual(picked('*a \\``b *c* `d` e', ['inline_code']), [['inline_code', '`b *c* `']]);
	});

	test('an escaped backtick opens no code span', () => {
		assert.deepEqual(picked('a \\`b` c', ['inline_code']), []);
		assert.deepEqual(picked('a \\\\`b` c', ['inline_code']), [['inline_code', '`b`']]);
		assert.deepEqual(picked('a `b\\` c', ['inline_code']), [['inline_code', '`b\\`']]);
	});

	test('a code span crosses the lines of its paragraph', () => {
		assert.deepEqual(picked('a `b\nc` d `e` f', ['inline_code']), [
			['inline_code', '`b\nc`'],
			['inline_code', '`e`']
		]);
		assert.deepEqual(picked('a `b\nc\nd` *e*', ['inline_code', 'italic']), [
			['inline_code', '`b\nc\nd`'],
			['italic', '*e*']
		]);
		for (const next of [
			'\n',
			' \n',
			'# h\n',
			'> q\n',
			'- l\n',
			'+ l\n',
			'1. l\n',
			'---\n',
			'```\n```\n',
			'  ```\n',
			'~~~\n',
			'===\n',
			'#\n'
		]) {
			const spans = picked(`a \`b\n${next}c\` d`, ['inline_code']);
			assert.deepEqual(spans, [], JSON.stringify(next));
		}
		// in a blockquote, each of them after the `>`
		for (const next of ['', '# h', '> q', '- l', '1. l', '---', '```', '===', '#']) {
			const spans = picked(`> a \`b\n> ${next}\n> c\` d`, ['inline_code']);
			assert.deepEqual(spans, [], JSON.stringify(next));
		}
		// a heading and a table row are one line
		assert.deepEqual(picked('# a `b\nc` d', ['inline_code']), []);
		assert.deepEqual(picked('| a `b |\n| c` d |', ['inline_code']), []);
	});

	test('a code span that crosses lines in a container has a token per line', () => {
		const types = ['list', 'blockquote', 'inline_code'];
		assert.deepEqual(picked('- see `a\n  b` and `c`', types), [
			['list', '- see `a'],
			['inline_code', '`a'],
			['inline_code', 'b`'],
			['inline_code', '`c`']
		]);
		assert.deepEqual(picked('> see `a\n> b\n> c` and `d`', types), [
			['blockquote', '> see `a'],
			['inline_code', '`a'],
			['blockquote', '> b'],
			['inline_code', 'b'],
			['blockquote', '> c` and `d`'],
			['inline_code', 'c`'],
			['inline_code', '`d`']
		]);
		// an item or a bare `>` ends the paragraph
		assert.deepEqual(picked('- a `b\n- c` d', ['inline_code']), []);
		assert.deepEqual(picked('> a `b\n>\n> c` d', ['inline_code']), []);
	});

	test('a stray backtick in a fence that is not lexed as one stays on its line', () => {
		for (const text of [
			'> ```\n> echo `a\n> echo b`\n> ```\n',
			'- > ```\n  > echo `a\n  > echo b`\n  > ```\n',
			'- ```sh\n  echo `a\n  echo b`\n  ```\n',
			'a\n\n    ```\n    echo `a\n    echo b`\n    ```\n'
		]) {
			assert.deepEqual(picked(text, ['inline_code']), [], text);
			assert.deepEqual(picked(`${text}\na \`b\nc\` d`, ['inline_code']), [
				['inline_code', '`b\nc`']
			]);
		}
		// its close isn't indented too far to be one
		assert.deepEqual(
			picked('- ```\n      ```\n  ```\n  ~~~\n  ~~~', ['code_fence']).map(([, text]) => text),
			['~~~', '~~~']
		);
		// one left open ends with its blockquote or item, and hides no fence after it
		for (const open of ['> ```\n> a\n\n', '- ```\n  a\n\nb\n\n', '    ```\n    a\nb\n\n']) {
			const text = `${open}  \`\`\`ts\n  let c;\n  \`\`\``;
			assert.deepEqual(picked(text, ['keyword']), [['keyword', 'let']], text);
		}
	});

	test('emphasis closes outside code spans', () => {
		assert.deepEqual(picked('*a `b*` c* `d`', ['italic', 'inline_code']), [
			['italic', '*a `b*` c*'],
			['inline_code', '`d`']
		]);
		assert.deepEqual(picked('*a `b*` c', ['italic', 'inline_code']), [['inline_code', '`b*`']]);
		assert.deepEqual(picked('**a `**` b**', ['bold']), [['bold', '**a `**` b**']]);
		assert.deepEqual(picked('_a `b_ c', ['italic']), [['italic', '_a `b_']]);
		// an escaped backtick opens none
		assert.deepEqual(picked('*a \\`b* `', ['italic']), [['italic', '*a \\`b*']]);
	});

	test('emphasis has something in it', () => {
		for (const text of ['a **** b', 'a ____ b', 'a ~~~~ b', 'a ** b', '~a~']) {
			assert.deepEqual(tokens_of(text), [], text);
		}
	});

	test('links', () => {
		assert.deepEqual(tokens_of('[text](url)'), [
			['link', '[text](url)'],
			['link_text_wrapper', '[text]'],
			['punctuation', '['],
			['link_text', 'text'],
			['punctuation', ']'],
			['url_wrapper', '(url)'],
			['punctuation', '('],
			['url', 'url'],
			['punctuation', ')']
		]);
		assert.deepEqual(picked('[a[b]](c) and [d] (e)', ['link']), []);
	});

	test('links on later lines survive failed probes on earlier ones', () => {
		// the `]`/`)` probes are cached for the whole document (`MdScanCache`) —
		// an opener that fails to match on one line must not lose a real link on
		// a later line
		assert.deepEqual(picked('[a](b\ntext\n[c](d) e', ['link']), [['link', '[c](d)']]);
		assert.deepEqual(picked('[a b\n[c](d)', ['link']), [['link', '[c](d)']]);
	});

	test('entities', () => {
		assert.deepEqual(picked('a &amp; b &#38; c', ['entity']), [
			['entity', '&amp;'],
			['entity', '&#38;']
		]);
	});
});

describe('lexer_md raw markup', () => {
	test('inline tags in paragraph text', () => {
		assert.deepEqual(picked('some <strong>bold</strong> html', ['tag']).length, 2 * 2);
	});

	test('multi-line comments span paragraph lines', () => {
		assert.deepEqual(picked('before <!-- a\nb --> after **x**', ['comment', 'bold']), [
			['comment', '<!-- a\nb -->'],
			['bold', '**x**']
		]);
	});

	test('script regions embed js', () => {
		assert.deepEqual(picked('<script>\nlet x = 1;\n</script>', ['script', 'lang_js', 'keyword']), [
			['script', '\nlet x = 1;\n'],
			['lang_js', '\nlet x = 1;\n'],
			['keyword', 'let']
		]);
	});

	test('a `<script>` or `<title>` after other text on its line takes no content', () => {
		for (const name of ['script', 'style', 'title', 'textarea']) {
			const text = `The <${name}> tag\n\n# a\n\n\`b\``;
			assert.deepEqual(
				picked(text, ['tag', 'heading', 'inline_code', 'script', 'style', 'lang_js']).slice(0, 1),
				[['tag', `<${name}>`]],
				text
			);
			assert.deepEqual(picked(text, ['heading', 'inline_code']), [
				['heading', '# a'],
				['inline_code', '`b`']
			]);
		}
		// indented, it still starts its line
		assert.deepEqual(picked('  <script>\nlet a;\n</script>', ['keyword']), [['keyword', 'let']]);
	});

	test('a `<` before a char that starts no tag name is text', () => {
		for (const start of ['<-', '<=', '<_a', '<é', '</-']) {
			const text = `a ${start} b\n\n# c`;
			assert.deepEqual(
				tokens_of(text),
				[
					['heading', '# c'],
					['punctuation', '#']
				],
				text
			);
		}
	});

	test('markup constructs inside block containers clamp to the line', () => {
		const text = '> quote <b unterminated\nplain';
		assert.deepEqual(validate_syntax_events(syntax_styler_global.lex(text, 'md')), []);
		assert.deepEqual(picked(text, ['tag']).slice(0, 1), [['tag', '<b unterminated']]);
	});

	test('attribute entities on later lines survive entity-less earlier tags', () => {
		// the markup probes are shared across the whole document scan
		// (`start_markup_probes`) — entity-less attribute values on earlier lines
		// must not lose an entity in a later one
		assert.deepEqual(picked('<b c="v">x</b>\n\n<i d="&amp;">y</i>', ['entity']), [
			['entity', '&amp;']
		]);
	});
});

describe('lexer_md sample', () => {
	const content = readFileSync('src/test/fixtures/samples/sample_complex.md', 'utf8');

	test('lexes the sample with valid invariants', () => {
		assert.deepEqual(validate_syntax_events(syntax_styler_global.lex(content, 'md')), []);
	});

	test('sample produces its characteristic token types', () => {
		const types = new Set(
			syntax_events_to_tokens(syntax_styler_global.lex(content, 'md')).map((t) => t.type)
		);
		for (const t of ['heading', 'fenced_code', 'code_fence', 'list', 'bold', 'italic']) {
			assert.ok(types.has(t), `expected a ${t} token in the sample`);
		}
	});

	test('every prefix lexes without throwing, with valid invariants', () => {
		for (let len = 0; len <= content.length; len += 13) {
			const prefix = content.slice(0, len);
			const lexed = syntax_styler_global.lex(prefix, 'md');
			assert.deepEqual(validate_syntax_events(lexed), [], `prefix of length ${len}`);
		}
	});

	test('lexing is deterministic', () => {
		const a = syntax_events_to_tokens(syntax_styler_global.lex(content, 'md'));
		const b = syntax_events_to_tokens(syntax_styler_global.lex(content, 'md'));
		assert.deepEqual(a, b);
	});
});
