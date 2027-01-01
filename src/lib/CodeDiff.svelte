<script lang="ts" module>
	import type { Attachment } from 'svelte/attachments';
	import { on } from 'svelte/events';

	/**
	 * Where the first diff row in view sat before a new source re-rendered
	 * the rows, so the same line can go back there. The row is known by its `b`
	 * line number, or its `a` number when it's a removed row, since line numbers
	 * mean the same in any source of the same diff.
	 */
	interface DiffScrollAnchor {
		side: 'a' | 'b';
		line: number;
		/** The row's top in viewport coordinates when captured. */
		top: number;
	}

	interface Box {
		top: number;
		bottom: number;
	}

	/**
	 * Returns the element scrolling `root` vertically: `root` itself or its
	 * nearest ancestor whose `overflow-y` scrolls and whose content overflows
	 * it, else the document's. The `overflow-y` alone doesn't tell, since
	 * `theme_diff.css` sets `overflow: auto` on every diff.
	 */
	const find_scroll_container = (root: Element): Element => {
		for (let node: Element | null = root; node; node = node.parentElement) {
			if (node === document.scrollingElement) break;
			const overflow = getComputedStyle(node).overflowY;
			if (
				(overflow === 'auto' || overflow === 'scroll' || overflow === 'overlay') &&
				node.scrollHeight > node.clientHeight
			) {
				return node;
			}
		}
		return document.scrollingElement ?? document.documentElement;
	};

	/** The part of the viewport `container` shows, in viewport coordinates. */
	const view_of = (container: Element): Box => {
		const viewport = { top: 0, bottom: window.innerHeight };
		if (container === document.scrollingElement || container === document.documentElement) {
			return viewport;
		}
		const rect = container.getBoundingClientRect();
		return {
			top: Math.max(rect.top, viewport.top),
			bottom: Math.min(rect.bottom, viewport.bottom)
		};
	};

	const is_row = (el: Element): boolean => el.hasAttribute('data-a') || el.hasAttribute('data-b');

	/**
	 * Returns the first row in view among `items` and their descendants, with
	 * its rect. To read few layouts, it finds the first item reaching into the
	 * view by binary search and walks from there. It descends into an item that
	 * holds rows, such as an open `<details>` or a split view's nested grid, and
	 * skips a closed `<details>`.
	 */
	const find_row_in_view = (
		items: HTMLCollection,
		view: Box
	): { row: Element; rect: DOMRect } | null => {
		let low = 0;
		let high = items.length;
		while (low < high) {
			const mid = (low + high) >>> 1;
			if (items[mid]!.getBoundingClientRect().bottom > view.top) high = mid;
			else low = mid + 1;
		}
		for (let i = low; i < items.length; i++) {
			const item = items[i]!;
			const rect = item.getBoundingClientRect();
			if (rect.top >= view.bottom) return null;
			if (rect.height === 0 && rect.width === 0) continue;
			if (is_row(item)) return { row: item, rect };
			if (item instanceof HTMLDetailsElement && !item.open) continue;
			const found = find_row_in_view(item.children, view);
			if (found) return found;
		}
		return null;
	};

	/** Captures the first diff row in view under `root`, `null` when none is. */
	const capture_diff_scroll_anchor = (root: Element): DiffScrollAnchor | null => {
		const container = find_scroll_container(root);
		const found = find_row_in_view(root.children, view_of(container));
		if (!found) return null;
		const b = found.row.getAttribute('data-b');
		return {
			side: b === null ? 'a' : 'b',
			line: Number(b ?? found.row.getAttribute('data-a')),
			top: found.rect.top
		};
	};

	/**
	 * Scrolls so the row of `anchor`'s line under `root` sits where it sat when
	 * captured, instantly, since it corrects a jump rather than moving the
	 * reader. The scroller is found again here, not kept from the capture: the
	 * new rows can make `root` overflow where the old ones didn't. Does nothing
	 * when no rendered row with a box has the line.
	 *
	 * @mutates root - scrolls it or an ancestor, or the document
	 */
	const restore_diff_scroll_anchor = (root: Element, anchor: DiffScrollAnchor): void => {
		for (const row of root.querySelectorAll(`[data-${anchor.side}="${anchor.line}"]`)) {
			const rect = row.getBoundingClientRect();
			if (rect.height === 0 && rect.width === 0) continue;
			const delta = rect.top - anchor.top;
			if (delta !== 0) find_scroll_container(root).scrollBy({ top: delta, behavior: 'instant' });
			return;
		}
	};

	/**
	 * Keeps a selection made with the mouse in the column of the split view it
	 * starts in, since it would otherwise take in both: the cells alternate sides
	 * in the document. Once the mouse takes a selection out of its first cell, the root's
	 * `data-select-side` names its side, and `theme_diff.css` makes the other side
	 * unselectable. A click sets nothing, since each change of the attribute
	 * restyles every row.
	 *
	 * The copied text depends on the attribute too, so it stays until a selection
	 * starts outside the cells, as select-all does, or on the other side. A press
	 * alone doesn't remove it: one on a button leaves the selection as it was.
	 */
	const select_one_side: Attachment<HTMLElement> = (root) => {
		/** The cell the last press started a selection in. */
		let start: HTMLElement | null = null;
		let off_leave: (() => void) | undefined;

		const cell_of = (target: EventTarget | null): HTMLElement | null => {
			const element = target instanceof Element ? target : (target as Node | null)?.parentElement;
			const cell = element?.closest<HTMLElement>('.diff_cell');
			return cell && root.contains(cell) ? cell : null;
		};
		const side_of = (cell: Element): 'a' | 'b' => (cell.classList.contains('diff_b') ? 'b' : 'a');
		const mark = (side: 'a' | 'b'): void => {
			root.dataset.selectSide = side;
		};
		const clear = (): void => {
			start = null;
			root.removeAttribute('data-select-side');
		};

		// captures, so content that stops the event can't leave its side unselectable
		const off_pointerdown = on(
			root,
			'pointerdown',
			(event) => {
				// the context menu acts on the selection as it is, and Ctrl opens it on macOS
				if (event.button !== 0 || event.ctrlKey) return;
				const cell = cell_of(event.target);
				if (!cell) return;
				off_leave?.();
				const side = side_of(cell);
				const same_side = start !== null && side_of(start) === side;
				if (event.pointerType !== 'mouse') {
					// a touch may only scroll, and a long press selects nothing on an
					// unselectable side
					if (!same_side) clear();
					return;
				}
				if (event.shiftKey) {
					// extends the selection, which may have started on the other side
					if (!same_side) {
						clear();
						return;
					}
					if (cell !== start) mark(side);
				} else {
					if (start && !same_side) {
						// the old selection's range can hold this cell's text, and then the browser
						// takes the press for a drag of the selected text
						root.ownerDocument.getSelection()?.removeAllRanges();
						clear();
					}
					start = cell;
				}
				// comes before the browser extends the selection to where the pointer went
				off_leave = on(
					cell,
					'pointerleave',
					(e) => {
						if (e.buttons & 1) mark(side);
					},
					{ once: true }
				);
			},
			{ capture: true }
		);
		const off_selectstart = on(root.ownerDocument, 'selectstart', (event) => {
			if (!event.defaultPrevented && !cell_of(event.target)) clear();
		});

		return () => {
			off_pointerdown();
			off_selectstart();
			off_leave?.();
			clear();
		};
	};
</script>

<!--
@component
Renders a syntax-highlighted diff of two versions of a text, unified or side by side (`split`).
Pass both `a` and `b`, or a prepared `source`, a patch's `hunks`, or `dangerous_raw_html` in
their place. Import `theme_diff.css` alongside `theme.css`, and `theme_variables.css` too when
the page doesn't use fuz_css. Remaining props go on the wrapper `<div>`.

The exported `scroll_to_line` scrolls to a line, through `bind:this`.
-->

<script lang="ts">
	import { tick, untrack, type Snippet } from 'svelte';
	import { DEV } from 'esm-env';
	import type { SvelteHTMLElements } from 'svelte/elements';
	import type { DiffHunk } from '@fuzdev/fuz_util/diff.ts';

	import { syntax_styler_global } from './syntax_styler_global.ts';
	import type { SyntaxStyler } from './syntax_styler.ts';
	import {
		create_diff_model,
		create_diff_patch_source,
		create_diff_side,
		render_diff_model_unified_html,
		render_diff_model_split_html,
		render_diff_segments,
		clamp_diff_expanded,
		diff_expand_range,
		diff_expand_line_range,
		apply_diff_highlight,
		type DiffExpandDirection,
		type DiffExpandedRange,
		type DiffLineRange,
		type DiffModel,
		type DiffPatchSource,
		type DiffRowSource,
		type DiffSegment,
		type RenderDiffOptions
	} from './diff_html.ts';

	let {
		a,
		b,
		source: given_source,
		hunks,
		a_line_count,
		b_line_count,
		patch_context,
		dangerous_raw_html,
		lang = 'svelte',
		split = false,
		context_lines = 3,
		elide = 'details',
		intraline = true,
		line_numbers = true,
		max_cost,
		highlight,
		expanded = $bindable(),
		expand_step,
		wrap = false,
		nomargin = false,
		syntax_styler = syntax_styler_global,
		children,
		...rest
	}: SvelteHTMLElements['div'] &
		(
			| {
					/** The original version of the source. */
					a: string;
					/** The updated version of the source. */
					b: string;
					source?: undefined;
					hunks?: undefined;
					dangerous_raw_html?: undefined;
			  }
			| {
					a?: undefined;
					b?: undefined;
					/**
					 * A prepared diff: a `DiffModel` from `create_diff_model`, to reuse
					 * lexed sides or supply the diff's lines, a `DiffPatchSource` from
					 * `create_diff_patch_source`, to handle malformed hunks yourself, or
					 * any other `DiffRowSource`. `lang` and `syntax_styler` don't apply to
					 * it. Replacing a patch source (one with `hunks`) with a full one
					 * upgrades the view in place, as `hunks` describes.
					 */
					source: DiffRowSource;
					hunks?: undefined;
					dangerous_raw_html?: undefined;
			  }
			| {
					a?: undefined;
					b?: undefined;
					source?: undefined;
					/**
					 * The hunks of one file's patch, for a diff without either text, as
					 * `diff_hunks_parse` of `@fuzdev/fuz_util/diff.ts` reads them from
					 * `git diff` output. Malformed hunks throw. Highlighting is
					 * approximate, and the lines the patch lacks show as a count that
					 * can't be expanded (see `DiffPatchSource`).
					 *
					 * Replacing the hunks with the `source`, or the `a` and `b`, of the
					 * same diff upgrades the view in place: `expanded` and `highlight`
					 * still apply, and the first row in view stays where it was. New hunks
					 * or an edited text don't restore the scroll position.
					 */
					hunks: ReadonlyArray<DiffHunk>;
					dangerous_raw_html?: undefined;
			  }
			| {
					a?: undefined;
					b?: undefined;
					source?: undefined;
					hunks?: undefined;
					/**
					 * Pre-rendered diff rows to show as is, in place of diffing and
					 * styling. They have to be in the form `split` selects. The
					 * `svelte_preprocess_fuz_code` preprocessor generates them. Nothing
					 * sanitizes them.
					 */
					dangerous_raw_html: string;
			  }
		) & {
			/**
			 * The id or alias of a language registered in `syntax_styler`, such as
			 * `'ts'`, also set as the `data-lang` attribute. `null` renders the lines as
			 * plain text, and so does an unregistered id, which logs an error in DEV.
			 * Ignored with `source`.
			 *
			 * @default 'svelte'
			 */
			lang?: string | null;
			/**
			 * Whether to render the two versions side by side instead of as one
			 * unified column. A selection made with the mouse stays in the column it
			 * starts in. One made by touch, extended from a click with the keyboard,
			 * or started outside the rows, as by select-all, takes in both, and its
			 * copied text has each unchanged line twice.
			 *
			 * @default false
			 */
			split?: boolean;
			/**
			 * Unchanged lines of context around changes.
			 *
			 * @default 3
			 */
			context_lines?: number;
			/**
			 * How the unchanged regions outside the hunks render — see
			 * `RenderDiffModelOptions.elide`. With `'expand'`, each region is a count
			 * row whose controls reveal its lines, `expand_step` at a time or all at
			 * once, by adding them to `expanded`.
			 *
			 * @default 'details'
			 */
			elide?: RenderDiffOptions['elide'];
			/**
			 * Whether paired remove/add lines get intra-line emphasis.
			 *
			 * @default true
			 */
			intraline?: boolean;
			/**
			 * Whether to render line-number gutters.
			 *
			 * @default true
			 */
			line_numbers?: boolean;
			/** With `a` and `b`, the cost cap of the line diff — see `DiffModelOptions.max_cost`. */
			max_cost?: number;
			/**
			 * With `hunks`, how many lines the original text has, when known, to
			 * count the unchanged lines after the last hunk — see
			 * `DiffPatchSourceOptions.a_line_count`. Ignored without `hunks`, so it
			 * can stay set when the full diff replaces them.
			 *
			 * When the hunks contradict this, `b_line_count`, or `patch_context`, as
			 * a value left over from other hunks may, all three are dropped, with an
			 * error logged in DEV.
			 */
			a_line_count?: number | null;
			/**
			 * With `hunks`, how many lines the updated text has, when known. It does
			 * what `a_line_count` does, and either one is enough.
			 */
			b_line_count?: number | null;
			/**
			 * With `hunks`, the context the patch was made with, such as `3` for
			 * `git diff -U3`. It tells when no lines follow the last hunk — see
			 * `DiffPatchSourceOptions.patch_context`.
			 */
			patch_context?: number | null;
			/**
			 * Lines whose rows get the `diff_highlight` class — see
			 * `RenderDiffRowsOptions.highlight`.
			 */
			highlight?: Array<DiffLineRange>;
			/**
			 * With `elide: 'expand'`, the unchanged lines shown as rows: `b` line
			 * ranges (see `DiffExpandedRange`). Bind it to persist and restore what's
			 * revealed. An expansion writes it normalized and clamped to the current
			 * diff's elided regions. A value set from outside renders clamped but
			 * stays as set, so its lines still show when a source holding more of the
			 * diff replaces this one.
			 */
			expanded?: Array<DiffExpandedRange>;
			/**
			 * With `elide: 'expand'`, how many lines an expand-up or expand-down
			 * control reveals — see `RenderDiffModelOptions.expand_step`.
			 *
			 * @default DIFF_EXPAND_STEP
			 */
			expand_step?: number;
			/**
			 * Whether to wrap long lines in the unified view. The split view wraps
			 * regardless.
			 *
			 * @default false
			 */
			wrap?: boolean;
			/**
			 * Whether to disable the default margin-bottom.
			 *
			 * @default false
			 */
			nomargin?: boolean;
			/**
			 * Custom `SyntaxStyler` instance.
			 *
			 * @default syntax_styler_global
			 */
			syntax_styler?: SyntaxStyler;
			/**
			 * Optional snippet to customize how the diff rows are rendered.
			 * Receives the generated HTML string as a parameter.
			 */
			children?: Snippet<[markup: string]>;
		} = $props();

	/**
	 * Whether `source` is a `DiffPatchSource`, lacking the rows between its
	 * hunks, whether built here from `hunks` or passed as `source`.
	 */
	const is_patch_source = (source: DiffRowSource): source is DiffPatchSource => 'hunks' in source;

	/**
	 * Returns the language a given source was lexed with: a `DiffModel`'s `b`
	 * side's, a `DiffPatchSource`'s own, else none.
	 */
	const to_source_lang = (source: DiffRowSource): string | null | undefined =>
		is_patch_source(source)
			? source.lang
			: 'b' in source
				? (source as Partial<DiffModel>).b?.lang
				: undefined;

	let el: HTMLDivElement | undefined = $state();

	// the sides read no view option, so a change of one doesn't lex them again
	const texts = $derived(dangerous_raw_html == null && !given_source && !hunks);
	const side_a = $derived(texts ? create_diff_side(a ?? '', { lang, syntax_styler }) : null);
	const side_b = $derived(texts ? create_diff_side(b ?? '', { lang, syntax_styler }) : null);
	const patch_source: DiffPatchSource | null = $derived.by(() => {
		if (dangerous_raw_html != null || given_source || !hunks) return null;
		const options = { lang, syntax_styler };
		try {
			return create_diff_patch_source(hunks, {
				...options,
				a_line_count,
				b_line_count,
				patch_context
			});
		} catch (error) {
			// malformed hunks throw again without the hints; a hint the hunks
			// contradict, as one left over from other hunks may, counts as unknown
			if (a_line_count == null && b_line_count == null && patch_context == null) throw error;
			const source = create_diff_patch_source(hunks, options);
			if (DEV) {
				// eslint-disable-next-line no-console
				console.error(
					'[CodeDiff] The hunks contradict a_line_count, b_line_count, or ' +
						`patch_context, so the lines after the last hunk count as unknown: ${String(error)}`
				);
			}
			return source;
		}
	});
	const source: DiffRowSource | null = $derived(
		given_source ??
			patch_source ??
			(side_a && side_b ? create_diff_model(side_a, side_b, { max_cost }) : null)
	);

	/** Adds `range` to `expanded`, normalized and clamped to the current diff. */
	const reveal = (range: DiffExpandedRange): void => {
		if (!source) return;
		expanded = clamp_diff_expanded(source, [...(expanded ?? []), range], context_lines);
	};

	/**
	 * Scrolls the row of `line` on `side` into view, once pending updates have
	 * rendered. It opens a collapsed `<details>` holding the row. With
	 * `elide: 'expand'`, it first reveals a hidden line and the lines around it
	 * (see `diff_expand_line_range`), adding them to `expanded`.
	 *
	 * Resolves to `false` when no row has the line, such as one out of range, one
	 * that `elide: 'omit'` left out, or one between `hunks`, which can't show until
	 * the full diff replaces the hunks.
	 *
	 * @param side - which version `line` numbers, `'a'` the original
	 * @param line - 1-based line number
	 * @param options - passed to `scrollIntoView`
	 */
	export const scroll_to_line = async (
		side: 'a' | 'b',
		line: number,
		options: ScrollIntoViewOptions = { block: 'center' }
	): Promise<boolean> => {
		// let pending updates land first, so a call right after changing props
		// (a new `highlight`, a new `source`) acts on the rows they produce
		await tick();
		const selector = `[data-${side}="${line}"]`;
		let row = el?.querySelector<HTMLElement>(selector);
		if (!row && elide === 'expand' && source) {
			const range = diff_expand_line_range(source, side, line, { context_lines, expand_step });
			if (range) {
				reveal(range);
				await tick();
				row = el?.querySelector<HTMLElement>(selector);
			}
		}
		if (!row) return false;
		const details = row.closest('details');
		if (details && !details.open) details.open = true;
		row.scrollIntoView(options);
		return true;
	};

	// DEV-only validation warnings
	if (DEV) {
		$effect(() => {
			if (dangerous_raw_html != null || given_source) return;

			if (lang && !syntax_styler.has_lang(lang)) {
				const langs = [...syntax_styler.langs.keys()].join(', ');
				// eslint-disable-next-line no-console
				console.error(
					`[CodeDiff] Language "${lang}" is not supported. ` +
						`Rows render as plain text. Supported: ${langs}`
				);
			}
		});
	}

	// the last expand render, whose segments the next one reuses when only
	// `expanded` (or `highlight`, which never re-renders) changed — plain
	// state, written by the derived that reads it
	let previous: { inputs: Array<unknown>; segments: Array<DiffSegment> } | null = null;
	// segments rendered while a highlight was set, whose HTML may carry
	// `diff_highlight` classes the current highlight doesn't
	const highlighted_segments: WeakSet<DiffSegment> = new WeakSet();

	// `highlight` is read untracked: the first render includes it, and later
	// changes only toggle classes (the effect below), so changing it keeps the
	// rows — opened elisions stay open, and nothing is re-rendered
	const segments: Array<DiffSegment> | null = $derived.by(() => {
		if (elide !== 'expand' || !source) return null;
		const inputs = [source, split, context_lines, intraline, line_numbers, expand_step];
		const reusable =
			previous !== null && previous.inputs.every((input, i) => input === inputs[i])
				? previous.segments
				: undefined;
		const highlight_now = untrack(() => highlight);
		const next = render_diff_segments(
			source,
			{
				split,
				context_lines,
				elide,
				intraline,
				line_numbers,
				expanded,
				expand_step,
				highlight: highlight_now
			},
			reusable
		);
		// conservative: a reused segment marked here only costs a pass
		if (highlight_now && highlight_now.length > 0) {
			for (const segment of next) highlighted_segments.add(segment);
		}
		previous = { inputs, segments: next };
		return next;
	});

	const html_content = $derived.by(() => {
		if (dangerous_raw_html != null) return dangerous_raw_html;
		if (segments) {
			let html = '';
			for (const segment of segments) html += segment.html;
			return html;
		}
		if (!source) return '';
		const render = split ? render_diff_model_split_html : render_diff_model_unified_html;
		return render(source, {
			context_lines,
			elide,
			intraline,
			line_numbers,
			highlight: untrack(() => highlight)
		});
	});

	// upgrading `hunks` to the full diff renders new rows: the first row in
	// view is captured before they replace the old ones and put back where it
	// was after, found again by its line number. A browser's own scroll
	// anchoring can't do it, since its anchor node is removed. Only that swap
	// anchors: line numbers of an edited text or another file would land
	// elsewhere than the line they named
	let rendered_patch = false;
	let anchor: DiffScrollAnchor | null = null;
	$effect.pre(() => {
		const next = source;
		const root = el;
		untrack(() => {
			const is_patch = next !== null && is_patch_source(next);
			if (root && rendered_patch && next !== null && !is_patch) {
				anchor = capture_diff_scroll_anchor(root);
			}
			rendered_patch = is_patch;
		});
	});
	$effect(() => {
		// after the rows render, whichever way the DOM renders them; tracks the
		// source too, so a new source rendering the same HTML still clears the
		// anchor rather than leaving it for some later render
		const rendered = children || !segments ? html_content : segments;
		const current = source;
		const captured = anchor;
		anchor = null;
		const root = el;
		if (!rendered || !current || !root || !captured) return;
		untrack(() => restore_diff_scroll_anchor(root, captured));
	});

	// whether a pass may have left `diff_highlight` on a row
	let dom_highlighted = false;

	$effect(() => {
		// re-applies after the rows re-render too, which also covers rows from
		// `dangerous_raw_html` or a `children` snippet that rendered them
		// (tracks whichever the DOM renders from)
		const rendered = children || !segments ? html_content : segments;
		if (!el || !rendered) return;
		const on = !!highlight && highlight.length > 0;
		// the pass is the safety net for classes no render put there now: ones
		// an earlier pass set, and ones in a reused segment's HTML from an
		// earlier highlight. An expansion with nothing highlighted, and neither
		// possible, skips the walk over every row
		if (!on && !dom_highlighted && segments?.every((s) => !highlighted_segments.has(s))) return;
		apply_diff_highlight(el, highlight);
		dom_highlighted = on;
	});

	/**
	 * Reveals what an expand control names. When the control had focus, focus
	 * moves to the same control of what's still hidden, which replaced it, or to
	 * its expand-all control when that's the only one left. When nothing of the
	 * region stays hidden, focus goes to a control of the next count row, else of
	 * the previous one, else to the root.
	 */
	const expand_from = async (
		button: HTMLElement,
		direction: DiffExpandDirection
	): Promise<void> => {
		const root = el;
		const row = button.closest<HTMLElement>('.diff_expand[data-b-start]');
		if (!root || !row || elide !== 'expand' || !source) return;
		const start = Number(row.dataset.bStart);
		const end = Number(row.dataset.bEnd);
		const range = diff_expand_range(start, end, direction, expand_step);
		const focused = button === document.activeElement;
		reveal(range);
		if (!focused) return;
		await tick();
		const hidden_start = direction === 'down' ? range.end + 1 : start;
		const hidden_end = direction === 'up' ? range.start - 1 : end;
		const hidden =
			hidden_start <= hidden_end
				? root.querySelector(`[data-b-start="${hidden_start}"][data-b-end="${hidden_end}"]`)
				: null;
		let next =
			hidden?.querySelector<HTMLElement>(`[data-expand="${direction}"]`) ??
			hidden?.querySelector<HTMLElement>('[data-expand="all"]');
		if (!next) {
			// queried after the render, since a `children` snippet re-renders the other
			// count rows too
			const rows = [...root.querySelectorAll<HTMLElement>('.diff_expand[data-b-start]')];
			const after = rows.find((r) => Number(r.dataset.bStart) > end);
			const before = rows.findLast((r) => Number(r.dataset.bStart) < start);
			next =
				after?.querySelector<HTMLElement>('[data-expand]') ??
				[...(before?.querySelectorAll<HTMLElement>('[data-expand]') ?? [])].at(-1);
		}
		if (next) {
			next.focus();
		} else {
			// focusable by script only, so it never joins the tab order
			if (!root.hasAttribute('tabindex')) root.tabIndex = -1;
			root.focus({ preventScroll: true });
		}
	};

	// one listener for every expand control, which are HTML, not components
	$effect(() => {
		const root = el;
		if (!root) return;
		const onclick = (event: MouseEvent): void => {
			const button = (event.target as Element | null)?.closest?.<HTMLElement>('[data-expand]');
			if (!button || !root.contains(button)) return;
			// a consumer's own `data-expand` elements aren't controls
			const direction = button.dataset.expand;
			if (direction === 'up' || direction === 'down' || direction === 'all') {
				void expand_from(button, direction);
			}
		};
		root.addEventListener('click', onclick);
		return () => root.removeEventListener('click', onclick);
	});
</script>

<!-- eslint-disable svelte/no-at-html-tags -->

<div
	{...rest}
	bind:this={el}
	class={['code_diff', rest.class]}
	class:split
	class:wrap
	class:nomargin
	data-lang={given_source ? to_source_lang(given_source) : lang}
	{@attach split && select_one_side}
>
	{#if children}
		{@render children(html_content)}
	{:else if segments}
		{#each segments as segment (segment.key)}{@html segment.html}{/each}
	{:else}
		{@html html_content}
	{/if}
</div>
