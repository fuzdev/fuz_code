# @fuzdev/fuz_code

## 0.63.0

### Minor Changes

- Update dependencies (BREAKING CHANGES) ([7e112d2](https://github.com/fuzdev/fuz_code/commit/7e112d2))
  
  Breaking dependency changes:
  - @fuzdev/fuz_util: 0.87.0 → 0.89.0 (minor)
  - @fuzdev/fuz_css: 0.85.0 → 0.89.0 (minor)
- break: the syntax themes (`theme.css`, `theme_highlight.css`) color tokens at fuz_css's stop 60 instead of 50, reading `--palette_X_60` and `--text_60`, and the diff gutters and skip rows in `theme_diff.css` read `--text_60` - every code block reads a step darker in light and lighter in dark. Stop 60 holds AA contrast on the code background in fuz_css's default theme, where stop 50 fell to about 3.3:1 in light. If you define or override the variables yourself, rename your `--palette_X_50` and `--text_50` definitions to `_60`; `theme_variables.css` declares the stop-60 snapshots in place of the stop-50 ones and keeps `--text_50` for `theme_diff.css`'s expand rows ([5350507](https://github.com/fuzdev/fuz_code/commit/5350507))

## 0.62.0

### Minor Changes

- Update dependencies (BREAKING CHANGES) ([aadd529](https://github.com/fuzdev/fuz_code/commit/aadd529))
  
  Breaking dependency changes:
  - @fuzdev/fuz_util: 0.83.0 → 0.87.0 (minor)
  - @fuzdev/fuz_css: 0.83.0 → 0.85.0 (minor)

## 0.61.0

### Minor Changes

- Update dependencies (BREAKING CHANGES) ([88608f0](https://github.com/fuzdev/fuz_code/commit/88608f0))
  
  Breaking dependency changes:
  - @fuzdev/fuz_util: 0.81.0 → 0.83.0 (minor)
  - @fuzdev/fuz_css: 0.81.0 → 0.83.0 (minor)
- feat: `elide: 'expand'` for the diff viewer - elided regions render as count rows with expand-up, expand-down, and expand-all `<button>`s (`data-expand`, the hidden `b` lines in `data-b-start` / `data-b-end`), revealing `DIFF_EXPAND_STEP` lines at a time (`expand_step`; an unchanged file offers both directions) and showing the lines in the `expanded` option (`DiffExpandedRange`s, `b` line numbers) as rows. `render_diff_segments` renders a diff in keyed pieces that join to the whole render, reusing a previous render's pieces so an expansion renders only what it reveals; `normalize_diff_expanded`, `clamp_diff_expanded`, `diff_expand_range`, and `diff_expand_line_range` are the range helpers. `CodeDiff` wires the controls by event delegation, renders each piece with its own `{@html}` so expanding leaves the other rows' DOM alone, takes `expanded` as an optional bindable prop (internal state unless bound; kept across model changes) and `expand_step`, and its `scroll_to_line` reveals a hidden line's surroundings before scrolling. `CodeDiff` now lexes `a` and `b` separately, so changing one or a view option doesn't re-lex the other. A source holding only some rows of an elided region renders each run of them, with a count row for the lines between, in every mode but `'omit'`. `theme_diff.css` styles the count row and its controls. The preprocessor leaves `elide="expand"` usages to runtime ([c0d89b0](https://github.com/fuzdev/fuz_code/commit/c0d89b0))
- feat: prepared diffs, row identity, and highlighting for the diff viewer - `create_diff_side` lexes a text once into a `DiffSide` reusable across diffs (cache it by content), and `create_diff_model` pairs two sides with their `DiffLine`s, computed by `diff_lines` or supplied by the caller, pairing changes and their emphasis lazily. `render_diff_unified_rows_html` and `render_diff_split_rows_html` render a range of rows from any `DiffRowSource` (the surface `DiffModel` extends), `render_diff_model_unified_html` and `render_diff_model_split_html` the whole document, and `render_diff_unified_html` / `render_diff_split_html` compose them from two strings with unchanged output apart from the new attributes. Every row and cell carries `data-a` / `data-b` line numbers (absent on the side it lacks) and, inside a hunk, `data-hunk`. A `highlight` option (`DiffLineRange`s per side) adds the `diff_highlight` class, styled in `theme_diff.css` from the accent intent (`theme_variables.css` adds `--accent_50`). `DiffRowSource.elided_count` may return `null` for an unknown count, and a gap with no rows renders as a count row. `apply_diff_highlight` toggles that class on rendered rows. `CodeDiff` takes `source` (any `DiffRowSource`: a `DiffModel`, a `DiffPatchSource` built by the consumer, or a hand-written one; `data-lang` takes its language) as an alternative to `a` and `b`, a `highlight` prop that changes classes in place without re-rendering, and an async `scroll_to_line(side, line)` method; the preprocessor leaves usages with `highlight` to runtime. `lexer.ts` adds `create_syntax_line_index` and `render_syntax_html_line_range` to render a few lines of a lexed text without the lines before them ([06f6095](https://github.com/fuzdev/fuz_code/commit/06f6095))
- feat: patch-only diffs - `create_diff_patch_source(hunks, {lang, a_line_count, b_line_count, patch_context})` makes a `DiffPatchSource` from one file's `DiffHunk`s (a `git diff` patch, without either text), which the renderers draw like a `DiffModel` of the same diff: the same rows, numbers, pairing, and emphasis where it holds the rows (and the same hunk indices up to the patch's context), and a count row for the unchanged lines it lacks. The count after the last hunk is unknown unless a line count, a final `no_newline`, or `patch_context` (the patch's `-U`, which proves the end of a file whose last change is near it) says. Each run of contiguous hunks lexes as its own snippet per side, so highlighting is approximate. `hunk_ranges` trims and splits the patch's hunks for a smaller `context_lines`, and keeps them for a larger one. Malformed hunks, and counts the hunks contradict, throw. `DiffRowSource` gains `b_through(index)`, the last `b` line at or before a row, which a source lacking rows must supply (a hand-written source implements it). `CodeDiff` takes `hunks` (with `a_line_count`, `b_line_count`, and `patch_context`, contradicted ones counting as unknown) as an alternative to `a` and `b` or `source`; swapping the hunks, or a patch source passed as `source`, for the full diff upgrades the view in place: `expanded` and `highlight` carry over, and the first row in view stays put ([1daaccf](https://github.com/fuzdev/fuz_code/commit/1daaccf))
- feat: `SyntaxLang.snippet_prefix` guesses the context a snippet cut from a larger text starts in, so patch-only diffs (`create_diff_patch_source`) lex each run of hunks after it: the Svelte and HTML lexers find a hunk inside a `<script>` or `<style>` (and inside a block comment or a start tag), and the Markdown lexer one inside a fence, carrying what each hunk shows to the next. `create_markup_snippet_prefix` builds a markup language's, `includes_word` is a word-bounded `includes`, and `SyntaxSnippetPrefix` is the hook's result ([af6d7e2](https://github.com/fuzdev/fuz_code/commit/af6d7e2))

### Patch Changes

- perf: the diff renderers draw each changed line once, emphasized or plain, and push a row's pieces straight onto the output, speeding up edit-heavy diffs ([25d9f5c](https://github.com/fuzdev/fuz_code/commit/25d9f5c))

## 0.60.0

### Minor Changes

- feat: add a diff viewer - `CodeDiff.svelte` renders a syntax-styled diff of two versions of a text, unified or side by side with `split`, over `render_diff_unified_html` and `render_diff_split_html` in `diff_html.ts`. `render_syntax_html_lines` in `lexer.ts` renders one balanced HTML fragment per source line, with optional `<mark>` ranges. Import `theme_diff.css` alongside `theme.css` to style it; `theme_variables.css` now also declares the `--positive_*` and `--negative_*` stops the diff theme reads. `svelte_preprocess_fuz_code` pre-renders `CodeDiff` usages whose `a` and `b` are static ([#43](https://github.com/fuzdev/fuz_code/pull/43))
  
  break: `svelte_preprocess_fuz_code`'s `component_imports` option is renamed to `code_imports`, beside the new `code_diff_imports` for `CodeDiff`

### Patch Changes

- fix: declaration maps resolve to the shipped source, so go-to-definition lands in `src/lib` ([ff722ef](https://github.com/fuzdev/fuz_code/commit/ff722ef))

## 0.59.0

### Minor Changes

- Update dependencies (BREAKING CHANGES) ([926fe69](https://github.com/fuzdev/fuz_code/commit/926fe69))
  
  Breaking dependency changes:
  - @fuzdev/fuz_util: 0.80.0 → 0.81.0 (minor)
  - @fuzdev/fuz_css: 0.79.0 → 0.81.0 (minor)

## 0.58.0

### Minor Changes

- Update dependencies (BREAKING CHANGES) ([edb0d8b](https://github.com/fuzdev/fuz_code/commit/edb0d8b))
  
  Breaking dependency changes:
  - @fuzdev/fuz_util: 0.79.0 → 0.80.0 (minor)
  - @fuzdev/fuz_css: 0.78.0 → 0.79.0 (minor)
- break: upgrade to fuz_css 0.78 - the `@fuzdev/fuz_css` peer is `>=0.78.0` ([c6ae313](https://github.com/fuzdev/fuz_code/commit/c6ae313))
  
  fuz_css 0.77 and 0.78 hold raised surfaces like `shade_10` nearer the ground, derive the default control border by mixing `shade_30` toward `shade_50` (a quarter of the way at no contrast, all the way at high contrast), and move the neutral `.selected` fill to `shade_70`. Nothing fuz_code imports or styles changed; the optional peer moves with the stack.

## 0.57.0

### Minor Changes

- break: upgrade to fuz_css 0.76 - the `@fuzdev/fuz_css` peer is `>=0.76.0`, and with `wrap`, long unbroken tokens now break onto the next line instead of scrolling, from fuz_css's base `overflow-wrap` on `code` ([b626d61](https://github.com/fuzdev/fuz_code/commit/b626d61))

## 0.56.0

### Minor Changes

- Update dependencies (BREAKING CHANGES) ([d979f5e](https://github.com/fuzdev/fuz_code/commit/d979f5e))

  Breaking dependency changes:

  - @fuzdev/fuz_util: 0.78.0 → 0.79.0 (minor)
  - @fuzdev/fuz_css: 0.71.1 → 0.72.0 (minor)

## 0.55.0

### Minor Changes

- feat: style CSS numbers with their units as `number` and `#hex` colors as `color` (aliased to `number`) in declaration values and at-rule preludes ([9ab09ee](https://github.com/fuzdev/fuz_code/commit/9ab09ee))
- fix: style the TS type-annotation colon as `operator` (was the unstylable `token_:`), stop styling `import`/`export` renames (`a as B`, `* as ns`) as type assertions, and style `bigint` as a builtin ([b63ae4d](https://github.com/fuzdev/fuz_code/commit/b63ae4d))
- chore: upgrade fuz_css 0.71.1 and fuz_util 0.78.0 ([414abd3](https://github.com/fuzdev/fuz_code/commit/414abd3))

## 0.54.0

### Minor Changes

- chore: upgrade fuz_css 0.70.0 and fuz_util 0.77.0 ([17dce1b](https://github.com/fuzdev/fuz_code/commit/17dce1b))

## 0.53.0

### Minor Changes

- perf: `render_syntax_html` appends flat strings and fewer of them, so `stylize` plus the first read of its result takes about a third less time: open tags are single strings instead of concatenation trees, a one-char leaf appends its whole span from the new `TokenTypeInfo.char_spans` cache, and text is sliced without a scan up to the next character that needs an escape; breaking: `TokenTypeInfo` has the new required `char_spans` field ([6f060d6](https://github.com/fuzdev/fuz_code/commit/6f060d6))
- perf: the TypeScript, Rust and bash lexers classify a word from one integer instead of string-keyed `Map` and `Set` lookups, so lexing takes about 8% less time for TypeScript, 12% less for bash and 5% less for Rust; breaking: `WordIndex` takes `[word, value]` entries (a `words_map` result as it is) in place of words, and `find` returns the word's value, or `0` for a miss, in place of the word or `undefined` ([902cc6f](https://github.com/fuzdev/fuz_code/commit/902cc6f))
- perf: a Svelte `{expression}` is lexed in one pass, about 3% less lex time on Svelte files and 9–18% on an expression: the TypeScript lexer finds the closing brace as it tokenizes through the new optional `SyntaxLang.lex_to_brace` and `Lexer.embed_to_brace` (with `EMBED_UNAVAILABLE`), in place of a scan for the brace followed by the lex; a brace inside a regex no longer closes the expression (`{x.replace(/}/g, '')}`, `{#if /}/.test(s)}`); `{#each}` and `{#await}` split at the `as`/`then` the TypeScript lexer reaches, through an optional `stop_word` on both, so `{#await api.load().then(parse)}` is no longer split at the `.then` call ([c10f87d](https://github.com/fuzdev/fuz_code/commit/c10f87d))
- feat: TypeScript type annotations are recognized without an initializer (`(x: T)`, `let x: T;`, `): T {`, class and interface members), along with a type alias's body and the tail of an `as` assertion, so names in type positions are `type_name` and each annotation has its `type_annotation` and `type` containers; fix: a `case` clause, a destructuring rename with a default, and a template literal containing `=` are no longer read as annotations. TypeScript lexing takes about 9% longer and JavaScript 5% ([b9882af](https://github.com/fuzdev/fuz_code/commit/b9882af))

### Patch Changes

- fix: in TypeScript a single uppercase letter (`T`, `K`, `V`) is a `capitalized_identifier` instead of a `constant`, so a type parameter is styled as a type at its uses ([c366894](https://github.com/fuzdev/fuz_code/commit/c366894))

## 0.52.1

### Patch Changes

- fix: the shell lexer treats a backslash outside quotes as an escape, so ` \``,  `\'`, and `\"` no longer open a substitution or string that runs on through later lines; perf: the markdown inline scan and the CSS statement scan skip plain chars through a lookup table ([4d72632](https://github.com/fuzdev/fuz_code/commit/4d72632))
- perf: `WordIndex` keeps a 256-slot table with exact-size buckets, cutting each lexer's retained memory by about 15KB ([9c9a3a5](https://github.com/fuzdev/fuz_code/commit/9c9a3a5))

## 0.52.0

### Minor Changes

- perf: lexers allocate almost nothing per call: keywords are looked up with the new `WordIndex` instead of slicing every identifier, the TS and Rust number scanners make no closures, and the TS and shell lexers reuse their machines across embedded regions ([dcf3bd9](https://github.com/fuzdev/fuz_code/commit/dcf3bd9))
- perf: lex into one reused buffer instead of allocating an input-sized `Int32Array` per call; breaking: a `lex_syntax` / `SyntaxStyler#lex` result is valid until the next lex (keep one with the new `copy_lexed_syntax`), and `new Lexer(events?)` takes the buffer to emit into, not a capacity ([a99d615](https://github.com/fuzdev/fuz_code/commit/a99d615))

## 0.51.0

### Minor Changes

- perf: keep the lexers' optimized code across major GCs: `advance_probe` returns the new `PROBE_NOT_FOUND` instead of `Infinity` when there is no further occurrence, and `Lexer.shape_anchor` keeps one lexer alive so its hidden class survives between `lex` calls ([aa1977a](https://github.com/fuzdev/fuz_code/commit/aa1977a))

## 0.50.0

### Minor Changes

- feat: require fuz_css 0.65 and read its OKLCH palette ([db18591](https://github.com/fuzdev/fuz_code/commit/db18591))

  Breaking:

  - The optional `@fuzdev/fuz_css` peer is `>=0.65.0` (was `>=0.62.0`).
  - `theme.css` and `theme_highlight.css` read `--palette_a_50` through
    `--palette_j_50` (was `--color_a_50` through `--color_j_50`), fuz_css's
    renamed palette variables. A consumer that sets the token colors itself
    sets the `--palette_X_50` names.
  - `theme_variables.css`, the fallback for consumers not using fuz_css,
    declares `--text_50` and `--palette_a_50` through `--palette_j_50` as sRGB
    snapshots of fuz_css's derived OKLCH palette, so the default token colors
    shift.

## 0.49.1

### Patch Changes

- fix: give `CodeTextarea`'s wrapper fuz_css's flow margin so it drops in for a `<textarea>` ([503cf1f](https://github.com/fuzdev/fuz_code/commit/503cf1f))

## 0.49.0

### Minor Changes

- replace the `create_range_highlighting` getter factory with a `RangeHighlighting` class (the interface of that name is replaced by the class; construct during component init) ([#47](https://github.com/fuzdev/fuz_code/pull/47)) ([refactor](https://github.com/fuzdev/fuz_code/commit/refactor))
- fix: `theme_variables.css` declares the `--text_50` and `--color_*_50` variables that the themes read, replacing the stale `--text_color_5` and `--color_*_5` names ([3c7017e](https://github.com/fuzdev/fuz_code/commit/3c7017e))

## 0.48.0

### Minor Changes

- feat: add rust lexer ([#42](https://github.com/fuzdev/fuz_code/pull/42))
- make `sh` the primary shell lang, with `bash` and `shell` as aliases ([#41](https://github.com/fuzdev/fuz_code/pull/41)) ([refactor](https://github.com/fuzdev/fuz_code/commit/refactor))

### Patch Changes

- feat: support svelte syntax for attr comments and `{let/const` (#40) ([80008d4](https://github.com/fuzdev/fuz_code/commit/80008d4))

## 0.47.0

### Minor Changes

- perf: rewrite to lexer architecture dropping regexp grammars ([#39](https://github.com/fuzdev/fuz_code/pull/39))
  - the regex-grammar engine is removed: `tokenize_syntax.ts`, the
    `grammar_*.ts` modules, `SyntaxToken`, `tokenize()`, and the hooks system
  - `SyntaxStyler` is now a lexer registry plus `lex`/`stylize` facade; `lex()`
    returns the flat event stream (`LexedSyntax`); languages are `SyntaxLang`
    lexers registered with `add_lang`
  - `Code.svelte` no longer has a `grammar` prop

## 0.46.3

### Patch Changes

- fix: simplify `CodeTextarea` styles to use fuz_css base ([e45bccf](https://github.com/fuzdev/fuz_code/commit/e45bccf))

## 0.46.2

### Patch Changes

- fix: clean up `CodeTextarea` styles ([3d2130e](https://github.com/fuzdev/fuz_code/commit/3d2130e))

## 0.46.1

### Patch Changes

- feat: add `CodeTextarea` ([#34](https://github.com/fuzdev/fuz_code/pull/34))

## 0.46.0

### Minor Changes

- fix: reclassify preprocessor deps ([b0d5932](https://github.com/fuzdev/fuz_code/commit/b0d5932))

  - `magic-string` and `zimmerframe` from optional peers to `dependencies`
  - `@fuzdev/fuz_util` from an optional to a required

- upgrade peer deps ([b89eabd](https://github.com/fuzdev/fuz_code/commit/b89eabd))

## 0.45.1

### Patch Changes

- add `bash` lang ([#33](https://github.com/fuzdev/fuz_code/pull/33))

## 0.45.0

### Minor Changes

- upgrade gro after fuzdev transfer ([40103c3](https://github.com/fuzdev/fuz_code/commit/40103c3))

## 0.44.1

### Patch Changes

- improve `svelte_preprocess_fuz_code` to handle more cases ([676e71c](https://github.com/fuzdev/fuz_code/commit/676e71c))

## 0.44.0

### Minor Changes

- extract static bindings for the preprocessor ([#32](https://github.com/fuzdev/fuz_code/pull/32))

## 0.43.0

### Minor Changes

- update peer deps ([#31](https://github.com/fuzdev/fuz_code/pull/31))

## 0.42.0

### Minor Changes

- rename `svelte_preprocess_fuz_code` from `svelte_preprocess_code_static` ([b35029d](https://github.com/fuzdev/fuz_code/commit/b35029d))

## 0.41.1

### Patch Changes

- add `dangerous_raw_html` to `Code` ([#30](https://github.com/fuzdev/fuz_code/pull/30))
- add `svelte_preprocess_code_static` ([#30](https://github.com/fuzdev/fuz_code/pull/30))

## 0.41.0

### Minor Changes

- upgrade fuz_css ([#29](https://github.com/fuzdev/fuz_code/pull/29))

## 0.40.0

### Minor Changes

- update fuz_css ([#28](https://github.com/ryanatkn/fuz_code/pull/28))

## 0.39.0

### Minor Changes

- add bottom margin to `Code` with `nomargin` prop to opt out ([908896a](https://github.com/fuzdev/fuz_code/commit/908896a))

## 0.38.0

### Minor Changes

- upgrade fuz_css ([518b803](https://github.com/fuzdev/fuz_code/commit/518b803))

## 0.37.0

### Minor Changes

- move to fuzdev ([4ce078d](https://github.com/ryanatkn/fuz_code/commit/4ce078d))

## 0.36.0

### Minor Changes

- rename `PascalCase` from `Upper_Snake_Case` (lol) ([#25](https://github.com/ryanatkn/fuz_code/pull/25))

## 0.35.0

### Minor Changes

- unpublish samples ([#24](https://github.com/ryanatkn/fuz_code/pull/24))

## 0.34.0

### Minor Changes

- upgrade moss ([a072701](https://github.com/ryanatkn/fuz_code/commit/a072701))
- use >= for ecosystem peer deps ([eab995a](https://github.com/ryanatkn/fuz_code/commit/eab995a))

## 0.33.0

### Minor Changes

- remove belt peer dep ([15311c3](https://github.com/ryanatkn/fuz_code/commit/15311c3))

## 0.32.0

### Minor Changes

- upgrade belt ([9ff109b](https://github.com/ryanatkn/fuz_code/commit/9ff109b))

## 0.31.0

### Minor Changes

- upgrade moss dep ([#23](https://github.com/ryanatkn/fuz_code/pull/23))
- remove the wrapper element to `Code` ([#23](https://github.com/ryanatkn/fuz_code/pull/23))

## 0.30.1

### Patch Changes

- support functions with braces in attachments ([#21](https://github.com/ryanatkn/fuz_code/pull/21))

## 0.30.0

### Minor Changes

- upgrade @ryanatkn/belt ([11b7cd8](https://github.com/ryanatkn/fuz_code/commit/11b7cd8))

## 0.29.0

### Minor Changes

- rename `SyntaxGrammarRaw` from `SyntaxGrammar` and `SyntaxGrammar` from `NormalizedSyntaxGrammar` ([#20](https://github.com/ryanatkn/fuz_code/pull/20))

## 0.28.0

### Minor Changes

- update peer deps ([8fae69f](https://github.com/ryanatkn/fuz_code/commit/8fae69f))
- demote highlight API to experimental ([#19](https://github.com/ryanatkn/fuz_code/pull/19))

## 0.27.1

### Patch Changes

- fix plaintext rendering ([#18](https://github.com/ryanatkn/fuz_code/pull/18)) ([b7bbb2b](https://github.com/ryanatkn/fuz_code/commit/b7bbb2b))

## 0.27.0

### Minor Changes

- add markdown support ([#16](https://github.com/ryanatkn/fuz_code/pull/16))

## 0.26.0

### Minor Changes

- rename `Grammar` to `SyntaxGrammar` ([#13](https://github.com/ryanatkn/fuz_code/pull/13))
- improve token styles ([#14](https://github.com/ryanatkn/fuz_code/pull/14))
- factor out `tokenize_syntax` into its own module ([#13](https://github.com/ryanatkn/fuz_code/pull/13))

## 0.25.0

### Minor Changes

- add range highlighting ([#12](https://github.com/ryanatkn/fuz_code/pull/12))

## 0.24.0

### Minor Changes

- bump node@22.15 from 22.11 ([105db95](https://github.com/ryanatkn/fuz_code/commit/105db95))

### Patch Changes

- fix: stop clobbering `pre_attrs.class` on `Code` ([5829701](https://github.com/ryanatkn/fuz_code/commit/5829701))

## 0.23.0

### Minor Changes

- update deps ([e208d86](https://github.com/ryanatkn/fuz_code/commit/e208d86))

## 0.22.0

### Minor Changes

- bump node@22.11 ([#10](https://github.com/ryanatkn/fuz_code/pull/10))

## 0.21.0

### Minor Changes

- add `syntax_styler` and remove Prism ([#9](https://github.com/ryanatkn/fuz_code/pull/9))

## 0.20.0

### Minor Changes

- upgrade peer dep to Svelte 5 ([5aa3efb](https://github.com/ryanatkn/fuz_code/commit/5aa3efb))

## 0.19.0

### Minor Changes

- bump required node version to `20.17` ([b74b797](https://github.com/ryanatkn/fuz_code/commit/b74b797))

## 0.18.0

### Minor Changes

- upgrade `@ryanatkn/moss@0.12` from `0.11.1` ([5708c52](https://github.com/ryanatkn/fuz_code/commit/5708c52))

## 0.17.0

### Minor Changes

- upgrade `@ryanatkn/moss@0.11.1` from `0.8` ([64b1eeb](https://github.com/ryanatkn/fuz_code/commit/64b1eeb))

## 0.16.0

### Minor Changes

- upgrade `@ryanatkn/fuz@0.110.4` from `0.108.3` ([73082df](https://github.com/ryanatkn/fuz_code/commit/73082df))

## 0.15.2

### Patch Changes

- enable tsconfig `declaration` and `declarationMap` ([b6abdd2](https://github.com/ryanatkn/fuz_code/commit/b6abdd2))
- add `sideEffects` to `package.json` ([88a50cc](https://github.com/ryanatkn/fuz_code/commit/88a50cc))
- publish src files ([3699312](https://github.com/ryanatkn/fuz_code/commit/3699312))
- add tsconfig `sourceRoot` ([6ede67a](https://github.com/ryanatkn/fuz_code/commit/6ede67a))

## 0.15.1

### Patch Changes

- upgrade gro with correctly formatted exports ([dcc78db](https://github.com/ryanatkn/fuz_code/commit/dcc78db))

## 0.15.0

### Minor Changes

- support `node@20.12` and later ([23d7401](https://github.com/ryanatkn/fuz_code/commit/23d7401))

## 0.14.1

### Patch Changes

- fix `inline` prop behavior ([67bb1f7](https://github.com/ryanatkn/fuz_code/commit/67bb1f7))

## 0.14.0

### Minor Changes

- upgrade `node@22.3` ([#5](https://github.com/ryanatkn/fuz_code/pull/5))

## 0.13.0

### Minor Changes

- upgrade `svelte@5` ([#4](https://github.com/ryanatkn/fuz_code/pull/4))

## 0.12.0

### Minor Changes

- fix: remove peer dep on `@ryanatkn/fuz` because of circularity ([11c70e9](https://github.com/ryanatkn/fuz_code/commit/11c70e9))

## 0.11.0

### Minor Changes

- upgrade fuz ([28edf9b](https://github.com/ryanatkn/fuz_code/commit/28edf9b))

## 0.10.0

### Minor Changes

- upgrade fuz ([a49de52](https://github.com/ryanatkn/fuz_code/commit/a49de52))

## 0.9.0

### Minor Changes

- upgrade deps ([ec413b9](https://github.com/ryanatkn/fuz_code/commit/ec413b9))

## 0.8.0

### Minor Changes

- upgrade fuz ([3b550b5](https://github.com/ryanatkn/fuz_code/commit/3b550b5))

## 0.7.0

### Minor Changes

- upgrade ([33dd8e8](https://github.com/ryanatkn/fuz_code/commit/33dd8e8))

## 0.6.0

### Minor Changes

- republish ([0ab431c](https://github.com/ryanatkn/fuz_code/commit/0ab431c))

## 0.5.0

### Minor Changes

- unpublish `$lib/package.ts` ([9ae282d](https://github.com/ryanatkn/fuz_code/commit/9ae282d))

## 0.4.3

### Patch Changes

- add peer deps ([7a497dc](https://github.com/ryanatkn/fuz_code/commit/7a497dc))

## 0.4.2

### Patch Changes

- add `"public": true,` to `package.json` ([1ff962f](https://github.com/ryanatkn/fuz_code/commit/1ff962f))

## 0.4.1

### Patch Changes

- upgrade gro to fix `package.ts` ([6a6c372](https://github.com/ryanatkn/fuz_code/commit/6a6c372))

## 0.4.0

### Minor Changes

- upgrade deps ([9010c5b](https://github.com/ryanatkn/fuz_code/commit/9010c5b))

## 0.3.2

### Patch Changes

- upgrade gro to fix default svelte exports ([b06d22d](https://github.com/ryanatkn/fuz_code/commit/b06d22d))

## 0.3.1

### Patch Changes

- publish $lib/package.ts ([#2](https://github.com/ryanatkn/fuz_code/pull/2))

## 0.3.0

### Minor Changes

- bump minor version for fuz upgrade ([3b44dc1](https://github.com/ryanatkn/fuz_code/commit/3b44dc1))

## 0.2.1

### Patch Changes

- upgrade @fuz.dev/fuz@0.72 from 0.70 ([42e89c7](https://github.com/ryanatkn/fuz_code/commit/42e89c7))
- change description ([77d1f16](https://github.com/ryanatkn/fuz_code/commit/77d1f16))

## 0.2.0

### Minor Changes

- bump node engine to 20.7 ([551dea9](https://github.com/ryanatkn/fuz_code/commit/551dea9))

## 0.1.0

### Minor Changes

- publish `@ryanatkn/fuz_code` at [`code.fuz.dev`](https://code.fuz.dev/) ([#1](https://github.com/ryanatkn/fuz_code/pull/1))
