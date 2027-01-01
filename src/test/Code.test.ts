import { describe, test, assert } from 'vitest';
import { createRawSnippet } from 'svelte';
import { render } from 'svelte/server';

import Code from '#lib/Code.svelte';
import CodeHighlight from '#lib/CodeHighlight.svelte';
import { syntax_styler_global } from '#lib/syntax_styler_global.ts';
import { restore_globals, setup_mock_highlight_api } from './highlight_test_helpers.ts';

// server rendering has no Highlight API, so `CodeHighlight` renders HTML as `Code` does
describe.each([
	['Code', Code],
	['CodeHighlight', CodeHighlight]
])('%s server render', (_, component) => {
	const content = 'const a = b < c;';
	const body_of = (props: Record<string, unknown>): string =>
		render(component as any, { props }).body.replace(/<!--[^]*?-->/g, '');

	test('styles the content', () => {
		const body = body_of({ content, lang: 'ts' });
		assert.include(body, `>${syntax_styler_global.stylize(content, 'ts')}</code>`);
		assert.include(body, 'data-lang="ts"');
	});

	test('a null or unregistered lang renders escaped plain text', () => {
		for (const lang of [null, 'nope']) {
			assert.include(body_of({ content, lang }), '>const a = b &lt; c;</code>');
		}
	});

	test('missing content renders nothing', () => {
		for (const lang of ['ts', null]) {
			assert.include(body_of({ content: undefined, lang }), '></code>');
		}
	});

	test('a children snippet gets the HTML, whatever the lang', () => {
		const children = createRawSnippet((markup: () => string) => ({
			render: () => `<b>${markup()}</b>`
		}));
		for (const lang of ['ts', null, 'nope']) {
			const html = syntax_styler_global.stylize(content, lang === 'ts' ? 'ts' : 'plaintext');
			assert.include(body_of({ content, lang, children }), `<b>${html}</b>`);
		}
	});
});

// hydration keeps the DOM of a `{@html}` whose block is at the same branch as on the server, and
// the ranges need the text node
test("CodeHighlight's ranges and HTML render from different branches", () => {
	const branch_of = (children?: unknown): string => {
		const { body } = render(CodeHighlight as any, {
			props: { content: 'a', lang: 'ts', children }
		});
		return /<code[^>]*>(<!--\[[^>]*-->)/.exec(body)![1]!;
	};
	const children = createRawSnippet(() => ({ render: () => '<b></b>' }));
	const html = [branch_of(), branch_of(children)];
	const saved = setup_mock_highlight_api();
	try {
		assert.notStrictEqual(branch_of(), html[0]);
		assert.notStrictEqual(branch_of(children), html[1]);
	} finally {
		restore_globals(saved);
	}
});
