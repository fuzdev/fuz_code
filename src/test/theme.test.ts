import { describe, test, assert } from 'vitest';
import { globSync, readFileSync } from 'node:fs';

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

	// WebKit supports only the prefixed property, and the published CSS isn't compiled
	test('each user-select declaration has its prefixed twin', () => {
		let count = 0;
		for (const path of globSync('src/lib/**/*.{css,svelte}')) {
			const css = readFileSync(path, 'utf8');
			const plain = css.match(/(?<![-\w])user-select:/g) ?? [];
			const paired = [...css.matchAll(/^\t*-webkit-user-select: (.+);\n\t*user-select: \1;$/gm)];
			assert.strictEqual(paired.length, plain.length, path);
			count += plain.length;
		}
		assert.isAbove(count, 0);
	});
});
