import { describe, test, assert } from 'vitest';
import { queryObjects } from 'node:v8';

import { syntax_styler_global } from '#lib/syntax_styler_global.ts';
import { syntax_events_to_tokens } from '#lib/lexer.ts';

// `queryObjects` forces a full GC and counts what is left, so these don't wait for one or
// read a heap size. The frames of the ts and bash lexers are plain objects, at least one for each
// level of these inputs.
const count_objects = (): number => queryObjects(Object, { format: 'count' });

/** The length of the longest `Int32Array` alive. */
const longest_int32_array = (): number =>
	Math.max(
		...queryObjects(Int32Array, { format: 'summary' }).map((s) =>
			Number(/^Int32Array\((\d+)\)/.exec(s)?.[1] ?? 0)
		)
	);

const DEPTH = 20_000;

describe('pooled machines', () => {
	for (const [lang, opener] of [
		['ts', '`${'],
		['sh', '$(']
	] as const) {
		test(`${lang}: a deep input's frames aren't kept`, () => {
			syntax_styler_global.lex('a', lang);
			const before = count_objects();
			syntax_styler_global.lex(opener.repeat(DEPTH), lang);
			const kept = count_objects() - before;
			assert.isBelow(kept, DEPTH / 10);
		});

		test(`${lang}: an input deeper than what is kept lexes the same again`, () => {
			const tokens_of = (): Array<unknown> =>
				syntax_events_to_tokens(syntax_styler_global.lex(opener.repeat(1000), lang));
			const first = tokens_of();
			assert.deepEqual(tokens_of(), first);
		});
	}

	test('ts: the levels of many open brackets are not kept', () => {
		// past 2 ** 18, the longest event buffer that `lex_syntax` keeps
		syntax_styler_global.lex('['.repeat(300_000), 'ts');
		const longest = longest_int32_array();
		assert.isAbove(longest, 0); // the summary was parsed
		assert.isAtMost(longest, 2 ** 18);
	});
});
