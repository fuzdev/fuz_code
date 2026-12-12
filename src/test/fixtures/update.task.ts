import type { Task } from '@fuzdev/gro';
import { fs } from '@fuzdev/gro/fs.ts';
import {
	discover_samples,
	process_sample,
	generate_debug_text,
	get_fixture_path,
	discover_diff_cases,
	process_diff_case,
	generate_diff_debug_text,
	get_diff_fixture_path
} from './helpers.ts';

export const task: Task = {
	summary: 'update all test fixtures from sample files',
	run: async ({ invoke_task }) => {
		await invoke_task('gen');

		// Discover all sample files
		const samples = await discover_samples();

		// Get unique languages to clean directories
		const languages = new Set(samples.map((s) => s.lang));

		// the project's handle writes on gro's binary, where the policy entry lists `gen`
		const { project } = fs;
		const generated_fixtures_dir = 'src/test/fixtures/generated';

		// Remove existing language directories
		for (const lang of languages) {
			const dir = `${generated_fixtures_dir}/${lang}`;
			if (await project.exists(dir)) {
				await project.remove(dir, { recursive: true });
				console.log(`Removed existing directory: ${dir}`); // eslint-disable-line no-console
			}
		}

		// Process each sample
		for (const sample of samples) {
			console.log(`Processing ${sample.lang}_${sample.variant}...`); // eslint-disable-line no-console

			// Process sample using helper
			const output = process_sample(sample);

			// Ensure directory exists
			await project.mkdir(`${generated_fixtures_dir}/${sample.lang}`, { recursive: true });

			// Write HTML file (no formatting needed, already formatted)
			const html_path = get_fixture_path(sample.lang, sample.variant, 'html');
			await project.write(html_path, output.html);
			console.log(`  → ${html_path}`); // eslint-disable-line no-console

			// Generate and write debug text file
			const debug_text = generate_debug_text(output);
			const txt_path = get_fixture_path(sample.lang, sample.variant, 'txt');
			await project.write(txt_path, debug_text);
			console.log(`  → ${txt_path}`); // eslint-disable-line no-console
		}

		// Process diff cases
		const diff_cases = await discover_diff_cases();
		const diff_dir = `${generated_fixtures_dir}/diff`;
		if (await project.exists(diff_dir)) {
			await project.remove(diff_dir, { recursive: true });
			console.log(`Removed existing directory: ${diff_dir}`); // eslint-disable-line no-console
		}
		await project.mkdir(diff_dir, { recursive: true });

		for (const diff_case of diff_cases) {
			console.log(`Processing diff ${diff_case.name}...`); // eslint-disable-line no-console
			const output = process_diff_case(diff_case);

			const html_path = get_diff_fixture_path(diff_case.name, 'html');
			await project.write(html_path, output.unified_html);
			console.log(`  → ${html_path}`); // eslint-disable-line no-console

			const split_path = get_diff_fixture_path(diff_case.name, 'split.html');
			await project.write(split_path, output.split_html);
			console.log(`  → ${split_path}`); // eslint-disable-line no-console

			const txt_path = get_diff_fixture_path(diff_case.name, 'txt');
			await project.write(txt_path, generate_diff_debug_text(diff_case));
			console.log(`  → ${txt_path}`); // eslint-disable-line no-console
		}

		// eslint-disable-next-line no-console
		console.log(`\n✓ Updated ${samples.length} samples and ${diff_cases.length} diff cases`);
	}
};
