import {
	advance_probe,
	includes_word,
	is_ascii_word,
	is_digit,
	is_space,
	scan_to_line_end,
	token_type,
	type Lexer,
	type SyntaxLang,
	type SyntaxSnippetPrefix
} from './lexer.ts';
import {
	lex_markup_construct,
	MARKUP_MODE_HTML,
	MARKUP_MODE_HTML_INLINE,
	scan_entity_end,
	start_markup_probes
} from './lexer_markup.ts';

/**
 * Markdown lexer — a line-oriented block scan (fences, headings, blockquotes,
 * lists, horizontal rules) with an inline scan per block (bold/italic/
 * strikethrough, inline code, links, entities, and raw markup through
 * `lexer_markup.ts`).
 *
 * It covers common Markdown rather than all of CommonMark. Every block but a
 * list item starts at column 0, a list item has a `-` or `*` marker, and a fence
 * is backticks. Ordered lists, `~~~` fences, setext headings, indented code,
 * tables, `<https://…>` autolinks, and backslash escapes other than of a backtick
 * aren't recognized. Their lines lex like any others: a `# comment` in a `~~~` fence is
 * a heading, and the `---` under a setext heading is an `hr`.
 *
 * Inline constructs end within their line, except raw markup in a paragraph, and code
 * spans, which end within their paragraph. One that crosses the end of a list item's or
 * a blockquote's line has a separate `inline_code` from there on. A
 * `<script>`, `<style>`, `<textarea>`, or `<title>` takes the content up to its closing
 * tag only where it starts its line. After other text it's a tag alone. The
 * inside of emphasis or a link's text isn't scanned for more of them, so a link in
 * bold is only bold.
 *
 * Resilience: an unterminated fence extends to the end of the window.
 *
 * @module
 */

const T_FENCED_CODE = token_type('fenced_code');
const T_CODE_FENCE = token_type('code_fence', 'punctuation');
const T_LANG_TS = token_type('lang_ts');
const T_LANG_JS = token_type('lang_js');
const T_LANG_CSS = token_type('lang_css');
const T_LANG_MARKUP = token_type('lang_markup');
const T_LANG_JSON = token_type('lang_json');
const T_LANG_SVELTE = token_type('lang_svelte');
const T_LANG_BASH = token_type('lang_bash');
const T_LANG_MD = token_type('lang_md');
const T_LANG_RUST = token_type('lang_rust');
const T_HEADING = token_type('heading');
const T_HEADING_PUNCTUATION = token_type('punctuation', 'heading_punctuation');
const T_BLOCKQUOTE = token_type('blockquote');
const T_BLOCKQUOTE_PUNCTUATION = token_type('punctuation', 'blockquote_punctuation');
const T_LIST = token_type('list');
const T_PUNCTUATION = token_type('punctuation');
const T_HR = token_type('hr', 'punctuation');
const T_LINK = token_type('link');
const T_LINK_TEXT_WRAPPER = token_type('link_text_wrapper');
const T_LINK_TEXT = token_type('link_text');
const T_LINK_PUNCTUATION = token_type('punctuation', 'link_punctuation');
const T_URL_WRAPPER = token_type('url_wrapper');
const T_URL = token_type('url');
const T_INLINE_CODE = token_type('inline_code', 'code');
const T_CODE_PUNCTUATION = token_type('punctuation', 'code_punctuation');
const T_CONTENT = token_type('content');
const T_BOLD = token_type('bold');
const T_ITALIC = token_type('italic');
const T_STRIKETHROUGH = token_type('strikethrough');
const T_ENTITY = token_type('entity');
const T_NAMED_ENTITY = token_type('entity', 'named_entity');

interface MdFenceLang {
	id: string;
	container: number;
}

/**
 * Fence info words → embedded language and the container type around it. A word
 * matches whole and in lowercase; any other leaves the fence's content plain.
 */
const FENCE_LANGS: Map<string, MdFenceLang> = new Map();
const add_fence_lang = (words: string, id: string, container: number): void => {
	for (const word of words.split(' ')) FENCE_LANGS.set(word, { id, container });
};
add_fence_lang('ts typescript', 'ts', T_LANG_TS);
add_fence_lang('js javascript', 'js', T_LANG_JS);
add_fence_lang('css', 'css', T_LANG_CSS);
add_fence_lang('html markup', 'markup', T_LANG_MARKUP);
add_fence_lang('json jsonc', 'json', T_LANG_JSON);
add_fence_lang('svelte', 'svelte', T_LANG_SVELTE);
add_fence_lang('sh bash shell', 'sh', T_LANG_BASH);
add_fence_lang('md markdown', 'md', T_LANG_MD);
add_fence_lang('rust rs', 'rust', T_LANG_RUST);

/** Whether `c` is an ASCII letter. No block marker starts with one. */
const is_ascii_letter = (c: number): boolean => (c | 0x20) >= 97 && (c | 0x20) <= 122;

/** Line-internal whitespace: a space or tab, where `is_space` includes newlines. */
const is_line_space = (c: number): boolean => c === 32 || c === 9;

const next_line_start = (text: string, from: number, end: number): number => {
	const nl = text.indexOf('\n', from);
	return nl === -1 || nl >= end ? end : nl + 1;
};

/** Returns the index of the first char in `[i, end)` that isn't a space or a tab, or `end`. */
const skip_line_space = (text: string, i: number, end: number): number => {
	let j = i;
	while (j < end && is_line_space(text.charCodeAt(j))) j++;
	return j;
};

/** Whether `[from, to)` contains any non-space char. */
const has_inline_content = (text: string, from: number, to: number): boolean => {
	for (let i = from; i < to; i++) {
		if (!is_line_space(text.charCodeAt(i))) return true;
	}
	return false;
};

// what a line is, from `md_line_kind`
const LINE_TEXT = 0;
const LINE_BLANK = 1;
const LINE_FENCE = 2;
const LINE_HEADING = 3;
const LINE_QUOTE = 4;
const LINE_HR = 5;
const LINE_LIST = 6;

/** Returns which block the line `[ls, le)` starts, or `LINE_TEXT` for none. */
const md_line_kind = (text: string, ls: number, le: number): number => {
	if (ls >= le) return LINE_BLANK;
	const c = text.charCodeAt(ls);
	if (is_ascii_letter(c)) return LINE_TEXT;

	if (c === 96 && is_md_fence_open(text, ls, le)) return LINE_FENCE;

	// heading — 1-6 `#`s, then whitespace, then content
	if (c === 35) {
		let h = ls + 1;
		while (h < le && h - ls < 6 && text.charCodeAt(h) === 35) h++;
		if (
			h < le &&
			text.charCodeAt(h) !== 35 &&
			is_line_space(text.charCodeAt(h)) &&
			has_inline_content(text, h + 1, le)
		) {
			return LINE_HEADING;
		}
	}

	// blockquote — col-0 `>` with content
	if (c === 62 && has_inline_content(text, ls + 1, le)) return LINE_QUOTE;

	// horizontal rule — a col-0 line of 3+ identical `-`/`*`/`_`
	if (c === 45 || c === 42 || c === 95) {
		let k = ls;
		while (k < le && text.charCodeAt(k) === c) k++;
		if (k === le && k - ls >= 3) return LINE_HR;
	}

	// list item — optional indent, `-`/`*` marker, whitespace, content
	const m = skip_line_space(text, ls, le);
	if (m === le) return LINE_BLANK;
	const mc = text.charCodeAt(m);
	if (
		(mc === 45 || mc === 42) &&
		m + 1 < le &&
		is_line_space(text.charCodeAt(m + 1)) &&
		has_inline_content(text, m + 2, le)
	) {
		return LINE_LIST;
	}
	return LINE_TEXT;
};

/**
 * Returns where a line's text starts, past its indentation and any `>`, list, and
 * number markers.
 */
const skip_line_markers = (text: string, ls: number, le: number): number => {
	let i = skip_line_space(text, ls, le);
	while (i < le) {
		const c = text.charCodeAt(i);
		let j = i + 1;
		if (c !== 62) {
			if (is_digit(c)) {
				while (j < le && is_digit(text.charCodeAt(j))) j++;
				const d = text.charCodeAt(j++);
				if (d !== 46 && d !== 41) return i; // . )
			} else if (c !== 45 && c !== 42 && c !== 43) {
				return i; // not - * +
			}
			if (j < le && !is_line_space(text.charCodeAt(j))) return i;
		}
		i = skip_line_space(text, j, le);
	}
	return le;
};

/**
 * Whether the line `[ls, le)` can't continue the paragraph before it, by its `kind` and
 * by the markers of the blocks that otherwise lex as text: numbered items, `+` items,
 * indented fences, `~~~` fences, the `===` under a heading, and empty headings. `quoted`
 * is for a paragraph in a blockquote, whose lines can each have the `>`.
 */
const ends_md_paragraph = (
	text: string,
	ls: number,
	le: number,
	kind: number,
	quoted: boolean
): boolean => {
	if (kind !== LINE_TEXT && !(quoted && kind === LINE_QUOTE)) return true;
	let i = skip_line_space(text, ls, le);
	if (text.charCodeAt(i) === 62) {
		if (!quoted) return true;
		i = skip_line_space(text, i + 1, le);
		if (i === le) return true;
	}
	return (
		skip_line_markers(text, i, le) !== i ||
		is_any_fence_open(text, i, le) ||
		is_run_line(text, i, le, 61, le) || // ===
		is_run_line(text, i, le, 35, i + 6) // a heading with no text
	);
};

/** Whether the line from `i` is a run of `code` that ends by `max_end`, and then only blanks. */
const is_run_line = (
	text: string,
	i: number,
	le: number,
	code: number,
	max_end: number
): boolean => {
	if (i >= le || text.charCodeAt(i) !== code) return false;
	const run_end = scan_run(text, i, le, code);
	return run_end <= max_end && skip_line_space(text, run_end, le) === le;
};

/** Whether `i` starts a run of three or more backticks or tildes that can open a fence. */
const is_any_fence_open = (text: string, i: number, le: number): boolean =>
	text.startsWith('~~~', i) || is_md_fence_open(text, i, le);

/** Returns the exclusive end of the run of `code` that starts at `i`. */
const scan_run = (text: string, i: number, end: number, code: number): number => {
	let j = i + 1;
	while (j < end && text.charCodeAt(j) === code) j++;
	return j;
};

/** Whether the char at `i` has an odd number of backslashes before it. */
const is_escaped = (text: string, i: number, from: number): boolean => {
	let j = i - 1;
	while (j >= from && text.charCodeAt(j) === 92) j--;
	return ((i - j) & 1) === 0;
};

/**
 * The longest run of backticks that can open a code span. A run that has no closing one
 * scans the rest of its paragraph for it, once per length, since `MdScanCache` keeps what
 * was searched. So the cap is what bounds a paragraph's scans.
 */
const MAX_CODE_SPAN_RUN = 32;

/**
 * Returns the index of the run of backticks that closes the code span whose opening run
 * is `[i, run_end)` on the line that ends at `line_end`, or `-1` when it opens none. The
 * run has the same length and is in the same paragraph.
 */
const find_code_span_close = (
	text: string,
	i: number,
	run_end: number,
	line_end: number,
	end: number,
	cache: MdScanCache
): number => {
	const len = run_end - i;
	if (len > MAX_CODE_SPAN_RUN) return -1;
	const { unclosed_from, unclosed_to } = cache;
	if (run_end >= unclosed_from[len]! && line_end <= unclosed_to[len]!) return -1;
	let limit = line_end;
	let j = run_end;
	while (true) {
		j = text.indexOf('`', j);
		if (j === -1) {
			limit = end;
			break;
		}
		if (j >= limit) {
			// the rest of the paragraph matters only to a span that its line doesn't close
			if (limit !== line_end || !cache.wraps) break;
			if (cache.paragraph_end < line_end) {
				cache.paragraph_end = scan_md_paragraph(text, line_end, end, cache.quoted);
			}
			limit = cache.paragraph_end;
			if (j >= limit) break;
		}
		const close_end = scan_run(text, j, limit, 96);
		if (close_end - j === len) return j;
		j = close_end;
	}
	unclosed_from[len] = run_end;
	unclosed_to[len] = limit;
	return -1;
};

/** Returns the end of the last line of the paragraph that has a line ending at `le`. */
const scan_md_paragraph = (text: string, le: number, end: number, quoted: boolean): number => {
	let last = le;
	while (true) {
		const ls = next_line_start(text, last, end);
		if (ls >= end) return last;
		const next_le = scan_to_line_end(text, ls, end);
		if (ends_md_paragraph(text, ls, next_le, md_line_kind(text, ls, next_le), quoted)) return last;
		last = next_le;
	}
};

/**
 * Returns the index of the first `ds`, whose char is `code`, in `[from, line_end)` and
 * outside code spans, which bind tighter than emphasis, or `-1`.
 */
const find_emphasis_delimiter = (
	text: string,
	from: number,
	line_end: number,
	code: number,
	ds: string,
	end: number,
	cache: MdScanCache
): number => {
	const at = text.indexOf(ds, from);
	if (at === -1 || at >= line_end) return -1;
	cache.backtick = advance_probe(text, cache.backtick, from, '`');
	if (cache.backtick >= at) return at; // no code span comes before it
	let j = from;
	while (j < line_end) {
		const c = text.charCodeAt(j);
		if (c === code) return j;
		if (c !== 96 || is_escaped(text, j, from)) {
			j++;
			continue;
		}
		const run_end = scan_run(text, j, line_end, 96);
		const close = find_code_span_close(text, j, run_end, line_end, end, cache);
		j = close === -1 ? run_end : close + run_end - j;
	}
	return -1;
};

/**
 * Lexes an emphasis form at the delimiter `code` at `i` — the double form
 * (`**`/`__`/`~~`) into `double_type`, falling back to the single form
 * (`*`/`_`) into `italic` when allowed. Matching rules: the interior is
 * free of the delimiter char, except in code spans, with non-space first/last
 * chars; `_` forms require word boundaries outside. Returns the next scan position.
 */
const lex_md_emphasis = (
	l: Lexer,
	i: number,
	line_end: number,
	code: number,
	ds: string,
	double_type: number,
	word_boundary: boolean,
	allow_single: boolean,
	cache: MdScanCache
): number => {
	const { text, end } = l;
	if (word_boundary && is_ascii_word(text.charCodeAt(i - 1))) return i + 1;
	if (text.charCodeAt(i + 1) === code) {
		// double form — interior is [i+2, k), closer [k, k+2)
		const k = find_emphasis_delimiter(text, i + 2, line_end, code, ds, end, cache);
		if (
			k !== -1 &&
			k + 1 < line_end &&
			k > i + 2 &&
			text.charCodeAt(k + 1) === code &&
			!is_space(text.charCodeAt(i + 2)) &&
			!is_space(text.charCodeAt(k - 1)) &&
			(!word_boundary || !is_ascii_word(text.charCodeAt(k + 2)))
		) {
			l.open(double_type, i);
			l.leaf(T_PUNCTUATION, i, i + 2);
			l.leaf(T_PUNCTUATION, k, k + 2);
			l.close(k + 2);
			return k + 2;
		}
		if (!allow_single) return i + 1;
	}
	if (!allow_single) return i + 1;
	// single form — interior is [i+1, k)
	const k = find_emphasis_delimiter(text, i + 1, line_end, code, ds, end, cache);
	if (
		k > i + 1 &&
		!is_space(text.charCodeAt(i + 1)) &&
		!is_space(text.charCodeAt(k - 1)) &&
		(!word_boundary || !is_ascii_word(text.charCodeAt(k + 1)))
	) {
		l.open(T_ITALIC, i);
		l.leaf(T_PUNCTUATION, i, i + 1);
		l.leaf(T_PUNCTUATION, k, k + 1);
		l.close(k + 1);
		return k + 1;
	}
	return i + 1;
};

/**
 * The scan's `advance_probe` caches for a link's `]` and `)`. One spans the whole
 * window. Uncached, or cached only per line, a document with an unclosed `[x](` on every line would search ahead from
 * each one, O(n²) in all.
 */
interface MdScanCache {
	rbracket: number;
	rparen: number;
	/** The next backtick. */
	backtick: number;
	/**
	 * The end of the paragraph that holds the line being lexed, when that's past the
	 * line's end. Found when a code span needs it.
	 */
	paragraph_end: number;
	/**
	 * By length, where the last search for a closing run that found none started, and where it
	 * ended, which is the end of the line, the paragraph, or the text. An escaped backtick
	 * splits a run, so many openers can have a length that no later run has.
	 */
	unclosed_from: Int32Array;
	unclosed_to: Int32Array;
	/** Whether a code span on the line can close on a later one. */
	wraps: boolean;
	/** Whether the line's paragraph is in a blockquote. */
	quoted: boolean;
	/** The closing run of the code span that the last line left open, or `-1`. */
	span_close: number;
	/** The exclusive end of that run. */
	span_end: number;
	/** The length of the run that opened a fence the lexer doesn't recognize, or `0`. */
	fence_len: number;
	/** That run's char. */
	fence_char: number;
}

/**
 * Lexes a `[text](url)` link at the `[` at `i`, returning the next scan
 * position (`i + 1` when it isn't a link). Constraints: text interior free of
 * `[`/`]`, url interior free of `)`, both line-bounded and non-empty, `(`
 * immediately after `]`.
 */
const lex_md_link = (l: Lexer, i: number, line_end: number, cache: MdScanCache): number => {
	const { text } = l;
	cache.rbracket = advance_probe(text, cache.rbracket, i + 1, ']');
	const rb = cache.rbracket;
	if (rb >= line_end || rb === i + 1) return i + 1;
	const lb2 = text.indexOf('[', i + 1);
	if (lb2 !== -1 && lb2 < rb) return i + 1;
	if (text.charCodeAt(rb + 1) !== 40) return i + 1;
	cache.rparen = advance_probe(text, cache.rparen, rb + 2, ')');
	const cp = cache.rparen;
	if (cp >= line_end || cp === rb + 2) return i + 1;
	l.open(T_LINK, i);
	l.open(T_LINK_TEXT_WRAPPER, i);
	l.leaf(T_LINK_PUNCTUATION, i, i + 1);
	l.leaf(T_LINK_TEXT, i + 1, rb);
	l.leaf(T_LINK_PUNCTUATION, rb, rb + 1);
	l.close(rb + 1);
	l.open(T_URL_WRAPPER, rb + 1);
	l.leaf(T_LINK_PUNCTUATION, rb + 1, rb + 2);
	l.leaf(T_URL, rb + 2, cp);
	l.leaf(T_LINK_PUNCTUATION, cp, cp + 1);
	l.close(cp + 1);
	l.close(cp + 1);
	return cp + 1;
};

/** Whether only spaces and tabs are before `i` on its line. */
const is_first_on_line = (text: string, i: number): boolean => {
	let j = i - 1;
	while (j >= 0 && is_line_space(text.charCodeAt(j))) j--;
	return j < 0 || text.charCodeAt(j) === 10;
};

/**
 * Lexes the part of a code span in `[from, to)`: with its opening run up to `open_end`
 * when that's past `from`, and its closing run when that's before `to`.
 */
const lex_md_code_span = (
	l: Lexer,
	from: number,
	open_end: number,
	close: number,
	to: number
): void => {
	l.open(T_INLINE_CODE, from);
	if (open_end > from) l.leaf(T_CODE_PUNCTUATION, from, open_end);
	const content_end = Math.min(close, to);
	if (content_end > open_end) l.leaf(T_CONTENT, open_end, content_end);
	if (close < to) l.leaf(T_CODE_PUNCTUATION, close, to);
	l.close(to);
};

/** The chars that start an inline construct in `lex_md_inline`. It skips any other. */
const MD_INLINE_START = new Uint8Array(128);
for (const c of '<&`*_~[') MD_INLINE_START[c.charCodeAt(0)] = 1;

/**
 * The inline scan — bold/italic/strikethrough, inline code, links, entities,
 * and raw markup constructs, over `[from, to)`. Markup constructs are
 * allowed to extend to `construct_end` (the window end in paragraph context,
 * so multi-line tags/comments/script regions work; the line end inside block
 * containers, so container nesting stays valid), and so are code spans, which leave
 * their rest to the next line's scan in a container. Returns the final position,
 * which exceeds `to` only when a paragraph construct spanned lines.
 */
const lex_md_inline = (
	l: Lexer,
	from: number,
	to: number,
	construct_end: number,
	cache: MdScanCache
): number => {
	const { text } = l;
	let i = from;
	let line_end = to;
	if (cache.span_close !== -1) {
		// the rest of a code span from the line before
		const { span_close, span_end } = cache;
		i = skip_line_space(text, i, line_end);
		const part_end = span_end > construct_end ? line_end : span_end;
		lex_md_code_span(l, i, i, span_close, part_end);
		i = part_end;
		if (part_end === span_end) cache.span_close = -1;
		if (i > line_end) line_end = scan_to_line_end(text, i, construct_end);
	}
	while (i < line_end) {
		const c = text.charCodeAt(i);
		if (c > 127 || MD_INLINE_START[c] === 0) {
			i++;
			continue;
		}
		if (c === 60) {
			// < — raw markup construct. A `<script>` named in a sentence is only a tag: one
			// takes the lines after it only where it starts its line
			const mode = is_first_on_line(text, i) ? MARKUP_MODE_HTML : MARKUP_MODE_HTML_INLINE;
			i = lex_markup_construct(l, i, construct_end, mode);
			if (i > line_end) line_end = scan_to_line_end(text, i, construct_end);
			continue;
		}
		if (c === 38) {
			// & — entity
			const entity_end = scan_entity_end(text, i, line_end);
			if (entity_end === -1) {
				i++;
			} else {
				l.leaf(text.charCodeAt(i + 1) === 35 ? T_ENTITY : T_NAMED_ENTITY, i, entity_end);
				i = entity_end;
			}
			continue;
		}
		if (c === 96) {
			// ` — a code span, to the next run of as many backticks
			if (i > from && text.charCodeAt(i - 1) === 92 && is_escaped(text, i, from)) {
				i++;
				continue;
			}
			if (text.charCodeAt(i + 1) !== 96) {
				// most spans: one backtick, closed by the next on the line
				const at = text.indexOf('`', i + 1);
				if (at !== -1 && at < line_end && text.charCodeAt(at + 1) !== 96) {
					l.open(T_INLINE_CODE, i);
					l.leaf(T_CODE_PUNCTUATION, i, i + 1);
					l.leaf(T_CONTENT, i + 1, at);
					l.leaf(T_CODE_PUNCTUATION, at, at + 1);
					l.close(at + 1);
					i = at + 1;
					continue;
				}
			}
			const run_end = scan_run(text, i, line_end, 96);
			const close = find_code_span_close(text, i, run_end, line_end, l.end, cache);
			if (close === -1) {
				i = run_end;
				continue;
			}
			const span_end = close + run_end - i;
			if (span_end > construct_end) {
				lex_md_code_span(l, i, run_end, close, line_end);
				cache.span_close = close;
				cache.span_end = span_end;
				return line_end;
			}
			lex_md_code_span(l, i, run_end, close, span_end);
			i = span_end;
			if (i > line_end) line_end = scan_to_line_end(text, i, construct_end);
			continue;
		}
		if (c === 42) {
			// *
			i = lex_md_emphasis(l, i, line_end, 42, '*', T_BOLD, false, true, cache);
			continue;
		}
		if (c === 95) {
			// _
			i = lex_md_emphasis(l, i, line_end, 95, '_', T_BOLD, true, true, cache);
			continue;
		}
		if (c === 126) {
			// ~
			i = lex_md_emphasis(l, i, line_end, 126, '~', T_STRIKETHROUGH, false, false, cache);
			continue;
		}
		if (c === 91) {
			// [
			i = lex_md_link(l, i, line_end, cache);
			continue;
		}
		i++;
	}
	return i;
};

/**
 * Whether the line `[ls, le)` opens a fence: three or more backticks at its
 * start and none after them, so a line starting with a triple-backtick code span
 * doesn't.
 */
const is_md_fence_open = (text: string, ls: number, le: number): boolean => {
	let i = ls;
	while (i < le && text.charCodeAt(i) === 96) i++;
	if (i - ls < 3) return false;
	while (i < le && text.charCodeAt(i) !== 96) i++;
	return i === le;
};

/**
 * Lexes a fenced code block from the opening backticks at `ls` (`is_md_fence_open`),
 * returning the position after the block. The close fence is a col-0 line of
 * ≥ the opening count of backticks, with only spaces and tabs after them; an
 * unterminated fence extends to the window end. Known info words embed their
 * language inside a `lang_*` container; unknown/absent info leaves the content
 * plain.
 */
const lex_md_fence = (l: Lexer, ls: number, le: number, next: number, end: number): number => {
	const { text } = l;
	let bt = ls;
	while (bt < le && text.charCodeAt(bt) === 96) bt++;
	const count = bt - ls;
	// info word — immediately after the backticks, ending at whitespace or the
	// line end
	let w = bt;
	while (w < le && !is_line_space(text.charCodeAt(w))) w++;
	const lang = w > bt ? FENCE_LANGS.get(text.slice(bt, w)) : undefined;

	// find the close fence line
	let close_ls = -1;
	let close_le = end;
	let search = next;
	while (search < end) {
		const sle = scan_to_line_end(text, search, end);
		if (text.charCodeAt(search) === 96) {
			let b2 = search;
			while (b2 < sle && text.charCodeAt(b2) === 96) b2++;
			if (b2 - search >= count && !has_inline_content(text, b2, sle)) {
				close_ls = search;
				close_le = sle;
				break;
			}
		}
		search = next_line_start(text, search, end);
	}

	l.open(T_FENCED_CODE, ls);
	l.leaf(T_CODE_FENCE, ls, le);
	const content_start = le; // includes the newline
	const content_end = close_ls === -1 ? end : close_ls;
	if (lang !== undefined && content_end > content_start) {
		l.open(lang.container, content_start);
		l.embed(lang.id, content_start, content_end);
		l.close(content_end);
	}
	if (close_ls === -1) {
		l.close(end);
		return end;
	}
	l.leaf(T_CODE_FENCE, close_ls, close_le);
	l.close(close_le);
	return next_line_start(text, close_le, end);
};

/**
 * Whether the line `[ls, le)` is in, opens, or closes a fence that isn't lexed as one: a
 * `~~~` one, or one in a list item or a blockquote. A stray backtick in its code would
 * otherwise pair with one lines below.
 */
const track_unlexed_fence = (text: string, ls: number, le: number, cache: MdScanCache): boolean => {
	if (is_ascii_letter(text.charCodeAt(ls))) return cache.fence_len !== 0;
	const i = skip_line_markers(text, ls, le);
	const c = text.charCodeAt(i);
	if (cache.fence_len === 0) {
		if ((c !== 96 && c !== 126) || !is_any_fence_open(text, i, le)) return false;
		cache.fence_len = scan_run(text, i, le, c) - i;
		cache.fence_char = c;
	} else if (c === cache.fence_char) {
		const run_end = scan_run(text, i, le, c);
		if (run_end - i >= cache.fence_len && !has_inline_content(text, run_end, le)) {
			cache.fence_len = 0;
		}
	}
	return true;
};

/**
 * Lexes the line `[ls, le)`, or the whole of a fence or multi-line markup
 * construct that starts on it, returning the next scan position. `next` is the
 * start of the following line.
 */
const lex_md_line = (
	l: Lexer,
	ls: number,
	le: number,
	next: number,
	end: number,
	cache: MdScanCache
): number => {
	const { text } = l;
	const kind = md_line_kind(text, ls, le);
	if (kind === LINE_FENCE) {
		cache.fence_len = 0;
		return lex_md_fence(l, ls, le, next, end);
	}
	if (kind === LINE_HR) {
		l.leaf(T_HR, ls, le);
		return next;
	}

	cache.quoted = kind === LINE_QUOTE;
	const in_fence = track_unlexed_fence(text, ls, le, cache);
	// a line that starts with a `|` is a table row, whose cells end on it
	cache.wraps = kind !== LINE_HEADING && !in_fence && text.charCodeAt(ls) !== 124;

	if (kind === LINE_TEXT) {
		// paragraph text — markup constructs may span lines
		const after = lex_md_inline(l, ls, le, end, cache);
		return next_line_start(text, after > le ? after : le, end);
	}
	if (kind === LINE_BLANK) return next;

	// a container of one line, with a marker
	let marker_end = ls;
	let type = T_BLOCKQUOTE;
	let punctuation = T_BLOCKQUOTE_PUNCTUATION;
	if (kind === LINE_QUOTE) {
		marker_end = ls + 1;
	} else if (kind === LINE_HEADING) {
		marker_end = scan_run(text, ls, le, 35);
		type = T_HEADING;
		punctuation = T_HEADING_PUNCTUATION;
	} else {
		marker_end = skip_line_space(text, ls, le) + 1;
		type = T_LIST;
		punctuation = T_PUNCTUATION;
	}
	l.open(type, ls);
	l.leaf(punctuation, ls, marker_end);
	lex_md_inline(l, marker_end, le, le, cache);
	l.close(le);
	return next;
};

const lex_md = (l: Lexer): void => {
	const { text, end } = l;
	// one cache for the whole document scan — see `MdScanCache`
	const cache: MdScanCache = {
		rbracket: -1,
		rparen: -1,
		backtick: -1,
		paragraph_end: -1,
		unclosed_from: new Int32Array(MAX_CODE_SPAN_RUN + 1),
		unclosed_to: new Int32Array(MAX_CODE_SPAN_RUN + 1).fill(-1),
		wraps: false,
		quoted: false,
		span_close: -1,
		span_end: -1,
		fence_len: 0,
		fence_char: 0
	};
	start_markup_probes(l);
	let i = l.pos;
	while (i < end) {
		const le = scan_to_line_end(text, i, end);
		if (le === i) {
			// blank line
			i = next_line_start(text, i, end);
			continue;
		}
		i = lex_md_line(l, i, le, next_line_start(text, i, end), end, cache);
	}
	l.markup_probes_from = end;
	l.pos = end;
};

/**
 * Returns a fence line's marker run and info word, or `null` for a line
 * that isn't one: up to three spaces, three or more backticks or tildes,
 * then the info string's first word. After a backtick marker the info string
 * can't hold a backtick.
 */
const parse_snippet_fence = (line: string): { marker: string; info: string } | null => {
	let i = 0;
	while (i < 3 && line.charCodeAt(i) === 32) i++;
	const c = line.charCodeAt(i);
	if (c !== 96 && c !== 126) return null; // ` ~
	let j = i;
	while (line.charCodeAt(j) === c) j++;
	if (j - i < 3) return null;
	if (c === 96 && line.includes('`', j)) return null;
	let k = j;
	while (is_space(line.charCodeAt(k))) k++;
	let e = k;
	while (e < line.length && !is_space(line.charCodeAt(e))) e++;
	return { marker: line.slice(i, j), info: line.slice(k, e) };
};

const SHELL_LINE_STARTS = ['$ ', 'cd ', 'npm ', 'gro ', 'cargo ', 'git '];

/** Whether `line` starts, past indentation, like a shell command. */
const is_shell_line = (line: string): boolean => {
	const t = line.trimStart();
	if (SHELL_LINE_STARTS.some((s) => t.startsWith(s))) return true;
	if (!t.startsWith('export ')) return false;
	// `export NAME=`, an uppercase name
	let i = 7;
	while (i < t.length) {
		const c = t.charCodeAt(i);
		if (!((c >= 65 && c <= 90) || c === 95)) break; // A-Z _
		i++;
	}
	return i > 7 && t.charCodeAt(i) === 61; // =
};

/** Whether `text` has a `use name::` path, `name` lowercase. */
const has_rust_use = (text: string): boolean => {
	for (let i = text.indexOf('use '); i !== -1; i = text.indexOf('use ', i + 1)) {
		if (i > 0 && is_ascii_word(text.charCodeAt(i - 1))) continue;
		let j = i + 4;
		while (j < text.length) {
			const c = text.charCodeAt(j);
			if (!((c >= 97 && c <= 122) || c === 95)) break; // a-z _
			j++;
		}
		if (j > i + 4 && text.startsWith('::', j)) return true;
	}
	return false;
};

/**
 * Guesses the language of a fence's lines, for a snippet that closes a
 * fence it doesn't show the opener of.
 */
const guess_fence_lang = (lines: ReadonlyArray<string>): string => {
	if (lines.some(is_shell_line)) return 'sh';
	const text = lines.join('\n');
	if (
		['fn', 'let mut', 'impl', 'pub fn'].some((w) => includes_word(text, w)) ||
		has_rust_use(text)
	) {
		return 'rust';
	}
	if (['<script', '</', '{#if', '{#each'].some((s) => text.includes(s))) return 'svelte';
	return 'ts';
};

/**
 * Returns the fence open after `lines`, as its opener line with a newline
 * (`''` for none), given `start` open before them.
 */
const fence_after = (lines: ReadonlyArray<string>, start: string): string => {
	let open = start;
	for (const line of lines) {
		const fence = parse_snippet_fence(line);
		if (!fence) continue;
		if (open === '') {
			open = line + '\n';
			continue;
		}
		const opener = parse_snippet_fence(open)!.marker;
		if (
			fence.info === '' &&
			fence.marker.charCodeAt(0) === opener.charCodeAt(0) &&
			fence.marker.length >= opener.length
		) {
			open = '';
		}
	}
	return open;
};

/**
 * Markdown's `snippet_prefix`. The snippet's first fence line decides:
 *
 * - With an info string it opens a fence, so none was open before.
 * - When the previous snippets left a fence open, the snippet starts in it.
 * - When they left none, a bare one that ends a run of lines (text before it, a
 *   blank line or the snippet's end after) closes a fence whose opener isn't
 *   shown, with a language guessed from the lines. Any other opens a plain block.
 *
 * Without a fence line, the snippet is in whatever fence the previous ones left
 * open. Only fences a snippet showed carry to the next.
 */
const md_snippet_prefix = (lines: ReadonlyArray<string>, state: unknown): SyntaxSnippetPrefix => {
	const carried = (state as string | null) ?? '';
	let prefix = carried;
	for (let i = 0; i < lines.length; i++) {
		const fence = parse_snippet_fence(lines[i]!);
		if (!fence) continue;
		if (fence.info !== '') prefix = '';
		else if (carried === '') {
			const before = lines[i - 1];
			const after = lines[i + 1];
			const closes =
				before !== undefined &&
				before.trim() !== '' &&
				(after === undefined || after.trim() === '');
			prefix = closes ? fence.marker + guess_fence_lang(lines) + '\n' : '';
		}
		break;
	}
	return { prefix, state: fence_after(lines, prefix) };
};

/**
 * Markdown, registered as `md` and `markdown`.
 *
 * A fence's content is styled when the word right after its backticks is one that
 * `FENCE_LANGS` lists, such as `ts`, and that language is registered. Any other
 * word leaves it plain, even the id of a language you registered.
 */
export const lexer_md: SyntaxLang = {
	id: 'md',
	aliases: ['markdown'],
	lex: lex_md,
	snippet_prefix: md_snippet_prefix
};
