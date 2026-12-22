import { DEV } from 'esm-env';

import type { LexedSyntax, TokenTypeInfo } from './lexer.ts';
import { highlight_priorities } from './highlight_priorities.ts';

export type HighlightMode = 'auto' | 'ranges' | 'html';

/** Whether the CSS Custom Highlight API is available, which it isn't during server rendering. */
export const supports_css_highlight_api = (): boolean =>
	!!(globalThis.CSS?.highlights && globalThis.Highlight);

/**
 * How a manager builds ranges for the Highlight API. `'static'` is preferred:
 * unlike a live `Range`, a `StaticRange` isn't updated as the DOM changes, and it
 * needn't be, since `highlight_from_lexed` replaces every range. `'live'` is the
 * fallback where `StaticRange` is unavailable or `Highlight.add` rejects one.
 */
type RangeKind = 'static' | 'live';

const detect_range_kind = (): RangeKind =>
	typeof globalThis.StaticRange === 'function' ? 'static' : 'live';

/**
 * Finds the first text node child of `element`, or `null` if there is none.
 *
 * The text node might not be `firstChild` because frameworks (e.g. Svelte) can
 * insert comment/anchor nodes around it.
 */
const find_text_node = (element: Element): Node | null => {
	for (const node of element.childNodes) {
		if (node.nodeType === Node.TEXT_NODE) return node;
	}
	return null;
};

const push_range = (
	ranges_by_name: Map<string, Array<AbstractRange>>,
	name: string,
	range: AbstractRange
): void => {
	const existing = ranges_by_name.get(name);
	if (existing) {
		existing.push(range);
	} else {
		ranges_by_name.set(name, [range]);
	}
};

/**
 * The prefixed highlight names of each token type, `token_<name>` and then one
 * per alias, shared by every manager. Keyed weakly so a custom registry's infos
 * don't leak.
 */
const highlight_names_cache: WeakMap<TokenTypeInfo, Array<string>> = new WeakMap();

const highlight_names_of = (info: TokenTypeInfo): Array<string> => {
	let names = highlight_names_cache.get(info);
	if (names === undefined) {
		names = [`token_${info.name}`];
		for (const alias of info.aliases) names.push(`token_${alias}`);
		highlight_names_cache.set(info, names);
	}
	return names;
};

/**
 * Highlights the text of one element with CSS Custom Highlight API ranges, which
 * `theme_highlight.css` styles. Managers share the global `CSS.highlights`
 * registry, and each removes only the ranges it added. Call `destroy` when the
 * element goes away, or its ranges stay in the registry.
 *
 * Experimental: use `Code` in production.
 *
 * @example
 * ```ts
 * const manager = new HighlightManager();
 * manager.highlight_from_lexed(element, syntax_styler_global.lex(text, 'ts'));
 * ```
 */
export class HighlightManager {
	/**
	 * This manager's ranges, keyed by prefixed highlight name (e.g. `token_keyword`).
	 * A single range object may be shared across several names (a token type plus
	 * its aliases), since one range can belong to multiple `Highlight` sets.
	 */
	element_ranges: Map<string, Array<AbstractRange>>;

	#range_kind: RangeKind;

	/** @throws Error if the API isn't available (see `supports_css_highlight_api`) */
	constructor() {
		if (!supports_css_highlight_api()) {
			throw Error('CSS Highlights API not supported');
		}
		this.element_ranges = new Map();
		this.#range_kind = detect_range_kind();
	}

	/**
	 * Highlights `element` from a lex of its text, replacing this manager's
	 * previous ranges.
	 *
	 * The ranges go on the first text node that is a direct child of `element`,
	 * and its text has to be the text that was lexed. A mismatch isn't reported,
	 * and offsets past the node's end are clamped.
	 *
	 * @throws Error in DEV, if there are tokens and no such text node. Outside DEV
	 *   that logs an error and highlights nothing.
	 */
	highlight_from_lexed(element: Element, lexed: LexedSyntax): void {
		this.clear_element_ranges();

		const text_node = find_text_node(element);
		if (!text_node) {
			if (lexed.events_len > 0) {
				if (DEV) {
					throw new Error('no text node to highlight');
				} else {
					// eslint-disable-next-line no-console
					console.error('[HighlightManager] tokens present but no text node to highlight');
				}
			}
			return;
		}

		try {
			this.#apply(text_node, lexed);
		} catch (err) {
			// some engines may reject `StaticRange` in `Highlight.add` -- fall back to
			// live `Range` once rather than letting the throw escape into the effect
			if (this.#range_kind === 'static') {
				this.#range_kind = 'live';
				this.clear_element_ranges(); // undo any partial application
				this.#apply(text_node, lexed);
			} else {
				throw err;
			}
		}
	}

	#apply(text_node: Node, lexed: LexedSyntax): void {
		const ranges_by_name: Map<string, Array<AbstractRange>> = new Map();
		this.#collect_ranges(lexed, text_node, ranges_by_name);

		// TODO: cross-instance coupling -- all managers share one global `Highlight`
		// per token type, so re-highlighting one element (e.g. a textarea on every
		// keystroke) mutates highlights that also hold ranges from every other code
		// block on the page, forcing the browser to re-evaluate the shared set.
		// Isolating per-instance needs unique highlight names + runtime-injected
		// `::highlight()` CSS (≈50 token types × N instances), trading the static
		// theme file for generated CSS. Only worth it with many concurrently-updating
		// instances; revisit if profiling shows it.
		for (const [name, ranges] of ranges_by_name) {
			this.element_ranges.set(name, ranges);

			let highlight = CSS.highlights.get(name);
			if (!highlight) {
				highlight = new Highlight();
				// higher wins: the place of the token's first rule in `theme_highlight.css`
				highlight.priority = highlight_priorities[name as keyof typeof highlight_priorities] ?? 0;
				CSS.highlights.set(name, highlight);
			}

			for (const range of ranges) {
				highlight.add(range);
			}
		}
	}

	/** Removes this manager's ranges, and each shared highlight that leaves empty. */
	clear_element_ranges(): void {
		for (const [name, ranges] of this.element_ranges) {
			const highlight = CSS.highlights.get(name);
			if (!highlight) continue; // something else cleared the registry

			for (const range of ranges) {
				highlight.delete(range);
			}

			if (highlight.size === 0) {
				CSS.highlights.delete(name);
			}
		}

		this.element_ranges.clear();
	}

	destroy(): void {
		this.clear_element_ranges();
	}

	#make_range(text_node: Node, start: number, end: number): AbstractRange {
		if (this.#range_kind === 'static') {
			return new StaticRange({
				startContainer: text_node,
				startOffset: start,
				endContainer: text_node,
				endOffset: end
			});
		}
		const range = new Range();
		range.setStart(text_node, start);
		range.setEnd(text_node, end);
		return range;
	}

	/** Walks the event stream, collecting one range per token, leaf or container. */
	#collect_ranges(
		lexed: LexedSyntax,
		text_node: Node,
		ranges_by_name: Map<string, Array<AbstractRange>>
	): void {
		const { events, events_len } = lexed;
		const { infos } = lexed.types;
		const text_length = text_node.textContent?.length ?? 0;
		// open containers awaiting their close, so a container's range spans
		// `[open_start, close_end)`
		const open_stack: Array<{ id: number; start: number }> = [];
		let i = 0;
		while (i < events_len) {
			const tag = events[i]!;
			if (tag > 0) {
				this.#push_token(
					infos[tag]!,
					events[i + 1]!,
					events[i + 2]!,
					text_node,
					ranges_by_name,
					text_length
				);
				i += 3;
			} else if (tag < 0) {
				open_stack.push({ id: -tag, start: events[i + 1]! });
				i += 2;
			} else {
				const open = open_stack.pop();
				if (open) {
					this.#push_token(
						infos[open.id]!,
						open.start,
						events[i + 1]!,
						text_node,
						ranges_by_name,
						text_length
					);
				}
				i += 2;
			}
		}
	}

	/**
	 * Pushes one range for `[start, end)`, clamped to `text_length`, under the
	 * token type's name and each of its aliases. A token starting past the text
	 * is dropped.
	 */
	#push_token(
		info: TokenTypeInfo,
		start: number,
		end: number,
		text_node: Node,
		ranges_by_name: Map<string, Array<AbstractRange>>,
		text_length: number
	): void {
		const safe_end = end > text_length ? text_length : end;
		if (safe_end <= start) return;
		const range = this.#make_range(text_node, start, safe_end);
		for (const name of highlight_names_of(info)) {
			push_range(ranges_by_name, name, range);
		}
	}
}
