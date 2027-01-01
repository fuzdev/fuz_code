import {
	advance_probe,
	index_within,
	is_ascii_alnum,
	is_ascii_word,
	is_digit,
	is_hex_digit,
	includes_word,
	is_space,
	matches_ci,
	scan_js_comment,
	skip_quoted,
	skip_space,
	token_type,
	type Lexer,
	type SyntaxLang,
	type SyntaxSnippetPrefix
} from './lexer.ts';

/**
 * HTML/XML lexer, and the scanner `lexer_svelte.ts` builds on. The dialects
 * differ by a `MarkupLexMode`. HTML has rawtext elements (`script`, `style`),
 * RCDATA elements (`textarea`, `title`), and css and js embedded in `style=` and
 * `on*=` attributes. XML has none of these.
 *
 * The structure of the containers:
 *
 * - A tag is a `tag` container holding a second `tag` for its `<name` opener,
 *   then its attributes and its closer. The name stays plain text but for a `ns:`
 *   prefix, which is a `namespace`.
 * - An `attr_value` spans the `=` and the quotes.
 * - A `special_attr` wraps a whole `style=` or `on*=` attribute.
 * - A `script` or `style` container is an element's content, without its tags.
 *
 * Resilience: unterminated comments, processing instructions, doctypes,
 * CDATA sections, tags, quoted attribute values, and rawtext regions all
 * extend to the end of the window.
 *
 * @module
 */

const T_COMMENT = token_type('comment');
const T_PROCESSING_INSTRUCTION = token_type('processing_instruction');
const T_DOCTYPE = token_type('doctype');
const T_CDATA = token_type('cdata');
const T_TAG = token_type('tag');
const T_TAG_PUNCTUATION = token_type('punctuation', 'tag_punctuation');
const T_NAMESPACE = token_type('namespace');
const T_ATTR_NAME = token_type('attr_name');
const T_ATTR_VALUE = token_type('attr_value');
const T_ATTR_EQUALS = token_type('punctuation', 'attr_equals');
const T_ATTR_QUOTE = token_type('punctuation', 'attr_quote');
const T_NAMED_ENTITY = token_type('entity', 'named_entity');
const T_ENTITY = token_type('entity');
const T_SPECIAL_ATTR = token_type('special_attr');
const T_SCRIPT = token_type('script');
const T_STYLE = token_type('style');
const T_LANG_JS = token_type('lang_js');
const T_LANG_CSS = token_type('lang_css');
const T_VALUE_JS = token_type('value', ['js', 'lang_js']);
const T_VALUE_CSS = token_type('value', ['css', 'lang_css']);
const T_PUNCTUATION = token_type('punctuation');

/**
 * Dialect configuration for the shared markup scanner — how html, xml, and
 * svelte differ.
 */
export interface MarkupLexMode {
	/**
	 * HTML's own syntax: a tag name starts with an ASCII letter, a comment also ends
	 * at `--!>` and at the `>` of `<!-->` and `<!--->`, `textarea` and `title` hold RCDATA,
	 * and `style=` and `on*=` attributes embed css and js.
	 */
	html: boolean;
	/**
	 * Language embedded in `<script>` rawtext regions (resolved through the
	 * lexer registry at lex time), or null to disable rawtext regions
	 * entirely, `<style>` and RCDATA ones included (xml).
	 */
	script_embed: string | null;
	/**
	 * Container type id wrapping script content — `lang_js` for html,
	 * `lang_ts` for svelte. Unused when `script_embed` is null.
	 */
	script_container: number;
	/**
	 * Lexes a `{…}` expression at `from`, returning the position after it. `full`
	 * enables the forms allowed only outside tags: blocks and declaration tags.
	 * Null for html and xml: having one is what makes the mode svelte's, with its
	 * attribute values, `|modifier`s, and JS-style comments between attributes.
	 */
	lex_expression: ((l: Lexer, from: number, end: number, full: boolean) => number) | null;
}

/**
 * The html dialect mode, for a lexer that hands raw markup in its text to
 * `lex_markup_construct`.
 */
export const MARKUP_MODE_HTML: MarkupLexMode = {
	html: true,
	script_embed: 'js',
	script_container: T_LANG_JS,
	lex_expression: null
};

/**
 * `MARKUP_MODE_HTML` without rawtext and RCDATA regions, for a tag inside a line of
 * text, where a `<script>` or a `<title>` takes no content with it.
 */
export const MARKUP_MODE_HTML_INLINE: MarkupLexMode = {
	html: true,
	script_embed: null,
	script_container: 0,
	lex_expression: null
};

const MODE_XML: MarkupLexMode = {
	html: false,
	script_embed: null,
	script_container: 0,
	lex_expression: null
};

/**
 * A tag-name char — anything except whitespace, `>`, `/`, `=`, `$`, `<`, `%`
 * (`$` and `%` are excluded to keep template syntax such as `<%= x %>` inert).
 */
const is_tag_name_char = (c: number): boolean =>
	!is_space(c) && c !== 62 && c !== 47 && c !== 61 && c !== 36 && c !== 60 && c !== 37;

const is_ascii_letter = (c: number): boolean => (c | 0x20) >= 97 && (c | 0x20) <= 122;

/** Ends an attribute name — whitespace, `>`, `/`, `=`. */
const is_attr_name_end = (c: number): boolean => is_space(c) || c === 62 || c === 47 || c === 61;

/** Ends an unquoted html attribute value — whitespace, `>`. */
const is_unquoted_value_end = (c: number): boolean => is_space(c) || c === 62;

/**
 * Ends an unquoted svelte attribute value — whitespace, `>`, quotes, `=`, `<`, a
 * backtick. A `/>` ends one too.
 */
const is_unquoted_svelte_value_end = (c: number): boolean =>
	is_unquoted_value_end(c) || c === 34 || c === 39 || c === 61 || c === 60 || c === 96;

/**
 * Starts a forward scan of the `lexer`'s window, which can call `lex_markup_construct`
 * at each `<`. Forgets the `lexer`'s markup probes when the host went back, and keeps
 * them otherwise: without them, input dense in one of `<`, `{`, and `&` but lacking
 * another searches the document's tail per construct, or per window, which is quadratic
 * in document size. The scan sets `Lexer.markup_probes_from` to the window's end after it.
 */
export const start_markup_probes = (lexer: Lexer): void => {
	if (lexer.pos < lexer.markup_probes_from) {
		lexer.next_lt = lexer.next_brace = lexer.next_amp = -1;
	}
	lexer.markup_probes_from = lexer.pos;
};

/**
 * Scans an entity reference at the `&` at `i`, returning its exclusive end or
 * -1. Accepts a named form (1–8 case-insensitive alphanumerics, `&…;`) and a
 * numeric form (`&#…;` or `&#x…;`, 1–8 hex digits allowed in both). Names aren't
 * looked up, and longer ones such as `&rightarrow;` don't match.
 */
export const scan_entity_end = (text: string, i: number, end: number): number => {
	let j = i + 1;
	const numeric = j < end && text.charCodeAt(j) === 35; // #
	if (numeric) {
		j++;
		if (j < end && (text.charCodeAt(j) | 0x20) === 120) j++; // x
	}
	const digits_start = j;
	const is_wanted = numeric ? is_hex_digit : is_ascii_alnum;
	while (j < end && j - digits_start < 8 && is_wanted(text.charCodeAt(j))) j++;
	if (j === digits_start) return -1;
	if (j < end && text.charCodeAt(j) === 59) return j + 1; // ;
	return -1;
};

/**
 * Emits entity leaves found in `[from, to)`. `<` is not special here — this
 * runs over plain text runs, RCDATA regions, and attribute-value contents.
 */
const lex_markup_entities = (l: Lexer, from: number, to: number): void => {
	const { text } = l;
	let i = from;
	while (i < to) {
		l.next_amp = advance_probe(text, l.next_amp, i, '&');
		const amp = l.next_amp;
		if (amp >= to) return;
		const entity_end = scan_entity_end(text, amp, to);
		if (entity_end === -1) {
			i = amp + 1;
			continue;
		}
		l.leaf(text.charCodeAt(amp + 1) === 35 ? T_ENTITY : T_NAMED_ENTITY, amp, entity_end);
		i = entity_end;
	}
};

/**
 * Detects a `style` or `on*` attribute name (case-insensitive), returning the
 * embed language id or `null`.
 */
const special_attr_lang = (text: string, from: number, to: number): string | null => {
	const len = to - from;
	if (len === 5 && matches_ci(text, from, 'style')) return 'css';
	if (len >= 3 && matches_ci(text, from, 'on')) {
		for (let k = from + 2; k < to; k++) {
			if (!is_ascii_word(text.charCodeAt(k))) return null;
		}
		return 'js';
	}
	return null;
};

/** The most chars `find_half_typed_end` looks through, so that a long line stays linear. */
const MAX_HALF_TYPED_SCAN = 1000;

/**
 * Returns where a quoted attribute value ends when the `{` at `open` in it is half-typed, as in
 * `class="a {b" onclick={c}>`, or `end` when it isn't. The quote then opens a string that the
 * line doesn't close, where those of `{a ? "b" : "c"}` come in pairs before the `}`. It reads
 * no regexes or comments, so an odd quote in one, after a `quote` or as one, ends a finished
 * value early, as in `"{a("b").replace(/'/g, "")}"`.
 */
const find_half_typed_end = (text: string, open: number, end: number, quote: number): number => {
	const limit = Math.min(end, open + MAX_HALF_TYPED_SCAN);
	let first = -1;
	let depth = 0;
	let i = open + 1;
	while (i < limit) {
		const c = text.charCodeAt(i);
		if (c === 10) return end;
		if (c === 34 || c === 39 || c === 96) {
			if (c === quote && first === -1) first = i;
			const after = skip_quoted(text, i, limit, c);
			if (after === i + 1 || text.charCodeAt(after - 1) !== c) {
				return first === -1 || (after === limit && limit < end) ? end : first;
			}
			i = after;
			continue;
		}
		if (c === 123) depth++;
		else if (c === 125 && depth-- === 0) return end;
		i++;
	}
	return end;
};

/**
 * Lexes the svelte-mode attribute value whose `=` is at `eq` and whose content
 * starts at `from`, returning the position after it. `quote` is its opening
 * quote's char, or 0 for an unquoted value. The value's end is found while
 * lexing, since a quote or a space inside a `{…}` doesn't end it.
 */
const lex_markup_expression_value = (
	l: Lexer,
	eq: number,
	from: number,
	end: number,
	quote: number,
	lex_expression: NonNullable<MarkupLexMode['lex_expression']>
): number => {
	const { text } = l;
	l.open(T_ATTR_VALUE, eq);
	l.leaf(T_ATTR_EQUALS, eq, eq + 1);
	if (quote !== 0) l.leaf(T_ATTR_QUOTE, from - 1, from);
	let i = from;
	let run_start = i;
	// a leading `/` is content even before a `>`, as in `<a href=/>`
	if (quote === 0 && i < end && text.charCodeAt(i) === 47) i++;
	while (true) {
		let c = 0;
		while (i < end) {
			c = text.charCodeAt(i);
			if (
				c === 123 ||
				(quote === 0
					? is_unquoted_svelte_value_end(c) ||
						(c === 47 && i + 1 < end && text.charCodeAt(i + 1) === 62)
					: c === quote)
			) {
				break;
			}
			i++;
		}
		lex_markup_entities(l, run_start, i);
		if (i >= end) break;
		if (c !== 123) {
			if (quote !== 0) {
				l.leaf(T_ATTR_QUOTE, i, i + 1);
				i++;
			}
			break;
		}
		const expression_end = quote === 0 ? end : find_half_typed_end(text, i, end, quote);
		i = lex_expression(l, i, expression_end, false);
		run_start = i;
	}
	l.close(i);
	return i;
};

/**
 * Emits an html or xml attribute value container `[eq, value_end)` —
 * `attr_equals`, the quotes, and the content: entities for plain values, or
 * (for `style=`/`on*=` special attrs) a `value` container embedding
 * `embed_lang`. The `value` container appears only when the content is non-empty
 * and doesn't start with whitespace. An opening quote is at `value_start`, just before
 * the content, and a closing one just after it, before `value_end`.
 */
const lex_markup_attr_value = (
	l: Lexer,
	eq: number,
	value_start: number,
	content_start: number,
	content_end: number,
	value_end: number,
	embed_lang: string | null
): void => {
	l.open(T_ATTR_VALUE, eq);
	l.leaf(T_ATTR_EQUALS, eq, eq + 1);
	l.leaf(T_ATTR_QUOTE, value_start, content_start);
	if (embed_lang === null) {
		lex_markup_entities(l, content_start, content_end);
	} else if (content_end > content_start && !is_space(l.text.charCodeAt(content_start))) {
		l.open(embed_lang === 'css' ? T_VALUE_CSS : T_VALUE_JS, content_start);
		l.embed(embed_lang, content_start, content_end);
		l.close(content_end);
	}
	l.leaf(T_ATTR_QUOTE, content_end, value_end);
	l.close(value_end);
};

/**
 * Emits an `attr_name` — a plain leaf, or a container when the name has a
 * `ns:` prefix (`namespace` leaf) or, in svelte mode, `|modifier` pipes
 * (`punctuation` leaves, e.g. `transition:fade|global`).
 */
const lex_markup_attr_name = (l: Lexer, from: number, to: number, mode: MarkupLexMode): void => {
	const { text } = l;
	const ns_end = scan_namespace_end(text, from, to);
	// pipes start after any `ns:` prefix: a `|` inside it (`a|b:c`) is the namespace's,
	// and a leaf for it would overlap the namespace leaf
	let pipe = -1;
	if (mode.lex_expression !== null) {
		for (let k = ns_end === -1 ? from : ns_end; k < to; k++) {
			if (text.charCodeAt(k) === 124) {
				pipe = k;
				break;
			}
		}
	}
	if (ns_end === -1 && pipe === -1) {
		l.leaf(T_ATTR_NAME, from, to);
		return;
	}
	l.open(T_ATTR_NAME, from);
	if (ns_end !== -1) l.leaf(T_NAMESPACE, from, ns_end);
	if (pipe !== -1) {
		for (let k = pipe; k < to; k++) {
			if (text.charCodeAt(k) === 124) l.leaf(T_PUNCTUATION, k, k + 1);
		}
	}
	l.close(to);
};

/**
 * Finds a name span's `ns:` prefix — the run up to the first `:`. Returns the
 * namespace end (the index after `:`), or -1 when the span has no `:` or starts
 * with it.
 */
const scan_namespace_end = (text: string, from: number, to: number): number => {
	for (let k = from; k < to; k++) {
		if (text.charCodeAt(k) === 58) return k > from ? k + 1 : -1;
	}
	return -1;
};

/**
 * Lexes a tag from the `<` at `i`, returning the position after the closing
 * `>` (or the window end when unterminated). Returns `i + 1` — leaving the
 * `<` as plain text — when no tag name follows.
 */
const lex_markup_tag = (l: Lexer, i: number, end: number, mode: MarkupLexMode): number => {
	const { text } = l;
	const closing = text.charCodeAt(i + 1) === 47;
	const name_start = i + (closing ? 2 : 1);
	if (name_start >= end) return i + 1;
	const c0 = text.charCodeAt(name_start);
	if (!is_tag_name_char(c0) || is_digit(c0)) return i + 1;
	// a `<!…>` that is no comment or doctype still lexes as a tag
	if (mode.html && !is_ascii_letter(c0) && (closing || c0 !== 33)) return i + 1;
	let name_end = name_start + 1;
	while (name_end < end && is_tag_name_char(text.charCodeAt(name_end))) name_end++;

	l.open(T_TAG, i); // the whole tag
	l.open(T_TAG, i); // the `<name` opener
	l.leaf(T_TAG_PUNCTUATION, i, name_start);
	const ns_end = scan_namespace_end(text, name_start, name_end);
	if (ns_end !== -1) l.leaf(T_NAMESPACE, name_start, ns_end);
	l.close(name_end);

	let j = name_end;
	let tag_end = end; // unterminated tags extend to the window end
	while (j < end) {
		const c = text.charCodeAt(j);
		if (is_space(c)) {
			j++;
			continue;
		}
		if (c === 62) {
			// >
			l.leaf(T_TAG_PUNCTUATION, j, j + 1);
			tag_end = j + 1;
			break;
		}
		if (c === 47 && j + 1 < end && text.charCodeAt(j + 1) === 62) {
			// `/>` — guard `j + 1 < end` so a trailing `/` at the window edge
			// (e.g. an embedded sub-window) never reads or emits past `end`
			l.leaf(T_TAG_PUNCTUATION, j, j + 2);
			tag_end = j + 2;
			break;
		}
		if (mode.lex_expression !== null && c === 47) {
			// js-style comment between attributes (svelte)
			const comment_end = scan_js_comment(text, j, end);
			if (comment_end > j) {
				l.leaf(T_COMMENT, j, comment_end);
				j = comment_end;
				continue;
			}
		}
		if (c === 47 || c === 61) {
			// stray `/` or `=` — plain text inside the tag
			j++;
			continue;
		}
		if (c === 123 && mode.lex_expression !== null) {
			// `{expr}` in attribute position — shorthand, spread, `{@attach …}`
			j = mode.lex_expression(l, j, end, false);
			continue;
		}

		// attribute name
		const an_start = j;
		let an_end = j + 1;
		while (an_end < end && !is_attr_name_end(text.charCodeAt(an_end))) an_end++;

		// `= value`?
		const eq = skip_space(text, an_end, end);
		if (eq >= end || text.charCodeAt(eq) !== 61) {
			// bare attribute
			lex_markup_attr_name(l, an_start, an_end, mode);
			j = an_end;
			continue;
		}

		const v = skip_space(text, eq + 1, end);
		const vc = v < end ? text.charCodeAt(v) : 0;
		if (mode.lex_expression !== null) {
			lex_markup_attr_name(l, an_start, an_end, mode);
			const quote = vc === 34 || vc === 39 ? vc : 0;
			const from = quote === 0 ? v : v + 1;
			j = lex_markup_expression_value(l, eq, from, end, quote, mode.lex_expression);
			continue;
		}
		let content_start = v;
		let content_end = v;
		let value_end;
		if (vc === 34 || vc === 39) {
			content_start++;
			const close_quote = index_within(text, vc === 34 ? '"' : "'", content_start, end);
			content_end = close_quote === -1 ? end : close_quote;
			value_end = close_quote === -1 ? end : close_quote + 1;
		} else {
			while (content_end < end && !is_unquoted_value_end(text.charCodeAt(content_end))) {
				content_end++;
			}
			value_end = content_end;
		}

		// a special attr needs a quoted or non-empty value
		const special_lang =
			mode.html && value_end > v ? special_attr_lang(text, an_start, an_end) : null;
		if (special_lang !== null) l.open(T_SPECIAL_ATTR, an_start);
		lex_markup_attr_name(l, an_start, an_end, mode);
		lex_markup_attr_value(l, eq, v, content_start, content_end, value_end, special_lang);
		if (special_lang !== null) l.close(value_end);
		j = value_end;
	}
	l.close(tag_end);
	return tag_end;
};

/** A rawtext close-tag name boundary — whitespace, `/`, `>`, or the window end. */
const is_rawtext_close_boundary = (text: string, i: number, end: number): boolean => {
	if (i >= end) return true;
	const c = text.charCodeAt(i);
	return is_space(c) || c === 47 || c === 62;
};

/** A tag-name end boundary — the window end or any non-name char. */
const at_name_boundary = (text: string, i: number, end: number): boolean =>
	i >= end || !is_tag_name_char(text.charCodeAt(i));

/**
 * Returns the rawtext element name when the tag name at `name_start` is one
 * of html's rawtext (or, with `html`, RCDATA) elements, else null.
 */
const rawtext_name_at = (
	text: string,
	name_start: number,
	end: number,
	html: boolean
): string | null => {
	const c = text.charCodeAt(name_start) | 0x20;
	if (c === 115) {
		// s
		if (matches_ci(text, name_start, 'script') && at_name_boundary(text, name_start + 6, end)) {
			return 'script';
		}
		if (matches_ci(text, name_start, 'style') && at_name_boundary(text, name_start + 5, end)) {
			return 'style';
		}
	} else if (c === 116 && html) {
		// t
		if (matches_ci(text, name_start, 'textarea') && at_name_boundary(text, name_start + 8, end)) {
			return 'textarea';
		}
		if (matches_ci(text, name_start, 'title') && at_name_boundary(text, name_start + 5, end)) {
			return 'title';
		}
	}
	return null;
};

/**
 * Lexes a rawtext region from `from` to the matching case-insensitive close
 * tag (`</script` etc. followed by whitespace, `/`, `>`, or the window end),
 * returning the content end — the `<` of the closer, which the main loop then
 * lexes as an ordinary tag. Script content embeds the mode's language inside
 * `script` and `script_container`, style content css inside `style` and
 * `lang_css`; RCDATA (`textarea`/`title`) content emits entities only.
 */
const lex_markup_rawtext = (
	l: Lexer,
	name: string,
	from: number,
	end: number,
	mode: MarkupLexMode
): number => {
	const { text } = l;
	let content_end = end;
	let search = from;
	while (true) {
		const lt = index_within(text, '</', search, end);
		if (lt === -1) break;
		if (
			matches_ci(text, lt + 2, name) &&
			is_rawtext_close_boundary(text, lt + 2 + name.length, end)
		) {
			content_end = lt;
			break;
		}
		search = lt + 2;
	}
	if (content_end > from) {
		if (name === 'script') {
			l.open(T_SCRIPT, from);
			l.open(mode.script_container, from);
			l.embed(mode.script_embed!, from, content_end);
			l.close(content_end);
			l.close(content_end);
		} else if (name === 'style') {
			l.open(T_STYLE, from);
			l.open(T_LANG_CSS, from);
			l.embed('css', from, content_end);
			l.close(content_end);
			l.close(content_end);
		} else {
			lex_markup_entities(l, from, content_end);
		}
	}
	return content_end;
};

/**
 * Scans a comment from the `<!--` at `i`, returning the exclusive end, or `end` when
 * unterminated. With `html`, `--!>` closes it too, and so does the `>` of `<!-->` and
 * `<!--->`.
 */
const scan_markup_comment = (text: string, i: number, end: number, html: boolean): number => {
	let j = i + 4;
	if (html) {
		const dash = text.charCodeAt(j) === 45 ? 1 : 0;
		if (text.charCodeAt(j + dash) === 62) return Math.min(j + dash + 1, end);
	}
	while (true) {
		const dashes = index_within(text, '--', j, end);
		if (dashes === -1) return end;
		const bang = html && text.charCodeAt(dashes + 2) === 33 ? 1 : 0;
		if (text.charCodeAt(dashes + 2 + bang) === 62) return Math.min(dashes + 3 + bang, end);
		j = dashes + 1;
	}
};

/**
 * Lexes one `<…` construct at `i`, returning the next scan position. A construct is
 * a comment, doctype, CDATA section, processing instruction, or tag. The opening tag
 * of an element that `mode` treats as rawtext or RCDATA takes the content with it.
 * The position is `i + 1`, with nothing emitted, when the `<` starts none of them.
 * Any other `<!…>` lexes as a tag.
 */
export const lex_markup_construct = (
	l: Lexer,
	i: number,
	end: number,
	mode: MarkupLexMode
): number => {
	const { text } = l;
	const c1 = i + 1 < end ? text.charCodeAt(i + 1) : 0;
	if (c1 === 33) {
		// <!
		if (i + 4 <= end && text.startsWith('<!--', i)) {
			const comment_end = scan_markup_comment(text, i, end, mode.html);
			l.leaf(T_COMMENT, i, comment_end);
			return comment_end;
		}
		if (i + 9 <= end && matches_ci(text, i + 2, 'doctype')) {
			let j = i + 9;
			while (j < end) {
				const c = text.charCodeAt(j);
				if (c === 62) break; // >
				if (c === 91) {
					// [ internal subset — skip to the first ]
					const close_bracket = index_within(text, ']', j + 1, end);
					j = close_bracket === -1 ? end : close_bracket + 1;
					continue;
				}
				j++;
			}
			const doctype_end = j < end ? j + 1 : end;
			l.leaf(T_DOCTYPE, i, doctype_end);
			return doctype_end;
		}
		if (
			i + 9 <= end &&
			text.charCodeAt(i + 2) === 91 &&
			matches_ci(text, i + 3, 'cdata') &&
			text.charCodeAt(i + 8) === 91
		) {
			const close = index_within(text, ']]>', i + 9, end);
			const cdata_end = close === -1 ? end : close + 3;
			l.leaf(T_CDATA, i, cdata_end);
			return cdata_end;
		}
	} else if (c1 === 63) {
		// <? processing instruction
		const close = index_within(text, '?>', i + 2, end);
		const pi_end = close === -1 ? end : close + 2;
		l.leaf(T_PROCESSING_INSTRUCTION, i, pi_end);
		return pi_end;
	}
	const after_tag = lex_markup_tag(l, i, end, mode);
	// rawtext elements — opening tags only
	if (mode.script_embed !== null && after_tag > i + 1 && text.charCodeAt(i + 1) !== 47) {
		const raw_name = rawtext_name_at(text, i + 1, end, mode.html);
		// HTML ignores a self-closing slash, so `<script/>` still opens script data. In
		// svelte `/>` ends the element, and `<Script>` is a component. A closed tag's last
		// events are the leaf of its `>` or `/>`, 3 ints, and a close, 2
		if (
			raw_name !== null &&
			(mode.lex_expression === null ||
				(text.startsWith(raw_name, i + 1) && l.events[l.events_len - 4] !== after_tag - 2))
		) {
			return lex_markup_rawtext(l, raw_name, after_tag, end, mode);
		}
	}
	return after_tag;
};

/**
 * The shared markup window lexer — lexes `[l.pos, l.end)` per `mode`.
 */
export const lex_markup_window = (l: Lexer, mode: MarkupLexMode): void => {
	const { text, end } = l;
	const { lex_expression } = mode;
	start_markup_probes(l);
	let i = l.pos;
	while (i < end) {
		l.next_lt = advance_probe(text, l.next_lt, i, '<');
		let next = l.next_lt >= end ? end : l.next_lt;
		if (lex_expression !== null) {
			l.next_brace = advance_probe(text, l.next_brace, i, '{');
			if (l.next_brace < next) next = l.next_brace;
		}
		if (next > i) lex_markup_entities(l, i, next);
		if (next >= end) break;
		i =
			text.charCodeAt(next) === 123
				? lex_expression!(l, next, end, true)
				: lex_markup_construct(l, next, end, mode);
	}
	l.markup_probes_from = end;
};

const lex_markup_html = (l: Lexer): void => {
	lex_markup_window(l, MARKUP_MODE_HTML);
};

const lex_markup_xml = (l: Lexer): void => {
	lex_markup_window(l, MODE_XML);
};

/**
 * The region a markup snippet's lines sit in: inside a `<script>`, inside a
 * `<style>`, or neither (`null`).
 */
type MarkupSnippetRegion = 'script' | 'style' | null;

/** What a markup `snippet_prefix` carries from one snippet to the next. */
interface MarkupSnippetState {
	/**
	 * The region open after the previous snippets, from the tags
	 * `find_region_tag` found in them — never from a guess.
	 */
	region: MarkupSnippetRegion;
	/**
	 * Whether an earlier snippet showed a line starting like markup, a `<script>`
	 * tag included, or a closing `</script>`. Used only when no region is open.
	 */
	past_template: boolean;
}

/**
 * The opening tags a markup `snippet_prefix` lexes before a snippet inside
 * each region, and whether file order hints at a style region.
 */
export interface MarkupSnippetOptions {
	script: string;
	style: string;
	/**
	 * Whether a snippet past the template, with no script-like line, is in
	 * the style — a Svelte component's usual order (script, template, style).
	 */
	order_cue: boolean;
}

/**
 * Returns `[index, closing, region]` of the first script or style tag,
 * opening or closing, in `line` at or after `from`, else `null`.
 */
const find_region_tag = (
	line: string,
	from: number
): [index: number, closing: boolean, region: 'script' | 'style'] | null => {
	for (let i = line.indexOf('<', from); i !== -1; i = line.indexOf('<', i + 1)) {
		const closing = line.charCodeAt(i + 1) === 47; // /
		const name = closing ? i + 2 : i + 1;
		for (const region of ['script', 'style'] as const) {
			if (
				matches_ci(line, name, region) &&
				at_name_boundary(line, name + region.length, line.length)
			) {
				return [i, closing, region];
			}
		}
	}
	return null;
};

/**
 * Whether `line` starts, past indentation, like markup: a tag, a comment,
 * or a Svelte block or at-tag.
 */
const is_markup_line = (line: string): boolean => {
	const t = line.trimStart();
	if (t.charCodeAt(0) === 60) return true; // <
	if (t.charCodeAt(0) !== 123) return false; // {
	const c = t.charCodeAt(1);
	return c === 35 || c === 47 || c === 58 || c === 64; // # / : @
};

const SCRIPT_WORDS = ['const', 'let', 'import', 'export', 'function', 'return', 'await', 'if'];
const SCRIPT_MARKS = ['=>', '()', '$state', '$derived', '$props'];
const ORDER_SCRIPT_WORDS = ['const', 'let', 'import', 'function', 'return'];

/**
 * Whether `t`, trimmed, is a CSS declaration, `name: value;` with no
 * `;`, `(`, or `=` in the value.
 */
const is_css_declaration = (t: string): boolean => {
	// the name is lowercase, as a stylesheet's property names are
	let i = 0;
	while (i < t.length) {
		const c = t.charCodeAt(i);
		if (!((c >= 97 && c <= 122) || c === 45)) break; // a-z -
		i++;
	}
	if (i === 0) return false;
	while (is_space(t.charCodeAt(i))) i++;
	if (t.charCodeAt(i) !== 58 || !t.endsWith(';')) return false; // :
	for (let k = i + 1; k < t.length - 1; k++) {
		const c = t.charCodeAt(k);
		if (c === 59 || c === 40 || c === 61) return false; // ; ( =
	}
	return true;
};

/**
 * Whether `t`, trimmed, opens a CSS rule: a selector starting with `.`,
 * `#`, `&`, or `:`, ending in `{`, with no `=`, `;`, parentheses, or braces
 * between.
 */
const is_css_rule_open = (t: string): boolean => {
	const c0 = t.charCodeAt(0);
	if (!(c0 === 46 || c0 === 35 || c0 === 38 || c0 === 58) || !t.endsWith('{')) return false;
	for (let k = 1; k < t.length - 1; k++) {
		const c = t.charCodeAt(k);
		if (c === 61 || c === 40 || c === 41 || c === 123 || c === 125 || c === 59) return false;
	}
	return true;
};

/** Whether more of `lines` look like CSS than like script. */
const is_css_like = (lines: ReadonlyArray<string>): boolean => {
	let css = 0;
	let script = 0;
	for (const line of lines) {
		const t = line.trim();
		if (is_css_declaration(t) || is_css_rule_open(t) || line.includes('var(--')) css++;
		if (
			SCRIPT_WORDS.some((w) => includes_word(line, w)) ||
			SCRIPT_MARKS.some((m) => line.includes(m))
		) {
			script++;
		}
	}
	return css > script;
};

/**
 * Whether `t`, trimmed, could be a start tag's attribute line: a name
 * followed by `=` or nothing, or a `{…}` attribute or spread.
 */
const is_attribute_line = (t: string): boolean => {
	if (t.charCodeAt(0) === 123) {
		const c = t.charCodeAt(1);
		return t.length > 1 && !(c === 35 || c === 47 || c === 58 || c === 64);
	}
	let i = 0;
	for (; i < t.length; i++) {
		const c = t.charCodeAt(i);
		if (!(is_ascii_word(c) || c === 58 || c === 124 || c === 46 || c === 45)) break; // : | . -
	}
	return i > 0 && (i === t.length || t.charCodeAt(i) === 61); // =
};

/**
 * Whether `t`, trimmed, ends a start tag: a final `>` or `/>` not after
 * `=`, which would make it an arrow.
 */
const ends_start_tag = (t: string): boolean => {
	if (!t.endsWith('>')) return false;
	let k = t.length - 2;
	if (t.charCodeAt(k) === 47) k--; // /
	return k < 0 || t.charCodeAt(k) !== 61; // =
};

/**
 * The prefix for a snippet that starts inside a construct its lines then
 * close: a block comment, inside a region (` * ` lines before a `*` + `/`),
 * or a start tag outside one (attribute lines before the `>`).
 */
const markup_continuation = (lines: ReadonlyArray<string>, region: MarkupSnippetRegion): string => {
	let first = 0;
	while (first < lines.length && lines[first]!.trim() === '') first++;
	if (first === lines.length) return '';
	const t0 = lines[first]!.trimStart();
	const c1 = t0.charCodeAt(1);
	if (
		region !== null &&
		t0.charCodeAt(0) === 42 &&
		(Number.isNaN(c1) || is_space(c1) || c1 === 47)
	) {
		for (let i = first; i < lines.length; i++) {
			const line = lines[i]!;
			if (line.includes('*/')) return '/*\n';
			if (line.trimStart().charCodeAt(0) !== 42) break; // *
		}
		return '';
	}
	if (region === null) {
		let i = first;
		for (; i < lines.length; i++) {
			const t = lines[i]!.trim();
			if (t.charCodeAt(0) === 60) return ''; // <
			if (ends_start_tag(t)) break;
			if (!is_attribute_line(t)) return '';
		}
		// a short run only: a long one is more likely text than one tag's attributes
		if (i < lines.length && i - first < 12) return '<x\n';
	}
	return '';
};

/**
 * Creates a markup language's `snippet_prefix`. The first of these that applies
 * decides the region a snippet starts in:
 *
 * - its first script or style tag: inside that region for a closing tag, in
 *   neither for an opening one
 * - the region the previous snippets' tags left open
 * - a line starting like markup: neither
 * - CSS-like lines or, with `order_cue`, a place past the template and no
 *   script-like line: a style
 * - otherwise a script
 *
 * The prefix is that region's opening tag, if any, then an opener for a block
 * comment or a start tag that the snippet seems to start inside
 * (`markup_continuation`).
 */
export const create_markup_snippet_prefix =
	(options: MarkupSnippetOptions) =>
	(lines: ReadonlyArray<string>, state: unknown): SyntaxSnippetPrefix => {
		const carried = (state as MarkupSnippetState | null) ?? { region: null, past_template: false };
		let first: ReturnType<typeof find_region_tag> = null;
		let after = carried.region;
		let markup = false;
		let closes_script = false;
		for (const line of lines) {
			for (let tag = find_region_tag(line, 0); tag; tag = find_region_tag(line, tag[0] + 1)) {
				first ??= tag;
				after = tag[1] ? null : tag[2];
				if (tag[1] && tag[2] === 'script') closes_script = true;
			}
			if (!markup && is_markup_line(line)) markup = true;
		}
		let region: MarkupSnippetRegion;
		if (first) region = first[1] ? first[2] : null;
		else if (carried.region) region = carried.region;
		else if (markup) region = null;
		else if (
			is_css_like(lines) ||
			(options.order_cue &&
				carried.past_template &&
				!lines.some((l) => ORDER_SCRIPT_WORDS.some((w) => includes_word(l, w)) || l.includes('=>')))
		) {
			region = 'style';
		} else region = 'script';
		const opener = region === null ? '' : options[region];
		return {
			prefix: opener + markup_continuation(lines, region),
			state: {
				region: after,
				past_template: carried.past_template || markup || closes_script
			} satisfies MarkupSnippetState
		};
	};

/** HTML, registered as `markup`, `html`, `mathml`, and `svg`. */
export const lexer_markup: SyntaxLang = {
	id: 'markup',
	aliases: ['html', 'mathml', 'svg'],
	lex: lex_markup_html,
	snippet_prefix: create_markup_snippet_prefix({
		script: '<script>\n',
		style: '<style>\n',
		order_cue: false
	})
};

/**
 * XML, registered as `xml`, `ssml`, `atom`, and `rss`. It embeds no other
 * language: `<script>` and `style=` are ordinary markup.
 */
export const lexer_xml: SyntaxLang = {
	id: 'xml',
	aliases: ['ssml', 'atom', 'rss'],
	lex: lex_markup_xml
};
