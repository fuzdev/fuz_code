<!--
@component
A `<textarea>` with live syntax highlighting, by the
[CSS Custom Highlight API](https://developer.mozilla.org/en-US/docs/Web/API/CSS_Custom_Highlight_API).
Where the API is missing, the text is unstyled. Import `theme_highlight.css`.
Needs fuz_css.

The `<textarea>` has transparent text, over a backdrop `<pre>` that shows the same text
highlighted and follows its scrolling. Until the component mounts, as in the server render, the
`<textarea>` shows its own text and the backdrop is hidden. The backdrop's box copies fuz_css's
textarea styles, so padding or a font set on the `<textarea>` alone misaligns the two, and so do
the attributes `wrap` and `dir`.

It's a highlighted input and not an editor: line numbers, tab-to-indent, and auto-resize are
left to the caller. Remaining props go on the `<textarea>`.

Experimental.
-->

<script lang="ts">
	import type { SvelteHTMLElements } from 'svelte/elements';

	import { syntax_styler_global } from './syntax_styler_global.ts';
	import type { SyntaxStyler } from './syntax_styler.ts';
	import { RangeHighlighting } from './range_highlighting.svelte.ts';

	let {
		value = $bindable(''),
		lang = 'svelte',
		syntax_styler = syntax_styler_global,
		wrapper_attrs,
		...rest
	}: SvelteHTMLElements['textarea'] & {
		/** The editable source code. Bindable. */
		value?: string;
		/**
		 * The id or alias of a language registered in `syntax_styler`, such as
		 * `'ts'`, also set as the wrapper's `data-lang` attribute. `null` leaves the
		 * text unstyled, and so does an unregistered id, which logs an error in DEV.
		 *
		 * @default 'svelte'
		 */
		lang?: string | null;
		/**
		 * Custom `SyntaxStyler` instance, e.g. with different languages registered.
		 *
		 * @default syntax_styler_global
		 */
		syntax_styler?: SyntaxStyler;
		/**
		 * Attributes for the wrapper `<div>` around the textarea and its backdrop,
		 * such as layout classes. Its `class` adds to the component's own, and its
		 * `data-lang` is ignored in favor of `lang`.
		 */
		wrapper_attrs?: SvelteHTMLElements['div'];
	} = $props();

	let backdrop: HTMLElement | undefined = $state.raw();
	let textarea: HTMLTextAreaElement | undefined = $state.raw();

	// A trailing newline keeps the backdrop's last line aligned with the textarea:
	// a textarea shows an empty final line after a trailing "\n", which a <pre>
	// would otherwise collapse. Rendered as a single expression -> one text node,
	// and tokenized as-is so range positions match the text node exactly.
	const display_text = $derived(value + '\n');

	// eslint-disable-next-line no-new
	new RangeHighlighting({
		element: () => backdrop,
		text: () => display_text,
		lang: () => lang,
		syntax_styler: () => syntax_styler,
		dev_label: 'CodeTextarea'
	});

	// keep the (overflow-hidden) backdrop aligned with the textarea's scroll position
	const sync_scroll = () => {
		if (!backdrop || !textarea) return;
		backdrop.scrollTop = textarea.scrollTop;
		backdrop.scrollLeft = textarea.scrollLeft;
	};
	// the textarea may have been scrolled before the component mounted
	$effect(sync_scroll);
</script>

<div
	{...wrapper_attrs}
	class={['code_textarea', wrapper_attrs?.class, { mounted: backdrop }]}
	data-lang={lang}
>
	<pre class="code_textarea_backdrop" aria-hidden="true" bind:this={backdrop}>{display_text}</pre>
	<textarea
		bind:this={textarea}
		spellcheck="false"
		{...rest}
		bind:value
		onscroll={(e) => {
			sync_scroll();
			rest.onscroll?.(e); // preserve a consumer-supplied handler
		}}></textarea>
</div>

<style>
	.code_textarea {
		position: relative;
	}

	/* The wrapper stands in for a bare textarea in flow, so it takes fuz_css's flow
	   margin. The inner textarea never gets it — it always follows the backdrop, so
	   it's always the last child — and margin belongs on the wrapper anyway: the
	   backdrop fills the wrapper with `inset: 0`, so a child margin would misalign
	   the highlights. */
	.code_textarea:not(:last-child) {
		margin-bottom: var(--flow_margin, var(--space_lg));
	}

	/* The textarea keeps fuz_css's native textarea styling — padding, border (with
	   its hover/focus) and the page-inherited font size and tab size. Only the
	   overlay deltas are set: a transparent background, and once the script keeps the
	   backdrop's text current transparent text, so the backdrop shows through, a mono
	   font, a caret in the text color, and `line-height: inherit` to undo the
	   `line-height: normal` fuz_css forces on inputs, so it tracks the page and matches
	   the backdrop. */
	.code_textarea textarea {
		position: relative;
		z-index: 1;
		font-family: var(--font_family_mono);
		line-height: inherit;
		background-color: transparent;
		caret-color: var(--text_color);
	}

	.code_textarea.mounted textarea {
		color: transparent;
	}

	.code_textarea:not(.mounted) .code_textarea_backdrop {
		visibility: hidden;
	}

	/* fuz_css mixes the placeholder's color from `currentcolor`, transparent here */
	.code_textarea textarea::placeholder {
		color: color-mix(in oklab, var(--text_color) 50%, transparent);
	}

	/* The backdrop `pre` holds the highlighted text under the transparent textarea.
	   It's pulled out of flow so the textarea sizes the box; `inset: 0` fills and
	   clips it to that box (scroll-synced in JS). It mirrors the textarea's fuz_css
	   box — the same padding and border width — and its wrapping, which breaks a
	   word longer than the line, and it drops the flow margin that would otherwise
	   shrink this absolute box. Browsers reset the text properties on a textarea, where
	   a `pre` would inherit them from the page. */
	.code_textarea_backdrop {
		position: absolute;
		inset: 0;
		margin: 0;
		/* fuz_css's textarea padding, whose horizontal part a `sized_*` class sets */
		padding: var(--space_sm) var(--input_padding_x);
		border: var(--border_width) var(--border_style) transparent;
		white-space: pre-wrap;
		overflow-wrap: break-word;
		text-align: start;
		text-indent: 0;
		text-shadow: none;
		text-transform: none;
		letter-spacing: normal;
		word-spacing: normal;
		overflow: hidden;
		pointer-events: none;
		-webkit-user-select: none;
		user-select: none;
	}

	/* both layers reserve a scrollbar gutter so the textarea's scrollbar can't
	   shrink its wrap width relative to the non-scrolling backdrop and drift the
	   highlights */
	.code_textarea_backdrop,
	.code_textarea textarea {
		scrollbar-gutter: stable;
	}
</style>
