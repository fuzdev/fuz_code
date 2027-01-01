/**
 * Pathological input generators for the lexer engine — workload classes that
 * realistic samples don't cover: deep nesting, huge single lines, very long
 * and escape-heavy strings, many tiny tokens, colon/angle/paren-dense
 * text that stresses the ts lexer's bounded heuristic scans
 * (`is_annotated_name`, `scan_balanced_angle`, `is_function_variable`),
 * and probe-starved text — dense in a construct char while lacking a char
 * its scanner probes for (`<` vs `{` vs `&`, link `]`/`)`) — that stresses
 * the monotonic probe caches (`advance_probe`).
 *
 * Shared by the linearity suite (`lexer.pathological.test.ts`) and the
 * benchmark runner (`benchmark/benchmarks.ts`) so the same workloads are both
 * CI-enforced and perf-tracked.
 *
 * @module
 */

export interface PathologicalCase {
	name: string;
	lang: string;
	/**
	 * Generates an input of approximately `size` chars (at least one repetition
	 * of the case's building block, so tiny sizes still produce valid input).
	 */
	generate: (size: number) => string;
}

const repeat_to_size = (unit: string, size: number): string =>
	unit.repeat(Math.max(1, Math.round(size / unit.length)));

// fixed nesting depth for the repeated-block deep-nesting cases — constant
// depth repeated to reach the target size, measuring input-length scaling at
// realistic nesting. The *_full_depth cases scale nesting depth with size
// instead: linear because substitution/interpolation interiors discover their
// own closing delimiters during real tokenization (a per-level close-prescan
// would make them O(depth²)). Unbounded-depth stack safety is covered by the
// per-lexer `deep nesting` test suites.
const NESTING_DEPTH = 32;

export const PATHOLOGICAL_CASES: Array<PathologicalCase> = [
	{
		// every `:` is checked for an annotation, by `is_function_variable` and
		// `is_annotated_name`
		name: 'ts_colon_dense',
		lang: 'ts',
		generate: (size) => repeat_to_size('a:', size)
	},
	{
		// every ident is followed by `<` with no `>` in the text, so the probe
		// must skip each generic-call scan
		name: 'ts_angle_dense',
		lang: 'ts',
		generate: (size) => repeat_to_size('a<', size)
	},
	{
		// every ident is followed by `= (` with no `)` in the text, so the probe
		// must skip each balanced-paren scan
		name: 'ts_paren_dense',
		lang: 'ts',
		generate: (size) => repeat_to_size('a=(', size)
	},
	{
		// each `<` starts a generic scan, and to that scan the backtick opens a template
		// that never closes, since the ones after it are escaped
		name: 'ts_angle_open_template',
		lang: 'ts',
		generate: (size) => repeat_to_size('a<{/\\`>/\n', size)
	},
	{
		// the same for the scan each `= (` starts
		name: 'ts_paren_open_template',
		lang: 'ts',
		generate: (size) => repeat_to_size('a=(//\\`)\n', size)
	},
	{
		// each `/` could start a regex, whose class never closes before the line's end
		name: 'ts_regex_open_class',
		lang: 'ts',
		generate: (size) => repeat_to_size('=/[', size)
	},
	{
		// each `/` could start a regex, and to the scan from it every later `/` is escaped
		name: 'ts_regex_escaped_slash',
		lang: 'ts',
		generate: (size) => repeat_to_size('\\/', size)
	},
	{
		// template literals with interpolations nested NESTING_DEPTH deep
		name: 'ts_deep_template',
		lang: 'ts',
		generate: (size) =>
			repeat_to_size('`${'.repeat(NESTING_DEPTH) + '1' + '}`'.repeat(NESTING_DEPTH) + ';\n', size)
	},
	{
		// one enormous line of ordinary code — no newlines anywhere
		name: 'ts_huge_line',
		lang: 'ts',
		generate: (size) => repeat_to_size("const x1 = fn(a, 'str') + 42; ", size)
	},
	{
		// a single giant string literal
		name: 'ts_long_string',
		lang: 'ts',
		generate: (size) => `const s = "${'x'.repeat(Math.max(1, size - 14))}";`
	},
	{
		// a single string that is nothing but escapes
		name: 'ts_escape_heavy',
		lang: 'ts',
		generate: (size) => `const s = "${'\\x'.repeat(Math.max(1, Math.floor(size / 2) - 7))}";`
	},
	{
		// maximum token density — operator/number/punctuation every few chars
		name: 'ts_many_tiny',
		lang: 'ts',
		generate: (size) => repeat_to_size('a=1;', size)
	},
	{
		// one giant punctuation run — stresses emit-time span coalescing
		name: 'json_deep_array',
		lang: 'json',
		generate: (size: number): string => {
			const half = Math.max(1, Math.floor((size - 1) / 2));
			return '['.repeat(half) + '1' + ']'.repeat(half);
		}
	},
	{
		// every `<` opens a tag that never closes — one giant unterminated tag
		// churning through attribute names
		name: 'html_angle_flood',
		lang: 'html',
		generate: (size) => repeat_to_size('<a ', size)
	},
	{
		// attribute-dense tags in every value form
		name: 'html_attr_dense',
		lang: 'html',
		generate: (size) => repeat_to_size('<a b="c" d=e f>', size)
	},
	{
		// entity-dense text
		name: 'html_entity_dense',
		lang: 'html',
		generate: (size) => repeat_to_size('&amp;x', size)
	},
	{
		// expression-dense template text — a ts embed per `{…}`, which finds
		// the closing brace itself
		name: 'svelte_expression_dense',
		lang: 'svelte',
		generate: (size) => repeat_to_size('{x}', size)
	},
	{
		// each expression is a ts embed of its own, and the `/` in it could start a regex
		// whose class never closes before the line's end
		name: 'svelte_expression_regex_open_class',
		lang: 'svelte',
		generate: (size) => repeat_to_size('{=/[}', size)
	},
	{
		// the same in attribute values, where the `/` comes first
		name: 'svelte_attr_regex_open_class',
		lang: 'svelte',
		generate: (size) => repeat_to_size('<a b={/[}>', size)
	},
	{
		// emphasis-delimiter-dense text — every `*`/`_` probes for a closer
		name: 'md_emphasis_dense',
		lang: 'md',
		generate: (size) => repeat_to_size('*a _b ', size)
	},
	{
		// fence-dense markdown — block scanner + close-fence line scans
		name: 'md_fence_dense',
		lang: 'md',
		generate: (size) => repeat_to_size('```ts\nlet x = 1;\n```\n', size)
	},
	{
		// `[`-dense text with no closing `]` — each `[` probes for a link closer
		// that never comes; a naive per-`[` forward scan would be quadratic
		name: 'md_bracket_dense',
		lang: 'md',
		generate: (size) => repeat_to_size('[', size)
	},
	{
		// `[x](`-dense text — exercises both the `]` and `)` link-closer probes
		// with no closing `)` in reach
		name: 'md_link_paren_dense',
		lang: 'md',
		generate: (size) => repeat_to_size('[x](', size)
	},
	{
		// expression-valued attributes — tag scanner + expression interplay
		name: 'svelte_attr_expr_dense',
		lang: 'svelte',
		generate: (size) => repeat_to_size('<a b={c} {d} />', size)
	},
	{
		// the quote in each comment opens a string to the look for a half-typed expression
		name: 'svelte_attr_half_typed_dense',
		lang: 'svelte',
		generate: (size) => repeat_to_size('<a b="{/*"*/}" />', size)
	},
	{
		name: 'svelte_attr_half_typed_lines',
		lang: 'svelte',
		generate: (size) => repeat_to_size('<a b="{c" />\n', size)
	},
	{
		// tag-dense svelte with no `{` anywhere — the expression-brace probe
		// never hits, so it must be cached rather than re-run per tag
		name: 'svelte_tag_only_dense',
		lang: 'svelte',
		generate: (size) => repeat_to_size('<i>a</i>', size)
	},
	{
		// tag-dense html with no `&` anywhere — the entity probe never hits, so
		// it must be cached across text gaps and attribute values
		name: 'html_no_entity_dense',
		lang: 'html',
		generate: (size) => repeat_to_size('<i>a</i>', size)
	},
	{
		// one raw-markup tag per line — md keeps the markup probes
		// across lines, so an absent `&` costs one probe per document, not one
		// per line
		name: 'md_tag_per_line',
		lang: 'md',
		generate: (size) => repeat_to_size('<b c="d">x</b>\n', size)
	},
	{
		// one link opener per line with no `)` anywhere — the link probes must
		// stay monotonic across lines, not just within one
		name: 'md_link_paren_per_line',
		lang: 'md',
		generate: (size) => repeat_to_size('[x](y\n', size)
	},
	{
		// nested rules NESTING_DEPTH deep — one lookahead per item
		name: 'css_deep_nesting',
		lang: 'css',
		generate: (size) =>
			repeat_to_size('a{'.repeat(NESTING_DEPTH) + 'color:red;' + '}'.repeat(NESTING_DEPTH), size)
	},
	{
		// command substitutions NESTING_DEPTH deep
		name: 'bash_deep_command_sub',
		lang: 'sh',
		generate: (size) =>
			repeat_to_size(
				'echo $('.repeat(NESTING_DEPTH) + 'ls' + ')'.repeat(NESTING_DEPTH) + '\n',
				size
			)
	},
	{
		// one interpolation nest as deep as the input allows — every char is a
		// delimiter of the same construct, so any per-level rescan is quadratic
		name: 'ts_template_full_depth',
		lang: 'ts',
		generate: (size: number): string => {
			const depth = Math.max(1, Math.floor(size / 5));
			return '`${'.repeat(depth) + '1' + '}`'.repeat(depth);
		}
	},
	{
		// one command-substitution nest as deep as the input allows
		name: 'bash_cmdsub_full_depth',
		lang: 'sh',
		generate: (size: number): string => {
			const depth = Math.max(1, Math.floor(size / 3));
			return '$('.repeat(depth) + 'x' + ')'.repeat(depth);
		}
	},
	{
		// heredocs opened inside command substitutions, nested as deep as the
		// input allows — each body suspends at the next `$(`, so the closing
		// delimiter must be discovered in the same forward pass (a per-heredoc
		// close-prescan would be O(depth²), the bug this case guards against)
		name: 'bash_heredoc_sub_full_depth',
		lang: 'sh',
		generate: (size: number): string => {
			const depth = Math.max(1, Math.floor(size / 12));
			return '$(cat <<EOF\n'.repeat(depth) + 'x';
		}
	},
	{
		// many sequential heredocs with expanded, substitution-bearing bodies —
		// exercises the line-walk close scan and the suspend/resume drain at scale
		name: 'bash_heredoc_dense',
		lang: 'sh',
		generate: (size) => repeat_to_size('cat <<EOF\nx $y $(z)\nEOF\n', size)
	},
	{
		// one heredoc body of short lines with no `$`, so searching the rest of the
		// text for one from each line is quadratic
		name: 'bash_heredoc_no_expansion',
		lang: 'sh',
		generate: (size) => 'cat <<EOF\n' + repeat_to_size('x\n', size)
	},
	{
		// a delimiter scan started at any backtick would run to the end of the text, where
		// the main scan ends each substitution, so `<<` before one is refused unscanned
		name: 'bash_heredoc_delim_refused',
		lang: 'sh',
		generate: (size) => repeat_to_size(`<<\`'\\''${'a'.repeat(1000)}\``, size)
	},
	{
		// a comment in each substitution of one long line, so searching for the line's
		// end from each is quadratic
		name: 'bash_backtick_comments',
		lang: 'sh',
		generate: (size) => repeat_to_size('`#a`', size)
	},
	{
		// a cascade of unterminated ```md fences — each embeds the rest of the
		// document as markdown, bounded by the embed depth cap
		name: 'md_deep_self_embed',
		lang: 'md',
		generate: (size) => repeat_to_size('```md\n', size)
	},
	{
		// every `'` triggers the lifetime-vs-char ident scan
		name: 'rust_lifetime_dense',
		lang: 'rust',
		generate: (size) => repeat_to_size("'a ", size)
	},
	{
		// one attribute per few chars — each opens and closes the
		// `[`/`]` depth count
		name: 'rust_attr_dense',
		lang: 'rust',
		generate: (size) => repeat_to_size('#[a]', size)
	},
	{
		// one block comment nested as deep as the input allows — the nesting
		// depth counter must resolve it in a single forward pass
		name: 'rust_comment_full_depth',
		lang: 'rust',
		generate: (size: number): string => '/*'.repeat(Math.max(1, Math.floor(size / 2)))
	},
	{
		// a raw string dense in `"` that never carries enough hashes to close —
		// each quote probe must advance rather than rescan
		name: 'rust_raw_hash_dense',
		lang: 'rust',
		generate: (size: number): string =>
			'r##"' + '"#'.repeat(Math.max(1, Math.floor((size - 7) / 2))) + '"##'
	},
	{
		// each `style` value is a css window with a comment that never closes, so a search
		// for its `*/` past the window is quadratic
		name: 'html_style_open_comment',
		lang: 'html',
		generate: (size) => repeat_to_size('<a style="/*">', size)
	},
	{
		// the same for a ts region per `<script>`
		name: 'html_script_open_comment',
		lang: 'html',
		generate: (size) => repeat_to_size('<script>/*</script>', size)
	},
	{
		// an unclosed processing instruction in each list item, which ends at its line
		name: 'md_open_processing_instruction',
		lang: 'md',
		generate: (size) => repeat_to_size('- <?\n', size)
	},
	{
		// a `<script>` in each list item, with no closing tag
		name: 'md_script_per_item',
		lang: 'md',
		generate: (size) => repeat_to_size('- <script>\n', size)
	},
	{
		// a one-line `<script>` region per line, each a ts region of its own
		name: 'md_script_per_line',
		lang: 'md',
		generate: (size) => repeat_to_size('<script></script>\n', size)
	},
	{
		// a ts region per fence, whose comment never closes
		name: 'md_fence_open_comment',
		lang: 'md',
		generate: (size) => repeat_to_size('```ts\n/*\n```\n', size)
	},
	{
		// a markup region per fence with no `<`, `{`, or `&` to find in the rest of the text
		name: 'md_fence_html_no_entity',
		lang: 'md',
		generate: (size) => repeat_to_size('```html\na\n```\n', size)
	},
	{
		// a ts region per expression with a `<` that has no `>` anywhere after it
		name: 'svelte_expression_angle',
		lang: 'svelte',
		generate: (size) => repeat_to_size('{a<b}', size)
	},
	{
		// the same for a `(` that has no `)`
		name: 'svelte_expression_paren',
		lang: 'svelte',
		generate: (size) => repeat_to_size('{a=(b}', size)
	},
	{
		// the scan past the comments after each `type` name stops at the next word
		name: 'ts_type_alias_comments',
		lang: 'ts',
		generate: (size) => repeat_to_size('type a/*b*/', size)
	},
	{
		// a `(` in a type, checked for a parameter list
		name: 'ts_type_params_open',
		lang: 'ts',
		generate: (size) => repeat_to_size('let a:(b', size)
	},
	{
		// every `)` is escaped, so one url takes the rest of the text
		name: 'css_url_escapes',
		lang: 'css',
		generate: (size) => repeat_to_size('a{b:url(\\)', size)
	},
	{
		// a code span and an emphasis per list item that nothing closes
		name: 'md_code_span_open_per_item',
		lang: 'md',
		generate: (size) => repeat_to_size('- *a `b\n', size)
	},
	{
		// the same per paragraph, with runs of two lengths
		name: 'md_code_span_open_per_paragraph',
		lang: 'md',
		generate: (size) => repeat_to_size('_a `b ``c\n\n', size)
	},
	{
		// a run of each length, which each search the one long paragraph after them for
		// another as long, up to the longest that can open a span
		name: 'md_code_span_lengths',
		lang: 'md',
		generate: (size) =>
			Array.from({ length: 200 }, (_, n) => '`'.repeat(n + 1) + 'a ').join('') +
			repeat_to_size('b\n', size)
	},
	{
		// one span over the whole text, opened in a list item
		name: 'md_code_span_far_close',
		lang: 'md',
		generate: (size) => '- `' + repeat_to_size('*a\n', size) + '`'
	},
	{
		// one span with a token for each line of a blockquote
		name: 'md_code_span_quoted_lines',
		lang: 'md',
		generate: (size) => '> `' + repeat_to_size('a\n> ', size) + '`'
	},
	{
		// backslashes to count before each backtick
		name: 'md_escaped_backticks',
		lang: 'md',
		generate: (size) => repeat_to_size('\\\\\\`', size)
	},
	{
		// a `for` per line, whose name each `in` looks back for
		name: 'bash_for_in_names',
		lang: 'sh',
		generate: (size) => repeat_to_size('for in \\in in case do in\n', size)
	},
	{
		// an escaped backtick splits each run, so every opener has a length that no later run has
		name: 'md_code_span_split_runs',
		lang: 'md',
		generate: (size) => repeat_to_size('```\\', size)
	},
	{
		// the same over the lines of a paragraph, with an emphasis that looks ahead over them
		name: 'md_code_span_split_runs_lines',
		lang: 'md',
		generate: (size) => repeat_to_size('*a \\```\n', size)
	},
	{
		// every `as` starts a type, and every `<` after one looks back for the name before it
		name: 'ts_as_dense',
		lang: 'ts',
		generate: (size) => repeat_to_size('a as b | string   < c satisfies d\n', size)
	},
	{
		// types that never close, each holding the next
		name: 'ts_as_open',
		lang: 'ts',
		generate: (size) => repeat_to_size('a as {b: [c<', size)
	},
	{
		// types that never close, each ended by the statement on the next line
		name: 'ts_half_typed_types',
		lang: 'ts',
		generate: (size) => repeat_to_size('let a: {b: [\nconst   c as [\n', size)
	},
	{
		// a type in each expression that never closes before the expression does
		name: 'svelte_as_open',
		lang: 'svelte',
		generate: (size) => repeat_to_size('{a as [b}', size)
	},
	{
		// a fence per list item that only the next item ends
		name: 'md_fence_open_per_item',
		lang: 'md',
		generate: (size) => repeat_to_size('- a\n  ```ts\n  /*\n', size)
	},
	{
		// a fence that isn't lexed as one per item, and lines that each look for its end
		name: 'md_fence_on_marker_line',
		lang: 'md',
		generate: (size) => repeat_to_size('- ```\n  ``\n', size)
	},
	{
		// one line of markers, each an item in the one before, then a line that ends them all
		name: 'md_items_on_one_line',
		lang: 'md',
		generate: (size) => repeat_to_size('- ', size) + '\na'
	},
	{
		// items nested ever deeper, with a fence in each
		name: 'md_items_full_depth',
		lang: 'md',
		generate: (size) =>
			Array.from({ length: Math.round(Math.sqrt(size / 4)) }, (_, n) => ' '.repeat(n * 2))
				.map((indent) => `${indent}- a\n${indent}  ~~~\n${indent}  ~~~\n`)
				.join('')
	}
];
