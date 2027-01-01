/**
 * The substrate of the per-language lexers (`lexer_json.ts`, `lexer_ts.ts`, …):
 * the event stream they emit, the renderers that turn it into HTML, and the
 * scanning helpers they share.
 *
 * Tokens are emitted as variable-length records into one `Int32Array`:
 *
 * - leaf:  `[type_id, start, end]` where `type_id > 0`
 * - open:  `[-type_id, start]` — opens a container token
 * - close: `[0, end]` — closes the innermost open container
 *
 * Untyped text is implicit — it's the gap between events, recovered from
 * offsets.
 *
 * @module
 */

export interface TokenTypeInfo {
	id: number;
	name: string;
	aliases: Array<string>;
	/** Space-separated CSS classes, e.g. `'token_null token_keyword'`. */
	classes: string;
	/** Precomputed HTML open tag, e.g. `'<span class="token_null token_keyword">'`. */
	open_tag: string;
	/**
	 * The whole rendered span of each one-char ASCII leaf of this type, indexed
	 * by char code, `''` where not yet rendered. `render_syntax_html` fills it
	 * as it meets them; `null` until the first.
	 */
	char_spans: Array<string> | null;
}

/**
 * An id space of interned token types. Ids are only meaningful against the
 * registry that interned them, which for a lexed text is `LexedSyntax.types`.
 */
export class TokenTypeRegistry {
	/**
	 * Interned infos indexed by id, for hot loops to index directly. Entry `0` is a
	 * placeholder, not a token type. Grow it only via `intern`.
	 */
	readonly infos: Array<TokenTypeInfo> = [
		// id 0 is reserved — it's the close-event tag
		{ id: 0, name: '', aliases: [], classes: '', open_tag: '', char_spans: null }
	];
	#ids: Map<string, number> = new Map();

	/**
	 * Interns a token type by name (+ optional aliases) and returns its id.
	 * Repeated calls with the same name and the same aliases in the same order
	 * return the same id.
	 */
	intern(name: string, alias?: string | Array<string>): number {
		const aliases = alias === undefined ? [] : Array.isArray(alias) ? alias : [alias];
		const key = name + '\x1F' + aliases.join('\x1F');
		const existing = this.#ids.get(key);
		if (existing !== undefined) return existing;
		let classes = 'token_' + name;
		for (const a of aliases) classes += ' token_' + a;
		const id = this.infos.length;
		// `join` rather than `+`: see `render_syntax_html` on flat strings
		const open_tag = ['<span class="', classes, '">'].join('');
		this.infos.push({ id, name, aliases, classes, open_tag, char_spans: null });
		this.#ids.set(key, id);
		return id;
	}
}

/**
 * The default registry. The built-in lexers intern into it when their modules
 * load, and a `SyntaxStyler` uses it unless given its own.
 */
export const token_types_global: TokenTypeRegistry = new TokenTypeRegistry();

/** Interns a token type into `token_types_global`, returning its id. */
export const token_type = (name: string, alias?: string | Array<string>): number =>
	token_types_global.intern(name, alias);

/**
 * A fixed table of ASCII words, each carrying an integer, that a span of text
 * is looked up in without slicing it out, so classifying every identifier of a
 * text allocates no strings. The integer is the lexer's to define: a kind, or a
 * kind with flag bits beside it.
 */
export class WordIndex {
	/** Candidates by `(first char code + length * 64) & 255`, checked by length then chars. */
	readonly #buckets: Array<Array<string> | undefined>;
	/** The words' values, parallel to `#buckets`. */
	readonly #values: Array<Array<number> | undefined>;
	readonly #max_len: number;

	/**
	 * @param words - `[word, value]` entries, such as the `Map` from `words_map`.
	 *   A repeated word keeps its last value.
	 * @throws Error if a word is empty or not ASCII, or a value isn't a non-zero
	 *   signed 32-bit integer
	 */
	constructor(words: Iterable<readonly [word: string, value: number]>) {
		let max_len = 0;
		const map = new Map(words);
		for (const [w, value] of map) {
			if (w === '') throw Error('empty word');
			for (let i = 0; i < w.length; i++) {
				if (w.charCodeAt(i) > 127) throw Error(`not an ASCII word: ${w}`);
			}
			if (value === 0 || (value | 0) !== value) {
				throw Error(`not a non-zero 32-bit integer for ${w}: ${value}`);
			}
			if (w.length > max_len) max_len = w.length;
		}
		this.#max_len = max_len;
		const buckets: Array<Array<string> | undefined> = Array.from({ length: 256 }, () => undefined);
		const values: Array<Array<number> | undefined> = Array.from({ length: 256 }, () => undefined);
		for (const [w, value] of map) {
			const slot = (w.charCodeAt(0) + w.length * 64) & 255;
			(buckets[slot] ??= []).push(w);
			(values[slot] ??= []).push(value);
		}
		// a pushed array keeps spare capacity; copies are exact-size
		this.#buckets = buckets.map((bucket) => bucket?.slice());
		this.#values = values.map((bucket) => bucket?.slice());
	}

	/**
	 * Returns the value of the word `text[start, end)` spells, or `0` when it is
	 * none of the table's.
	 */
	find(text: string, start: number, end: number): number {
		const len = end - start;
		if (len > this.#max_len) return 0;
		const c0 = text.charCodeAt(start);
		if (c0 > 127) return 0;
		const slot = (c0 + len * 64) & 255;
		const bucket = this.#buckets[slot];
		if (bucket === undefined) return 0;
		for (let b = 0; b < bucket.length; b++) {
			const w = bucket[b]!;
			if (w.length !== len) continue;
			let k = 1;
			while (k < len && w.charCodeAt(k) === text.charCodeAt(start + k)) k++;
			if (k === len) return this.#values[slot]![b]!;
		}
		return 0;
	}
}

/**
 * Builds a word→kind map from `[kind, words]` entries, where `words` is
 * separated by single spaces. A word in several entries keeps its last kind.
 */
export const words_map = (
	...entries: Array<[kind: number, words: string]>
): Map<string, number> => {
	const map: Map<string, number> = new Map();
	for (const [kind, words] of entries) {
		for (const word of words.split(' ')) map.set(word, kind);
	}
	return map;
};

/** A language as `SyntaxStyler.add_lang` registers it: its ids and its lexer. */
export interface SyntaxLang {
	/** Primary language id, e.g. `'ts'`. */
	id: string;
	/** Alternate ids resolving to this language, e.g. `['typescript']`. */
	aliases?: Array<string>;
	/**
	 * Lexes the `lexer`'s `[pos, end)` window, emitting token events. Must not throw,
	 * whatever the text: an error goes through to the caller of `lex_syntax`.
	 */
	lex: (lexer: Lexer) => void;
	/**
	 * Lexes from `lexer.pos` as `lex` does, but stops at the first `}` that closes
	 * no `{` of the region's own, for a host whose region ends at that brace
	 * (a Svelte `{expression}`). Returns the brace's index, or `-1` after lexing
	 * to `lexer.end` without meeting one. The lexer
	 * finds the brace as it tokenizes, so a brace in a string or comment doesn't
	 * count. Optional: a host falls back to finding the brace itself.
	 *
	 * With a `stop_word`, it also stops before that word where it stands alone
	 * outside every bracket of the region (the `as` of a Svelte `{#each}`), and
	 * returns the word's index instead; the host tells the two apart by the char
	 * there. A member name isn't the word: `then` doesn't stop at `promise.then`.
	 */
	lex_to_brace?: (lexer: Lexer, stop_word?: string) => number;
	/**
	 * Guesses what came before a snippet cut from a larger text — a diff
	 * hunk's lines without the rest of the file — so it lexes in the context
	 * it had there: the returned `prefix` (an opening `<script>` for a hunk
	 * inside one, say) is lexed before the snippet's lines and left out of
	 * the output. Consecutive snippets of one text call it in order, each
	 * given the `state` the previous call returned (`null` for the first), so
	 * a boundary one snippet shows carries to the next. Optional: without it
	 * a snippet lexes as a whole document. A wrong prefix mis-highlights lines
	 * a plain lex would have right, so it should guess only where the snippet's
	 * lines say enough.
	 */
	snippet_prefix?: (lines: ReadonlyArray<string>, state: unknown) => SyntaxSnippetPrefix;
}

/** What `SyntaxLang.snippet_prefix` returns. */
export interface SyntaxSnippetPrefix {
	/** Text to lex before the snippet: `''`, or lines ending in a newline. */
	prefix: string;
	/** Passed to the call for the next snippet of the same text. */
	state: unknown;
}

/** Returned by `Lexer.embed_to_brace` when it lexed nothing. */
export const EMBED_UNAVAILABLE = -2;

/** The result of lexing: the source text plus its flat event stream. */
export interface LexedSyntax {
	text: string;
	/**
	 * Event records in the format of `lexer.ts`, up to `events_len`. The array
	 * can be longer, and what is past that means nothing.
	 */
	events: Int32Array;
	events_len: number;
	/** The registry to resolve the type ids in `events` through. */
	types: TokenTypeRegistry;
}

/**
 * Bounds cross-language `embed` nesting. Embedding runs on the JS call stack
 * (each level re-enters a lexer's `lex`), and markdown fences can embed
 * markdown, so without a bound a few thousand unterminated `md` fences
 * overflow the stack. Past the cap the embedded region stays plain text. The
 * cap also keeps such a cascade linear: each level scans the rest of its window
 * for a closing fence.
 */
const MAX_EMBED_DEPTH = 64;

/**
 * The context a `SyntaxLang.lex` reads from and emits to: the text, the window
 * `[pos, end)` to lex, and the event buffer.
 *
 * `text` is the whole document even when the window is an embedded region, and
 * what is past `end` belongs to the host. A token must end by `end`, so check a
 * lookahead against it before taking the char into a token.
 *
 * Events must be emitted in document order, with containers balanced. The
 * emitters don't check: `validate_syntax_events` does, on the finished stream.
 */
export class Lexer {
	text = '';
	pos = 0;
	end = 0;
	/** Language registry for `embed` — set by `lex_syntax`. */
	langs: Map<string, SyntaxLang> | null = null;

	events: Int32Array;
	events_len = 0;

	/** Index of the leaf the next one may extend, or `-1`, as after an `open`, `close`, or embed. */
	#last_leaf = -1;

	#embed_depth = 0;

	/**
	 * The ts lexer's `advance_probe` caches for the next `>` and `)`, without which its
	 * heuristic scans can't succeed. They are kept from one embedded region to the next:
	 * many short regions in a text that lacks the char would each search the rest of it.
	 * They say nothing about what is before `probes_from`.
	 *
	 * @internal
	 */
	next_gt = -1;
	/** @internal */
	next_rparen = -1;
	/** @internal */
	probes_from = 0;
	/**
	 * Where the ts lexer's last failed regex scan of a line's rest ended.
	 *
	 * @internal
	 */
	regex_line_end = -1;
	/**
	 * A `/` between the last failed regex scan's own and this index starts no regex.
	 *
	 * @internal
	 */
	regex_dead_end = -1;
	/**
	 * The window end that the two fields above hold for. They are kept from one
	 * `lex_to_brace` to the next, so that many expressions on a line don't each scan the
	 * rest of it.
	 *
	 * @internal
	 */
	regex_end = -1;
	/**
	 * They say nothing about a `/` before this index.
	 *
	 * @internal
	 */
	regex_from = -1;
	/**
	 * The markup scanner's `advance_probe` caches, for the next `<`, `{`, and `&`, kept
	 * likewise. They say nothing about what is before `markup_probes_from`.
	 *
	 * @internal
	 */
	next_lt = -1;
	/** @internal */
	next_brace = -1;
	/** @internal */
	next_amp = -1;
	/** @internal */
	markup_probes_from = 0;

	/**
	 * One instance alive for the class's lifetime. V8 holds the hidden class of
	 * a `Lexer` only through live instances, and `lex_syntax` makes one per call,
	 * so without this one a major GC between calls clears the hidden class and
	 * discards the optimized lexer functions that embed it. Every field is
	 * declared in the class, so all instances share it. A static rather than a
	 * module variable: V8 frees a module variable that no function reads once the
	 * module has evaluated, and bundlers drop an unused export.
	 *
	 * @internal
	 */
	static readonly shape_anchor: Lexer = new Lexer();

	/**
	 * @param events - the buffer to emit into from index 0. When it fills,
	 *   `this.events` becomes a larger copy.
	 */
	constructor(events: Int32Array = new Int32Array(256)) {
		this.events = events;
	}

	/**
	 * The cold path of the emitters' capacity checks. An event grows the buffer at most
	 * once, so this makes room for the longest record, a leaf's 3 ints, however short
	 * the buffer.
	 */
	#grow(): void {
		const next = new Int32Array(Math.max(this.events.length * 2, this.events_len + 3));
		next.set(this.events);
		this.events = next;
	}

	/**
	 * Emits a leaf token. Empty spans are dropped; a leaf adjacent to a
	 * preceding leaf of the same type extends it instead, so runs like `});` become
	 * one span. An `open`, `close`, or embed between the two keeps them apart.
	 */
	leaf(type_id: number, start: number, end: number): void {
		if (start >= end) return;
		const i = this.#last_leaf;
		const { events } = this;
		if (i !== -1 && events[i] === type_id && events[i + 2] === start) {
			events[i + 2] = end;
			return;
		}
		if (this.events_len + 3 > this.events.length) this.#grow();
		const at = this.events_len;
		this.events[at] = type_id;
		this.events[at + 1] = start;
		this.events[at + 2] = end;
		this.events_len = at + 3;
		this.#last_leaf = at;
	}

	/** Opens a container token at `start`. Must be balanced by a later `close`. */
	open(type_id: number, start: number): void {
		if (this.events_len + 2 > this.events.length) this.#grow();
		const at = this.events_len;
		this.events[at] = -type_id;
		this.events[at + 1] = start;
		this.events_len = at + 2;
		this.#last_leaf = -1;
	}

	/** Closes the innermost open container at `end`. */
	close(end: number): void {
		if (this.events_len + 2 > this.events.length) this.#grow();
		const at = this.events_len;
		this.events[at] = 0;
		this.events[at + 1] = end;
		this.events_len = at + 2;
		this.#last_leaf = -1;
	}

	/**
	 * Lexes `[start, end)` with the language registered as `lang_id`,
	 * restoring this lexer's window afterward. Returns `false` (leaving the
	 * region as plain text) when the region is empty, the language isn't
	 * registered, or embedding is nested past `MAX_EMBED_DEPTH`.
	 */
	embed(lang_id: string, start: number, end: number): boolean {
		if (start >= end) return false;
		if (this.#embed_depth >= MAX_EMBED_DEPTH) return false;
		const lang = this.langs?.get(lang_id);
		if (!lang) return false;
		const prev_pos = this.pos;
		const prev_end = this.end;
		this.pos = start;
		this.end = end;
		// reset coalescing state so the guest's first leaf can't merge with a
		// leaf the host emitted just before the embedded region
		this.#last_leaf = -1;
		this.#embed_depth++;
		lang.lex(this);
		this.#embed_depth--;
		this.pos = prev_pos;
		this.end = prev_end;
		this.#last_leaf = -1;
		return true;
	}

	/**
	 * Lexes an embedded region that starts at `start` and ends at its closing
	 * `}`, somewhere before `end`, with the language registered under `lang_id`,
	 * which finds the brace through `SyntaxLang.lex_to_brace`. It restores this
	 * lexer's window afterward.
	 *
	 * Returns the brace's index, or `-1` when the region ran to `end` without one.
	 * With a `stop_word` the region also ends before that word at its top level,
	 * and the word's index is returned.
	 *
	 * Returns `EMBED_UNAVAILABLE` when nothing was lexed: the region is empty, the
	 * language is unregistered or has no `lex_to_brace`, or nesting is at
	 * `MAX_EMBED_DEPTH`.
	 */
	embed_to_brace(lang_id: string, start: number, end: number, stop_word?: string): number {
		if (start >= end) return EMBED_UNAVAILABLE;
		if (this.#embed_depth >= MAX_EMBED_DEPTH) return EMBED_UNAVAILABLE;
		const lex_to_brace = this.langs?.get(lang_id)?.lex_to_brace;
		if (lex_to_brace === undefined) return EMBED_UNAVAILABLE;
		const prev_pos = this.pos;
		const prev_end = this.end;
		this.pos = start;
		this.end = end;
		this.#last_leaf = -1;
		this.#embed_depth++;
		const close = lex_to_brace(this, stop_word);
		this.#embed_depth--;
		this.pos = prev_pos;
		this.end = prev_end;
		this.#last_leaf = -1;
		return close;
	}
}

/**
 * The largest scratch buffer kept between calls, in ints (1 MiB). A larger one,
 * grown for an outsized input, is left to its result.
 */
const SCRATCH_RETAIN_MAX = 1 << 18;

/**
 * The most frames a pooled machine of the ts or bash lexer keeps between calls. The rest,
 * made for an outsized input, are left to GC.
 *
 * @internal
 */
export const FRAMES_RETAIN_MAX = 256;

/**
 * The event buffer `lex_syntax` reuses when it has an int per char of the text,
 * because one made per call is off-heap memory that only a later GC frees. A lex
 * takes it for as long as it runs, so a re-entrant call (a custom lexer calling
 * `lex_syntax`) never writes into the outer call's buffer.
 */
let scratch_events: Int32Array | null = new Int32Array(256);

/**
 * Lexes `text` with `lang`, returning the flat event stream.
 *
 * The result is valid until the next `lex_syntax` call, whatever its `lang`,
 * which can overwrite its events. Use the result right away, or keep a copy
 * with `copy_lexed_syntax`.
 *
 * @param langs - registry used to resolve embedded languages by id; without it
 *   embedded regions stay plain text
 * @param types - token-type registry stamped on the result; must be the one
 *   `lang` (and any embedded language) interned its type ids into
 */
export const lex_syntax = (
	text: string,
	lang: SyntaxLang,
	langs?: Map<string, SyntaxLang>,
	types: TokenTypeRegistry = token_types_global
): LexedSyntax => {
	const scratch = scratch_events;
	scratch_events = null;
	// one int per source char holds most code's events, and the buffer grows if not
	const lexer = new Lexer(
		scratch !== null && scratch.length >= text.length
			? scratch
			: new Int32Array(text.length < 256 ? 256 : text.length)
	);
	lexer.text = text;
	lexer.end = text.length;
	lexer.langs = langs ?? null;
	lang.lex(lexer);
	const { events } = lexer;
	scratch_events = events.length <= SCRATCH_RETAIN_MAX ? events : scratch;
	return { text, events, events_len: lexer.events_len, types };
};

/**
 * Copies a lexed event stream out of the buffer `lex_syntax` reuses, sized to
 * `events_len`, for a result kept past the next lex.
 */
export const copy_lexed_syntax = (lexed: LexedSyntax): LexedSyntax => ({
	text: lexed.text,
	events: lexed.events.slice(0, lexed.events_len),
	events_len: lexed.events_len,
	types: lexed.types
});

/**
 * Escapes `text[from..to)` for HTML text content: `&` and `<`. A non-breaking
 * space becomes a regular one.
 */
const escape_html_slice = (text: string, from: number, to: number): string => {
	let out = '';
	let seg = from;
	for (let i = from; i < to; i++) {
		const c = text.charCodeAt(i);
		if (c === 38) {
			out += text.slice(seg, i) + '&amp;';
			seg = i + 1;
		} else if (c === 60) {
			out += text.slice(seg, i) + '&lt;';
			seg = i + 1;
		} else if (c === 160) {
			out += text.slice(seg, i) + ' ';
			seg = i + 1;
		}
	}
	return seg === from ? text.slice(from, to) : out + text.slice(seg, to);
};

/** The cold path of the renderer's one-char leaves: builds the span and caches it on its type. */
const fill_char_span = (info: TokenTypeInfo, c: number): string => {
	const spans = (info.char_spans ??= new Array<string>(128).fill(''));
	const escaped = c === 38 ? '&amp;' : c === 60 ? '&lt;' : String.fromCharCode(c);
	return (spans[c] = [info.open_tag, escaped, '</span>'].join(''));
};

/**
 * Renders a lexed event stream to HTML: a `<span>` with `TokenTypeInfo.classes`
 * per token, with `&` and `<` in the text escaped. Non-breaking spaces become
 * regular ones.
 */
export const render_syntax_html = (lexed: LexedSyntax): string => {
	// Appending makes a rope in V8, which the first read copies into one string at a
	// cost per piece. So the loop appends few pieces, and flat ones: an open tag built
	// with `+` would carry its own tree into the rope with every span.
	const { text, events, events_len } = lexed;
	const { infos } = lexed.types;
	let out = '';
	let pos = 0;
	let i = 0;
	// the next `&`, `<`, and nbsp at or after `pos`, and `escape_at`, the nearest of them
	let amp = -1;
	let lt = -1;
	let nbsp = -1;
	let escape_at = -1;
	for (;;) {
		if (escape_at < pos) {
			amp = advance_probe(text, amp, pos, '&');
			lt = advance_probe(text, lt, pos, '<');
			nbsp = advance_probe(text, nbsp, pos, '\u00a0');
			escape_at = amp < lt ? (amp < nbsp ? amp : nbsp) : lt < nbsp ? lt : nbsp;
		}
		if (i >= events_len) break;
		const tag = events[i]!;
		if (tag > 0) {
			const start = events[i + 1]!;
			const end = events[i + 2]!;
			const info = infos[tag]!;
			let c: number;
			if (end - start === 1 && (c = text.charCodeAt(start)) < 128) {
				if (start > pos) {
					out += escape_at < start ? escape_html_slice(text, pos, start) : text.slice(pos, start);
				}
				const spans = info.char_spans;
				let span: string;
				if (spans === null || (span = spans[c]!) === '') span = fill_char_span(info, c);
				out += span;
			} else if (escape_at < end) {
				if (start > pos) out += escape_html_slice(text, pos, start);
				out += info.open_tag + escape_html_slice(text, start, end) + '</span>';
			} else {
				if (start > pos) out += text.slice(pos, start);
				out += info.open_tag + text.slice(start, end) + '</span>';
			}
			pos = end;
			i += 3;
		} else {
			// an open at its start, or a close at its end
			const at = events[i + 1]!;
			if (at > pos) {
				out += escape_at < at ? escape_html_slice(text, pos, at) : text.slice(pos, at);
			}
			out += tag < 0 ? infos[-tag]!.open_tag : '</span>';
			pos = at;
			i += 2;
		}
	}
	if (pos < text.length) {
		out += escape_at < text.length ? escape_html_slice(text, pos, text.length) : text.slice(pos);
	}
	return out;
};

/**
 * An absolute `[start, end)` text range wrapped with mark tags by
 * `render_syntax_html_lines` and `render_syntax_html_line_range` — e.g. diff
 * intra-line emphasis.
 */
export interface SyntaxHtmlMark {
	start: number;
	end: number;
}

export interface RenderSyntaxHtmlLinesOptions {
	/**
	 * Sorted, non-empty, non-overlapping `[start, end)` ranges to wrap with
	 * the mark tags. Marks wrap text runs only — a mark crossing token or
	 * line boundaries is emitted as adjacent mark spans, cut at each
	 * boundary, so nesting always stays valid.
	 */
	marks?: Array<SyntaxHtmlMark>;
	/** @default '<mark>' */
	mark_open_tag?: string;
	/** @default '</mark>' */
	mark_close_tag?: string;
}

/**
 * The most containers a line's fragment reopens, the innermost ones. Without a bound
 * the output is nesting depth times lines, gigabytes for a few KB of `$(` lines. Real
 * code nests under ten deep.
 */
const MAX_REOPENED_SPANS = 64;

/**
 * Renders a lexed event stream to one HTML fragment per source line. Token
 * spans left open at a newline are closed there and reopened on the next line,
 * so every fragment is balanced HTML. Of containers nested more than 64 deep, only
 * the innermost 64 are reopened. Fragment `i` is line `i + 1` (1-based).
 *
 * Lines split at `\n`, which is not included; the `\r` of a `\r\n` stays in its
 * fragment. A text ending in `\n` yields a final fragment for the empty line
 * after it.
 */
export const render_syntax_html_lines = (
	lexed: LexedSyntax,
	options?: RenderSyntaxHtmlLinesOptions
): Array<string> => render_lines_from(lexed, options, 0, 0, [], -1);

/**
 * Where each line of a lexed text starts, and the renderer's state there:
 * what `render_syntax_html_line_range` resumes from. Built once per lexed
 * text by `create_syntax_line_index`; valid only with the same `LexedSyntax`,
 * so index a copy (`copy_lexed_syntax`) to keep both past the next lex.
 */
export interface SyntaxLineIndex {
	/**
	 * The start offset of each line; entry `i` is line `i + 1`, as in
	 * `render_syntax_html_lines`'s fragments.
	 */
	line_starts: Int32Array;
	/**
	 * Per line, the index in `events` of the first event not yet rendered at
	 * the line's start. When that event is a leaf that starts before the line,
	 * the leaf spans the line break and the line opens inside it.
	 */
	event_starts: Int32Array;
	/**
	 * The containers opened in the text, as a tree of parent pointers: node
	 * `n`'s type id is `container_types[n]` and its enclosing container is node
	 * `container_parents[n]`, `-1` at the top level. One node per open event,
	 * so the index is linear in the events however deep the nesting.
	 */
	container_types: Int32Array;
	container_parents: Int32Array;
	/**
	 * Per line, the innermost container open at the line's start, a node in
	 * `container_types`, or `-1` when none is.
	 */
	line_containers: Int32Array;
}

/**
 * Indexes a lexed text by line for `render_syntax_html_line_range`, in one
 * pass over its text's newlines and its events.
 */
export const create_syntax_line_index = (lexed: LexedSyntax): SyntaxLineIndex => {
	const { text, events, events_len } = lexed;
	const starts: Array<number> = [0];
	let nl = text.indexOf('\n');
	while (nl !== -1) {
		starts.push(nl + 1);
		nl = text.indexOf('\n', nl + 1);
	}
	const line_count = starts.length;
	const line_starts = new Int32Array(starts);
	const event_starts = new Int32Array(line_count);
	const line_containers = new Int32Array(line_count);
	const types: Array<number> = [];
	const parents: Array<number> = [];
	let current = -1;
	let i = 0;
	for (let l = 0; l < line_count; l++) {
		const p = starts[l]!;
		// render every event the line's start is past: a leaf that ends before
		// it, and an open or close before it — a close at `p` follows the
		// line break, so it renders on this line
		while (i < events_len) {
			const tag = events[i]!;
			if (tag > 0) {
				if (events[i + 2]! >= p) break;
				i += 3;
			} else if (tag < 0) {
				if (events[i + 1]! >= p) break;
				types.push(-tag);
				parents.push(current);
				current = types.length - 1;
				i += 2;
			} else {
				if (events[i + 1]! >= p) break;
				if (current !== -1) current = parents[current]!;
				i += 2;
			}
		}
		event_starts[l] = i;
		line_containers[l] = current;
	}
	return {
		line_starts,
		event_starts,
		container_types: new Int32Array(types),
		container_parents: new Int32Array(parents),
		line_containers
	};
};

/**
 * Renders the fragments of lines `[start, end)` — 0-based, so the result equals
 * `render_syntax_html_lines(lexed, options).slice(start, end)` — resuming at `start` from `index`
 * instead of rendering the lines before it. `start` and `end` are clamped to `0` and the line
 * count, so a negative one doesn't count from the end. Marks outside the range are skipped.
 */
export const render_syntax_html_line_range = (
	lexed: LexedSyntax,
	index: SyntaxLineIndex,
	start: number,
	end: number,
	options?: RenderSyntaxHtmlLinesOptions
): Array<string> => {
	const line_count = index.line_starts.length;
	const from = Math.max(0, Math.min(start, line_count));
	const to = Math.max(from, Math.min(end, line_count));
	if (from === to) return [];
	// the open containers, innermost first, then reversed to outermost first
	const stack: Array<number> = [];
	for (let n = index.line_containers[from]!; n !== -1; n = index.container_parents[n]!) {
		stack.push(index.container_types[n]!);
	}
	stack.reverse();
	return render_lines_from(
		lexed,
		options,
		index.line_starts[from]!,
		index.event_starts[from]!,
		stack,
		to - from
	);
};

/**
 * The line renderer's one pass, from line start offset `start_pos` with
 * events before `start_event` already rendered and `stack` the containers
 * open there, until `max_lines` lines are done (`-1` for the rest of the
 * text).
 *
 * @mutates stack - as containers open and close, so pass one of its own
 */
const render_lines_from = (
	lexed: LexedSyntax,
	options: RenderSyntaxHtmlLinesOptions | undefined,
	start_pos: number,
	start_event: number,
	stack: Array<number>,
	max_lines: number
): Array<string> => {
	const { text, events, events_len } = lexed;
	const { infos } = lexed.types;
	const marks = options?.marks;
	const mark_open = options?.mark_open_tag ?? '<mark>';
	const mark_close = options?.mark_close_tag ?? '</mark>';

	const lines: Array<string> = [];
	let cur = '';
	// open tag of the in-progress leaf, '' when none
	let leaf_tag = '';
	// the containers in `stack` before this index weren't reopened on the current line
	let reopened_from = 0;
	let mi = 0;
	let nl_probe = -1;
	let done = false;

	const close_spans = (): void => {
		if (leaf_tag !== '') cur += '</span>';
		for (let s = reopened_from; s < stack.length; s++) cur += '</span>';
	};
	const reopen_spans = (): void => {
		reopened_from = Math.max(0, stack.length - MAX_REOPENED_SPANS);
		for (let s = reopened_from; s < stack.length; s++) cur += infos[stack[s]!]!.open_tag;
		if (leaf_tag !== '') cur += leaf_tag;
	};

	// emits text[from, to) into the current line, splitting at newlines and
	// mark boundaries; marks never wrap tags, so they open and close within
	// one uninterrupted text run
	const emit_text = (from: number, to: number): void => {
		let i = from;
		let in_mark = false;
		while (i < to) {
			nl_probe = advance_probe(text, nl_probe, i, '\n');
			if (i === nl_probe) {
				close_spans();
				lines.push(cur);
				if (lines.length === max_lines) {
					done = true;
					return;
				}
				cur = '';
				reopen_spans();
				i++;
				continue;
			}
			if (marks) {
				while (mi < marks.length && marks[mi]!.end <= i) mi++;
				if (!in_mark && mi < marks.length && marks[mi]!.start <= i) {
					cur += mark_open;
					in_mark = true;
				}
			}
			let boundary = to;
			if (nl_probe < boundary) boundary = nl_probe;
			if (marks && mi < marks.length) {
				const m = marks[mi]!;
				if (in_mark) {
					if (m.end < boundary) boundary = m.end;
				} else if (m.start > i && m.start < boundary) {
					boundary = m.start;
				}
			}
			cur += escape_html_slice(text, i, boundary);
			i = boundary;
			if (in_mark && (i >= to || i === nl_probe || marks![mi]!.end <= i)) {
				cur += mark_close;
				in_mark = false;
			}
		}
	};

	reopen_spans();
	let pos = start_pos;
	let i = start_event;
	// a leaf spanning the line break the render starts at
	if (i < events_len && events[i]! > 0 && events[i + 1]! < pos) {
		const end = events[i + 2]!;
		leaf_tag = infos[events[i]!]!.open_tag;
		cur += leaf_tag;
		emit_text(pos, end);
		if (done) return lines;
		cur += '</span>';
		leaf_tag = '';
		pos = end;
		i += 3;
	}
	while (i < events_len) {
		const tag = events[i]!;
		if (tag > 0) {
			const start = events[i + 1]!;
			const end = events[i + 2]!;
			if (start > pos) {
				emit_text(pos, start);
				if (done) return lines;
			}
			leaf_tag = infos[tag]!.open_tag;
			cur += leaf_tag;
			emit_text(start, end);
			if (done) return lines;
			cur += '</span>';
			leaf_tag = '';
			pos = end;
			i += 3;
		} else if (tag < 0) {
			const start = events[i + 1]!;
			if (start > pos) {
				emit_text(pos, start);
				if (done) return lines;
			}
			cur += infos[-tag]!.open_tag;
			stack.push(-tag);
			pos = start;
			i += 2;
		} else {
			const end = events[i + 1]!;
			if (end > pos) {
				emit_text(pos, end);
				if (done) return lines;
			}
			stack.pop();
			if (stack.length >= reopened_from) cur += '</span>';
			else reopened_from = stack.length;
			pos = end;
			i += 2;
		}
	}
	if (pos < text.length) {
		emit_text(pos, text.length);
		if (done) return lines;
	}
	lines.push(cur);
	return lines;
};

/** A token's span, as `syntax_events_to_tokens` returns it. */
export interface SyntaxEventToken {
	/** The token type's `TokenTypeInfo.name`, without its aliases. */
	type: string;
	start: number;
	end: number;
}

/**
 * Flattens a lexed event stream to `SyntaxEventToken`s in document order
 * (containers precede their children).
 */
export const syntax_events_to_tokens = (lexed: LexedSyntax): Array<SyntaxEventToken> => {
	const { events, events_len } = lexed;
	const { infos } = lexed.types;
	const tokens: Array<SyntaxEventToken> = [];
	const stack: Array<SyntaxEventToken> = [];
	let i = 0;
	while (i < events_len) {
		const tag = events[i]!;
		if (tag > 0) {
			tokens.push({ type: infos[tag]!.name, start: events[i + 1]!, end: events[i + 2]! });
			i += 3;
		} else if (tag < 0) {
			const t: SyntaxEventToken = { type: infos[-tag]!.name, start: events[i + 1]!, end: -1 };
			tokens.push(t);
			stack.push(t);
			i += 2;
		} else {
			const t = stack.pop();
			if (t) t.end = events[i + 1]!;
			i += 2;
		}
	}
	return tokens;
};

/**
 * Validates a lexed event stream's structural invariants, returning a list of
 * human-readable issues (empty when valid): records well-formed, offsets
 * monotonic and in-bounds, containers balanced.
 */
export const validate_syntax_events = (lexed: LexedSyntax): Array<string> => {
	const { text, events, events_len } = lexed;
	const { infos } = lexed.types;
	const issues: Array<string> = [];
	const stack: Array<number> = [];
	let cursor = 0;
	let i = 0;
	while (i < events_len) {
		const tag = events[i]!;
		if (tag > 0) {
			if (i + 3 > events_len) {
				issues.push(`truncated leaf record at ${i}`);
				break;
			}
			const start = events[i + 1]!;
			const end = events[i + 2]!;
			if (tag >= infos.length) issues.push(`unknown type id ${tag} at ${i}`);
			if (start < cursor) issues.push(`leaf start ${start} overlaps cursor ${cursor} at ${i}`);
			if (end <= start) issues.push(`empty or inverted leaf [${start}, ${end}) at ${i}`);
			if (end > text.length) issues.push(`leaf end ${end} out of bounds at ${i}`);
			cursor = end;
			i += 3;
		} else if (tag < 0) {
			if (i + 2 > events_len) {
				issues.push(`truncated open record at ${i}`);
				break;
			}
			const start = events[i + 1]!;
			if (-tag >= infos.length) issues.push(`unknown type id ${-tag} at ${i}`);
			if (start < cursor) issues.push(`open start ${start} overlaps cursor ${cursor} at ${i}`);
			if (start > text.length) issues.push(`open start ${start} out of bounds at ${i}`);
			stack.push(start);
			cursor = start;
			i += 2;
		} else {
			if (i + 2 > events_len) {
				issues.push(`truncated close record at ${i}`);
				break;
			}
			const end = events[i + 1]!;
			const open_start = stack.pop();
			if (open_start === undefined) {
				issues.push(`close without open at ${i}`);
			} else if (end < open_start) {
				issues.push(`container inverted: open ${open_start}, close ${end} at ${i}`);
			}
			if (end < cursor) issues.push(`close end ${end} before cursor ${cursor} at ${i}`);
			if (end > text.length) issues.push(`close end ${end} out of bounds at ${i}`);
			cursor = end;
			i += 2;
		}
	}
	if (stack.length > 0) issues.push(`${stack.length} unclosed container(s)`);
	return issues;
};

// the flags of an ASCII char in `CHAR_FLAGS`
const CF_SPACE = 1;
const CF_IDENT_START = 2;
const CF_IDENT = 4;
const CF_WORD = 8;

const CHAR_FLAGS: Uint8Array = new Uint8Array(128);
for (let c = 48; c <= 57; c++) CHAR_FLAGS[c] = CF_IDENT | CF_WORD; // 0-9
for (let c = 65; c <= 90; c++) CHAR_FLAGS[c] = CF_IDENT_START | CF_IDENT | CF_WORD; // A-Z
for (let c = 97; c <= 122; c++) CHAR_FLAGS[c] = CF_IDENT_START | CF_IDENT | CF_WORD; // a-z
CHAR_FLAGS[36] = CF_IDENT_START | CF_IDENT; // $
CHAR_FLAGS[95] = CF_IDENT_START | CF_IDENT | CF_WORD; // _
CHAR_FLAGS[9] = CF_SPACE; // \t
CHAR_FLAGS[10] = CF_SPACE; // \n
CHAR_FLAGS[11] = CF_SPACE; // \v
CHAR_FLAGS[12] = CF_SPACE; // \f
CHAR_FLAGS[13] = CF_SPACE; // \r
CHAR_FLAGS[32] = CF_SPACE; // space

/**
 * ASCII whitespace: space, `\t`, `\n`, `\v`, `\f`, or `\r`. A non-breaking space
 * is an identifier char instead (see `is_ident`).
 */
export const is_space = (c: number): boolean => c < 128 && (CHAR_FLAGS[c]! & CF_SPACE) !== 0;

/**
 * Whether `word`, which must be lowercase ASCII letters, is at `text[from..]` in
 * any case. It takes no window end, so a match can run past one.
 */
export const matches_ci = (text: string, from: number, word: string): boolean => {
	for (let k = 0; k < word.length; k++) {
		if ((text.charCodeAt(from + k) | 0x20) !== word.charCodeAt(k)) return false;
	}
	return true;
};

export const is_digit = (c: number): boolean => c >= 48 && c <= 57;

export const is_upper = (c: number): boolean => c >= 65 && c <= 90;

export const is_ascii_alnum = (c: number): boolean =>
	(c >= 48 && c <= 57) || ((c | 0x20) >= 97 && (c | 0x20) <= 122);

/** A `\w` word char — ASCII letters, digits, and `_`. */
export const is_ascii_word = (c: number): boolean => c < 128 && (CHAR_FLAGS[c]! & CF_WORD) !== 0;

/** Whether `word` occurs in `text` with no `\w` word char on either side. */
export const includes_word = (text: string, word: string): boolean => {
	if (word === '') return false;
	for (let i = text.indexOf(word); i !== -1; i = text.indexOf(word, i + 1)) {
		if (
			(i === 0 || !is_ascii_word(text.charCodeAt(i - 1))) &&
			!is_ascii_word(text.charCodeAt(i + word.length))
		) {
			return true;
		}
	}
	return false;
};

export const is_hex_digit = (c: number): boolean =>
	(c >= 48 && c <= 57) || ((c | 0x20) >= 97 && (c | 0x20) <= 102);

/** Whether `c` can start an identifier: an `is_ident` char that isn't a digit. */
export const is_ident_start = (c: number): boolean =>
	c < 128 ? (CHAR_FLAGS[c]! & CF_IDENT_START) !== 0 : c >= 0xa0;

/**
 * Whether `c` can be in an identifier: an ASCII letter or digit, `_`, `$`, or any
 * code unit from U+00A0 up. That covers astral chars, whose surrogate halves are
 * in the range, but also lets in Unicode spaces and punctuation.
 */
export const is_ident = (c: number): boolean =>
	c < 128 ? (CHAR_FLAGS[c]! & CF_IDENT) !== 0 : c >= 0xa0;

/**
 * Scans an identifier starting at `from` (assumed to be an identifier start),
 * returning the exclusive end index.
 */
export const scan_ident = (text: string, from: number, end: number): number => {
	let i = from + 1;
	while (i < end && is_ident(text.charCodeAt(i))) i++;
	return i;
};

/**
 * Skips whitespace (including newlines) from `from`, returning the next
 * non-space index.
 */
export const skip_space = (text: string, from: number, end: number): number => {
	let i = from;
	while (i < end && is_space(text.charCodeAt(i))) i++;
	return i;
};

/**
 * Trims trailing whitespace from a `[from, to)` span, returning the new
 * exclusive end.
 */
export const trim_space_end = (text: string, from: number, to: number): number => {
	let end = to;
	while (end > from && is_space(text.charCodeAt(end - 1))) end--;
	return end;
};

/**
 * Returns the index of the first `needle` in `[from, end)`, or `-1`. An `indexOf`
 * checked against `end` afterward reads past the window, so an unclosed construct in
 * each of many small windows would search the whole text every time.
 */
export const index_within = (text: string, needle: string, from: number, end: number): number => {
	if (end >= text.length) return text.indexOf(needle, from);
	const at = text.slice(from, end).indexOf(needle);
	return at === -1 ? -1 : from + at;
};

/**
 * Returns the exclusive end of the content of the line at `i`: the index of the
 * next `\n`, or of the `\r` in a `\r\n`, or `end` when there is no `\n` before it.
 */
export const scan_to_line_end = (text: string, i: number, end: number): number => {
	const nl = index_within(text, '\n', i, end);
	if (nl === -1) return end;
	return nl > i && text.charCodeAt(nl - 1) === 13 ? nl - 1 : nl;
};

/**
 * Scans a block comment from the slash-star at `i`, returning the exclusive end,
 * or `end` when unterminated.
 */
export const scan_block_comment = (text: string, i: number, end: number): number => {
	const close = index_within(text, '*/', i + 2, end);
	return close === -1 ? end : close + 2;
};

/**
 * Scans a js-style line or block comment from the `/` at `i`, returning the exclusive
 * end, or `i` when none starts there.
 */
export const scan_js_comment = (text: string, i: number, end: number): number => {
	const c = i + 1 < end ? text.charCodeAt(i + 1) : 0;
	return c === 47
		? scan_to_line_end(text, i, end)
		: c === 42
			? scan_block_comment(text, i, end)
			: i;
};

/**
 * Skips a js-style quoted span from the quote at `from`, returning the index
 * after the closing quote. An unterminated span ends at `end`, or at a newline
 * before it for `'` and `"`. A newline after a backslash continues the span.
 * Templates span lines, and end at the first unescaped backtick, even one inside
 * a `${…}`.
 */
export const skip_quoted = (text: string, from: number, end: number, quote: number): number => {
	let i = from + 1;
	while (i < end) {
		const c = text.charCodeAt(i);
		if (c === 92) i += text.charCodeAt(i + 1) === 13 && text.charCodeAt(i + 2) === 10 ? 3 : 2;
		else if (c === quote) return i + 1;
		else if ((c === 10 || c === 13) && quote !== 96) return i;
		else i++;
	}
	return end;
};

/**
 * What `advance_probe` returns when the text has no further occurrence: past
 * the end of any string, since V8 caps string length below it. It is a small
 * integer rather than `Infinity` because a double stored in a probe cache gives
 * the cache a hidden class of its own, which is then lost to GC as
 * `Lexer.shape_anchor` describes.
 */
export const PROBE_NOT_FOUND = 0x3fffffff;

/**
 * Returns the next occurrence of `ch` at or after `from`, or `PROBE_NOT_FOUND`
 * when the text has no further one. It searches only when `cached` has fallen
 * behind `from`, which keeps repeated lookaheads for a rare `ch` linear in the
 * text.
 *
 * @param cached - what the previous call for the same text and `ch` returned,
 *   `-1` at first
 * @param from - must never move back between calls: an occurrence before `cached`
 *   would be missed
 */
export const advance_probe = (text: string, cached: number, from: number, ch: string): number => {
	if (cached >= from) return cached;
	const found = text.indexOf(ch, from);
	return found === -1 ? PROBE_NOT_FOUND : found;
};

/**
 * Returns the index of the `}` matching the `{` at `i`, skipping js-style strings,
 * templates, and comments, or `-1` when unbalanced within the window. It
 * doesn't recognize regex literals, so a brace or quote in one counts.
 */
export const scan_balanced_braces = (text: string, i: number, end: number): number => {
	let depth = 0;
	let j = i;
	while (j < end) {
		const c = text.charCodeAt(j);
		if (c === 123) {
			depth++;
			j++;
		} else if (c === 125) {
			depth--;
			if (depth === 0) return j;
			j++;
		} else if (c === 34 || c === 39 || c === 96) {
			j = skip_quoted(text, j, end, c);
		} else if (c === 47) {
			const comment_end = scan_js_comment(text, j, end);
			j = comment_end === j ? j + 1 : comment_end;
		} else {
			j++;
		}
	}
	return -1;
};
