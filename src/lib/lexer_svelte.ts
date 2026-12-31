import {
	EMBED_UNAVAILABLE,
	is_ident,
	is_ident_start,
	scan_balanced_braces,
	scan_ident,
	skip_quoted,
	skip_space,
	token_type,
	trim_space_end,
	type Lexer,
	type SyntaxLang
} from './lexer.ts';
import {
	create_markup_snippet_prefix,
	lex_markup_window,
	type MarkupLexMode
} from './lexer_markup.ts';

/**
 * Svelte lexer — the shared markup scanner (`lexer_markup.ts`)
 * in svelte mode plus the `{…}` expression lexer.
 *
 * Scripts and expressions lex as TypeScript, whatever the script's `lang`.
 *
 * A `{…}` is a `svelte_expression` container. All but a plain expression nest a
 * second one with the same span: `each` (`{#each list as item}`), `block`
 * (`{#if}`/`{:else if}`/`{/each}`/…), `at_directive` (`{@render}`/`{@const}`/…),
 * or `declaration_tag` (`{const …}`/`{let …}`).
 *
 * A `}` in a string, template, or comment doesn't close an expression (`{'}'}`
 * works). One in a regex can, such as after a `)`.
 *
 * Resilience: an unterminated expression extends to the end of the window.
 *
 * @module
 */

const T_SVELTE_EXPRESSION = token_type('svelte_expression');
const T_AT_DIRECTIVE = token_type('at_directive');
const T_DECLARATION_TAG = token_type('declaration_tag');
const T_BLOCK = token_type('block');
const T_EACH = token_type('each');
const T_AT_KEYWORD = token_type('at_keyword');
const T_SPECIAL_KEYWORD = token_type('special_keyword');
const T_KEYWORD = token_type('keyword');
const T_LANG_TS = token_type('lang_ts');
const T_PUNCTUATION = token_type('punctuation');

/** The words that make a block after a `#`/`:`/`/` sigil. Any other lexes as a plain expression. */
const BLOCK_WORDS: Set<string> = new Set([
	'if',
	'else',
	'await',
	'then',
	'catch',
	'each',
	'key',
	'html',
	'debug',
	'snippet'
]);

/**
 * Emits a trimmed `lang_ts` container over `[from, to)` and embeds the ts
 * lexer in it. Empty/whitespace-only spans emit nothing.
 */
const lex_ts_interior = (l: Lexer, from: number, to: number): void => {
	const { text } = l;
	const start = skip_space(text, from, to);
	const content_end = trim_space_end(text, start, to);
	if (content_end <= start) return;
	l.open(T_LANG_TS, start);
	l.embed('ts', start, content_end);
	l.close(content_end);
};

/**
 * Finds `word` at bracket-depth 0 in `[from, to)` with identifier boundaries
 * on both sides, skipping strings, templates, and member names. Returns its
 * index or -1 — the `as`/`then` splitter for each/await forms when
 * `Lexer.embed_to_brace` returns `EMBED_UNAVAILABLE`.
 */
const find_top_level_word = (text: string, from: number, to: number, word: string): number => {
	let depth = 0;
	let i = from;
	while (i < to) {
		const c = text.charCodeAt(i);
		if (c === 34 || c === 39 || c === 96) {
			i = skip_quoted(text, i, to, c);
		} else if (c === 40 || c === 91 || c === 123) {
			depth++;
			i++;
		} else if (c === 41 || c === 93 || c === 125) {
			if (depth > 0) depth--;
			i++;
		} else if (
			depth === 0 &&
			text.startsWith(word, i) &&
			!is_ident(text.charCodeAt(i - 1)) &&
			!is_ident(text.charCodeAt(i + word.length))
		) {
			// `p.then` is a member
			if (text.charCodeAt(trim_space_end(text, from, i) - 1) !== 46) return i;
			i += word.length;
		} else {
			i++;
		}
	}
	return -1;
};

/**
 * Returns the index of the `as` that splits an `{#each}`, given the first one
 * at `first`: the last outside every bracket with a pattern after it. One before
 * it is a type assertion's (`{#each items as Item[] as item}`) or the name of the
 * list (`{#each as as item}`).
 *
 * The scan stops at the expression's `}`, and at a `/` or a backtick, which could
 * start a regex, comment, or template it would misread. It then takes the last
 * `as` it saw.
 */
const find_each_as = (text: string, first: number, end: number): number => {
	let last = first;
	let braces = 0;
	let brackets = 0; // `(` and `[`
	let i = first + 2;
	while (i < end) {
		const c = text.charCodeAt(i);
		if (c === 47 || c === 96) break;
		if (c === 34 || c === 39) {
			i = skip_quoted(text, i, end, c);
		} else if (is_ident(c)) {
			const start = i;
			while (i < end && is_ident(text.charCodeAt(i))) i++;
			if (braces === 0 && brackets === 0 && i - start === 2 && text.startsWith('as', start)) {
				const after = skip_space(text, i, end);
				const a = after < end ? text.charCodeAt(after) : 0;
				if (is_ident(a) || a === 123 || a === 91) last = start;
			}
		} else {
			if (c === 123) braces++;
			else if (c === 125) {
				if (braces === 0) break;
				braces--;
			} else if (c === 40 || c === 91) brackets++;
			else if ((c === 41 || c === 93) && brackets > 0) brackets--;
			i++;
		}
	}
	return last;
};

/**
 * Length of a `const`/`let` declaration-tag keyword at `i` (with an identifier
 * boundary after it), or 0 — the `{const …}`/`{let …}` recognizer.
 */
const declaration_keyword_len = (text: string, i: number, end: number): number => {
	if (i + 5 <= end && text.startsWith('const', i) && !is_ident(text.charCodeAt(i + 5))) return 5;
	if (i + 3 <= end && text.startsWith('let', i) && !is_ident(text.charCodeAt(i + 3))) return 3;
	return 0;
};

/**
 * Returns where ts takes over in what follows an `{#each}`'s `as`, from `start`: the `(`
 * of the key when a name is before it, with an optional index name, else `start`. To ts,
 * `item (item.id)` is a call.
 */
const lex_each_names = (l: Lexer, start: number, end: number): number => {
	const { text } = l;
	if (!is_ident_start(text.charCodeAt(start))) return start;
	let i = skip_space(text, scan_ident(text, start, end), end);
	let comma = -1;
	if (i < end && text.charCodeAt(i) === 44) {
		comma = i;
		i = skip_space(text, i + 1, end);
		if (i >= end || !is_ident_start(text.charCodeAt(i))) return start;
		i = skip_space(text, scan_ident(text, i, end), end);
	}
	if (i >= end || text.charCodeAt(i) !== 40) return start;
	if (comma !== -1) l.leaf(T_PUNCTUATION, comma, comma + 1);
	return i;
};

/**
 * Lexes the ts interior that starts at `from` and runs to the `}` closing the
 * expression whose `{` is at `open`: a trimmed `lang_ts` container with the ts
 * lexer embedded, which finds the brace as it tokenizes. Returns the brace's
 * index, or -1 when the expression is unterminated. An empty or
 * whitespace-only interior emits nothing.
 *
 * A `stop_word` (`'as'`, `'then'`) also ends the interior before that word at
 * its top level, returning the word's index.
 *
 * `guard_slash` is for an interior that starts with `/` and can be a malformed
 * closing tag like `{/i}` mid-edit, which ts would read as a regex running past the
 * brace, so the brace is found first (`scan_balanced_braces`).
 *
 * `each_names` is for the interior after an `{#each}`'s `as` (`lex_each_names`).
 */
const lex_ts_to_brace = (
	l: Lexer,
	open: number,
	from: number,
	end: number,
	guard_slash: boolean,
	stop_word: string,
	each_names = false
): number => {
	const { text } = l;
	const start = skip_space(text, from, end);
	if (start >= end) return -1;
	const c = text.charCodeAt(start);
	if (c === 125) return start;
	if (guard_slash && c === 47) {
		const close = scan_balanced_braces(text, open, end);
		lex_ts_interior(l, start, close === -1 ? end : close);
		return close;
	}
	if (
		stop_word !== '' &&
		text.startsWith(stop_word, start) &&
		!is_ident(text.charCodeAt(start + stop_word.length))
	) {
		return start; // nothing before the word
	}
	l.open(T_LANG_TS, start);
	const ts_start = each_names ? lex_each_names(l, start, end) : start;
	let stop = l.embed_to_brace('ts', ts_start, end, stop_word);
	if (stop === EMBED_UNAVAILABLE) {
		// ts can't be embedded: scan for the brace, then the word before it
		stop = scan_balanced_braces(text, open, end);
		if (stop_word !== '') {
			const word = find_top_level_word(text, start, stop === -1 ? end : stop, stop_word);
			if (word !== -1) stop = word;
		}
	}
	// trimmed, but never to before the last token: a comment or an unterminated
	// string can itself end in whitespace
	const content_end = trim_space_end(text, start, stop === -1 ? end : stop);
	const last_end = l.events[l.events_len - 1]!;
	l.close(last_end > content_end ? last_end : content_end);
	return stop;
};

/**
 * Whether a `/`, a name, and a `}` start at `i`, with any whitespace before the `/` and
 * the `}`: inside a tag, a malformed closing tag rather than a regex.
 */
const is_closing_tag_at = (text: string, i: number, end: number): boolean => {
	const name_start = skip_space(text, i, end) + 1;
	if (text.charCodeAt(name_start - 1) !== 47) return false;
	let j = name_start;
	while (j < end && is_ident(text.charCodeAt(j))) j++;
	if (j === name_start) return false;
	j = skip_space(text, j, end);
	return j < end && text.charCodeAt(j) === 125;
};

/**
 * Lexes a `{…}` expression at `from`, returning the position after it.
 * `full` is as in `MarkupLexMode.lex_expression`. At-directives like
 * `{@attach …}` work either way.
 */
const lex_svelte_expression = (l: Lexer, from: number, end: number, full: boolean): number => {
	const { text } = l;
	l.open(T_SVELTE_EXPRESSION, from);
	const sigil = from + 1 < end ? text.charCodeAt(from + 1) : 0;
	// the closing brace, -1 when unterminated; each form finds it
	let close: number;
	// whether the form has a container of its own to close
	let nested = true;
	if (sigil === 64 && is_ident(text.charCodeAt(from + 2))) {
		// {@word …}
		let word_end = from + 2;
		while (word_end < end && is_ident(text.charCodeAt(word_end))) word_end++;
		l.open(T_AT_DIRECTIVE, from);
		l.leaf(T_PUNCTUATION, from, from + 1);
		l.leaf(T_AT_KEYWORD, from + 1, word_end);
		close = lex_ts_to_brace(l, from, word_end, end, false, '');
	} else if (full && (sigil === 35 || sigil === 58 || sigil === 47)) {
		// {#word …} / {:word …} / {/word}
		let word_end = from + 2;
		while (word_end < end && is_ident(text.charCodeAt(word_end))) word_end++;
		const word = text.slice(from + 2, word_end);
		let keyword_end = word_end;
		if (word === 'else') {
			const if_start = skip_space(text, word_end, end);
			if (
				if_start > word_end &&
				if_start + 2 <= end &&
				text.startsWith('if', if_start) &&
				!is_ident(text.charCodeAt(if_start + 2))
			) {
				keyword_end = if_start + 2; // `:else if` is one special_keyword
			}
		}
		if (!BLOCK_WORDS.has(word)) {
			// unknown sigil word — plain expression, bounded before ts sees it
			// since its interior starts with the sigil
			nested = false;
			close = scan_balanced_braces(text, from, end);
			l.leaf(T_PUNCTUATION, from, from + 1);
			lex_ts_interior(l, from + 1, close === -1 ? end : close);
		} else if (sigil === 35 && (word === 'each' || word === 'await')) {
			// {#each expr as pattern} / {#await expr then value} — `as`/`then`
			// splits two ts interiors; ts stops at it as it would at the brace
			const is_each = word === 'each';
			// a bare `{#each}` is a plain block
			const bare = keyword_end >= end || text.charCodeAt(keyword_end) === 125;
			l.open(is_each && !bare ? T_EACH : T_BLOCK, from);
			l.leaf(T_PUNCTUATION, from, from + 1);
			l.leaf(T_SPECIAL_KEYWORD, from + 1, keyword_end);
			const split_word = is_each ? 'as' : 'then';
			const expression_events = l.events_len;
			close = lex_ts_to_brace(l, from, keyword_end, end, false, split_word);
			if (close !== -1 && text.charCodeAt(close) !== 125) {
				if (is_each) {
					const each_as = find_each_as(text, close, end);
					if (each_as !== close) {
						// the `as` ts stopped at belongs to the list expression: lex that
						// again, up to the one that splits
						l.events_len = expression_events;
						lex_ts_interior(l, keyword_end, each_as);
						close = each_as;
					}
				}
				const split_end = close + split_word.length;
				l.leaf(T_KEYWORD, close, split_end);
				close = lex_ts_to_brace(l, from, split_end, end, false, '', is_each);
			}
		} else {
			l.open(T_BLOCK, from);
			l.leaf(T_PUNCTUATION, from, from + 1);
			l.leaf(T_SPECIAL_KEYWORD, from + 1, keyword_end);
			close = lex_ts_to_brace(l, from, keyword_end, end, false, '');
		}
	} else {
		// `{const …}`/`{let …}` — only outside tags; never collides with the
		// `@`/`#`/`:`/`/` sigil forms since those first chars can't spell a keyword
		const decl_len = full ? declaration_keyword_len(text, from + 1, end) : 0;
		if (decl_len !== 0) {
			// the keyword leads, the rest is a ts interior
			const kw_end = from + 1 + decl_len;
			l.open(T_DECLARATION_TAG, from);
			l.leaf(T_PUNCTUATION, from, from + 1);
			l.leaf(T_KEYWORD, from + 1, kw_end);
			close = lex_ts_to_brace(l, from, kw_end, end, false, '');
		} else {
			nested = false;
			l.leaf(T_PUNCTUATION, from, from + 1);
			const guard_slash = full || is_closing_tag_at(text, from + 1, end);
			close = lex_ts_to_brace(l, from, from + 1, end, guard_slash, '');
		}
	}
	const expr_end = close === -1 ? end : close + 1;
	if (close !== -1) l.leaf(T_PUNCTUATION, close, expr_end);
	if (nested) l.close(expr_end);
	l.close(expr_end);
	return expr_end;
};

const SVELTE_MODE: MarkupLexMode = {
	html: false,
	script_embed: 'ts',
	script_container: T_LANG_TS,
	rcdata: false,
	special_attrs: false,
	attr_comments: true,
	lex_expression: lex_svelte_expression
};

const lex_svelte = (l: Lexer): void => {
	lex_markup_window(l, SVELTE_MODE);
};

/** Svelte, registered as `svelte`. */
export const lexer_svelte: SyntaxLang = {
	id: 'svelte',
	lex: lex_svelte,
	snippet_prefix: create_markup_snippet_prefix({
		script: '<script lang="ts">\n',
		style: '<style>\n',
		order_cue: true
	})
};
