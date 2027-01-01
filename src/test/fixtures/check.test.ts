import { test, assert, describe } from 'vitest';
import { readFileSync } from 'node:fs';
import {
	discover_samples,
	process_sample,
	get_fixture_path,
	discover_diff_cases,
	process_diff_case,
	generate_diff_debug_text,
	get_diff_fixture_path
} from './helpers.ts';
import { sample_langs } from '#lib/code_sample.ts';

/**
 * Verifies runtime lexer output against the generated fixtures: HTML
 * rendering matches, and token ranges nest without invalid overlaps. A missing or
 * stale fixture is written by `gro task src/test/fixtures/update.task.ts`.
 */

describe('generated fixtures match runtime', async () => {
	// Discover all sample files using helper
	const samples = await discover_samples();

	// Generate test for each sample
	for (const sample of samples) {
		describe(`${sample.lang}_${sample.variant}`, () => {
			const html_fixture_path = get_fixture_path(sample.lang, sample.variant, 'html');

			test('syntax styler output matches fixture', () => {
				const fixture_html = readFileSync(html_fixture_path, 'utf-8');
				const runtime_output = process_sample(sample);

				assert.strictEqual(
					runtime_output.html,
					fixture_html,
					`HTML output mismatch for ${sample.lang}_${sample.variant}`
				);
			});

			test('token positions are valid', () => {
				const runtime_output = process_sample(sample);

				// Verify tokens are properly nested (overlapping is ok if fully contained)
				const tokensByStart = [...runtime_output.tokens].sort((a, b) =>
					a.start !== b.start ? a.start - b.start : b.end - a.end
				);

				for (let i = 0; i < tokensByStart.length; i++) {
					const token = tokensByStart[i];

					// Check bounds
					assert.ok(
						token.start >= 0 && token.end <= sample.content.length,
						`Token ${token.type} extends beyond content at position ${token.end} (content length: ${sample.content.length})`
					);

					// Check that any overlapping tokens are properly nested
					for (let j = i + 1; j < tokensByStart.length; j++) {
						const other = tokensByStart[j];
						if (other.start >= token.end) break; // No more overlaps possible

						// If tokens overlap, one must fully contain the other
						if (other.start < token.end) {
							const properlyNested =
								(token.start <= other.start && token.end >= other.end) || // token contains other
								(other.start <= token.start && other.end >= token.end); // other contains token

							assert.ok(
								properlyNested,
								`Invalid overlap: token ${token.type} [${token.start}-${token.end}] partially overlaps with ${other.type} [${other.start}-${other.end}]`
							);
						}
					}
				}
			});
		});
	}
});

describe('generated diff fixtures match runtime', async () => {
	const diff_cases = await discover_diff_cases();

	test('diff cases were discovered', () => {
		assert.isAbove(diff_cases.length, 0);
	});

	for (const diff_case of diff_cases) {
		describe(diff_case.name, () => {
			const html_path = get_diff_fixture_path(diff_case.name, 'html');
			const split_path = get_diff_fixture_path(diff_case.name, 'split.html');
			const txt_path = get_diff_fixture_path(diff_case.name, 'txt');

			test('diff renderer output matches fixtures', () => {
				const output = process_diff_case(diff_case);
				assert.strictEqual(
					output.unified_html,
					readFileSync(html_path, 'utf-8'),
					`Unified diff HTML mismatch for ${diff_case.name}`
				);
				assert.strictEqual(
					output.split_html,
					readFileSync(split_path, 'utf-8'),
					`Split diff HTML mismatch for ${diff_case.name}`
				);
				assert.strictEqual(
					generate_diff_debug_text(diff_case),
					readFileSync(txt_path, 'utf-8'),
					`Debug text mismatch for ${diff_case.name}`
				);
			});
		});
	}
});

describe('all expected languages are tested', () => {
	test('sample files exist for all supported languages', async () => {
		const found_languages: Set<string> = new Set();

		const samples = await discover_samples();
		for (const sample of samples) {
			found_languages.add(sample.lang);
		}

		for (const lang of sample_langs) {
			assert.ok(found_languages.has(lang), `Missing sample files for language: ${lang}`);
		}
	});
});
