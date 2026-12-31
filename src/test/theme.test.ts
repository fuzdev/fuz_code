import { describe, test, assert } from 'vitest';
import { readFileSync } from 'node:fs';

/**
 * A theme's rules in order, each as the token names it styles and its declarations, with
 * `selector` capturing the name in one of its selectors.
 */
const rules_of = (path: string, selector: RegExp): Array<[Array<string>, string]> => {
	const css = readFileSync(path, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
	return [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)].map(([, selectors, body]) => [
		selectors!.split(',').map((s) => {
			const match = selector.exec(s.trim());
			assert.isNotNull(match, `unexpected selector in ${path}: ${s.trim()}`);
			return match[1]!;
		}),
		body!.replace(/\s+/g, ' ').trim()
	]);
};

describe('themes', () => {
	test('theme.css and theme_highlight.css style the same tokens the same way', () => {
		assert.deepEqual(
			rules_of('src/lib/theme_highlight.css', /^::highlight\((token_\w+)\)$/),
			rules_of('src/lib/theme.css', /^\.(token_\w+)$/)
		);
	});
});
