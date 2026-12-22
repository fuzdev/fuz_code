import { onDestroy } from 'svelte';
import { DEV } from 'esm-env';

import { copy_lexed_syntax } from './lexer.ts';
import type { SyntaxStyler } from './syntax_styler.ts';
import { HighlightManager, supports_css_highlight_api } from './highlight_manager.ts';

/**
 * The inputs of `RangeHighlighting`. The ones that can change are getters, so
 * that it tracks the component's reactive state.
 */
export interface RangeHighlightingOptions {
	/** The element whose first text node receives the highlight ranges. */
	element: () => Element | undefined;
	/**
	 * The text to tokenize. Must match the element's text node exactly (e.g. a
	 * textarea backdrop includes its trailing newline here too).
	 */
	text: () => string;
	/**
	 * Language id. `null` disables highlighting, and so does an unregistered id,
	 * which logs an error in DEV.
	 */
	lang: () => string | null;
	syntax_styler: () => SyntaxStyler;
	/**
	 * Whether to highlight at all. Returning `false` clears the ranges.
	 *
	 * @default () => true
	 */
	enabled?: () => boolean;
	/** The component's name, for the error logged in DEV. */
	dev_label: string;
}

/**
 * Highlights an element's text node with a `HighlightManager` for the life of a
 * component, following its reactive inputs. Where the CSS Custom Highlight API
 * is missing, it applies no ranges.
 *
 * Must be constructed during component initialization, since it uses `$effect`
 * and `onDestroy`.
 */
export class RangeHighlighting {
	readonly #options: RangeHighlightingOptions;
	readonly #manager: HighlightManager | null;
	readonly #is_enabled: () => boolean;

	readonly #language_supported: boolean = $derived.by(() => {
		const lang = this.#options.lang();
		return lang !== null && this.#options.syntax_styler().has_lang(lang);
	});

	/**
	 * Whether `lang` is `null` or unregistered. It doesn't reflect `enabled` or
	 * whether the browser has the API.
	 */
	readonly highlighting_disabled: boolean = $derived.by(
		() => this.#options.lang() === null || !this.#language_supported
	);

	// lex once per (text, lang) change -- memoized so unrelated reactivity doesn't
	// trigger a full re-lex (`!` is safe because of `highlighting_disabled`); copied, since the
	// effect reads it after other instances may have lexed
	readonly #range_lexed = $derived.by(() => {
		if (!this.#manager || !this.#is_enabled() || this.highlighting_disabled) return null;
		const text = this.#options.text();
		if (!text) return null;
		return copy_lexed_syntax(this.#options.syntax_styler().lex(text, this.#options.lang()!));
	});

	constructor(options: RangeHighlightingOptions) {
		this.#options = options;
		this.#is_enabled = options.enabled ?? (() => true);
		const manager = (this.#manager = supports_css_highlight_api() ? new HighlightManager() : null);

		if (manager) {
			$effect(() => {
				const element = options.element();
				if (!element || !this.#range_lexed) {
					manager.clear_element_ranges();
					return;
				}
				manager.highlight_from_lexed(element, this.#range_lexed);
			});
		}

		if (DEV) {
			$effect(() => {
				// a lang was requested but we can't highlight it (unknown id)
				if (options.lang() && this.highlighting_disabled) {
					const langs = [...options.syntax_styler().langs.keys()].join(', ');
					// eslint-disable-next-line no-console
					console.error(
						`[${options.dev_label}] Language "${options.lang()}" is not supported. ` +
							`Highlighting disabled. Supported: ${langs}`
					);
				}
			});
		}

		onDestroy(() => manager?.destroy());
	}
}
