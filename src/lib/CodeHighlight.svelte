<!--
@component
Renders source code in a `<code>` element, styled with the
[CSS Custom Highlight API](https://developer.mozilla.org/en-US/docs/Web/API/CSS_Custom_Highlight_API),
which colors ranges of one text node. Where the API is missing, and in the server render,
it renders HTML like `Code`.

Import `theme.css`, which styles the HTML, and `theme_highlight.css`, which colors the
ranges, and without fuz_css also `theme_variables.css`. The API can't apply bold and italic.
Remaining props go on the `<code>`.

Experimental: use `Code` in production.
-->

<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { SvelteHTMLElements } from 'svelte/elements';

	import { syntax_styler_global } from './syntax_styler_global.ts';
	import type { SyntaxStyler } from './syntax_styler.ts';
	import { supports_css_highlight_api } from './highlight_manager.ts';
	import { RangeHighlighting } from './range_highlighting.svelte.ts';

	const {
		content,
		lang = 'svelte',
		inline = false,
		wrap = false,
		syntax_styler = syntax_styler_global,
		children,
		...rest
	}: SvelteHTMLElements['code'] & {
		content: string;
		/**
		 * The id or alias of a language registered in `syntax_styler`, such as
		 * `'ts'`, also set as the `data-lang` attribute. `null` renders `content` as
		 * plain text, and so does an unregistered id, which logs an error in DEV.
		 *
		 * @default 'svelte'
		 */
		lang?: string | null;
		/**
		 * Whether to render as inline code instead of a block.
		 *
		 * @default false
		 */
		inline?: boolean;
		/**
		 * Whether to wrap long lines in block code (`white-space: pre-wrap`
		 * instead of `pre`). Ignored for inline code.
		 *
		 * @default false
		 */
		wrap?: boolean;
		/**
		 * Custom `SyntaxStyler` instance, e.g. with different languages registered.
		 *
		 * @default syntax_styler_global
		 */
		syntax_styler?: SyntaxStyler;
		/**
		 * Optional snippet to customize how the code is rendered. What it receives
		 * depends on the form:
		 *
		 * - HTML: the generated HTML string
		 * - the Highlight API: `content` itself, to render as text directly in the
		 *   `<code>`. Text inside an element isn't highlighted.
		 */
		children?: Snippet<[markup: string]>;
	} = $props();

	let code_element: HTMLElement | undefined = $state.raw();

	const use_ranges = supports_css_highlight_api();

	const rh = new RangeHighlighting({
		element: () => code_element,
		text: () => content,
		lang: () => lang,
		syntax_styler: () => syntax_styler,
		dev_label: 'CodeHighlight'
	});

	const html_content = $derived(
		use_ranges
			? ''
			: syntax_styler.stylize(content ?? '', rh.highlighting_disabled ? 'plaintext' : lang!)
	);

	// TODO do syntax styling at compile-time in the normal case, and don't import these at runtime
	// TODO @html making me nervous
</script>

<!-- eslint-disable svelte/no-at-html-tags -->

<!-- the two forms share no branch, so hydration replaces the server's HTML with the text to highlight -->
<code {...rest} class={[rest.class, { inline, wrap }]} data-lang={lang} bind:this={code_element}>
	{#if use_ranges && children}
		{@render children(content)}
	{:else if use_ranges}
		{content}
	{:else if children}
		{@render children(html_content)}
	{:else}
		{@html html_content}
	{/if}
</code>

<style>
	/* inline code inherits fuz_css defaults: pre-wrap, inline-block, baseline alignment */

	code:not(.inline) {
		/* block code: traditional no-wrap, horizontal scroll */
		white-space: pre;
		padding: var(--space_xs3) var(--space_xs);
		display: block;
		overflow: auto;
		max-width: 100%;
	}

	code.wrap:not(.inline) {
		/* unset what we set above, otherwise rely on fuz_css base styles */
		white-space: pre-wrap;
	}
</style>
