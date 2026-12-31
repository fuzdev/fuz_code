<script lang="ts">
	// colors the ranges, beside the layout's theme.css
	import '#lib/theme_highlight.css';

	import { onMount } from 'svelte';
	import { tome_get_by_slug } from '@fuzdev/fuz_ui/tome.ts';
	import TomeContent from '@fuzdev/fuz_ui/TomeContent.svelte';
	import DeclarationLink from '@fuzdev/fuz_ui/DeclarationLink.svelte';

	import { supports_css_highlight_api } from '#lib/highlight_manager.ts';
	import CodeTextarea from '#lib/CodeTextarea.svelte';
	import { sample_langs, type SampleLang } from '#lib/code_sample.ts';
	import { samples } from '#routes/samples/all.ts';
	import { lang_colors } from '#routes/lang_color.ts';

	const TOME_SLUG = 'textarea';
	const tome = tome_get_by_slug(TOME_SLUG);

	// a server render can't tell, so the warning waits for the browser
	let supported = $state(true);
	onMount(() => {
		supported = supports_css_highlight_api();
	});

	let lang: SampleLang = $state('ts');

	const sample_for = (l: string): string =>
		Object.values(samples).find((s) => s.lang === l)?.content ?? '';

	let value = $state(sample_for('ts'));

	const select_lang = (l: SampleLang): void => {
		lang = l;
		value = sample_for(l);
	};
</script>

<TomeContent {tome}>
	<section>
		<p>
			<DeclarationLink name="CodeTextarea" /> highlights an editable <code>&lt;textarea&gt;</code>
			live using the
			<a href="https://developer.mozilla.org/en-US/docs/Web/API/CSS_Custom_Highlight_API">
				CSS Custom Highlight API
			</a>. Type below to see it re-highlight. It's experimental, and requires
			<code>theme_highlight.css</code> and <a href="https://css.fuz.dev">fuz_css</a>.
		</p>
		{#if !supported}
			<p class="color_e_60">
				⚠️ This browser does not support the CSS Custom Highlight API — the textarea still works,
				but text is shown without highlighting.
			</p>
		{/if}

		<div class="row_wrap gap_xs mb_md">
			{#each sample_langs as l (l)}
				<button
					type="button"
					class="sized_sm {lang_colors[l]}"
					class:selected={l === lang}
					onclick={() => select_lang(l)}
				>
					{l}
				</button>
			{/each}
		</div>

		<CodeTextarea bind:value {lang} />
	</section>
</TomeContent>

<style>
	/* the editor defaults to fuz_css's 100px textarea height — give the demo room */
	section :global(.code_textarea textarea) {
		height: 600px;
	}
</style>
