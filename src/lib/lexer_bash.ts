import {
	is_ascii_alnum,
	is_ascii_word,
	is_digit,
	is_hex_digit,
	is_space,
	scan_to_line_end,
	skip_space,
	token_type,
	words_map,
	WordIndex,
	FRAMES_RETAIN_MAX,
	Lexer,
	type SyntaxLang
} from './lexer.ts';

/**
 * Bash/shell lexer.
 *
 * Scope: the bash family. Shells with their own syntax (fish, PowerShell) are
 * out of scope.
 *
 * Substitution interiors (`$(…)`, `$((…))`, and backticks) lex as ordinary bash, with no token
 * types of their own for arithmetic. After `((` or `$((`, a `<<` outside a nested substitution is
 * a shift until the inner paren closes, so a heredoc at the start of a nested subshell
 * (`$((cat <<EOF`) isn't recognized. `a[1<<2]=x` and `$[1<<2]` still read as a heredoc. `${…}` is
 * one `variable` token however its braces nest. Double-quoted strings and heredocs are containers
 * for the expansions inside them. A heredoc with a quoted delimiter has none, and backticks in a
 * heredoc aren't recognized.
 *
 * Keywords and builtins are recognized only where bash reads them, so `test` is a builtin in
 * `test -f a` and plain in `npm run test`. `BashFrame.place` tracks that with one value and no
 * grammar, so some rarer places aren't recognized, such as a command after a leading redirect
 * (`>f echo a`). Neither is one that another command runs (`command cd`). A bare `$` before a
 * blank is read as a prompt, and a command can follow it. Booleans are recognized as an argument
 * or a value too. All three have to be a whole word: `run-test`, `test.sh`, and `$1done` hold
 * none.
 *
 * Nesting runs on an explicit frame stack (`BashFrame`), so arbitrarily deep
 * input tokenizes fully without touching the JS call stack.
 *
 * `$(…)`/`$((…))` interiors discover their own closing delimiter during real
 * tokenization (nothing is prescanned), so a `)` that lexes as escaped or as part of a
 * comment, string, or heredoc body never ends a substitution early. The unmatched
 * one of a `case` pattern does (`$(case $x in a) …`). A malformed interior that
 * consumes the closing `)` (say an unterminated string) extends the substitution
 * past it, editor-style.
 *
 * Resilience: unterminated strings, substitutions, and heredocs extend to the
 * window end.
 *
 * @module
 */

const T_SHEBANG = token_type('shebang', 'comment');
const T_COMMENT = token_type('comment');
const T_STRING = token_type('string');
const T_KEYWORD = token_type('keyword');
const T_BUILTIN = token_type('builtin');
const T_BOOLEAN = token_type('boolean');
const T_NUMBER = token_type('number');
const T_VARIABLE = token_type('variable');
const T_COMMAND_SUBSTITUTION = token_type('command_substitution');
const T_FUNCTION = token_type('function');
const T_FILE_DESCRIPTOR = token_type('file_descriptor', 'important');
const T_OPERATOR = token_type('operator');
const T_PUNCTUATION = token_type('punctuation');
const T_HEREDOC = token_type('heredoc', 'string');
const T_HEREDOC_DELIMITER = token_type('heredoc_delimiter', 'punctuation');

const K_KEYWORD = 1;
const K_BUILTIN = 2;
const K_BOOLEAN = 3;

const WORDS: Map<string, number> = words_map(
	[
		K_KEYWORD,
		'if then else elif fi for while until do done case esac in select function return local ' +
			'export declare typeset readonly unset set shift trap break continue coproc time'
	],
	[
		K_BUILTIN,
		'echo printf cd pwd read test source eval exec exit getopts hash type ulimit umask wait kill ' +
			'jobs bg fg disown alias unalias command shopt'
	],
	[K_BOOLEAN, 'true false']
);

// a word's value in `WORD_INDEX`: its kind in the low bits and flags above
const KIND_MASK = 15;
const F_FUNCTION = 16; // the `function` keyword — the next word names the function
const F_COMMAND = 32; // a command follows
const F_CLOSED = 64; // ends a compound command
const F_FOR = 128; // `for` and `select`, whose `in` or `do` follows a name
const F_CASE = 256; // `case`, whose `in` follows a word
const F_IN = 512;
const F_DO = 1024;
const F_ESAC = 2048;
for (const [flags, words] of [
	[F_FUNCTION, 'function'],
	[F_COMMAND, 'if then else elif while until time coproc'],
	[F_COMMAND | F_DO, 'do'],
	[F_CLOSED, 'fi done'],
	[F_CLOSED | F_ESAC, 'esac'],
	[F_FOR, 'for select'],
	[F_CASE, 'case'],
	[F_IN, 'in']
] as const) {
	for (const word of words.split(' ')) WORDS.set(word, K_KEYWORD | flags);
}

const WORD_INDEX = new WordIndex(WORDS);

/**
 * `$`-followed single-char special variables (`$@ $# $? $$ $! $* $-`), without
 * the digits.
 */
const SPECIAL_VAR: Set<number> = new Set([33, 64, 35, 36, 42, 63, 45]);

const skip_blank = (text: string, from: number, end: number): number => {
	let i = from;
	while (i < end && (text.charCodeAt(i) === 32 || text.charCodeAt(i) === 9)) i++;
	return i;
};

/**
 * Index of the next `\n` at or after `i` (or `end`), for stepping between lines.
 * `scan_to_line_end` stops *before* a trailing `\r` instead.
 */
const line_end_of = (text: string, i: number, end: number): number => {
	const nl = text.indexOf('\n', i);
	return nl === -1 || nl >= end ? end : nl;
};

/** Index past the `\n` or `\r\n` at `i`, or `i` when there is none. */
const skip_line_break = (text: string, i: number): number => {
	const c = text.charCodeAt(i);
	if (c === 10) return i + 1;
	return c === 13 && text.charCodeAt(i + 1) === 10 ? i + 2 : i;
};

/** Whether `c` is a shell metacharacter that isn't whitespace. */
const is_metachar = (c: number): boolean =>
	c === 124 || // |
	c === 38 || // &
	c === 59 || // ;
	c === 40 || // (
	c === 41 || // )
	c === 60 || // <
	c === 62; // >

/** Whether `c` is a `<` or `>`, which a `|`, `&`, or `(` after it continues: `>|`, `>&`, `<(`. */
const is_redirect_end = (c: number): boolean => c === 62 || c === 60;

/** Whether `c` right before a `(` opens an extglob pattern, such as `@(a|b)`. */
const is_extglob_op = (c: number): boolean =>
	c === 33 || // !
	c === 42 || // *
	c === 43 || // +
	c === 63 || // ?
	c === 64; // @

/**
 * Whether `i` is where a word would start: at the start of the text, or after whitespace, a
 * metacharacter, or an unescaped backtick. It can't tell what a `)` or a backtick closed, so
 * check `BashFrame.joined` first: a word goes on after the `)` of `$(x)`.
 */
const is_word_start = (text: string, i: number): boolean => {
	if (i === 0) return true;
	const c = text.charCodeAt(i - 1);
	if (c !== 96) return is_space(c) || is_metachar(c);
	let j = i - 2;
	while (text.charCodeAt(j) === 92) j--;
	return (i - j) % 2 === 0; // no backslash before the backtick, or escaped ones
};

/**
 * Scans a bash numeric literal from the digit at `i`: hex (`0x…`), base-N
 * (`\d+#[alnum]+`), or plain decimal (`\d+`, covering octal). Returns the
 * exclusive end.
 */
const scan_bash_number = (text: string, i: number, end: number): number => {
	if (text.charCodeAt(i) === 48 && (text.charCodeAt(i + 1) | 0x20) === 120) {
		let j = i + 2;
		while (j < end && is_hex_digit(text.charCodeAt(j))) j++;
		return j;
	}
	let j = i;
	while (j < end && is_digit(text.charCodeAt(j))) j++;
	if (
		j < end &&
		text.charCodeAt(j) === 35 &&
		j + 1 < end &&
		is_ascii_alnum(text.charCodeAt(j + 1))
	) {
		j++;
		while (j < end && is_ascii_alnum(text.charCodeAt(j))) j++;
	}
	return j;
};

/**
 * Skips a `'` or `"` quoted span, returning the index after the closing quote or
 * the window end. Single quotes are literal; double quotes honor `\` escapes.
 */
const skip_bash_quote = (text: string, from: number, end: number, quote: number): number => {
	let i = from + 1;
	while (i < end) {
		const c = text.charCodeAt(i);
		if (c === 92 && quote === 34) i += 2;
		else if (c === quote) return i + 1;
		else i++;
	}
	return end;
};

/**
 * Scans a `$'…'` ANSI-C string from the `$` at `i`, returning the exclusive
 * end (with `\` escapes; unterminated extends to the window end).
 */
const scan_ansi_c = (text: string, i: number, end: number): number => {
	let j = i + 2;
	while (j < end) {
		const c = text.charCodeAt(j);
		if (c === 92) j += 2;
		else if (c === 39) return j + 1;
		else j++;
	}
	return end;
};

/**
 * Emits a `$`-variable at `i` (`${…}`, `$word`, `$1`, or `$special`), returning the
 * new position. A `$` with no valid expansion after it is plain text (returns
 * `i + 1` with no token).
 */
const scan_dollar_var = (l: Lexer, i: number, to: number): number => {
	const { text } = l;
	const c1 = text.charCodeAt(i + 1);
	if (c1 === 123) {
		// `${…}` — balanced braces, so nested expansions (`${a:-${b}}`) span
		// fully; quoted spans are skipped (`${a:-"}"}`) and `\` escapes the
		// next char; unterminated extends to the window end
		let depth = 1;
		let j = i + 2;
		while (j < to) {
			const c = text.charCodeAt(j);
			if (c === 34 || c === 39) {
				j = skip_bash_quote(text, j, to, c);
			} else if (c === 92) {
				j += 2;
			} else if (c === 123) {
				depth++;
				j++;
			} else if (c === 125) {
				depth--;
				j++;
				if (depth === 0) break;
			} else {
				j++;
			}
		}
		const end = j > to ? to : j;
		l.leaf(T_VARIABLE, i, end);
		return end;
	}
	// a positional parameter without braces is one digit: `$10` is `$1` and a `0`
	if (is_digit(c1) && i + 2 <= to) {
		l.leaf(T_VARIABLE, i, i + 2);
		return i + 2;
	}
	if (is_ascii_word(c1)) {
		let j = i + 1;
		while (j < to && is_ascii_word(text.charCodeAt(j))) j++;
		l.leaf(T_VARIABLE, i, j);
		return j;
	}
	if (SPECIAL_VAR.has(c1)) {
		l.leaf(T_VARIABLE, i, i + 2);
		return i + 2;
	}
	return i + 1; // bare `$`
};

// how a completed frame finalizes into the frame beneath it
const R_ROOT = 0; // top-level window — nothing beneath it
const R_CMDSUB = 1; // `$(…)` interior → emit `)`, close the container, advance
const R_ARITH = 2; // `$((…))` interior → emit the second `)`, advance
const R_BACKTICK = 3; // backtick interior → emit the closing backtick, close, advance

// what bash would read a word as, for `BashFrame.place`
const P_COMMAND = 0; // a command's name, or a keyword
const P_CLOSED = 1; // a keyword, right after a compound command: the `then` of `if (a) then`
const P_ARG = 2; // an argument, or the rest of a word
const P_VALUE = 3; // the value of a leading assignment, up to a blank: the `b` of `a=b c`
const P_PATTERN = 4; // a `case` pattern, or the `esac` after the last one
const P_NAME = 5; // the name after `function`

/**
 * One suspended window scan on the explicit stack. A substitution pushes a frame
 * for its interior. String and heredoc bodies don't take one: they scan inline,
 * and when a substitution interrupts one, the frame records it (`in_string` or
 * `heredoc`), and the resume finishes it before the main scan. `ret` and `close` say
 * how the frame finalizes into the one beneath it when it completes.
 */
interface BashFrame {
	/**
	 * Where the scan resumes: the window's start, or the end of the substitution that
	 * suspended it. A running scan has its own cursor.
	 */
	i: number;
	/** Exclusive window end. */
	to: number;
	/** Whether a substitution interrupted a `"…"` body. */
	in_string: boolean;
	/** The heredoc whose body a substitution interrupted. */
	heredoc: Heredoc | null;
	/** What the next word is, one of the `P_*` values. */
	place: number;
	/** The `F_FOR` or `F_CASE` of a `for`, `select`, or `case` that awaits its `in` or `do`, or 0. */
	clause: number;
	/** The end of that keyword. The word after it is a name, even `in`. */
	clause_start: number;
	/** Paren depth in a process substitution, `<(…)` or `>(…)`, which is an argument. */
	proc: number;
	/** Inside the parens of an array, `a=(…)`, whose words are all values. */
	array: boolean;
	/**
	 * Where the last expansion, string, escaped char, extglob pattern, or line continuation
	 * inside a word ended, or -1. An escaped backtick doesn't count, nor does a continuation
	 * right after one or where no word is under way (`is_word_start`). Word characters that
	 * start there continue its word, so they are no keyword, builtin, boolean, function name, or
	 * file descriptor. A `#` there starts no comment.
	 */
	joined: number;
	/** Heredocs redirected on the current line, bodies pending. Pooled with the frame. */
	pending: Array<Heredoc>;
	/** The next of `pending` to lex. Past 0, its bodies are being lexed. */
	pending_idx: number;
	/**
	 * Paren depth in a `$(…)` or `$((…))`, which finds its own end: the `)` that brings it
	 * to 0 (recorded in `close`). It starts at 1 or 2, for the opener's own, and nested
	 * substitutions count in their own frames. It's 0 in a window whose end was known.
	 */
	depth: number;
	/**
	 * Paren depth in arithmetic: at least 2 inside a `((…))` or `$((…))`, 1 between the
	 * two parens that open a `((`, and 0 elsewhere. Closing back to 1 leaves arithmetic
	 * whatever follows, so `((a) ; cat <<EOF` is read as the nested subshell it is.
	 */
	arith: number;
	/** Inside a `[[ … ]]`, whose patterns and regexes hold metachars and `#`s as text. */
	cond: boolean;
	/**
	 * Paren depth in an extglob pattern such as `@(a|#b)`, where a `#` is text. None opens in
	 * a `[[ … ]]`. A negated subshell with no space, `!(a)`, and a product, `2*(a)`, count as one.
	 */
	glob: number;
	/** What the window is, one of the `R_*` values. */
	ret: number;
	/** The position of the closing delimiter, or -1 when it isn't found yet or there is none. */
	close: number;
}

interface BashMachine {
	l: Lexer;
	/** Frame pool doubling as the stack; frames at `sp` and above are dormant. */
	stack: Array<BashFrame>;
	sp: number;
}

const create_bash_frame = (): BashFrame => ({
	i: 0,
	to: 0,
	in_string: false,
	heredoc: null,
	place: P_COMMAND,
	clause: 0,
	clause_start: 0,
	proc: 0,
	array: false,
	joined: -1,
	pending: [],
	pending_idx: 0,
	depth: 0,
	arith: 0,
	cond: false,
	glob: 0,
	ret: R_ROOT,
	close: -1
});

/**
 * Pushes a window frame scanning `[from, to)`, reusing the pooled slot at the
 * stack top. The other parameters are the `BashFrame` fields of the same names.
 */
const mac_push_window = (
	mac: BashMachine,
	from: number,
	to: number,
	ret: number,
	close: number,
	depth: number
): void => {
	const { stack, sp } = mac;
	let f = stack[sp];
	if (f === undefined) {
		f = create_bash_frame();
		stack[sp] = f;
	}
	f.i = from;
	f.to = to;
	f.in_string = false;
	f.heredoc = null;
	f.place = ret === R_ARITH ? P_ARG : P_COMMAND;
	f.clause = 0;
	f.clause_start = 0;
	f.proc = 0;
	f.array = false;
	f.joined = -1;
	f.pending_idx = 0;
	f.depth = depth;
	f.arith = ret === R_ARITH ? 2 : 0;
	f.cond = false;
	f.glob = 0;
	f.ret = ret;
	f.close = close;
	mac.sp = sp + 1;
};

/**
 * Starts a `$(…)` command substitution or `$((…))` arithmetic expansion at
 * `i`: emits the opening events and pushes the interior window frame, which
 * discovers its own closing delimiter. The caller must suspend (write back its
 * state and return `false`); the driver's finalize emits the trailing
 * punctuation and advances the caller past it.
 */
const mac_push_dollar_paren = (mac: BashMachine, i: number, to: number): void => {
	const l = mac.l;
	const { text } = l;
	if (i + 2 < to && text.charCodeAt(i + 2) === 40) {
		// arithmetic expansion — `$((`/`))` are punctuation and the interior
		// lexes as ordinary bash; the window starts inside both parens
		// (depth 2), so the first closer of a well-formed `))` is emitted by
		// the interior and the second by the finalize (coalesced into one leaf)
		l.leaf(T_PUNCTUATION, i, i + 3); // `$((`
		mac_push_window(mac, i + 3, to, R_ARITH, -1, 2);
		return;
	}
	// command substitution — a container with an ordinary-bash interior
	l.open(T_COMMAND_SUBSTITUTION, i);
	l.leaf(T_PUNCTUATION, i, i + 2); // `$(`
	mac_push_window(mac, i + 2, to, R_CMDSUB, -1, 1);
};

/**
 * Starts a legacy backtick command substitution at `i`: emits the container
 * open and opening backtick, and pushes the interior window frame. A backslash
 * escapes the next char (e.g. an inner backtick); unterminated extends to `to`.
 */
const mac_push_backtick = (mac: BashMachine, i: number, to: number): void => {
	const l = mac.l;
	const { text } = l;
	let j = i + 1;
	while (j < to) {
		const c = text.charCodeAt(j);
		if (c === 92) {
			j += 2;
		} else if (c === 96) {
			break;
		} else {
			j++;
		}
	}
	const closed = j < to && text.charCodeAt(j) === 96;
	l.open(T_COMMAND_SUBSTITUTION, i);
	l.leaf(T_PUNCTUATION, i, i + 1); // opening backtick
	mac_push_window(mac, i + 1, closed ? j : to, R_BACKTICK, closed ? j : -1, 0);
};

/** Starts the substitution at `i`, a `$(` or a backtick. */
const mac_push_substitution = (mac: BashMachine, i: number, to: number): void => {
	if (mac.l.text.charCodeAt(i) === 96) mac_push_backtick(mac, i, to);
	else mac_push_dollar_paren(mac, i, to);
};

/**
 * Scans a `"…"` body from `j` (past the opening quote), emitting `$`-variable
 * leaves as it goes. Returns the exclusive end (past the closing quote, or the
 * window end when unterminated), or the bitwise complement of the position of
 * a `$(`/backtick nesting construct — the fast path lets bodies without
 * substitutions complete without a frame.
 */
const scan_dquote_body = (l: Lexer, j: number, to: number): number => {
	const { text } = l;
	let i = j;
	while (i < to) {
		const c = text.charCodeAt(i);
		if (c === 92) {
			i += 2;
		} else if (c === 34) {
			return i + 1;
		} else if (c === 36) {
			if (text.charCodeAt(i + 1) === 40) return ~i;
			i = scan_dollar_var(l, i, to);
		} else if (c === 96) {
			return ~i;
		} else {
			i++;
		}
	}
	return i > to ? to : i;
};

interface Heredoc {
	/** The delimiter word without its quoting. */
	delim: string;
	/** Whether any of that word was quoted, so that the body has no expansions. */
	quoted: boolean;
	/** `<<-`: the closing delimiter may be indented by tabs. */
	dash: boolean;
	/** Whether the body is in one container with the redirect, which ends its line. */
	inline: boolean;
}

/**
 * Scans the body of `hd` from `j` toward `to`, emitting `$`-variable leaves (unquoted
 * bodies only) and looking for the closing-delimiter line in the same forward pass. A
 * prescan for it would make nested heredocs quadratic. `j` may be mid-line, on a resume
 * past a substitution. In an unquoted body a line ending in an unescaped backslash joins the
 * next, so `EOF` after `foo\` doesn't close the body, while `EOF` after a lone `\` does.
 *
 * It closes the heredoc's container, at the closing delimiter or at `to` without one, and
 * returns where the window goes on. At a `$(` it returns the bitwise complement of its
 * position, with the container still open.
 */
const scan_heredoc_body = (l: Lexer, hd: Heredoc, j: number, to: number): number => {
	const { text } = l;
	const { delim, quoted } = hd;
	let i = j;
	while (i < to) {
		// a closing line is checked for only at a real line start, so a mid-line
		// resume finishes its line first
		if (text.charCodeAt(i - 1) === 10) {
			// `<<-` allows the close delimiter to be indented by tabs, not spaces;
			// plain `<<` requires it at column 0. Either way the delimiter must be the
			// whole (indent-stripped) line — no trailing content, blanks included.
			let k = i;
			while (k < to) {
				const c = text.charCodeAt(k);
				if (c === 9 && hd.dash) {
					k++;
				} else if (c === 92 && !quoted) {
					// a line of a lone `\` joins to the delimiter's and adds nothing to it
					const next = skip_line_break(text, k + 1);
					if (next === k + 1) break;
					k = next;
				} else {
					break;
				}
			}
			const e = k + delim.length;
			if (e <= to && text.startsWith(delim, k)) {
				const le = line_end_of(text, e, to);
				// the line's content excludes a trailing `\r` (CRLF)
				if (e === (le > e && text.charCodeAt(le - 1) === 13 ? le - 1 : le)) {
					l.leaf(T_HEREDOC_DELIMITER, k, e);
					l.close(e);
					// the rest of an inline one's line, its newline, lexes as usual
					return hd.inline ? e : le >= to ? to : le + 1;
				}
			}
		}
		if (quoted) {
			i = line_end_of(text, i, to) + 1;
			continue;
		}
		// to the end of the line, and of each line joined to it
		while (i < to) {
			const c = text.charCodeAt(i);
			if (c === 92) {
				const next = skip_line_break(text, i + 1);
				i = next === i + 1 ? i + 2 : next;
			} else if (c === 36) {
				if (text.charCodeAt(i + 1) === 40) return ~i; // `$(` — suspend
				i = scan_dollar_var(l, i, to);
			} else {
				i++;
				if (c === 10) break;
			}
		}
	}
	l.close(to);
	return to;
};

/**
 * Lexes the body of `hd` from `from`, setting `frame.i` to where the scan goes on, or returns
 * `false` after suspending the window at a substitution in it.
 */
const lex_heredoc_body = (
	mac: BashMachine,
	frame: BashFrame,
	hd: Heredoc,
	from: number
): boolean => {
	const at = scan_heredoc_body(mac.l, hd, from, frame.to);
	if (at < 0) {
		frame.heredoc = hd;
		mac_push_dollar_paren(mac, ~at, frame.to);
		return false;
	}
	frame.heredoc = null;
	frame.i = at;
	return true;
};

/**
 * Lexes the bodies of the queued heredocs from `frame.i`, just past a newline. Returns
 * `false` when a substitution in one suspended the window, and the resume finishes that
 * body and calls this again for the rest.
 */
const drain_pending = (mac: BashMachine, frame: BashFrame): boolean => {
	const { pending } = frame;
	while (frame.pending_idx < pending.length && frame.i < frame.to) {
		const hd = pending[frame.pending_idx++]!;
		mac.l.open(T_HEREDOC, frame.i);
		if (!lex_heredoc_body(mac, frame, hd, frame.i)) return false;
	}
	pending.length = 0;
	frame.pending_idx = 0;
	return true;
};

/** Whether a word that ends at `i` is whole, with nothing after it that continues it. */
const is_word_end = (text: string, i: number, to: number): boolean => {
	if (i >= to) return true;
	const c = text.charCodeAt(i);
	if (c === 92) {
		// a line continuation, taken to end the word, or an escaped backtick
		return text.charCodeAt(i + 1) === 96 || skip_line_break(text, i + 1) !== i + 1;
	}
	return is_space(c) || is_metachar(c);
};

/** Whether `c` ends the name after `function`: a blank, a metacharacter, or quoting. */
const is_function_name_end = (c: number): boolean =>
	is_space(c) || is_metachar(c) || c === 34 || c === 36 || c === 39 || c === 92 || c === 96;

/**
 * Whether an operator at the scan position separates commands. In arithmetic, `[[ … ]]`, an
 * extglob pattern, and an array it's part of an expression.
 */
const separates_commands = (frame: BashFrame): boolean =>
	frame.arith === 0 && !frame.cond && frame.glob === 0 && !frame.array;

/**
 * Scans a multi-char operator starting at `i` for the leading char `c`
 * (one of `| & > !`); heredoc, `<<<`, `;;`, and `=` cases are handled by the
 * caller. Returns its length.
 */
const bash_operator_len = (text: string, i: number, to: number, c: number): number => {
	const c1 = i + 1 < to ? text.charCodeAt(i + 1) : 0;
	switch (c) {
		case 124: // |
			return c1 === 124 ? 2 : 1; // || |
		case 38: // &
			if (c1 === 38) return 2; // &&
			if (c1 === 62) return text.charCodeAt(i + 2) === 62 ? 3 : 2; // &>> &>
			return 1; // &
		case 62: // >
			return c1 === 62 ? 2 : 1; // >> >
		default: // 33 `!`
			return c1 === 61 ? 2 : 1; // != !
	}
};

/**
 * Finishes the string or heredoc bodies that a substitution interrupted, leaving `frame.i`
 * where the main scan goes on. Returns `false` when another one suspended the frame again.
 */
const resume_bash_body = (mac: BashMachine, frame: BashFrame): boolean => {
	if (frame.in_string) {
		const { l } = mac;
		const r = scan_dquote_body(l, frame.i, frame.to);
		if (r < 0) {
			mac_push_substitution(mac, ~r, frame.to);
			return false;
		}
		l.close(r);
		frame.i = r;
		frame.joined = r;
		frame.in_string = false;
	} else if (frame.heredoc !== null && !lex_heredoc_body(mac, frame, frame.heredoc, frame.i)) {
		return false;
	}
	return frame.pending_idx === 0 || drain_pending(mac, frame);
};

/** Whether the keyword at `i`, whose value in `WORD_INDEX` is `word`, is one in its `place`. */
const is_bash_keyword = (
	text: string,
	i: number,
	word: number,
	place: number,
	frame: BashFrame
): boolean => {
	if ((word & F_IN) !== 0 || ((word & F_DO) !== 0 && place > P_CLOSED)) {
		return (
			frame.clause !== 0 &&
			((word & F_IN) !== 0 || frame.clause === F_FOR) &&
			is_word_start(text, i) &&
			skip_blank(text, frame.clause_start, i) !== i
		);
	}
	return (
		place <= P_CLOSED || (place === P_PATTERN && (word & F_ESAC) !== 0 && is_word_start(text, i))
	);
};

/**
 * Runs (or resumes) a window frame — the core per-token scan. Returns `true` when
 * the window completes, at its end or at the `)` that closes it, or `false` after
 * pushing a substitution-interior frame, which the driver runs before resuming
 * this frame.
 */
const run_bash_window = (mac: BashMachine, frame: BashFrame): boolean => {
	const l = mac.l;
	const { text } = l;
	const { to } = frame;
	if (!resume_bash_body(mac, frame)) return false;

	let { i, place, joined } = frame;

	while (i < to) {
		const c = text.charCodeAt(i);

		if (c === 10) {
			i++;
			// a `[[ … ]]` left open isn't trusted past its line
			if (place < P_PATTERN && frame.arith === 0 && !frame.array) place = P_COMMAND;
			if (frame.pending.length > 0) {
				frame.i = i;
				frame.place = place;
				if (!drain_pending(mac, frame)) return false;
				i = frame.i;
			}
			continue;
		}
		if (is_space(c)) {
			i++;
			if (place === P_VALUE && !frame.array) place = P_COMMAND;
			continue;
		}

		const is_name = place === P_NAME;
		if (is_name) place = P_ARG;

		// a backslash outside quotes makes the next char literal (`\``, `\'`, `\"`,
		// `\$`, `\#`), and before a newline continues the line
		if (c === 92) {
			const next = skip_line_break(text, i + 1);
			if (next !== i + 1) {
				if (i === joined || (text.charCodeAt(i - 1) !== 96 && !is_word_start(text, i)))
					joined = next;
				else if (is_name) place = P_NAME; // the name can be on the next line
				i = next;
				continue;
			}
			i += 2;
			if (place <= P_CLOSED) {
				// an escaped backtick opens or closes a nested substitution within backticks
				if (text.charCodeAt(i - 1) !== 96) place = P_ARG;
			} else if (place === P_ARG && text.charCodeAt(i - 1) === 96) {
				if (is_word_start(text, i - 2)) place = P_COMMAND;
			}
			// an escaped backtick opens a nested substitution within backticks, so it joins nothing
			if (text.charCodeAt(i - 1) !== 96) joined = i;
			continue;
		}

		// shebang / comments
		if (c === 35) {
			if (i === 0 && text.charCodeAt(1) === 33) {
				const le = scan_to_line_end(text, i, to);
				l.leaf(T_SHEBANG, i, le);
				i = le;
				continue;
			}
			// in arithmetic, `[[ … ]]`, and extglob patterns only whitespace counts, since `$((#`, the
			// `(#|$)` of a regex, and `@(#a)` start no comment
			// TODO a `#` after the `)` of `<(x)` or `a=(x)` starts none either, and this takes it for
			// a comment
			if (
				i !== joined &&
				(frame.arith >= 2 || frame.cond || frame.glob > 0
					? is_space(text.charCodeAt(i - 1))
					: is_word_start(text, i))
			) {
				const le = scan_to_line_end(text, i, to);
				l.leaf(T_COMMENT, i, le);
				i = le;
				continue;
			}
			i++;
			continue;
		}

		// `$` expansions
		if (c === 36) {
			const c1 = text.charCodeAt(i + 1);
			if (place <= P_CLOSED && c1 !== 32) place = P_ARG; // `$ ` is a prompt
			if (c1 === 40) {
				frame.place = place;
				mac_push_dollar_paren(mac, i, to);
				return false;
			}
			if (c1 === 39) {
				const e = scan_ansi_c(text, i, to);
				l.leaf(T_STRING, i, e);
				i = e;
				joined = i;
				continue;
			}
			i = scan_dollar_var(l, i, to);
			joined = i;
			continue;
		}

		// strings
		if (c === 34) {
			if (place <= P_CLOSED) place = P_ARG;
			l.open(T_STRING, i);
			const r = scan_dquote_body(l, i + 1, to);
			if (r >= 0) {
				// no substitutions — the whole string completed inline
				l.close(r);
				i = r;
				joined = i;
				continue;
			}
			// suspend mid-string: the resume finishes the body
			frame.in_string = true;
			frame.place = place;
			mac_push_substitution(mac, ~r, to);
			return false;
		}
		if (c === 39) {
			if (place <= P_CLOSED) place = P_ARG;
			const close = text.indexOf("'", i + 1);
			const e = close === -1 || close >= to ? to : close + 1;
			l.leaf(T_STRING, i, e);
			i = e;
			joined = i;
			continue;
		}

		// legacy backtick command substitution
		if (c === 96) {
			if (place <= P_CLOSED) place = P_ARG;
			frame.place = place;
			mac_push_backtick(mac, i, to);
			return false;
		}

		// numbers and file descriptors
		if (is_digit(c)) {
			if (place <= P_CLOSED) place = P_ARG;
			const next = text.charCodeAt(i + 1);
			// a shift's left operand (`((1<<2))`). Before `>`, `>>`, or one `<` a digit stays a
			// descriptor even in arithmetic, since `((cmd 4>&-) | …)` is a nested subshell
			const shifted = frame.arith >= 2 && next === 60 && text.charCodeAt(i + 2) === 60;
			if ((next === 62 || next === 60) && !shifted && i !== joined) {
				// `\b\d(?=>>?|<)` — a single-digit file descriptor
				l.leaf(T_FILE_DESCRIPTOR, i, i + 1);
				i++;
				continue;
			}
			const num_end = scan_bash_number(text, i, to);
			if (!is_ascii_word(text.charCodeAt(num_end))) {
				l.leaf(T_NUMBER, i, num_end);
				i = num_end;
				continue;
			}
			// digit-led but part of a larger word — fall through to word handling
		}

		// words: function defs, keywords, builtins, booleans, else plain
		if (is_ascii_word(c)) {
			let wend = i + 1;
			while (wend < to && is_ascii_word(text.charCodeAt(wend))) wend++;
			const word_place = place;
			if (place <= P_CLOSED) place = P_ARG;
			if (i === joined) {
				i = wend;
				continue;
			}
			if (is_name) {
				// the name is the whole word: `my-func`
				while (wend < to && !is_function_name_end(text.charCodeAt(wend))) wend++;
				l.leaf(T_FUNCTION, i, wend);
				place = P_CLOSED; // its body follows
				i = wend;
				continue;
			}
			const a = skip_space(text, wend, to);
			if (text.charCodeAt(a) === 40 && text.charCodeAt(skip_space(text, a + 1, to)) === 41) {
				l.leaf(T_FUNCTION, i, wend); // `name()` definition
				i = wend;
				continue;
			}
			const word = WORD_INDEX.find(text, i, wend);
			const kind = word & KIND_MASK;
			if (kind === 0 || !is_word_end(text, wend, to)) {
				// `a=b`, `a+=b`, or `a[0]=b` before a command
				if (word_place === P_COMMAND) {
					const e = text.charCodeAt(wend) === 43 ? wend + 1 : wend;
					if (text.charCodeAt(e) === 61 || text.charCodeAt(wend) === 91) place = P_VALUE;
				}
			} else if (kind === K_BOOLEAN) {
				if (is_word_start(text, i) || text.charCodeAt(i - 1) === 61) l.leaf(T_BOOLEAN, i, wend);
			} else if (kind === K_BUILTIN) {
				if (word_place === P_COMMAND) l.leaf(T_BUILTIN, i, wend);
			} else if (is_bash_keyword(text, i, word, word_place, frame)) {
				l.leaf(T_KEYWORD, i, wend);
				if ((word & F_COMMAND) !== 0) {
					place = P_COMMAND;
					if ((word & F_DO) !== 0) frame.clause = 0;
				} else if ((word & F_CLOSED) !== 0) {
					place = P_CLOSED;
				} else if ((word & (F_FOR | F_CASE)) !== 0) {
					frame.clause = word & (F_FOR | F_CASE);
					frame.clause_start = wend;
				} else if ((word & F_IN) !== 0) {
					place = frame.clause === F_CASE ? P_PATTERN : P_ARG;
					frame.clause = 0;
				} else if ((word & F_FUNCTION) !== 0) {
					place = P_NAME;
				}
			}
			i = wend;
			continue;
		}

		// `<` — here-string, heredoc, or `<`/`<<` operator
		if (c === 60) {
			if (place <= P_CLOSED) place = P_ARG;
			if (text.charCodeAt(i + 1) === 60) {
				if (text.charCodeAt(i + 2) === 60) {
					l.leaf(T_OPERATOR, i, i + 3); // `<<<`
					i += 3;
					continue;
				}
				// a shift in arithmetic, else a heredoc when a delimiter follows
				const consumed = frame.arith >= 2 ? -1 : lex_bash_heredoc_start(mac, frame, i, to);
				if (consumed === -2) {
					// suspended mid-body at a substitution — the resume finishes the heredoc
					frame.place = place;
					return false;
				}
				if (consumed !== -1) {
					i = consumed;
					continue;
				}
				l.leaf(T_OPERATOR, i, i + 2);
				i += 2;
				continue;
			}
			l.leaf(T_OPERATOR, i, i + 1); // `<`
			i++;
			continue;
		}

		// `&d` file descriptor before the `&` operator forms
		if (
			c === 38 &&
			is_digit(text.charCodeAt(i + 1)) &&
			!is_ascii_word(text.charCodeAt(i + 2)) &&
			!is_ascii_word(text.charCodeAt(i - 1))
		) {
			l.leaf(T_FILE_DESCRIPTOR, i, i + 2);
			i += 2;
			continue;
		}

		// `;;` operator vs `;` punctuation
		if (c === 59) {
			const c1 = text.charCodeAt(i + 1);
			// the regex of a `[[ … ]]` can hold a `;` only in parens, and rarely before a blank
			if (frame.cond && (i + 1 >= to || is_space(c1))) frame.cond = false;
			if (separates_commands(frame)) {
				place = c1 === 59 || c1 === 38 ? P_PATTERN : P_COMMAND; // `;;` or `;&`
			}
			if (c1 === 59) {
				l.leaf(T_OPERATOR, i, i + 2);
				i += 2;
			} else {
				l.leaf(T_PUNCTUATION, i, i + 1);
				i++;
			}
			continue;
		}

		// `=` — plain, except `==` / `=~`
		if (c === 61) {
			const c1 = text.charCodeAt(i + 1);
			if (c1 === 126 || c1 === 61) {
				l.leaf(T_OPERATOR, i, i + 2);
				i += 2;
			} else {
				i++;
			}
			continue;
		}

		// operators
		if (c === 124 || c === 38 || c === 62 || c === 33) {
			const len = bash_operator_len(text, i, to, c);
			if (c === 33) {
				// a `!` before a blank negates the command after it
				if (place <= P_CLOSED && !is_space(text.charCodeAt(i + 1))) place = P_ARG;
			} else if (c === 62 || (c === 38 && text.charCodeAt(i + 1) === 62)) {
				if (place <= P_CLOSED) place = P_ARG; // `>`, `>>`, `&>`, or `&>>`
			} else if (
				place !== P_PATTERN &&
				separates_commands(frame) &&
				!is_redirect_end(text.charCodeAt(i - 1))
			) {
				place = P_COMMAND;
			}
			l.leaf(T_OPERATOR, i, i + len);
			i += len;
			continue;
		}

		if (c === 40) {
			if (frame.depth > 0) frame.depth++;
			if (frame.arith > 0 || text.charCodeAt(i + 1) === 40) frame.arith++;
			const before = text.charCodeAt(i - 1);
			if (frame.glob > 0 || (!frame.cond && i !== joined && is_extglob_op(before))) frame.glob++;
			if (before === 61 && i !== joined && separates_commands(frame)) {
				frame.array = true;
			} else if (frame.arith > 0) {
				if (place <= P_CLOSED) place = P_ARG;
			} else if (place !== P_PATTERN && separates_commands(frame)) {
				place = P_COMMAND;
				if (frame.proc > 0 || is_redirect_end(before)) frame.proc++;
			}
			l.leaf(T_PUNCTUATION, i, i + 1);
			i++;
			continue;
		}
		if (c === 41) {
			if (frame.depth > 0 && --frame.depth === 0) {
				frame.close = i; // the window's end, which the driver's finalize emits
				return true;
			}
			if (frame.arith > 0 && --frame.arith === 1) frame.arith = 0;
			if (frame.glob > 0) {
				if (--frame.glob === 0) joined = i + 1; // the word goes on after the pattern
			} else if (frame.array) {
				frame.array = false;
			} else if (separates_commands(frame)) {
				if (place === P_PATTERN) place = P_COMMAND;
				else if (frame.proc > 0 && --frame.proc === 0) place = P_ARG;
				else place = P_CLOSED;
			}
			l.leaf(T_PUNCTUATION, i, i + 1);
			i++;
			continue;
		}
		if (c === 123 || c === 125 || c === 91 || c === 93 || c === 44) {
			if (place <= P_CLOSED) {
				// a `{` before a blank opens a group, and a `}` closes one
				if (c === 125) place = P_CLOSED;
				else if (c === 123 && is_space(text.charCodeAt(i + 1))) {
					place = P_COMMAND;
					frame.clause = 0; // the body of a `for ((…))` can be a group
				} else if (c !== 93 || place !== P_CLOSED) place = P_ARG; // not the end of a `]]`
			}
			// the blanks tell the keywords from the `[[:space:]]` of a regex
			if (c === 91 && text.charCodeAt(i + 1) === 91) {
				if (i !== joined && is_word_start(text, i) && is_space(text.charCodeAt(i + 2))) {
					frame.cond = true;
				}
			} else if (
				c === 93 &&
				text.charCodeAt(i + 1) === 93 &&
				i !== joined &&
				is_space(text.charCodeAt(i - 1))
			) {
				if (frame.cond) place = P_CLOSED;
				frame.cond = false;
			}
			l.leaf(T_PUNCTUATION, i, i + 1);
			i++;
			continue;
		}

		i++; // anything else is plain text
		if (place <= P_CLOSED) place = P_ARG;
	}
	return true;
};

/** The `quote` state inside `$'…'` in a heredoc's delimiter word, where a backslash escapes. */
const Q_ANSI_C = 36;

/**
 * Scans a heredoc's delimiter word from `i`, returning its exclusive end: the first
 * blank, newline, or shell metacharacter outside quotes, or a line continuation. An
 * unterminated quote stops at the end of the line.
 */
const scan_heredoc_delim = (text: string, i: number, to: number): number => {
	let quote = 0;
	let j = i;
	while (j < to) {
		const c = text.charCodeAt(j);
		if (c === 10 || c === 13) break;
		if (quote !== 0) {
			if (c === (quote === Q_ANSI_C ? 39 : quote)) quote = 0;
			else if (c === 92 && is_escaped_in_quote(text.charCodeAt(j + 1), quote)) j++;
		} else if (c === 36 && text.charCodeAt(j + 1) === 39) {
			quote = Q_ANSI_C;
			j++;
		} else if (c === 36 && text.charCodeAt(j + 1) === 36) {
			j++; // `$$` is a pair, so a quote after it is a plain one
		} else if (c === 39 || c === 34) {
			quote = c;
		} else if (c === 92) {
			const next = text.charCodeAt(j + 1);
			if (next === 10 || next === 13) break; // a line continuation
			j++;
		} else if (is_space(c) || is_metachar(c)) {
			break;
		}
		j++;
	}
	return j > to ? to : j;
};

/**
 * Whether a backslash inside `quote` is removed before `c`: before `$`, a backtick, `"`, or a
 * backslash in `"…"`, before `'` or a backslash in `$'…'`, and never in `'…'`.
 */
const is_escaped_in_quote = (c: number, quote: number): boolean =>
	quote === 34
		? c === 36 || c === 96 || c === 34 || c === 92
		: quote === Q_ANSI_C && (c === 39 || c === 92);

/**
 * Removes the quoting from the delimiter word `[from, to)`, giving the line that closes
 * the heredoc. The word equals its result exactly when nothing in it is quoted. The other
 * escapes of `$'…'` (`\t`, `\x41`) are kept as written, where bash decodes them.
 */
const unquote_heredoc_delim = (text: string, from: number, to: number): string => {
	let out = '';
	let quote = 0;
	let start = from; // of the run not yet copied
	for (let j = from; j < to; j++) {
		const c = text.charCodeAt(j);
		const next = j + 1 < to ? text.charCodeAt(j + 1) : 0;
		if (quote === 0 && c === 36 && next === 39) {
			out += text.slice(start, j);
			quote = Q_ANSI_C;
			start = j + 2;
			j++; // past the `'`
			continue;
		} else if (quote === 0 && c === 36 && next === 36) {
			j++; // a `$$` pair, as in `scan_heredoc_delim`
			continue;
		} else if (quote === 0 ? c === 39 || c === 34 : c === (quote === Q_ANSI_C ? 39 : quote)) {
			quote = quote === 0 ? c : 0;
		} else if (c === 92 && (quote === 0 || is_escaped_in_quote(next, quote))) {
			out += text.slice(start, j);
			start = j + 1;
			j++; // the escaped char is copied as is
			continue;
		} else if (c !== 36 || quote !== 0 || next !== 34) {
			continue; // an ordinary char. The `$` of `$"…"` is dropped
		}
		out += text.slice(start, j);
		start = j + 1;
	}
	return out + text.slice(start, to);
};

/**
 * Whether the delimiter word `[from, to)`, which unquotes to nothing, is closed quotes,
 * such as `''` or `$""`. The other such words end in an open quote or a lone backslash, so
 * they hold an odd number of chars that aren't `$`.
 */
const is_empty_quotes = (text: string, from: number, to: number): boolean => {
	let count = 0;
	for (let i = from; i < to; i++) {
		if (text.charCodeAt(i) !== 36) count++;
	}
	return count % 2 === 0;
};

/**
 * Handles a `<<`/`<<-` heredoc redirect at `i`. Emits the opening delimiter and
 * either consumes the heredoc inline (when only blanks follow it on the line and
 * no other heredoc is queued) or queues it on `frame.pending` for draining at the
 * next newline. Returns the new position, -1 when no delimiter it reads follows (the caller
 * emits `<<` as an operator), or -2 when the inline body hit a substitution
 * and the window suspended mid-body (the caller returns `false`).
 */
const lex_bash_heredoc_start = (
	mac: BashMachine,
	frame: BashFrame,
	i: number,
	to: number
): number => {
	const l = mac.l;
	const { text } = l;
	let k = i + 2;
	const dash = text.charCodeAt(k) === 45;
	if (dash) k++; // `<<-`
	k = skip_blank(text, k, to);
	const c = text.charCodeAt(k);
	const c1 = text.charCodeAt(k + 1);
	// A comment, a substitution, or a `${…}` is refused from its first chars: a refusal
	// after a long scan, repeated at each `<<` the scan passed over, is quadratic.
	if (c === 35 || c === 96 || (c === 36 && (c1 === 40 || c1 === 123))) return -1;
	const delim_token_end = scan_heredoc_delim(text, k, to);
	if (delim_token_end === k) return -1; // no delimiter word
	// empty for `<<''`, which the first empty line closes
	const delim = unquote_heredoc_delim(text, k, delim_token_end);
	// an opening quote with nothing after it on the line, whose string runs past it
	if (delim === '' && !is_empty_quotes(text, k, delim_token_end)) return -1;

	const after = skip_blank(text, delim_token_end, to);
	const body_start = skip_line_break(text, after);
	const contiguous = after >= to || body_start !== after;
	const quoted = delim.length !== delim_token_end - k; // any quoting stops expansion

	// non-contiguous, or another heredoc already queued: defer the body so the
	// queued order (first redirect → first body) is preserved
	const inline = contiguous && frame.pending.length === 0;
	const hd: Heredoc = { delim, quoted, dash, inline };
	if (!inline || after >= to) {
		l.leaf(T_HEREDOC_DELIMITER, i, delim_token_end);
		if (!inline) frame.pending.push(hd);
		return delim_token_end;
	}

	// contiguous single heredoc — one container from opener to closing delimiter
	l.open(T_HEREDOC, i);
	l.leaf(T_HEREDOC_DELIMITER, i, delim_token_end);
	return lex_heredoc_body(mac, frame, hd, body_start) ? frame.i : -2;
};

/**
 * Drives the explicit frame stack to completion: runs the top frame, and when
 * it finishes, pops it and finalizes it into the frame beneath — emitting the
 * construct's trailing events and advancing that frame past the consumed
 * region. A frame that pushes a child returns `false`, so the child runs next
 * and this frame resumes only once the child (and its own descendants) have
 * completed.
 */
const run_bash = (mac: BashMachine): void => {
	const l = mac.l;
	while (mac.sp > 0) {
		const frame = mac.stack[mac.sp - 1]!;
		if (!run_bash_window(mac, frame)) continue; // a child was pushed — run it first
		mac.sp -= 1;
		// let go of the text for when the frame is pooled: a heredoc delimiter is a slice of it,
		// which a long one keeps alive. Here and not over the pool after a call, since every
		// later call would walk the frames that a deep input left there.
		if (frame.pending.length > 0) frame.pending.length = 0; // queued at the end of the text
		const ret = frame.ret;
		if (ret === R_ROOT) continue;
		const parent = mac.stack[mac.sp - 1]!;
		const { close } = frame;
		if (ret === R_ARITH) {
			if (close === -1) {
				parent.i = frame.to; // unterminated
			} else {
				// the second `)` of a well-formed `))`
				l.leaf(T_PUNCTUATION, close, close + 1);
				parent.i = close + 1;
			}
		} else if (close === -1) {
			// unterminated `$(…)`/backtick — the container extends to the window end
			l.close(frame.to);
			parent.i = frame.to;
		} else {
			l.leaf(T_PUNCTUATION, close, close + 1); // `)` or the closing backtick
			l.close(close + 1);
			parent.i = close + 1;
		}
		parent.joined = parent.i;
	}
};

/** Machines kept between calls, frames and all, as `ts_machines` in `lexer_ts.ts` are. */
const bash_machines: Array<BashMachine> = [];

const lex_bash = (l: Lexer): void => {
	const mac = bash_machines.pop() ?? { l, stack: [], sp: 0 };
	mac.l = l;
	mac.sp = 0;
	mac_push_window(mac, l.pos, l.end, R_ROOT, -1, 0);
	run_bash(mac);
	// let go of the lexer and its text before pooling
	mac.l = Lexer.shape_anchor;
	if (mac.stack.length > FRAMES_RETAIN_MAX) mac.stack.length = FRAMES_RETAIN_MAX;
	bash_machines.push(mac);
};

/**
 * The bash family of shells, registered as `sh`, `bash`, and `shell`. POSIX sh is
 * lexed as bash.
 */
export const lexer_bash: SyntaxLang = { id: 'sh', aliases: ['bash', 'shell'], lex: lex_bash };
