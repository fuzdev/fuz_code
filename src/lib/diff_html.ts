/**
 * Renders syntax-highlighted line diffs as HTML, unified or side by side. The
 * HTML is the rows alone, and the caller supplies the wrapper that
 * `theme_diff.css` styles, a `<div class="code_diff">`, with the class `split`
 * added for side by side. `CodeDiff.svelte` is the component form.
 *
 * `render_diff_unified_html` and `render_diff_split_html` start from two texts.
 * They run three stages, whose results can each be kept and reused:
 *
 * - a `DiffSide` is one text, lexed once for any number of diffs
 * - a `DiffModel` is two sides with their `DiffLine`s, and pairs the changed
 *   lines
 * - the renderers draw a model, either whole with its unchanged regions elided,
 *   or a range of its rows
 *
 * When only a patch's hunks are known, a `DiffPatchSource` takes the model's
 * place, with approximate highlighting. The renderers take either one, as a
 * `DiffRowSource`.
 *
 * Rows carry their line numbers as `data-a` and `data-b`. Rows in a hunk also
 * carry its index as `data-hunk`. So one event listener on the wrapper can tell
 * which line an element is in.
 *
 * To keep the DOM of a big diff small, `elide: 'expand'` leaves unchanged lines
 * out until `expanded` names them, and `render_diff_segments` renders in keyed
 * pieces, so that revealing lines replaces only the pieces that change.
 *
 * @module
 */

import {
	diff_lines,
	diff_hunks,
	diff_segments,
	type DiffHunk,
	type DiffLine,
	type DiffSegments
} from '@fuzdev/fuz_util/diff.ts';

import {
	copy_lexed_syntax,
	create_syntax_line_index,
	render_syntax_html_line_range,
	type LexedSyntax,
	type SyntaxHtmlMark,
	type SyntaxLineIndex
} from './lexer.ts';
import { syntax_styler_global } from './syntax_styler_global.ts';
import type { SyntaxStyler } from './syntax_styler.ts';

export interface DiffSideOptions {
	/**
	 * Language id for syntax highlighting. `null` or an unregistered id renders
	 * plain escaped text.
	 *
	 * @default null
	 */
	lang?: string | null;
	/** @default syntax_styler_global */
	syntax_styler?: SyntaxStyler;
}

/**
 * One text of a diff, lexed once as a whole document, so a line inside a
 * multi-line construct is highlighted as part of it. A side doesn't depend on
 * the other text, so one side serves any number of `DiffModel`s: cache it by
 * content. Each line's HTML is rendered on first use and kept. Lines are
 * numbered from 1, as in `DiffLine`.
 */
export interface DiffSide {
	readonly text: string;
	/** The language id as given, even an unregistered one, or `null` for plain text. */
	readonly lang: string | null;
	/** The lex of the whole text, a copy that later lexes don't overwrite. */
	readonly lexed: LexedSyntax;
	/**
	 * How many lines the text has, counting the empty one after a trailing
	 * newline.
	 */
	readonly line_count: number;
	/**
	 * How many lines a diff numbers, as `diff_lines` splits the text: a trailing
	 * newline adds no line, and `''` has none.
	 */
	readonly diff_line_count: number;
	/**
	 * The offset in `text` where `line` starts.
	 *
	 * @throws RangeError if `line` isn't an integer from 1 to `line_count`
	 */
	line_start(line: number): number;
	/**
	 * The highlighted HTML of `line`, without emphasis.
	 *
	 * @throws RangeError if `line` isn't an integer from 1 to `line_count`
	 */
	fragment(line: number): string;
	/**
	 * Renders ahead what `fragment` returns for lines `first` through `last`,
	 * with one pass per run of contiguous lines not yet rendered. The range is
	 * clamped to the side's lines.
	 */
	prepare_fragments(first: number, last: number): void;
	/**
	 * Renders lines `first` through `last` with `marks`, ranges of offsets into the
	 * whole `text`, wrapped in `<mark>` (see `RenderSyntaxHtmlLinesOptions.marks`).
	 * The range of lines is clamped to the side's. The result isn't cached, since
	 * the marks depend on what the side is diffed against.
	 */
	render_fragments(first: number, last: number, marks?: Array<SyntaxHtmlMark>): Array<string>;
}

class DiffSideState implements DiffSide {
	readonly text: string;
	readonly lang: string | null;
	readonly lexed: LexedSyntax;
	readonly line_count: number;
	readonly diff_line_count: number;

	readonly #index: SyntaxLineIndex;
	readonly #fragments: Array<string | undefined>;
	/**
	 * How many lines of snippet prefix come before the side's own and stay
	 * hidden: line 1 is the line after them.
	 */
	readonly #hidden: number;

	/**
	 * @param prefix - `''`, or lines ending in a newline, lexed before `text` as
	 *   its context (see `SyntaxLang.snippet_prefix`). Line numbers skip these
	 *   lines, but `this.text` and the offsets of `line_start` include them.
	 */
	constructor(text: string, options: DiffSideOptions, prefix = '') {
		const { lang = null, syntax_styler = syntax_styler_global } = options;
		const effective_lang = lang !== null && syntax_styler.has_lang(lang) ? lang : 'plaintext';
		this.text = prefix + text;
		this.lang = lang;
		// the next lex can overwrite this one's events, so the side keeps a copy
		this.lexed = copy_lexed_syntax(syntax_styler.lex(this.text, effective_lang));
		this.#index = create_syntax_line_index(this.lexed);
		let hidden = 0;
		for (let i = prefix.indexOf('\n'); i !== -1; i = prefix.indexOf('\n', i + 1)) hidden++;
		this.#hidden = hidden;
		this.line_count = this.#index.line_starts.length - hidden;
		this.diff_line_count =
			text === '' ? 0 : text.endsWith('\n') ? this.line_count - 1 : this.line_count;
		this.#fragments = Array.from({ length: this.line_count });
	}

	#check_line(line: number): void {
		if (!(Number.isInteger(line) && line >= 1 && line <= this.line_count)) {
			throw RangeError(`Line ${line} is not in the side's ${this.line_count} lines`);
		}
	}

	line_start(line: number): number {
		this.#check_line(line);
		return this.#index.line_starts[this.#hidden + line - 1]!;
	}

	fragment(line: number): string {
		this.#check_line(line);
		const cached = this.#fragments[line - 1];
		if (cached !== undefined) return cached;
		this.prepare_fragments(line, line);
		return this.#fragments[line - 1]!;
	}

	prepare_fragments(first: number, last: number): void {
		const fragments = this.#fragments;
		const end = Math.min(last, this.line_count);
		let i = Math.max(first, 1) - 1;
		while (i < end) {
			if (fragments[i] !== undefined) {
				i++;
				continue;
			}
			let j = i + 1;
			while (j < end && fragments[j] === undefined) j++;
			const hidden = this.#hidden;
			const rendered = render_syntax_html_line_range(
				this.lexed,
				this.#index,
				hidden + i,
				hidden + j
			);
			for (let k = 0; k < rendered.length; k++) fragments[i + k] = rendered[k];
			i = j;
		}
	}

	render_fragments(first: number, last: number, marks?: Array<SyntaxHtmlMark>): Array<string> {
		const hidden = this.#hidden;
		return render_syntax_html_line_range(
			this.lexed,
			this.#index,
			hidden + Math.max(first, 1) - 1,
			hidden + Math.min(last, this.line_count),
			{ marks }
		);
	}
}

/** Lexes `text` into a `DiffSide`. */
export const create_diff_side = (text: string, options: DiffSideOptions = {}): DiffSide =>
	new DiffSideState(text, options);

/** A half-open `[start, end)` range of indices into `DiffRowSource.lines`. */
export interface DiffRowRange {
	start: number;
	end: number;
}

/**
 * What the row renderers read: a diff's lines, how they pair, and each line's
 * highlighted HTML. A `DiffModel` has every line of both texts. A source can
 * also hold only some of a diff's lines, as a `DiffPatchSource` does.
 */
export interface DiffRowSource {
	/** The rows, in order. Don't mutate. */
	readonly lines: ReadonlyArray<DiffLine>;
	/**
	 * How many chars the gutter pads a line number to. It has to fit every line
	 * number of `lines`, so that any range of rows lines up with the others.
	 */
	readonly width: number;
	/**
	 * The hunks for `context_lines` of context (default 3) as ranges of `lines`,
	 * in order, empty when nothing changed. The rows between them, before the
	 * first, and after the last are the elided regions. The count is floored, and
	 * a negative or `NaN` count is `0`.
	 */
	hunk_ranges(context_lines?: number): ReadonlyArray<Readonly<DiffRowRange>>;
	/**
	 * How many unchanged lines the elided region at rows `[start, end)` stands
	 * for, including lines the source holds no rows for. `null` when that's
	 * unknown, as it can be after a patch's last hunk.
	 */
	elided_count(start: number, end: number): number | null;
	/**
	 * The last `b` line number at or before row `index`, or `0` when there's none
	 * or `index` is `-1`. For a removed row that's the `b` line it follows, which
	 * a patch may hold no row for.
	 */
	b_through(index: number): number;
	/**
	 * The index of the line that the line at `index` pairs with, or `-1` for an
	 * unpaired or unchanged line.
	 *
	 * @throws RangeError if `index` isn't a row
	 */
	partner(index: number): number;
	/**
	 * The highlighted HTML of the line at `index` on `side`. With `intraline`, a
	 * paired line has its emphasis. That's off by default here, unlike the
	 * renderers' `intraline` option.
	 *
	 * @throws RangeError if `index` isn't a row, or the line has no number on `side`
	 */
	fragment(index: number, side: 'a' | 'b', intraline?: boolean): string;
	/**
	 * Renders ahead the fragments that drawing rows `[start, end)` reads, in
	 * fewer passes than one per line. An implementation can do nothing here, since
	 * `fragment` renders whatever isn't prepared.
	 */
	prepare(start: number, end: number, options?: DiffPrepareOptions): void;
}

/** How the rows given to `DiffRowSource.prepare` will be drawn. */
export interface DiffPrepareOptions {
	/**
	 * Whether every row is drawn on both its sides, as in the split view. The
	 * unified view draws a removed line from `a` and any other line from `b`.
	 *
	 * @default false
	 */
	split?: boolean;
	/**
	 * Whether paired lines are drawn with their emphasis.
	 *
	 * @default false
	 */
	intraline?: boolean;
}

export interface DiffModelOptions {
	/**
	 * The diff's lines, such as git's own diff converted to `DiffLine`s, in place
	 * of the ones `diff_lines` computes. They must number every line of both
	 * sides: each side's numbers count up from 1 to its `diff_line_count` with no
	 * gaps, and are `null` on a side the line's `type` lacks. Their text isn't
	 * compared with the sides' texts. The model keeps the array, so don't mutate
	 * it after.
	 */
	lines?: Array<DiffLine>;
	/**
	 * How many edits `diff_lines` searches for before it gives up and shows
	 * everything between the first and last change as replaced. Left out,
	 * `diff_lines` uses its own default. Unused when `lines` is supplied. See `DiffOptions.max_cost` in
	 * `@fuzdev/fuz_util/diff.ts`.
	 */
	max_cost?: number;
}

/**
 * A diff of two whole `DiffSide`s. The hunks, the pairing of changed lines, and
 * their emphasis are computed on first use, and the pairing one change at a
 * time, so rendering a few rows pairs only the changes they're in.
 *
 * Within a change (a run of removed lines and the added lines after it), lines
 * pair by similarity, which ignores their indentation: of the ways to pair them
 * without crossing, the one with the highest total. Lines too different don't
 * pair, nor do lines over 1000 chars. In a change of more than a few hundred lines
 * a side, a line pairs only with the lines near its own position in the change.
 */
export interface DiffModel extends DiffRowSource {
	readonly a: DiffSide;
	readonly b: DiffSide;
	readonly lines: Array<DiffLine>;
}

/**
 * The least similar two lines can be and still pair, as the share of their
 * bigrams (pairs of neighboring chars) that they have in common. Lower pairs lines
 * that share only a common word or punctuation, and higher loses lines edited in
 * several places. Lines that share their ends can go down to
 * `PAIR_ENDS_MIN_SIMILARITY`.
 */
const PAIR_MIN_SIMILARITY = 0.4;

/**
 * The least similarity of two lines that `shares_ends` accepts, such as a line and
 * the same line with a comment after it, or `a: Foo,` and `a: Bar,`.
 */
const PAIR_ENDS_MIN_SIMILARITY = 0.2;

/**
 * Lines of at most this many chars, trimmed, have too few bigrams to compare: `5,`
 * and `7,` share none. Two such lines compare by their chars instead, which
 * agree by chance more often, so the least similarity is higher.
 */
const PAIR_SHORT_LENGTH = 8;
const PAIR_SHORT_MIN_SIMILARITY = 0.5;

/** A line longer than this never pairs. */
const PAIR_MAX_LENGTH = 1000;

/**
 * The most chars that can differ between two paired lines for the emphasis to show
 * which. Past it, everything between the first and last difference is emphasized.
 * The time to find them grows with its square, so this bounds a diff of long lines
 * that are all rewritten.
 */
const PAIR_MAX_EDITS = 512;

/**
 * About the most steps that choosing one change's pairs can take. Comparing two
 * lines is `PAIR_CELL_COST` steps, what two short ones take, and one for each bigram
 * that they can have in common. A change that needs more compares each removed line
 * with only the added lines near its own relative position, as many as the steps
 * allow. This bounds one change, so a diff's worst case is many changes near it.
 */
const PAIR_MAX_COST = 10_000_000;
const PAIR_CELL_COST = 24;

/** The score of two equal lines. Scores are whole, so that equal totals compare as equal. */
const PAIR_SCORE_MAX = 1_000_000;
/** The score of two blank lines. Hundreds of them weigh less than any other pair. */
const PAIR_SCORE_BLANK = 200;

// the step from each cell of the alignment in `pair_change`
const PAIR_SKIP_REMOVED = 0;
const PAIR_SKIP_ADDED = 1;
const PAIR_BOTH = 2;

/** A changed line as the pairing compares it. */
interface PairLine {
	/** The line without the whitespace around it, or `null` for a line too long to pair. */
	text: string | null;
	/** How many chars of whitespace the line starts with. */
	indent: number;
}

const to_pair_line = ({ text }: DiffLine): PairLine =>
	text.length > PAIR_MAX_LENGTH
		? { text: null, indent: 0 }
		: { text: text.trim(), indent: text.length - text.trimStart().length };

/** The mean number of bigrams in `lines`. */
const mean_bigrams = (lines: Array<PairLine>): number => {
	let total = 0;
	for (const { text } of lines) if (text) total += text.length - 1;
	return total / lines.length;
};

/**
 * For each char of the short removed line being compared, a bit for each of its
 * positions in the line. All zero between lines.
 */
const char_positions = new Uint8Array(0x10000);

/**
 * The length of the longest common subsequence of `b` and the line of `length` chars
 * in `char_positions`, each at most `PAIR_SHORT_LENGTH` long. It is found a whole row of
 * the usual table at a time, as the bits of a number, since a change can compare
 * millions of short lines.
 */
const common_chars = (length: number, b: string): number => {
	let row = 0xff;
	for (let j = 0; j < b.length; j++) {
		const matches = row & char_positions[b.charCodeAt(j)]!;
		row = (row + matches) | (row - matches);
	}
	// each zero bit is a char in common
	let common = 0;
	for (let rest = ~row & ((1 << length) - 1); rest !== 0; rest &= rest - 1) common++;
	return common;
};

/**
 * Whether the start and the end that `a` and `b` have in common cover half of the
 * shorter one, with the start at least as long as the end: unrelated lines often end
 * alike, as wrapped prose and calls like `.unwrap();` do.
 */
const shares_ends = (a: string, b: string): boolean => {
	const length = Math.min(a.length, b.length);
	let start = 0;
	while (start < length && a.charCodeAt(start) === b.charCodeAt(start)) start++;
	let end = 0;
	while (
		end < length - start &&
		a.charCodeAt(a.length - 1 - end) === b.charCodeAt(b.length - 1 - end)
	) {
		end++;
	}
	return start >= end && 2 * (start + end) >= length;
};

/**
 * Scores a removed and an added line that have `shared` bigrams in common, as their
 * similarity up to `PAIR_SCORE_MAX`, or `0` when they can't pair. Indentation
 * changes the score only enough to choose between lines that are otherwise as
 * similar, such as two closing braces. A short `removed` must be in `char_positions`.
 */
const pair_score = (removed: PairLine, added: PairLine, shared: number): number => {
	const a = removed.text;
	const b = added.text;
	if (a === null || b === null) return 0;
	let score: number;
	if (a === '' || b === '') {
		if (a !== b) return 0;
		score = PAIR_SCORE_BLANK;
	} else {
		let similarity: number;
		if (a.length <= PAIR_SHORT_LENGTH && b.length <= PAIR_SHORT_LENGTH) {
			similarity = (2 * common_chars(a.length, b)) / (a.length + b.length);
			if (similarity < PAIR_SHORT_MIN_SIMILARITY) return 0;
		} else {
			similarity = (2 * shared) / (a.length + b.length - 2);
			if (
				similarity < PAIR_MIN_SIMILARITY &&
				(similarity < PAIR_ENDS_MIN_SIMILARITY || !shares_ends(a, b))
			) {
				return 0;
			}
		}
		score = Math.round(similarity * PAIR_SCORE_MAX);
	}
	return score - Math.min(Math.abs(removed.indent - added.indent), 100);
};

/**
 * Pairs the removed lines `[removes_start, adds_start)` of one change with
 * its added lines `[adds_start, end)` as `DiffModel` describes, calling
 * `on_pair` with each pair's indices and display segments.
 *
 * The pairing is a sequence alignment by dynamic programming, from the last lines
 * to the first. An index from each bigram to the added lines that hold it gives a
 * removed line its bigrams in common with all of them at once.
 */
const pair_change = (
	lines: Array<DiffLine>,
	removes_start: number,
	adds_start: number,
	end: number,
	on_pair: (removed: number, added: number, segments: DiffSegments) => void
): void => {
	const n = adds_start - removes_start;
	const m = end - adds_start;
	if (n === 0 || m === 0) return;

	const removed = lines.slice(removes_start, adds_start).map(to_pair_line);
	const added = lines.slice(adds_start, end).map(to_pair_line);

	// each bigram's added lines in order, flat: a line, then the bigram's count in it
	const holders: Array<Array<number>> = [];
	const bigram_ids: Map<number, number> = new Map();
	for (let c = 0; c < m; c++) {
		const { text } = added[c]!;
		if (text === null) continue;
		for (let i = 1; i < text.length; i++) {
			const bigram = (text.charCodeAt(i - 1) << 16) | text.charCodeAt(i);
			let id = bigram_ids.get(bigram);
			if (id === undefined) {
				id = holders.length;
				bigram_ids.set(bigram, id);
				holders.push([]);
			}
			const held = holders[id]!;
			if (held.length > 0 && held[held.length - 2] === c) held[held.length - 1]!++;
			else held.push(c, 1);
		}
	}

	// each removed line `r` is compared with the `width` added lines at `from(r)`,
	// which are all of them unless that costs too much
	const cost = PAIR_CELL_COST + Math.min(mean_bigrams(removed), mean_bigrams(added));
	const reach = Math.floor(PAIR_MAX_COST / (n * cost) / 2);
	const width = Math.min(m, 2 * reach + 1);
	const from = (r: number): number =>
		Math.max(0, Math.min(m - width, Math.floor(((r + 0.5) * m) / n) - reach));

	// `best[c]` is the highest total score of pairing the removed lines after the
	// current one with the added lines from `c`, and is updated in place to
	// include the current one
	const best = new Float64Array(m + 1);
	const steps = new Uint8Array(n * width);
	const shared = new Int32Array(m);
	const counts = new Int32Array(holders.length);
	for (let r = n - 1; r >= 0; r--) {
		const start = from(r);
		const stop = start + width;
		const line = removed[r]!;
		const text = line.text ?? '';
		const ids: Array<number> = [];
		for (let i = 1; i < text.length; i++) {
			const id = bigram_ids.get((text.charCodeAt(i - 1) << 16) | text.charCodeAt(i));
			if (id !== undefined && counts[id]!++ === 0) ids.push(id);
		}
		for (const id of ids) {
			const held = holders[id]!;
			const count = counts[id]!;
			counts[id] = 0;
			// no line before this one is compared with the added lines from `stop`
			while (held.length > 0 && held[held.length - 2]! >= stop) held.length -= 2;
			for (let i = held.length - 2; i >= 0 && held[i]! >= start; i -= 2) {
				shared[held[i]!]! += Math.min(count, held[i + 1]!);
			}
		}
		const short = text.length <= PAIR_SHORT_LENGTH ? text : '';
		for (let i = 0; i < short.length; i++) char_positions[short.charCodeAt(i)]! |= 1 << i;
		let diagonal = best[stop]!;
		for (let c = stop - 1; c >= start; c--) {
			const below = best[c]!;
			let value = below;
			let step = PAIR_SKIP_REMOVED;
			if (best[c + 1]! > value) {
				value = best[c + 1]!;
				step = PAIR_SKIP_ADDED;
			}
			const score = pair_score(line, added[c]!, shared[c]!);
			shared[c] = 0;
			if (score > 0 && score + diagonal >= value) {
				value = score + diagonal;
				step = PAIR_BOTH;
			}
			best[c] = value;
			steps[r * width + c - start] = step;
			diagonal = below;
		}
		for (let i = 0; i < short.length; i++) char_positions[short.charCodeAt(i)] = 0;
		// the line before this one can be compared with added lines that this one isn't
		if (r > 0) best.fill(best[start]!, from(r - 1), start);
	}

	let c = 0;
	for (let r = 0; r < n; r++) {
		const start = from(r);
		if (c < start) c = start;
		while (c < start + width && steps[r * width + c - start] === PAIR_SKIP_ADDED) c++;
		if (c === start + width || steps[r * width + c - start] !== PAIR_BOTH) continue;
		// non-null: neither line is too long, and no similarity is too low
		const segments = diff_segments(lines[removes_start + r]!.text, lines[adds_start + c]!.text, {
			max_cost: PAIR_MAX_EDITS,
			max_length: PAIR_MAX_LENGTH,
			min_similarity: 0
		});
		if (segments) on_pair(removes_start + r, adds_start + c, segments);
		c++;
	}
};

/**
 * Throws unless `lines` number every line of both sides, as
 * `DiffModelOptions.lines` requires. Returns the larger side's final line
 * number.
 */
const validate_diff_lines = (lines: Array<DiffLine>, a: DiffSide, b: DiffSide): number => {
	let a_last = 0;
	let b_last = 0;
	for (let i = 0; i < lines.length; i++) {
		const { type, a_line, b_line } = lines[i]!;
		const fail = (problem: string): never => {
			throw Error(
				`Invalid diff line at index ${i} (${type} ${String(a_line)} ${String(b_line)}): ${problem}`
			);
		};
		if (type !== 'same' && type !== 'add' && type !== 'remove') fail('unknown type');
		if (type === 'add' ? a_line !== null : a_line === null) {
			fail(type === 'add' ? "an added line's a_line isn't null" : 'missing its a line');
		}
		if (type === 'remove' ? b_line !== null : b_line === null) {
			fail(type === 'remove' ? "a removed line's b_line isn't null" : 'missing its b line');
		}
		if (a_line !== null) {
			if (a_line !== a_last + 1) fail(`expected a line ${a_last + 1}`);
			a_last = a_line;
		}
		if (b_line !== null) {
			if (b_line !== b_last + 1) fail(`expected b line ${b_last + 1}`);
			b_last = b_line;
		}
	}
	if (a_last !== a.diff_line_count) {
		throw Error(
			`Invalid diff lines: they number ${a_last} of the a side's ${a.diff_line_count} lines`
		);
	}
	if (b_last !== b.diff_line_count) {
		throw Error(
			`Invalid diff lines: they number ${b_last} of the b side's ${b.diff_line_count} lines`
		);
	}
	return Math.max(a_last, b_last);
};

/**
 * Emphasized lines at most this many lines apart render in one pass, along
 * with the lines between them. Higher makes fewer passes, lower renders fewer
 * lines between.
 */
const MARKED_CLUSTER_GAP = 16;
/**
 * Plain lines at most this many lines apart render in one pass. Above 1, a pass
 * would also render plain the emphasized lines between them, which the
 * emphasized pass has already rendered.
 */
const PLAIN_GAP = 1;

const line_number = (line: DiffLine, a: boolean): number => (a ? line.a_line! : line.b_line!);

class DiffModelState implements DiffModel {
	readonly a: DiffSide;
	readonly b: DiffSide;
	readonly lines: Array<DiffLine>;
	readonly width: number;

	readonly #hunk_ranges: Map<number, ReadonlyArray<Readonly<DiffRowRange>>> = new Map();
	/** Each line's partner index, `-1` when unpaired; valid where `#paired`. */
	readonly #partners: Int32Array;
	/** Whether each line's change has been paired. */
	readonly #paired: Uint8Array;
	/** Each paired line's emphasis, absolute into its side's text. */
	readonly #marks: Map<number, Array<SyntaxHtmlMark>> = new Map();
	readonly #marked_fragments: Map<number, string> = new Map();

	constructor(a: DiffSide, b: DiffSide, options: DiffModelOptions) {
		this.a = a;
		this.b = b;
		let last: number;
		if (options.lines) {
			this.lines = options.lines;
			last = validate_diff_lines(this.lines, a, b);
		} else {
			this.lines = diff_lines(a.text, b.text, { max_cost: options.max_cost });
			last = Math.max(a.diff_line_count, b.diff_line_count);
		}
		this.width = String(Math.max(last, 1)).length;
		this.#partners = new Int32Array(this.lines.length).fill(-1);
		this.#paired = new Uint8Array(this.lines.length);
	}

	hunk_ranges(context_lines = 3): ReadonlyArray<Readonly<DiffRowRange>> {
		// `diff_hunks` windows by index arithmetic, which goes wrong on a negative,
		// fractional, or `NaN` count
		const count = context_lines >= 0 ? Math.floor(context_lines) : 0;
		const cached = this.#hunk_ranges.get(count);
		if (cached) return cached;
		const { lines } = this;
		const ranges: Array<Readonly<DiffRowRange>> = [];
		let cursor = 0;
		// hunk lines are shared with `lines`, so identity finds each hunk
		for (const hunk of diff_hunks(lines, count)) {
			const start = lines.indexOf(hunk.lines[0]!, cursor);
			cursor = start + hunk.lines.length;
			ranges.push(Object.freeze({ start, end: cursor }));
		}
		const frozen = Object.freeze(ranges);
		this.#hunk_ranges.set(count, frozen);
		return frozen;
	}

	elided_count(start: number, end: number): number {
		const { lines } = this;
		// the `a` lines just before the gap and just after it; the model
		// holds every `a` line, so the gap holds exactly what lies between
		let before = 0;
		for (let i = start - 1; i >= 0; i--) {
			const a_line = lines[i]!.a_line;
			if (a_line !== null) {
				before = a_line;
				break;
			}
		}
		let after = this.a.diff_line_count + 1;
		for (let i = end; i < lines.length; i++) {
			const a_line = lines[i]!.a_line;
			if (a_line !== null) {
				after = a_line;
				break;
			}
		}
		return Math.max(0, after - before - 1);
	}

	b_through(index: number): number {
		const { lines } = this;
		// every line is held, so the nearest `b` line before is the one
		for (let i = Math.min(index, lines.length - 1); i >= 0; i--) {
			const b_line = lines[i]!.b_line;
			if (b_line !== null) return b_line;
		}
		return 0;
	}

	#check_index(index: number): DiffLine {
		const line = Number.isInteger(index) ? this.lines[index] : undefined;
		if (line === undefined) {
			throw RangeError(`Row ${index} is not in the diff's ${this.lines.length} rows`);
		}
		return line;
	}

	partner(index: number): number {
		this.#check_index(index);
		this.#pair(index);
		return this.#partners[index]!;
	}

	fragment(index: number, side: 'a' | 'b', intraline = false): string {
		const line = this.#check_index(index);
		const number = side === 'a' ? line.a_line : line.b_line;
		if (number === null) {
			throw RangeError(`The diff line at index ${index} has no ${side} line`);
		}
		const diff_side = side === 'a' ? this.a : this.b;
		if (intraline && line.type !== 'same') {
			this.#pair(index);
			if (this.#marks.has(index)) {
				let marked = this.#marked_fragments.get(index);
				if (marked === undefined) {
					this.#render_marked(index);
					marked = this.#marked_fragments.get(index)!;
				}
				return marked;
			}
		}
		return diff_side.fragment(number);
	}

	prepare(start: number, end: number, options: DiffPrepareOptions = {}): void {
		const { split = false, intraline = false } = options;
		const { lines } = this;
		const from = Math.max(0, start);
		const to = Math.min(end, lines.length);
		if (intraline) {
			this.#prepare_marked(from, to, 'remove');
			this.#prepare_marked(from, to, 'add');
		}
		// plain fragments only for the lines drawn without emphasis
		const marked = this.#marked_fragments;
		let a_first = 0;
		let a_last = 0;
		let b_first = 0;
		let b_last = 0;
		for (let i = from; i < to; i++) {
			const line = lines[i]!;
			const emphasized = intraline && marked.has(i);
			if (emphasized) continue;
			// the unified view draws removed lines from `a`, the rest from `b`
			const a_line = line.a_line;
			if (a_line !== null && (split || line.type === 'remove')) {
				if (a_first !== 0 && a_line - a_last > PLAIN_GAP) {
					this.a.prepare_fragments(a_first, a_last);
					a_first = 0;
				}
				if (a_first === 0) a_first = a_line;
				a_last = a_line;
			}
			const b_line = line.b_line;
			if (b_line !== null) {
				if (b_first !== 0 && b_line - b_last > PLAIN_GAP) {
					this.b.prepare_fragments(b_first, b_last);
					b_first = 0;
				}
				if (b_first === 0) b_first = b_line;
				b_last = b_line;
			}
		}
		if (a_first !== 0) this.a.prepare_fragments(a_first, a_last);
		if (b_first !== 0) this.b.prepare_fragments(b_first, b_last);
	}

	/**
	 * Renders the emphasized fragments of the `type` rows in `[from, to)` not yet
	 * rendered, one pass per cluster of lines within `MARKED_CLUSTER_GAP` of the
	 * next.
	 */
	#prepare_marked(from: number, to: number, type: 'remove' | 'add'): void {
		const { lines } = this;
		const is_a = type === 'remove';
		const side = is_a ? this.a : this.b;
		let cluster: Array<number> = [];
		const flush = (): void => {
			if (cluster.length === 0) return;
			const marks: Array<SyntaxHtmlMark> = [];
			for (const i of cluster) for (const mark of this.#marks.get(i)!) marks.push(mark);
			const first = line_number(lines[cluster[0]!]!, is_a);
			const fragments = side.render_fragments(
				first,
				line_number(lines[cluster[cluster.length - 1]!]!, is_a),
				marks
			);
			for (const i of cluster) {
				this.#marked_fragments.set(i, fragments[line_number(lines[i]!, is_a) - first]!);
			}
			cluster = [];
		};
		for (let i = from; i < to; i++) {
			const line = lines[i]!;
			if (line.type !== type) continue;
			this.#pair(i);
			if (!this.#marks.has(i) || this.#marked_fragments.has(i)) continue;
			if (
				cluster.length > 0 &&
				line_number(line, is_a) - line_number(lines[cluster[cluster.length - 1]!]!, is_a) >
					MARKED_CLUSTER_GAP
			) {
				flush();
			}
			cluster.push(i);
		}
		flush();
	}

	/**
	 * Returns `[removes_start, adds_start, end]` for the change holding the line
	 * at `index`, a run of removes then the run of adds after it.
	 */
	#change_bounds(index: number): [number, number, number] {
		const { lines } = this;
		const type = lines[index]!.type;
		let removes_start = index;
		if (type === 'add') {
			while (removes_start > 0 && lines[removes_start - 1]!.type === 'add') removes_start--;
		}
		let adds_start = removes_start;
		while (removes_start > 0 && lines[removes_start - 1]!.type === 'remove') removes_start--;
		if (type === 'remove') {
			while (adds_start < lines.length && lines[adds_start]!.type === 'remove') adds_start++;
		}
		let end = adds_start;
		while (end < lines.length && lines[end]!.type === 'add') end++;
		return [removes_start, adds_start, end];
	}

	/**
	 * Renders the emphasized lines of the side of the change holding the line
	 * at `index` in one pass — a side's lines in a change are consecutive.
	 */
	#render_marked(index: number): void {
		const { lines } = this;
		const [removes_start, adds_start, end] = this.#change_bounds(index);
		const is_a = lines[index]!.type === 'remove';
		const from = is_a ? removes_start : adds_start;
		const to = is_a ? adds_start : end;
		const marks: Array<SyntaxHtmlMark> = [];
		for (let i = from; i < to; i++) {
			const line_marks = this.#marks.get(i);
			if (line_marks) for (const mark of line_marks) marks.push(mark);
		}
		const first = is_a ? lines[from]!.a_line! : lines[from]!.b_line!;
		const fragments = (is_a ? this.a : this.b).render_fragments(
			first,
			first + (to - from) - 1,
			marks
		);
		for (let i = from; i < to; i++) {
			if (this.#marks.has(i)) this.#marked_fragments.set(i, fragments[i - from]!);
		}
	}

	/** Pairs the change holding the line at `index`, once. */
	#pair(index: number): void {
		const paired = this.#paired;
		if (paired[index]) return;
		const { lines } = this;
		if (lines[index]!.type === 'same') {
			paired[index] = 1;
			return;
		}
		const [removes_start, adds_start, end] = this.#change_bounds(index);
		for (let i = removes_start; i < end; i++) paired[i] = 1;

		const { a, b } = this;
		pair_change(lines, removes_start, adds_start, end, (r, c, segments) => {
			this.#partners[r] = c;
			this.#partners[c] = r;
			if (segments.a_ranges.length > 0) {
				const offset = a.line_start(lines[r]!.a_line!);
				this.#marks.set(
					r,
					segments.a_ranges.map(([start, end]) => ({ start: offset + start, end: offset + end }))
				);
			}
			if (segments.b_ranges.length > 0) {
				const offset = b.line_start(lines[c]!.b_line!);
				this.#marks.set(
					c,
					segments.b_ranges.map(([start, end]) => ({ start: offset + start, end: offset + end }))
				);
			}
		});
	}
}

/**
 * Creates the `DiffModel` of sides `a` and `b`. For a diff of only some lines,
 * such as a patch's hunks, use `create_diff_patch_source`.
 *
 * @throws Error if `options.lines` don't number every line of both sides
 */
export const create_diff_model = (
	a: DiffSide,
	b: DiffSide,
	options: DiffModelOptions = {}
): DiffModel => new DiffModelState(a, b, options);

export interface DiffPatchSourceOptions extends DiffSideOptions {
	/**
	 * How many lines the original text has, when known, counted as
	 * `DiffSide.diff_line_count` counts them. A patch doesn't say, so without a
	 * line count the number of unchanged lines after the last hunk can be unknown.
	 * This or `b_line_count` is enough.
	 */
	a_line_count?: number | null;
	/**
	 * How many lines the updated text has, when known, counted as `a_line_count`
	 * is.
	 */
	b_line_count?: number | null;
	/**
	 * The context the patch was made with, the `<n>` of `git diff -U<n>`. If the
	 * last hunk ends in fewer unchanged lines than that, the file ends there, so
	 * no lines follow it. A value larger than the patch's real context can wrongly
	 * hide the lines after the last hunk. `null` and `0` say nothing about where
	 * the file ends. This is unrelated to the renderers' `context_lines`, which
	 * says how much of the patch's context to show.
	 */
	patch_context?: number | null;
}

/**
 * A diff known only by a patch's hunks, such as `git diff` output, without
 * either text. The renderers draw the rows it holds as they would a
 * `DiffModel`'s of the same diff, with the same numbers, pairing, and
 * emphasis. Each stretch of unchanged lines it lacks is a count row.
 *
 * Highlighting is approximate. Each run of contiguous hunks is lexed on its
 * own, so a hunk that starts inside a construct opened in the lines before it,
 * such as a template string, highlights as if the construct weren't open. The
 * built-in TypeScript, Svelte, HTML, and Markdown lexers guess part of that context
 * (see `SyntaxLang.snippet_prefix`), and a wrong guess mis-highlights lines. To
 * highlight exactly, fetch both texts and render a `DiffModel`, which
 * `CodeDiff` swaps in without losing its place (see its `hunks` prop).
 *
 * A `context_lines` above the patch's own shows no more lines than the patch
 * holds, so the hunks and their `data-hunk` indices can differ from the
 * model's. The gutter fits the largest line number the source knows of, so it
 * can be narrower than the model's while the line counts are unknown.
 */
export interface DiffPatchSource extends DiffRowSource {
	/** The hunks the source was created from. Don't mutate. */
	readonly hunks: ReadonlyArray<DiffHunk>;
	/** The language id as given, even an unregistered one, or `null` for plain text. */
	readonly lang: string | null;
	/**
	 * How many lines the original text has, as given or as worked out from
	 * `b_line_count`, `patch_context`, or a line's `no_newline`. `null` when none of
	 * them says.
	 */
	readonly a_line_count: number | null;
	/** How many lines the updated text has, known whenever `a_line_count` is. */
	readonly b_line_count: number | null;
}

/**
 * Returns `prefix` ending in a newline, so the snippet's first line starts
 * a line of its own.
 */
const to_prefix_lines = (prefix: string): string =>
	prefix === '' || prefix.endsWith('\n') ? prefix : prefix + '\n';

/**
 * A run of hunks with no lines missing between them: rows `[start, end)` of
 * the source, lexed together as one snippet per side. Blocks are lexed apart, and
 * not joined into one text per side, so that a construct left open in one doesn't
 * spill into the next, unless the language's `snippet_prefix` carries it there.
 * `a_base` and `b_base` are how many lines of each side come before it. Its model,
 * numbered from 1 within the snippets, is built on first use.
 */
interface DiffPatchBlock {
	start: number;
	end: number;
	a_base: number;
	b_base: number;
	model: DiffModel | null;
	/**
	 * The snippet prefix per side, set for every block on first use (see
	 * `#prepare_prefixes`).
	 */
	a_prefix: string;
	b_prefix: string;
}

class DiffPatchSourceState implements DiffPatchSource {
	readonly hunks: ReadonlyArray<DiffHunk>;
	readonly lang: string | null;
	readonly lines: Array<DiffLine> = [];
	readonly width: number;
	readonly a_line_count: number | null;
	readonly b_line_count: number | null;

	readonly #syntax_styler: SyntaxStyler;
	readonly #blocks: Array<DiffPatchBlock> = [];
	/** Whether the blocks' snippet prefixes are guessed yet. */
	#prefixed = false;
	readonly #hunk_ranges: Map<number, ReadonlyArray<Readonly<DiffRowRange>>> = new Map();
	/**
	 * Per row, how many `b` lines come before it in the file, and how many
	 * through it — what `elided_count` subtracts, across the lines no row
	 * holds.
	 */
	readonly #b_before: Int32Array;
	readonly #b_through: Int32Array;
	/** How many lines of each side follow the last hunk, `null` when unknown. */
	readonly #trailing: number | null;
	readonly #b_last: number;

	constructor(hunks: ReadonlyArray<DiffHunk>, options: DiffPatchSourceOptions) {
		const { lang = null, syntax_styler = syntax_styler_global } = options;
		this.hunks = hunks;
		this.lang = lang;
		this.#syntax_styler = syntax_styler;
		const { lines } = this;
		const blocks = this.#blocks;

		// each side's last line so far, through the previous hunk
		let a_after = 0;
		let b_after = 0;
		// the final line of each side, once a line without a newline says so
		let a_final = 0;
		let b_final = 0;
		for (let k = 0; k < hunks.length; k++) {
			const hunk = hunks[k]!;
			const fail = (problem: string): never => {
				throw Error(
					`Invalid diff hunk ${k} (@@ -${hunk.a_start},${hunk.a_count} +${hunk.b_start},${hunk.b_count} @@): ${problem}`
				);
			};
			const { a_start, a_count, b_start, b_count } = hunk;
			for (const n of [a_start, a_count, b_start, b_count]) {
				if (!(Number.isInteger(n) && n >= 0)) fail('a start or count is not a whole number');
			}
			if (hunk.lines.length === 0) fail('no lines');
			// a side with no lines starts at the line before the hunk
			const a_before = a_count > 0 ? a_start - 1 : a_start;
			const b_before = b_count > 0 ? b_start - 1 : b_start;
			if (a_before < a_after || b_before < b_after) fail('out of order or overlapping');
			if (a_before - a_after !== b_before - b_after) {
				fail('the unchanged lines before it differ in number between the sides');
			}
			if ((a_final !== 0 && a_count > 0) || (b_final !== 0 && b_count > 0)) {
				fail("lines after a side's final line");
			}
			if (k === 0 || a_before !== a_after) {
				if (blocks.length > 0) blocks[blocks.length - 1]!.end = lines.length;
				blocks.push({
					start: lines.length,
					end: 0,
					a_base: a_before,
					b_base: b_before,
					model: null,
					a_prefix: '',
					b_prefix: ''
				});
			}
			let a_next = a_before + 1;
			let b_next = b_before + 1;
			for (const line of hunk.lines) {
				const { type, text, a_line, b_line } = line;
				const fail_line = (problem: string): never =>
					fail(`line ${lines.length} (${type} ${String(a_line)} ${String(b_line)}): ${problem}`);
				if (type !== 'same' && type !== 'add' && type !== 'remove') fail_line('unknown type');
				if ((type === 'add') !== (a_line === null)) fail_line('its a line disagrees with its type');
				if ((type === 'remove') !== (b_line === null)) {
					fail_line('its b line disagrees with its type');
				}
				if (typeof text !== 'string' || text.includes('\n')) fail_line('its text is not one line');
				if (a_final !== 0 && a_line !== null) fail_line("it follows the a side's final line");
				if (b_final !== 0 && b_line !== null) fail_line("it follows the b side's final line");
				if (a_line !== null) {
					if (a_line !== a_next) fail_line(`expected a line ${a_next}`);
					a_next++;
				}
				if (b_line !== null) {
					if (b_line !== b_next) fail_line(`expected b line ${b_next}`);
					b_next++;
				}
				if (line.no_newline) {
					// a final line without a newline has text, or it would be no line
					if (text === '') fail_line('an empty line marked no_newline');
					if (a_line !== null) a_final = a_line;
					if (b_line !== null) b_final = b_line;
				}
				lines.push(line);
			}
			if (a_next - 1 - a_before !== a_count || b_next - 1 - b_before !== b_count) {
				fail("its lines don't match its counts");
			}
			a_after = a_before + a_count;
			b_after = b_before + b_count;
		}
		if (blocks.length > 0) blocks[blocks.length - 1]!.end = lines.length;

		// the lines after the last hunk: unchanged, so as many on each side
		let trailing: number | null = null;
		const known = (count: number | null | undefined, after: number, side: string): void => {
			if (count == null) return;
			if (!(Number.isInteger(count) && count >= after)) {
				throw Error(`Invalid ${side}_line_count ${count}: the hunks reach ${side} line ${after}`);
			}
			if (trailing !== null && trailing !== count - after) {
				throw Error(
					`Invalid ${side}_line_count ${count}: it leaves ${count - after} lines after the last hunk, not ${trailing}`
				);
			}
			trailing = count - after;
		};
		if (a_final !== 0 || b_final !== 0) trailing = 0;
		const { patch_context } = options;
		if (patch_context != null && patch_context > 0 && lines.length > 0) {
			// the unchanged lines ending the last hunk: fewer than the patch's
			// context means the file has no more
			let tail = 0;
			while (tail < lines.length && lines[lines.length - 1 - tail]!.type === 'same') tail++;
			if (tail < patch_context) trailing = 0;
		}
		known(options.a_line_count, a_after, 'a');
		known(options.b_line_count, b_after, 'b');
		this.#trailing = trailing;
		this.#b_last = b_after;
		this.a_line_count = trailing === null ? null : a_after + trailing;
		this.b_line_count = trailing === null ? null : b_after + trailing;
		this.width = String(
			Math.max(a_after, b_after, this.a_line_count ?? 0, this.b_line_count ?? 0, 1)
		).length;

		const b_before = new Int32Array(lines.length);
		const b_through = new Int32Array(lines.length);
		for (const block of blocks) {
			let count = block.b_base;
			for (let i = block.start; i < block.end; i++) {
				b_before[i] = count;
				const b_line = lines[i]!.b_line;
				if (b_line !== null) count = b_line;
				b_through[i] = count;
			}
		}
		this.#b_before = b_before;
		this.#b_through = b_through;
	}

	/** Returns the index of the block holding row `index`. */
	#find_block(index: number): number {
		const blocks = this.#blocks;
		let low = 0;
		let high = blocks.length - 1;
		while (low < high) {
			const mid = (low + high + 1) >>> 1;
			if (blocks[mid]!.start <= index) low = mid;
			else high = mid - 1;
		}
		return low;
	}

	/**
	 * Returns the model of `block`, lexing its snippets on first use. Its lines are
	 * renumbered from 1 within the snippets, as `create_diff_model` requires.
	 */
	#block_model(block: DiffPatchBlock): DiffModel {
		if (block.model) return block.model;
		const { a_base, b_base } = block;
		const local: Array<DiffLine> = [];
		let a_newline = true;
		let b_newline = true;
		for (let i = block.start; i < block.end; i++) {
			const line = this.lines[i]!;
			const copy: DiffLine = {
				type: line.type,
				text: line.text,
				a_line: line.a_line === null ? null : line.a_line - a_base,
				b_line: line.b_line === null ? null : line.b_line - b_base
			};
			if (line.no_newline) copy.no_newline = true;
			local.push(copy);
			if (line.a_line !== null) a_newline = !line.no_newline;
			if (line.b_line !== null) b_newline = !line.no_newline;
		}
		this.#prepare_prefixes();
		const [a_texts, b_texts] = this.#block_texts(block);
		const side_options = { lang: this.lang, syntax_styler: this.#syntax_styler };
		const snippet = (texts: Array<string>, newline: boolean): string =>
			texts.length === 0 ? '' : texts.join('\n') + (newline ? '\n' : '');
		block.model = create_diff_model(
			new DiffSideState(snippet(a_texts, a_newline), side_options, block.a_prefix),
			new DiffSideState(snippet(b_texts, b_newline), side_options, block.b_prefix),
			{ lines: local }
		);
		return block.model;
	}

	/** Returns the texts of `block`'s lines on each side. */
	#block_texts(block: DiffPatchBlock): [a: Array<string>, b: Array<string>] {
		const a_texts: Array<string> = [];
		const b_texts: Array<string> = [];
		for (let i = block.start; i < block.end; i++) {
			const line = this.lines[i]!;
			if (line.a_line !== null) a_texts.push(line.text);
			if (line.b_line !== null) b_texts.push(line.text);
		}
		return [a_texts, b_texts];
	}

	/**
	 * Sets every block's snippet prefixes, once, from the language's
	 * `snippet_prefix`. It's called over a side's blocks in order, so what one
	 * block shows carries to the next.
	 */
	#prepare_prefixes(): void {
		if (this.#prefixed) return;
		this.#prefixed = true;
		const lang = this.lang === null ? undefined : this.#syntax_styler.langs.get(this.lang);
		const snippet_prefix = lang?.snippet_prefix;
		if (!snippet_prefix) return;
		let a_state: unknown = null;
		let b_state: unknown = null;
		for (const block of this.#blocks) {
			const [a_texts, b_texts] = this.#block_texts(block);
			// a side with no lines in the block has nothing to lex or carry
			if (a_texts.length > 0) {
				const a = snippet_prefix(a_texts, a_state);
				a_state = a.state;
				block.a_prefix = to_prefix_lines(a.prefix);
			}
			if (b_texts.length > 0) {
				const b = snippet_prefix(b_texts, b_state);
				b_state = b.state;
				block.b_prefix = to_prefix_lines(b.prefix);
			}
		}
	}

	hunk_ranges(context_lines = 3): ReadonlyArray<Readonly<DiffRowRange>> {
		const count = context_lines >= 0 ? Math.floor(context_lines) : 0;
		const cached = this.#hunk_ranges.get(count);
		if (cached) return cached;
		const ranges: Array<Readonly<DiffRowRange>> = [];
		for (const block of this.#blocks) {
			// windowed within the block, since the lines either side of it are
			// missing; hunk lines are shared with `block_lines`, so identity
			// finds each hunk
			const block_lines = this.lines.slice(block.start, block.end);
			let cursor = 0;
			for (const hunk of diff_hunks(block_lines, count)) {
				const start = block_lines.indexOf(hunk.lines[0]!, cursor);
				cursor = start + hunk.lines.length;
				ranges.push(Object.freeze({ start: block.start + start, end: block.start + cursor }));
			}
		}
		const frozen = Object.freeze(ranges);
		this.#hunk_ranges.set(count, frozen);
		return frozen;
	}

	elided_count(start: number, end: number): number | null {
		const { length } = this.lines;
		const before = start <= 0 ? 0 : this.#b_through[Math.min(start, length) - 1]!;
		let after: number;
		if (end >= length) {
			if (this.#trailing === null) return null;
			after = this.#b_last + this.#trailing;
		} else {
			after = this.#b_before[end]!;
		}
		return Math.max(0, after - before);
	}

	b_through(index: number): number {
		return index < 0 ? 0 : (this.#b_through[Math.min(index, this.lines.length - 1)] ?? 0);
	}

	#check_index(index: number): DiffLine {
		const line = Number.isInteger(index) ? this.lines[index] : undefined;
		if (line === undefined) {
			throw RangeError(`Row ${index} is not in the diff's ${this.lines.length} rows`);
		}
		return line;
	}

	partner(index: number): number {
		this.#check_index(index);
		const block = this.#blocks[this.#find_block(index)]!;
		const partner = this.#block_model(block).partner(index - block.start);
		return partner === -1 ? -1 : block.start + partner;
	}

	fragment(index: number, side: 'a' | 'b', intraline = false): string {
		const line = this.#check_index(index);
		if ((side === 'a' ? line.a_line : line.b_line) === null) {
			throw RangeError(`The diff line at index ${index} has no ${side} line`);
		}
		const block = this.#blocks[this.#find_block(index)]!;
		return this.#block_model(block).fragment(index - block.start, side, intraline);
	}

	prepare(start: number, end: number, options?: DiffPrepareOptions): void {
		const from = Math.max(0, start);
		const to = Math.min(end, this.lines.length);
		if (from >= to) return;
		const blocks = this.#blocks;
		for (let k = this.#find_block(from); k < blocks.length; k++) {
			const block = blocks[k]!;
			if (block.start >= to) break;
			this.#block_model(block).prepare(
				Math.max(from, block.start) - block.start,
				Math.min(to, block.end) - block.start,
				options
			);
		}
	}
}

/**
 * Creates a `DiffPatchSource` from one file's `hunks`, in order, as
 * `diff_hunks_parse` of `@fuzdev/fuz_util/diff.ts` reads them from `git diff`
 * output. No hunks, as for a pure rename, is one count row, or no row when a line
 * count is `0`. Nothing is lexed until rows are drawn.
 *
 * @throws Error if the hunks are malformed (such as lines that don't match the
 *   hunk's start and counts, or hunks out of order), or if a line count
 *   contradicts the hunks, the other count, or `patch_context`
 */
export const create_diff_patch_source = (
	hunks: ReadonlyArray<DiffHunk>,
	options: DiffPatchSourceOptions = {}
): DiffPatchSource => new DiffPatchSourceState(hunks, options);

/**
 * A range of lines on one side of a diff, 1-based and inclusive, as in a
 * line link like `#L10-L20`.
 */
export interface DiffLineRange {
	side: 'a' | 'b';
	start: number;
	/**
	 * The last line, inclusive.
	 *
	 * @default start
	 */
	end?: number;
}

export interface RenderDiffRowsOptions {
	/**
	 * Unchanged lines of context around each change, which decides where hunks
	 * start and end. The row-range renderers use it only for `data-hunk`, and the
	 * whole-document renderers elide what's outside the hunks. Floored, with a
	 * negative or `NaN` value as `0`. `Infinity` leaves no row elided, unless
	 * nothing changed, when there's no hunk and the whole document is elided.
	 *
	 * @default 3
	 */
	context_lines?: number;
	/**
	 * Whether paired lines get `<mark>` emphasis on the text that changed within
	 * them — see `DiffModel` for how lines pair. The split view puts paired lines
	 * side by side either way.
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
	/**
	 * Lines whose rows get the `diff_highlight` class: a row matches when its
	 * `a` line is in an `a` range or its `b` line in a `b` range, so a
	 * context line matches through either side.
	 */
	highlight?: Array<DiffLineRange>;
}

export interface RenderDiffModelOptions extends RenderDiffRowsOptions {
	/**
	 * How the unchanged regions outside the hunks render:
	 *
	 * - `'details'`: a collapsed `<details>` holding the rows, which opens without
	 *   a script
	 * - `'omit'`: a row that only counts the lines
	 * - `'expand'`: a count row with `<button>`s that reveal its lines, and the
	 *   lines in `expanded` as rows. The buttons need a script, which `CodeDiff`
	 *   has (see `render_diff_segments`)
	 * - `'none'`: every row
	 *
	 * Lines the source holds no rows for are a count row in every mode.
	 *
	 * @default 'details'
	 */
	elide?: 'details' | 'omit' | 'expand' | 'none';
	/**
	 * With `elide: 'expand'`, the unchanged lines to show as rows, as `b` line
	 * numbers in any order (see `normalize_diff_expanded`). Lines in a hunk, or
	 * that the source holds no rows for, are ignored.
	 */
	expanded?: ReadonlyArray<DiffExpandedRange>;
	/**
	 * With `elide: 'expand'`, how many lines an expand-up or expand-down
	 * control reveals; a region of at most this many offers only expand-all.
	 * Floored, and a value under 1 or `NaN` is the default.
	 *
	 * @default DIFF_EXPAND_STEP
	 */
	expand_step?: number;
}

export interface RenderDiffOptions extends RenderDiffModelOptions, DiffSideOptions {
	/** The cost cap of the line diff — see `DiffModelOptions.max_cost`. */
	max_cost?: number;
}

/** What one row-range render needs, resolved once from its options. */
interface RowsContext {
	model: DiffRowSource;
	intraline: boolean;
	line_numbers: boolean;
	highlight: Array<DiffLineRange> | null;
	hunks: ReadonlyArray<Readonly<DiffRowRange>>;
	pad: string;
}

const to_rows_context = (model: DiffRowSource, options: RenderDiffRowsOptions): RowsContext => {
	const { context_lines = 3, intraline = true, line_numbers = true, highlight } = options;
	return {
		model,
		intraline,
		line_numbers,
		highlight: highlight && highlight.length > 0 ? highlight : null,
		hunks: model.hunk_ranges(context_lines),
		pad: ''.padStart(model.width)
	};
};

/** Returns the index of the first hunk ending after row `index`. */
const find_hunk = (hunks: ReadonlyArray<Readonly<DiffRowRange>>, index: number): number => {
	let low = 0;
	let high = hunks.length;
	while (low < high) {
		const mid = (low + high) >>> 1;
		if (hunks[mid]!.end <= index) low = mid + 1;
		else high = mid;
	}
	return low;
};

const is_highlighted = (
	a_line: number | null,
	b_line: number | null,
	highlight: Array<DiffLineRange>
): boolean => {
	for (const range of highlight) {
		const number = range.side === 'a' ? a_line : b_line;
		if (number !== null && number >= range.start && number <= (range.end ?? range.start)) {
			return true;
		}
	}
	return false;
};

/**
 * Renders the rest of a row's opening tag after its type class: the
 * highlight class and the quote closing `class`, then the line numbers and
 * hunk index. The caller supplies the `>`.
 */
const render_row_attrs = (ctx: RowsContext, line: DiffLine, hunk: number): string => {
	let attrs =
		ctx.highlight !== null && is_highlighted(line.a_line, line.b_line, ctx.highlight)
			? ' diff_highlight"'
			: '"';
	if (line.a_line !== null) attrs += ` data-a="${line.a_line}"`;
	if (line.b_line !== null) attrs += ` data-b="${line.b_line}"`;
	if (hunk !== -1) attrs += ` data-hunk="${hunk}"`;
	return attrs;
};

/** Clamps a row range to `lines`. */
const clamp_range = (model: DiffRowSource, start: number, end: number): [number, number] => {
	const from = Math.max(0, Math.min(start, model.lines.length));
	return [from, Math.max(from, Math.min(end, model.lines.length))];
};

/**
 * Pushes a row's text span, holding its line's highlighted `fragment`, onto
 * `out`. An empty line gets a `<br>`, which is there to keep the blank line in
 * a copied selection.
 */
const push_text = (out: Array<string>, line: DiffLine, fragment: string): void => {
	out.push(
		'<span class="diff_text">',
		fragment,
		line.text === '' ? '<br>' : '',
		line.no_newline ? '<span class="diff_no_newline"></span></span>' : '</span>'
	);
};

const render_unified_rows = (ctx: RowsContext, start: number, end: number, out: Array<string>) => {
	const { model, intraline, line_numbers, hunks, pad } = ctx;
	const { lines, width } = model;
	model.prepare(start, end, { intraline });
	let h = find_hunk(hunks, start);
	for (let i = start; i < end; i++) {
		const line = lines[i]!;
		while (h < hunks.length && hunks[h]!.end <= i) h++;
		const hunk = h < hunks.length && hunks[h]!.start <= i ? h : -1;
		const close = line.type === 'add' ? '</ins>' : line.type === 'remove' ? '</del>' : '</span>';
		out.push(
			line.type === 'add'
				? '<ins class="diff_line diff_add'
				: line.type === 'remove'
					? '<del class="diff_line diff_remove'
					: '<span class="diff_line diff_same',
			render_row_attrs(ctx, line, hunk),
			'>'
		);
		if (line_numbers) {
			out.push(
				'<span class="diff_gutter" aria-hidden="true">',
				line.a_line === null ? pad : String(line.a_line).padStart(width),
				' ',
				line.b_line === null ? pad : String(line.b_line).padStart(width),
				'</span>'
			);
		}
		push_text(out, line, model.fragment(i, line.type === 'remove' ? 'a' : 'b', intraline));
		out.push(close);
	}
};

/**
 * Renders rows `[start, end)` of a diff as unified-view HTML, with nothing
 * elided. The range is clamped to `model.lines`.
 *
 * Each line is one element: `<ins>` for an added line, `<del>` for a removed
 * one, `<span>` for an unchanged one. Its classes are `diff_line`, one of
 * `diff_add`, `diff_remove`, and `diff_same`, and `diff_highlight` when the
 * `highlight` option matches it. Its attributes are the line numbers `data-a`
 * and `data-b`, without the one for a side it lacks, and inside a hunk
 * `data-hunk`. The markup has no `+` or `-`: `theme_diff.css` draws them, and
 * makes the gutters unselectable, so that copied text is only code.
 */
export const render_diff_unified_rows_html = (
	model: DiffRowSource,
	start: number,
	end: number,
	options: RenderDiffRowsOptions = {}
): string => {
	const [from, to] = clamp_range(model, start, end);
	const out: Array<string> = [];
	render_unified_rows(to_rows_context(model, options), from, to, out);
	return out.join('');
};

const render_split_rows = (ctx: RowsContext, start: number, end: number, out: Array<string>) => {
	const { model, intraline, line_numbers, hunks, pad } = ctx;
	const { lines, width } = model;
	model.prepare(start, end, { split: true, intraline });
	let h = find_hunk(hunks, start);
	let hunk = -1;

	const render_cell = (index: number, side: 'a' | 'b'): void => {
		if (index === -1) {
			out.push(
				hunk === -1
					? `<span class="diff_cell diff_${side} diff_spacer"></span>`
					: `<span class="diff_cell diff_${side} diff_spacer" data-hunk="${hunk}"></span>`
			);
			return;
		}
		const line = lines[index]!;
		const type = line.type;
		const close = type === 'same' ? '</span>' : side === 'a' ? '</del>' : '</ins>';
		out.push(
			type === 'same'
				? `<span class="diff_cell diff_${side} diff_same`
				: side === 'a'
					? '<del class="diff_cell diff_a diff_remove'
					: '<ins class="diff_cell diff_b diff_add',
			render_row_attrs(ctx, line, hunk),
			'>'
		);
		if (line_numbers) {
			const num = side === 'a' ? line.a_line : line.b_line;
			out.push(
				'<span class="diff_gutter" aria-hidden="true">',
				num === null ? pad : String(num).padStart(width),
				'</span>'
			);
		}
		push_text(out, line, model.fragment(index, side, intraline));
		out.push(close);
	};

	// the layout is described on `render_diff_split_rows_html`
	let i = start;
	while (i < end) {
		while (h < hunks.length && hunks[h]!.end <= i) h++;
		hunk = h < hunks.length && hunks[h]!.start <= i ? h : -1;
		const line = lines[i]!;
		if (line.type === 'same') {
			render_cell(i, 'a');
			render_cell(i, 'b');
			i++;
			continue;
		}
		const removes_start = i;
		while (i < end && lines[i]!.type === 'remove') i++;
		const adds_start = i;
		while (i < end && lines[i]!.type === 'add') i++;
		let r = removes_start;
		let c = adds_start;
		while (r < adds_start || c < i) {
			// the next pair, or both runs' ends when none is left
			let pair_r = r;
			let pair_c = i;
			for (; pair_r < adds_start; pair_r++) {
				const partner = model.partner(pair_r);
				if (partner !== -1 && partner < i) {
					pair_c = partner;
					break;
				}
			}
			const remove_count = pair_r - r;
			const add_count = pair_c - c;
			for (let k = 0; k < Math.max(remove_count, add_count); k++) {
				render_cell(k < remove_count ? r + k : -1, 'a');
				render_cell(k < add_count ? c + k : -1, 'b');
			}
			if (pair_r === adds_start) break;
			render_cell(pair_r, 'a');
			render_cell(pair_c, 'b');
			r = pair_r + 1;
			c = pair_c + 1;
		}
	}
};

/**
 * Renders rows `[start, end)` of a diff as side-by-side HTML, the split-view
 * sibling of `render_diff_unified_rows_html`, with the same options and
 * attributes. The output is a flat sequence of `diff_cell` elements for a
 * two-column grid: each visual row is an `a` cell, then a `b` cell, with the class
 * `diff_a` or `diff_b`. An unchanged line's two cells both carry `data-a` and
 * `data-b`.
 *
 * A selection down one column takes in both, so its copied text has each unchanged
 * line twice. To keep it in one, `theme_diff.css` makes the other side unselectable
 * while the `.code_diff` wrapper has `data-select-side="a"` or `"b"`, which
 * `CodeDiff` sets for a selection made with the mouse.
 *
 * Within a change, paired lines sit side by side and the unpaired lines between
 * two pairs are top-aligned. A side with no line in a row gets an empty
 * `diff_spacer` cell, which has no line numbers. A range that cuts through a
 * change lays out only the lines inside it. A line whose partner is outside the
 * range is placed as unpaired, but keeps its emphasis.
 */
export const render_diff_split_rows_html = (
	model: DiffRowSource,
	start: number,
	end: number,
	options: RenderDiffRowsOptions = {}
): string => {
	const [from, to] = clamp_range(model, start, end);
	const out: Array<string> = [];
	render_split_rows(to_rows_context(model, options), from, to, out);
	return out.join('');
};

/**
 * The default `expand_step`: how many lines an expand-up or expand-down control
 * reveals.
 */
export const DIFF_EXPAND_STEP = 20;

/**
 * A range of unchanged lines that an `elide: 'expand'` render shows as rows, by
 * `b` line number, 1-based and inclusive. Line numbers, unlike row indices,
 * mean the same in every source of the same diff, so a range still applies when
 * a source holding only hunks is replaced by one holding every line.
 */
export interface DiffExpandedRange {
	start: number;
	end: number;
}

/**
 * Which way an expand control reveals lines: `'down'` from the top of a
 * hidden region (continuing the rows above it), `'up'` from its bottom
 * (continuing the rows below it), or `'all'` of it.
 */
export type DiffExpandDirection = 'up' | 'down' | 'all';

/**
 * Returns `ranges` sorted, with overlapping and adjacent ones merged, bounds
 * rounded inward to whole lines, starts below 1 raised to 1, and empty or `NaN`
 * ranges dropped. An end past `Number.MAX_SAFE_INTEGER` is lowered to it, so
 * that `Infinity`, for the end of the file, survives `JSON.stringify`.
 */
export const normalize_diff_expanded = (
	ranges: ReadonlyArray<DiffExpandedRange>
): Array<DiffExpandedRange> => {
	const valid: Array<DiffExpandedRange> = [];
	for (const range of ranges) {
		const start = Math.max(1, Math.ceil(range.start));
		const end = Math.min(Number.MAX_SAFE_INTEGER, Math.floor(range.end));
		// `NaN` fails the comparison
		if (start <= end) valid.push({ start, end });
	}
	valid.sort((x, y) => x.start - y.start);
	const merged: Array<DiffExpandedRange> = [];
	for (const range of valid) {
		const last = merged[merged.length - 1];
		if (last !== undefined && range.start <= last.end + 1) {
			if (range.end > last.end) last.end = range.end;
		} else {
			merged.push(range);
		}
	}
	return merged;
};

/**
 * A piece of an elided region: rows `[start, end)` whose `a` and `b` numbers
 * both count up by one — a run the region can show — or, with `start`
 * equal to `end`, lines the source holds no rows for, which render as a
 * count. `b_start` through `b_end` are the piece's `b` lines; `b_end` is
 * `Infinity` for lines of unknown count.
 */
interface DiffGapPiece {
	start: number;
	end: number;
	b_start: number;
	b_end: number;
	count: number | null;
}

/**
 * An elided region: rows `[start, end)` of the source, possibly none, the
 * `b` lines `[b_start, b_end]` it stands for (`b_end` is `Infinity` when the
 * count is unknown), and its pieces in order. A full model's region with
 * rows is one run; a source holding only some of a region's rows has a
 * piece per run and per stretch of lines it lacks.
 */
interface DiffGap {
	start: number;
	end: number;
	b_start: number;
	b_end: number;
	count: number | null;
	pieces: Array<DiffGapPiece>;
}

/**
 * Returns the elided regions between `hunks` (and before the first and after
 * the last), skipping those with no lines.
 */
const find_gaps = (
	model: DiffRowSource,
	hunks: ReadonlyArray<Readonly<DiffRowRange>>
): Array<DiffGap> => {
	const { lines } = model;
	const gaps: Array<DiffGap> = [];
	const add = (start: number, end: number): void => {
		const count = model.elided_count(start, end);
		if (count === 0) return;
		const before = start > 0 ? model.b_through(start - 1) : 0;
		const b_start = before + 1;
		const b_end = count === null ? Infinity : before + count;
		const pieces: Array<DiffGapPiece> = [];
		const missing = (at: number, from: number, to: number): void => {
			if (from > to) return;
			pieces.push({
				start: at,
				end: at,
				b_start: from,
				b_end: to,
				count: to === Infinity ? null : to - from + 1
			});
		};
		// a region holding all of its lines is one run - every region of a full model - known
		// from its ends alone, since line numbers strictly increase: no walk over its rows
		if (count === end - start) {
			const first = lines[start]!;
			const last = lines[end - 1]!;
			if (
				first.b_line === b_start &&
				(last.b_line ?? 0) - b_start === count - 1 &&
				(last.a_line ?? 0) - (first.a_line ?? 0) === count - 1
			) {
				pieces.push({ start, end, b_start, b_end, count });
				gaps.push({ start, end, b_start, b_end, count, pieces });
				return;
			}
		}
		// the rows of an elided region are unchanged lines, numbered on both sides
		let next_b = b_start;
		let i = start;
		while (i < end) {
			const first = lines[i]!;
			let j = i + 1;
			while (
				j < end &&
				lines[j]!.b_line === lines[j - 1]!.b_line! + 1 &&
				lines[j]!.a_line === lines[j - 1]!.a_line! + 1
			) {
				j++;
			}
			missing(i, next_b, first.b_line! - 1);
			const run_b_end = lines[j - 1]!.b_line!;
			pieces.push({ start: i, end: j, b_start: first.b_line!, b_end: run_b_end, count: j - i });
			next_b = run_b_end + 1;
			i = j;
		}
		missing(end, next_b, b_end);
		gaps.push({ start, end, b_start, b_end, count, pieces });
	};
	let cursor = 0;
	for (const hunk of hunks) {
		add(cursor, hunk.start);
		cursor = hunk.end;
	}
	add(cursor, lines.length);
	return gaps;
};

/**
 * Returns `expanded` normalized (see `normalize_diff_expanded`) and clamped to
 * the elided regions of `model` for `context_lines`. The result keeps lines the
 * source holds no rows for, which render as a count. A region of unknown
 * length, after a patch's last hunk, keeps every line past its start.
 */
export const clamp_diff_expanded = (
	model: DiffRowSource,
	expanded: ReadonlyArray<DiffExpandedRange>,
	context_lines = 3
): Array<DiffExpandedRange> => {
	const ranges = normalize_diff_expanded(expanded);
	const out: Array<DiffExpandedRange> = [];
	let j = 0;
	for (const gap of find_gaps(model, model.hunk_ranges(context_lines))) {
		while (j < ranges.length && ranges[j]!.end < gap.b_start) j++;
		// a range can span several regions, so `j` stays for the next one
		for (let k = j; k < ranges.length && ranges[k]!.start <= gap.b_end; k++) {
			const start = Math.max(ranges[k]!.start, gap.b_start);
			const end = Math.min(ranges[k]!.end, gap.b_end);
			const last = out[out.length - 1];
			// regions either side of a hunk with no `b` lines are adjacent
			if (last !== undefined && start <= last.end + 1) last.end = end;
			else out.push({ start, end });
		}
	}
	return out;
};

const to_expand_step = (step: number | undefined): number =>
	step !== undefined && step >= 1 ? Math.floor(step) : DIFF_EXPAND_STEP;

/**
 * Returns the lines an expand control reveals, to add to `expanded` when it's
 * clicked. The control's count row gives the hidden region as `data-b-start`
 * and `data-b-end`.
 *
 * @param start - the region's first `b` line
 * @param end - the region's last `b` line
 * @param direction - the control's `data-expand`
 * @param step - lines revealed up or down, as `expand_step`
 */
export const diff_expand_range = (
	start: number,
	end: number,
	direction: DiffExpandDirection,
	step?: number
): DiffExpandedRange => {
	const n = to_expand_step(step);
	if (direction === 'down') return { start, end: Math.min(end, start + n - 1) };
	if (direction === 'up') return { start: Math.max(start, end - n + 1), end };
	return { start, end };
};

export interface DiffExpandLineOptions {
	/** @default 3 */
	context_lines?: number;
	/**
	 * The window's size — see `RenderDiffModelOptions.expand_step`.
	 *
	 * @default DIFF_EXPAND_STEP
	 */
	expand_step?: number;
}

/**
 * Returns the lines to reveal so an `elide: 'expand'` render shows `line` of
 * `side` with context: a window of `expand_step` lines centered on it, shifted
 * or shortened to stay inside the run of rows holding it. `null` when there's
 * nothing to reveal: the line is in a hunk, out of range, or among lines the
 * source holds no rows for. It doesn't know what's already in `expanded`.
 */
export const diff_expand_line_range = (
	model: DiffRowSource,
	side: 'a' | 'b',
	line: number,
	options: DiffExpandLineOptions = {}
): DiffExpandedRange | null => {
	if (!Number.isInteger(line)) return null;
	const { context_lines = 3, expand_step } = options;
	const n = to_expand_step(expand_step);
	const { lines } = model;
	for (const gap of find_gaps(model, model.hunk_ranges(context_lines))) {
		for (const run of gap.pieces) {
			if (run.start === run.end) continue;
			// a run numbers each side consecutively
			const first = side === 'a' ? lines[run.start]!.a_line! : run.b_start;
			if (line < first || line > first + (run.end - run.start) - 1) continue;
			const b_line = run.b_start + (line - first);
			const end = Math.min(run.b_end, Math.max(run.b_start, b_line - Math.floor(n / 2)) + n - 1);
			return { start: Math.max(run.b_start, end - n + 1), end };
		}
	}
	return null;
};

/** A piece of a whole-document render, as `render_diff_segments` returns it. */
export interface DiffSegment {
	/**
	 * Identifies the segment. Among renders of one source with the same options
	 * apart from `expanded`, equal keys are equal segments.
	 */
	readonly key: string;
	/**
	 * A `'hunk'`, a run of `'rows'` an elided region shows (all of it with
	 * `elide: 'none'`, or what `expanded` reveals with `'expand'`), or an
	 * `'elided'` region or the hidden part of one, rendered as `elide` says.
	 */
	readonly kind: 'hunk' | 'rows' | 'elided';
	/** The first row, an index into `DiffRowSource.lines`. */
	readonly start: number;
	/** The row after the last; equal to `start` for a count row without controls. */
	readonly end: number;
	readonly html: string;
}

export interface RenderDiffSegmentsOptions extends RenderDiffModelOptions {
	/**
	 * Whether to render side-by-side cells, as `render_diff_model_split_html`
	 * does, instead of unified rows.
	 *
	 * @default false
	 */
	split?: boolean;
}

const lines_label = (count: number): string => `${count} line${count === 1 ? '' : 's'}`;

const elided_summary = (count: number | null): string =>
	count === null ? 'unchanged lines' : `${count} unchanged line${count === 1 ? '' : 's'}`;

const render_count_row = (count: number | null): string =>
	`<div class="diff_skip">${elided_summary(count)}</div>`;

const render_expand_button = (direction: DiffExpandDirection, count: number): string => {
	const label = `Expand ${direction}: ${lines_label(count)}`;
	const glyph = direction === 'down' ? '↓' : direction === 'up' ? '↑' : '↕';
	return `<button type="button" class="diff_expand_${direction}" data-expand="${direction}" aria-label="${label}" title="${label}">${glyph}</button>`;
};

/**
 * Renders the count row of the hidden rows `[start, end)` of an elided run,
 * with its expand controls. Hidden rows no more than a step get only expand-all.
 * Otherwise there's also a down when rows come before them and an up when rows
 * come after, or both when the hidden rows are the whole file, as in an
 * unchanged one.
 */
const render_expand_row = (
	lines: ReadonlyArray<DiffLine>,
	start: number,
	end: number,
	step: number
): string => {
	const count = end - start;
	let controls = '';
	if (count > step) {
		const whole = start === 0 && end === lines.length;
		if (start > 0 || whole) controls += render_expand_button('down', step);
		if (end < lines.length || whole) controls += render_expand_button('up', step);
	}
	controls += render_expand_button('all', count);
	return `<div class="diff_skip diff_expand" data-b-start="${lines[start]!.b_line}" data-b-end="${lines[end - 1]!.b_line}">${controls}<span class="diff_expand_count">${elided_summary(count)}</span></div>`;
};

/**
 * Renders a diff whole, in keyed pieces that join to the HTML of
 * `render_diff_model_unified_html`, or with `split` of
 * `render_diff_model_split_html`. Each hunk is a segment, and so is each elided
 * region or piece of one, such as a run of revealed rows or a count row.
 *
 * A component that renders each segment with its own keyed `{@html}` replaces
 * only the segments an expansion changes. The split view's segments have to
 * stay children of one two-column grid.
 *
 * Pass the last render's segments as `previous` to reuse the ones whose keys
 * recur instead of rendering them. They have to come from the same source with
 * the same options apart from `expanded`, which isn't checked. Runs of revealed
 * rows keep the bounds they had, so newly revealed lines are segments of their
 * own.
 *
 * An expand control is a `<button data-expand>` whose value is a
 * `DiffExpandDirection`. It's inside a count row,
 * `<div class="diff_skip diff_expand">`, whose `data-b-start` and `data-b-end`
 * are the hidden `b` lines. On a click, add what `diff_expand_range` returns for
 * them to `expanded`. Lines the source holds no rows for are counted in a row
 * with no controls.
 */
export const render_diff_segments = (
	model: DiffRowSource,
	options: RenderDiffSegmentsOptions = {},
	previous?: ReadonlyArray<DiffSegment>
): Array<DiffSegment> => {
	const { elide = 'details', split = false, expanded } = options;
	const step = to_expand_step(options.expand_step);
	const ctx = to_rows_context(model, options);
	const render_rows = split ? render_split_rows : render_unified_rows;
	const segments: Array<DiffSegment> = [];

	// the previous render's segments are reused by key, and its runs of
	// revealed rows keep their bounds as cuts, so revealing more lines next to
	// a run renders only the new ones
	const reuse: Map<string, DiffSegment> = new Map();
	const cuts: Array<number> = [];
	if (previous) {
		for (const segment of previous) {
			reuse.set(segment.key, segment);
			if (segment.kind === 'rows') cuts.push(segment.start, segment.end);
		}
		cuts.sort((x, y) => x - y);
	}
	const push = (
		kind: DiffSegment['kind'],
		start: number,
		end: number,
		render: (out: Array<string>) => void
	): void => {
		const key = `${kind}:${start}-${end}`;
		const reused = reuse.get(key);
		if (reused) {
			segments.push(reused);
			return;
		}
		const out: Array<string> = [];
		render(out);
		segments.push(Object.freeze({ key, kind, start, end, html: out.join('') }));
	};
	const push_rows = (start: number, end: number): void => {
		push('rows', start, end, (out) => render_rows(ctx, start, end, out));
	};
	const push_revealed = (start: number, end: number): void => {
		let from = start;
		for (const cut of cuts) {
			if (cut <= from) continue;
			if (cut >= end) break;
			push_rows(from, cut);
			from = cut;
		}
		push_rows(from, end);
	};
	const push_details = (start: number, end: number, count: number | null): void => {
		push('elided', start, end, (out) => {
			out.push(`<details class="diff_skip"><summary>${elided_summary(count)}</summary>`);
			if (split) out.push('<div class="diff_split_rows">');
			render_rows(ctx, start, end, out);
			out.push(split ? '</div></details>' : '</details>');
		});
	};
	// lines with no rows still show how many they are, as a count row, since
	// there are no rows to expand or show
	const push_count = (at: number, count: number | null): void => {
		push('elided', at, at, (out) => out.push(render_count_row(count)));
	};

	const ranges = elide === 'expand' && expanded ? normalize_diff_expanded(expanded) : [];
	let j = 0;
	const render_run = (run: DiffGapPiece): void => {
		const { start, end } = run;
		let pos = start;
		while (j < ranges.length && ranges[j]!.end < run.b_start) j++;
		for (let k = j; k < ranges.length && ranges[k]!.start <= run.b_end; k++) {
			const revealed_start = start + Math.max(ranges[k]!.start, run.b_start) - run.b_start;
			const revealed_end = start + Math.min(ranges[k]!.end, run.b_end) - run.b_start + 1;
			if (pos < revealed_start) {
				const hidden_start = pos;
				push('elided', hidden_start, revealed_start, (out) =>
					out.push(render_expand_row(model.lines, hidden_start, revealed_start, step))
				);
			}
			push_revealed(revealed_start, revealed_end);
			pos = revealed_end;
		}
		if (pos < end) {
			const hidden_start = pos;
			push('elided', hidden_start, end, (out) =>
				out.push(render_expand_row(model.lines, hidden_start, end, step))
			);
		}
	};
	const render_gap = (gap: DiffGap): void => {
		if (elide === 'omit' || gap.start === gap.end) {
			push_count(gap.start, gap.count);
			return;
		}
		const { pieces } = gap;
		// a full model's region is one run, counted as the source counts it
		if (elide === 'details' && pieces.length === 1) {
			push_details(gap.start, gap.end, gap.count);
			return;
		}
		for (const piece of pieces) {
			if (piece.start === piece.end) push_count(piece.start, piece.count);
			else if (elide === 'none') push_rows(piece.start, piece.end);
			else if (elide === 'details') push_details(piece.start, piece.end, piece.count);
			else render_run(piece);
		}
	};

	const gaps = find_gaps(model, ctx.hunks);
	let g = 0;
	for (const hunk of ctx.hunks) {
		while (g < gaps.length && gaps[g]!.start <= hunk.start) render_gap(gaps[g++]!);
		push('hunk', hunk.start, hunk.end, (out) => render_rows(ctx, hunk.start, hunk.end, out));
	}
	while (g < gaps.length) render_gap(gaps[g++]!);
	return segments;
};

const render_model = (
	model: DiffRowSource,
	options: RenderDiffModelOptions,
	split: boolean
): string => {
	let html = '';
	for (const segment of render_diff_segments(model, { ...options, split })) html += segment.html;
	return html;
};

/**
 * Renders a diff whole as unified-view HTML: the hunks' rows, as
 * `render_diff_unified_rows_html` draws them, and the unchanged regions around
 * them as `elide` says. The caller supplies the wrapper,
 * `<div class="code_diff">`.
 */
export const render_diff_model_unified_html = (
	model: DiffRowSource,
	options: RenderDiffModelOptions = {}
): string => render_model(model, options, false);

/**
 * Renders a diff whole as side-by-side HTML, the split-view sibling of
 * `render_diff_model_unified_html`. A `<details>` or a count row is one element
 * among the cells, to span both columns, and a `<details>` nests its rows in a
 * `.diff_split_rows` grid. The caller supplies the wrapper,
 * `<div class="code_diff split">`.
 */
export const render_diff_model_split_html = (
	model: DiffRowSource,
	options: RenderDiffModelOptions = {}
): string => render_model(model, options, true);

const create_model_from_texts = (a: string, b: string, options: RenderDiffOptions): DiffModel => {
	const { lang, syntax_styler, max_cost } = options;
	return create_diff_model(
		create_diff_side(a, { lang, syntax_styler }),
		create_diff_side(b, { lang, syntax_styler }),
		{ max_cost }
	);
};

/**
 * Renders the diff of two texts whole as unified-view HTML (see
 * `render_diff_model_unified_html`). To reuse a lexed text across diffs, or to
 * supply the diff's lines, build the model with `create_diff_side` and
 * `create_diff_model`.
 */
export const render_diff_unified_html = (
	a: string,
	b: string,
	options: RenderDiffOptions = {}
): string => render_diff_model_unified_html(create_model_from_texts(a, b, options), options);

/**
 * Renders the diff of two texts whole as side-by-side HTML, the split-view
 * sibling of `render_diff_unified_html`.
 */
export const render_diff_split_html = (
	a: string,
	b: string,
	options: RenderDiffOptions = {}
): string => render_diff_model_split_html(create_model_from_texts(a, b, options), options);

/**
 * The part of an element `apply_diff_highlight` reads and writes, so it runs
 * on any DOM-like tree.
 */
export interface DiffHighlightRow {
	getAttribute(name: string): string | null;
	classList: { toggle(token: string, force?: boolean): boolean };
}

/**
 * Sets the `diff_highlight` class on the rows under `root` to match
 * `highlight`, as the renderers' `highlight` option would, without rendering
 * them again. Rows are found by their `data-a` and `data-b` attributes.
 */
export const apply_diff_highlight = (
	root: { querySelectorAll(selector: string): Iterable<DiffHighlightRow> },
	highlight: Array<DiffLineRange> | null | undefined
): void => {
	const ranges = highlight && highlight.length > 0 ? highlight : null;
	for (const row of root.querySelectorAll('[data-a], [data-b]')) {
		let on = false;
		if (ranges !== null) {
			const a = row.getAttribute('data-a');
			const b = row.getAttribute('data-b');
			on = is_highlighted(a === null ? null : Number(a), b === null ? null : Number(b), ranges);
		}
		row.classList.toggle('diff_highlight', on);
	}
};
