# fuz_code

> Syntax styling - single-pass lexers, one per language

fuz_code (`@fuzdev/fuz_code`) is a runtime syntax styling library that
generates HTML with CSS classes. It originated as a fork of Prism and has since
been rewritten: each language has a lexer that scans without regular
expressions and emits tokens as a flat stream in a typed array, an idea
borrowed from pngwn's Twinkleplop.

For coding conventions, see Skill(fuz-stack).

## Gro commands

```bash
gro check                       # typecheck, test, gen check, format check (run before committing)
gro typecheck                   # typecheck only (faster iteration)
gro test                        # run tests with vitest
gro gen                         # regenerate .gen files
gro build                       # build the package for production
gro task src/test/fixtures/update.task.ts  # regenerate test fixtures
```

## Dependencies

- `esm-env` (required peer) - the `DEV` flag
- `@fuzdev/fuz_util` (required peer) - preprocessor helpers, and the diff
  data the diff viewer renders
- `svelte` (optional peer) - `Code.svelte` and the other components
- `@fuzdev/fuz_css` (optional peer) - color variables for the theme
- `magic-string`, `zimmerframe` (`dependencies`) - used only by
  `svelte_preprocess_fuz_code`
- `@fuzdev/fuz_ui` (dev) - docs site
- `jsdom` (dev) - the DOM for component tests

## Scope

A runtime syntax styler: lexers (built-in, or your own `SyntaxLang`) produce
HTML with `.token_*` classes, plus an optional `Code.svelte` component and a
build-time preprocessor that pre-renders static `Code` and `CodeDiff`
content. Diffs render
syntax-highlighted too, unified and side-by-side (`CodeDiff.svelte` over
`diff_html.ts`).

Out of scope:

- a build-time/SSR-only architecture (use Shiki) — the preprocessor
  pre-renders static content, but the model is runtime lexing
- TextMate grammar compatibility (some edge cases differ from IDE
  highlighting) and VS Code themes
- line numbers or a code editor (the experimental `CodeTextarea` is a styled
  input only)
- syntax validation or error reporting

## Architecture

```
benchmark/                      # performance testing (see Performance)
├── run_benchmarks.ts           # internal benchmark CLI
├── benchmarks.ts               # cases, output metrics, markdown writers
├── results.md                  # committed internal results
├── html_sink.ts                # reads timed HTML so its flatten is on the clock
├── run_cost_model.ts           # cost model CLI
├── cost_model.ts               # per-construct costs, floor ratios, time budget
├── constructs.ts               # the constructs: units of source per language
├── floor_lexer.ts              # grammar-free lexers, the reference to beat
└── timing.ts                   # the cost model's deterministic timer
src/
├── lib/
│   ├── syntax_styler.ts        # SyntaxStyler: registry + lex/stylize facade
│   ├── syntax_styler_global.ts # instance with every built-in language
│   ├── lexer.ts                # lexer substrate: Lexer, TokenTypeRegistry, events, HTML render
│   ├── lexer_*.ts              # per-language lexers
│   ├── diff_html.ts            # diff viewer: DiffSide/DiffModel/DiffPatchSource, unified + split rendering over fuz_util's diff data
│   ├── Code.svelte             # main component
│   ├── CodeDiff.svelte         # diff viewer, unified or side-by-side (`split`)
│   ├── svelte_preprocess_fuz_code.ts # build-time preprocessor
│   ├── code_sample.ts          # `CodeSample` + `sample_langs` for the docs site
│   ├── CodeHighlight.svelte    # experimental CSS Highlight API
│   ├── CodeTextarea.svelte     # experimental live-highlighted textarea
│   ├── highlight_manager.ts    # CSS Highlight API manager
│   ├── range_highlighting.svelte.ts # shared range-highlighting helper
│   ├── highlight_priorities.ts # generated token priorities
│   ├── theme.css               # token classes
│   ├── theme_diff.css          # diff viewer theme (row tints from fuz_css intent variables)
│   ├── theme_variables.css     # color variable fallbacks
│   └── theme_highlight.css     # CSS Highlight API theme
├── test/
│   ├── syntax_styler.test.ts   # registry/facade
│   ├── lexer*.test.ts          # substrate + per-language suites
│   ├── lexer.html_lines.test.ts # per-line rendering + marks
│   ├── lexer.html_line_range.test.ts # line-range rendering equals the whole render's slice
│   ├── diff_html.test.ts       # diff rendering, both views
│   ├── diff_html.model.test.ts # DiffSide/DiffModel caching, supplied lines, row identity, ranges, highlight
│   ├── diff_html.expand.test.ts # 'expand' count rows, segments and their reuse, expanded-range helpers
│   ├── CodeDiff.test.ts        # CodeDiff server render, incl. the 'expand' hydration fixtures
│   ├── CodeDiff.dom.svelte.test.ts # CodeDiff mounted in jsdom: highlight in place, scroll_to_line
│   ├── CodeDiff.expand.dom.svelte.test.ts # CodeDiff 'expand' in jsdom: controls, bind:expanded, node identity, focus, hydration
│   ├── diff_html.patch.test.ts # DiffPatchSource against the full model: fixtures, fuzz, real git patches; counts, re-windowing, malformed hunks
│   ├── CodeDiff.patch.dom.svelte.test.ts # CodeDiff `hunks` in jsdom: count rows, hints, scroll_to_line, upgrade in place + scroll anchor
│   ├── html_test_helpers.ts    # HTML assertions (diff + line rendering)
│   ├── lexer.pathological.test.ts # linearity + validity on adversarial inputs
│   ├── lexer.snippet_prefix.test.ts # svelte/markup/md `snippet_prefix` guesses
│   ├── pathological.ts         # adversarial input generators (tests + benchmark)
│   ├── svelte_preprocess_fuz_code.test.ts
│   ├── svelte_preprocess_fuz_code.diff.test.ts
│   ├── highlight_manager.test.ts
│   └── fixtures/               # samples/, diff/ (a/b pairs), patch/ (a/b + real git patches), generated/, helpers.ts, check.test.ts, update.task.ts
└── routes/                     # docs site
    ├── docs/                   # tomes: usage, samples, diff, textarea, benchmark, api
    ├── benchmark/              # interactive browser benchmark
    ├── samples/                # all.gen.ts → all.ts
    ├── lang_color.ts           # per-language tint for the docs language buttons
    └── library.ts              # svelte-docinfo library metadata
```

### Lexer engine

`lexer.ts` plus one `lexer_*.ts` per language. A lex is a single pass emitting
leaf/open/close events into one `Int32Array` with interned type ids; plain text
is implicit between events (recovered from offsets). `render_syntax_html`
streams HTML from it in one forward pass, wrapping spans in classes like
`.token_keyword` (styled by `theme.css`); a one-char leaf appends its whole
span from a per-type cache, and text is sliced unscanned up to the next
character that needs an escape. `render_syntax_html_lines` renders one
balanced fragment per source line (spans open at a newline close there and
reopen on the next line), with optional `marks` ranges wrapped in `<mark>` —
marks wrap text runs only, cut at token boundaries, so nesting stays valid.
Token types intern into a `TokenTypeRegistry` (`token_types_global` by
default).

Lexers:

- `lexer_json.ts` - JSON (with comments)
- `lexer_ts.ts` - TypeScript, also serving `js` — TS is a syntactic superset,
  so there's no separate JS lexer. A `:` is a type annotation or an operator
  by the bracket level it is in (block, object literal, parens, class body)
  and whether a ternary is pending; types lex in type mode and find their own
  end
- `lexer_css.ts` - CSS, including native nesting
- `lexer_bash.ts` - bash-family shells (POSIX sh is a subset for styling; no
  fish etc.)
- `lexer_markup.ts` - HTML (rawtext script/style, RCDATA textarea/title,
  `style=`/`on*=` embedding) and XML (plain tag scanning), one scanner
  parameterized by `MarkupLexMode`
- `lexer_svelte.ts` - the markup scanner in svelte mode (script→ts, no special
  attrs, js-style comments between attributes) plus the `{…}` expression lexer
  (blocks, each/await splits, at-directives, directive modifiers,
  `{const …}`/`{let …}` declaration tags)
- `lexer_md.ts` - line-oriented block scan (fences with exact-word info
  matching and any-length closers, headings, blockquotes, lists, hr) with a
  per-block inline scan (emphasis, inline code, links, entities, raw markup via
  the markup scanner)
- `lexer_rust.ts` - one flat scan loop: nested block comments and raw strings
  resolve with counters, attribute interiors lex inline under an `[`/`]` depth
  counter, lifetime-vs-char `'` disambiguation, `name!` macros, doc-vs-plain
  comments, r/b/c string prefixes

Embedded languages resolve lazily by name through the registry (markdown
fences → the languages `FENCE_LANGS` lists; markup `<script>`/`<style>`/`style=`/`on*=`; svelte
`{…}` → ts) via `Lexer.embed`, which caps nesting at `MAX_EMBED_DEPTH` so the
one cycle in the embed graph — markdown fences embedding markdown — can't
overflow the stack; past the cap a region stays plain text. A region that ends
at a closing brace the host hasn't located (a svelte `{…}`) goes through
`Lexer.embed_to_brace` instead: the guest's optional `SyntaxLang.lex_to_brace`
finds the brace as it tokenizes, so the host doesn't scan for it first. Its
optional stop word ends the region at a top-level word too, which is how
`{#await … then …}` splits, and `{#each … as …}` unless a later `as` is the one
that splits.

### Diff viewer

`diff_html.ts` renders syntax-highlighted diffs in three cacheable stages.
A `DiffSide` (`create_diff_side(text, {lang, syntax_styler})`) is one text
lexed once as a whole document — its own copy of the lex, since
`LexedSyntax` is valid only until the next lex — with per-line fragments
rendered on demand through `render_syntax_html_line_range`, which resumes at
a line from a `SyntaxLineIndex` instead of rendering the lines before it. A
side knows nothing of its partner, so one serves many diffs (consumers cache
it by content). A `DiffModel` (`create_diff_model(a_side, b_side, {lines?,
max_cost?})`) is two sides plus `lines: Array<DiffLine>` — supplied (git's
own diff, converted) or `diff_lines` by default — with hunk ranges per
context size, the pairing, and marked fragments computed lazily per change;
supplied lines must number every line of both sides (contiguous integers
from 1 to `diff_line_count`) or the model throws (a producer bug: lines
from outside are validated where they're parsed, and a `-U0` patch's hunks
are a different input). The renderers read only `DiffRowSource` — `lines`,
`width`, `hunk_ranges`, `elided_count` (from line numbers, so a source
holding only hunks counts the lines it lacks; `null` when unknown, as after
a patch's last hunk; a gap with no rows renders as a count row whatever
`elide` says), `b_through` (the last `b` line at or before a row, so a
region's first line is known even after rows with none, as a pure-removal
hunk past the first line has), `partner`, `fragment`,
`prepare` — which `DiffModel` extends, and draw rows by range of `lines`
indices (`render_diff_unified_rows_html`,
`render_diff_split_rows_html`, no elision) or whole with elision
(`render_diff_model_unified_html`, `render_diff_model_split_html`), and
`render_diff_unified_html(a, b, options)` / `render_diff_split_html` build
the sides and model from two strings.

A `DiffPatchSource` (`create_diff_patch_source(hunks, {lang,
syntax_styler, a_line_count?, b_line_count?, patch_context?})`) is the
patch-only
`DiffRowSource`: one file's `DiffHunk`s (`git diff` output parsed by
fuz_util) with no texts. Hunks are validated (numbered as their headers
say, in order, equal gaps on both sides, nothing after a `no_newline`
line) and throw when malformed. Each run of contiguous hunks is a block
with its own lazily built `DiffModel` over two snippet sides (context +
removed lines for `a`, context + added for `b`), lines renumbered from 1,
so pairing and emphasis are the full model's code; only highlighting
differs, where a hunk starts inside a construct opened above it. Snippets
are per block, not one per side: measured against whole-text lexing over
the fixtures and samples with syntax-preserving edits, per block diverges
on fewer rows in every language, since a construct left open in one hunk
can't spill into the next. A language's optional `SyntaxLang.snippet_prefix`
guesses the context a snippet starts in — lines lexed before it and hidden
(`DiffSideState`'s internal prefix, so line numbers and `line_start` count
past it) — called over a side's blocks in order with the state the last
returned, so only boundaries a snippet showed carry. Markup and svelte
(`create_markup_snippet_prefix`) find a hunk inside `<script>` / `<style>`
(the first tag decides; else the carried region; else a markup-like line
means none; else CSS-like lines, or for svelte a place past the template,
mean style; else script) plus block-comment and start-tag continuations;
md finds one inside a fence (a bare fence ending a run of lines closes one,
its language guessed). Measured against whole-text lexing (svelte and md
on real history, html on synthetic edits), divergence drops from about a
third of svelte rows, half of html's, and a fifth of md's to under a tenth
each. `hunk_ranges` re-windows within each
block, so a smaller `context_lines` than the patch's trims and splits
hunks exactly as the full model would, and a larger one keeps the
patch's. `elided_count` and `b_through` count from per-row `b` counts (a
pure-removal hunk has no `b` line of its own); the gap after the last hunk
is `null` unless a line count (`diff_line_count` semantics), a final
`no_newline`, or `patch_context` (the patch's `-U`: a last hunk ending in
fewer unchanged lines reaches the end of the file) makes it known. A count
the hunks contradict throws; `CodeDiff` drops its hints to unknown instead
(DEV logs). The real-git fixtures in `src/test/fixtures/patch/` (exact
`git diff` command in `diff_html.patch.test.ts`) check it against the full
model.

Rows are semantic `<ins>`/`<del>`
(context rows are `<span>`) carrying `diff_line` + `diff_add`/`diff_remove`/
`diff_same`, with aria-hidden unselectable gutters, `+`/`-` markers as CSS
generated content (copied text stays clean code, and an empty line carries
a `<br>` so a copy keeps it), intra-line `<mark>` emphasis, and elided
unchanged regions as zero-JS `<details>` blocks (options:
`'details' | 'omit' | 'expand' | 'none'`). `render_diff_split_html` is the
side-by-side sibling — a flat cell sequence for a two-column grid, padding
a side with no line in a row with a `.diff_spacer` cell.

Row identity is attributes, never wrappers, so the grid layouts stay flat
and unified ranges compose by concatenation at any cut (split ranges only
at cuts outside a change, since a change lays out as a unit): every row or cell carries
`data-a` / `data-b` (absent on the side it lacks; a split context line's two
cells both carry both), and rows inside a hunk carry `data-hunk` (the
index into `hunk_ranges(context_lines)`; elided rows have none, spacers only
it). The `highlight` option (`DiffLineRange`s: side plus 1-based inclusive
lines) adds `diff_highlight` to matching rows, a context line matching
through either side; `apply_diff_highlight(root, highlight)` toggles the
same class on rendered rows, which is how `CodeDiff` applies a changed
`highlight` without re-rendering (it reads `highlight` untracked for the
HTML, and `scroll_to_line` awaits `tick()` before querying).

`elide: 'expand'` renders each elided region as a count row
(`.diff_skip.diff_expand`, `data-b-start` / `data-b-end` naming the
hidden `b` lines) holding `<button data-expand="down|up|all">` controls:
down and up reveal `DIFF_EXPAND_STEP` lines (`expand_step`) from the
rows above or below, so the file's start offers no down and its end no
up (an unchanged file, one region, offers both); a region no bigger than
a step offers only all. The `expanded` option (`DiffExpandedRange`s)
lists the revealed lines by `b` number — line numbers, not row indices,
so they mean the same in any model of the same diff (a hunks-only source
upgraded to a full one) — normalized and clamped to the regions
(`normalize_diff_expanded`, `clamp_diff_expanded`; ends cap at
`Number.MAX_SAFE_INTEGER`, so values survive JSON; lines the source
holds no rows for stay in the value but render as plain count rows with
no controls, and a region of unknown length keeps every line past its
start). A region splits into runs of rows numbered consecutively on both
sides, with a count row for each stretch of lines between them, in every
mode but `'omit'` — a full model's region is always one run.
`render_diff_segments` renders the whole document as keyed
`DiffSegment`s (hunks, revealed row runs, hidden regions) that join to
the whole render in every mode — the whole-document renderers are that
join — and, given the previous render's segments, reuses them by key and
keeps their row runs' bounds as cuts, so revealing lines renders only
those. `CodeDiff` with `'expand'` renders each segment in a keyed
`{#each}` with its own `{@html}` (the split view's cells and count rows
stay children of the one grid), wires the buttons with one delegated
click listener on its root, and moves focus to the replacing control
(or, when the region is all revealed, the next count row's, else the
previous one's, else the root with `tabindex="-1"`, as when a `children`
snippet re-rendered those rows). The server render includes the
buttons, inert until hydration, so the hydrated markup is the server's.

Within a change (a run of removes and the adds after it), lines pair by
similarity: among the ways to pair removed with added lines without
crossing, `pair_change` takes the one with the highest total similarity, so a
removed line pairs with the line it became wherever that sits in the run.
Pairs get the intra-line emphasis and sit side by side in the split view;
the unpaired lines between two pairs are top-aligned. A change whose
estimated pairing work passes `PAIR_MAX_COST` pairs by position instead.

`CodeDiff.svelte` is the thin wrapper owning the `<div class="code_diff">`
element (`split` adds the `split` class and selects the side-by-side
renderer); `theme_diff.css` (opt-in, alongside `theme.css`) styles it, with
row tints keyed off fuz_css intent variables (`--positive_*`/`--negative_*`,
snapshotted in `theme_variables.css` for consumers without fuz_css) through
`--diff_*` custom properties. The unified wrapper is a one-column grid as
wide as its longest row, so tints span the scroll width, and each row is a
flex pair of gutter and text: the text is its own block (tab stops measure
from its edge, not the gutter's) with the marker in its padding, so wrapped
lines hang past both. The split view always wraps — a cell is one side of
one row, so there is no column to scroll as a unit.

### Generated files

- `highlight_priorities.gen.ts` → `highlight_priorities.ts` - the
  `HighlightTokenName` type and per-token priorities, from the
  `::highlight(…)` rules in `theme_highlight.css` (rule order = priority)
- `src/routes/samples/all.gen.ts` → `all.ts` - the fixture samples as
  `CodeSample` records for the docs site and internal benchmark

### API

**`SyntaxStyler`:**

- `stylize(text, lang)` - HTML string
- `lex(text, lang)` - the event stream (`LexedSyntax`), valid until the next lex
- `add_lang(lang)` / `has_lang(id)` / `langs` (id→lexer `Map`, keyed by
  primary id and every alias)
- `SyntaxStylerOptions.token_types` - a separate `TokenTypeRegistry`, valid
  only when every registered lexer interned into it

`lex` and `stylize` throw on an unregistered language — guard with
`has_lang`, or use `plaintext`, the no-op lexer every instance registers
(escaped, unstyled text).

**Lexer substrate (`lexer.ts`):**

- `lex_syntax(text, lang, langs?, types?)` / `render_syntax_html(lexed)` - the
  two halves `SyntaxStyler` composes. The next lex can overwrite a
  result's events; `copy_lexed_syntax(lexed)` keeps one past it (as
  `RangeHighlighting` and `DiffSide` do)
- `render_syntax_html_lines(lexed, options?)` - one balanced fragment per
  line, optional `marks`; `create_syntax_line_index(lexed)` +
  `render_syntax_html_line_range(lexed, index, start, end, options?)` render
  lines `[start, end)` equal to the whole render's slice. The index keeps
  the open containers as a parent-pointer tree (a node per open event, a
  node id per line), so it's linear in the events however deep the nesting
- `syntax_events_to_tokens(lexed)` - flatten to `{type, start, end}`
- `validate_syntax_events(lexed)` - structural invariant issues, empty when
  valid
- `token_type(name, alias?)`, `TokenTypeRegistry`, `token_types_global`;
  `words_map(...entries)` for keyword tables; `WordIndex` looks a text span up
  in a table of words without slicing it and returns the word's integer (a
  kind plus flag bits, `0` for a miss), so a lexer branches on numbers
- `Lexer` - `text`/`pos`/`end`, the `leaf`/`open`/`close` emitters,
  `embed(lang_id, start, end)`, and `embed_to_brace(lang_id, start, end)`,
  which returns the closing brace's index, `-1` when unterminated, or
  `EMBED_UNAVAILABLE`
- scanning helpers - `is_space`, `is_digit`, `is_upper`, `is_ascii_alnum`,
  `is_ascii_word`, `is_hex_digit`, `is_ident_start`, `is_ident`, `scan_ident`,
  `skip_space`, `trim_space_end`, `scan_to_line_end`, `skip_quoted`,
  `matches_ci`, `includes_word`, `advance_probe` (with `PROBE_NOT_FOUND`), `scan_balanced_braces`

**`Code.svelte` props:**

- `content` - source to style, or `dangerous_raw_html` - pre-styled HTML (what
  the preprocessor emits; skips runtime styling) — mutually exclusive
- `lang` - default `'svelte'`; `null` or an unregistered id renders plain text
  (the latter logs an error in DEV)
- `inline`, `wrap`, `nomargin` - layout booleans
- `syntax_styler` - default `syntax_styler_global`
- `children` - snippet receiving the generated HTML, to customize rendering;
  remaining props spread onto `<code>`

**`CodeDiff.svelte` props:**

- `a`, `b` - the original and updated source, or `source` - any prepared
  `DiffRowSource`: a `DiffModel`, or a `DiffPatchSource` the consumer built
  to cache it or catch malformed hunks (already lexed, so `lang`,
  `syntax_styler`, `max_cost`, and the hunk hints don't apply; `data-lang`
  takes its language), or `hunks` - a patch's `DiffHunk`s, through
  `create_diff_patch_source` (`a_line_count` / `b_line_count` count the
  lines after the last hunk, ignored otherwise), or `dangerous_raw_html` -
  pre-rendered rows (what the preprocessor emits; skips runtime diffing and
  styling) — mutually exclusive. Any new source keeps `expanded` and
  `highlight`; swapping a patch source (`hunks`, or a `DiffPatchSource` as
  `source`, told apart by its `hunks` field) for a full one (the upgrade) also
  keeps the first row in view in place, and only that swap does — an edited
  text or another file's hunks would map a line number elsewhere. An
  `$effect.pre` captures the row (by `data-b`, or `data-a` for a removed
  one; a binary search over the root's children, descending into open
  elisions only, so a few layout reads) before the rows re-render, and an
  `$effect` tracking the source and the rows restores it once, by
  `scrollBy({behavior: 'instant'})` on the scroller: the root or nearest
  ancestor whose `overflow-y` scrolls and whose content overflows, else
  `document.scrollingElement`. The helpers are module-private in
  `CodeDiff.svelte`
- `a_line_count`, `b_line_count`, `patch_context` - with `hunks`, the
  source's hints (ignored otherwise, so they can stay set across the
  upgrade); when the hunks contradict any of them, all three
  count as unknown
- `split` - side by side instead of unified; the split view always wraps
- `lang`, `syntax_styler`, `children` - as on `Code`
- `context_lines`, `elide`, `intraline`, `line_numbers`, `max_cost`,
  `highlight`, `expand_step` - passed to the renderer (`RenderDiffOptions`)
- `expanded` - bindable, with `elide: 'expand'`: the revealed `b` line
  ranges, internal state unless bound. An expansion writes it normalized
  and clamped to the current diff; a value from outside (or a new model)
  renders clamped and stays as set
- `scroll_to_line(side, line, options?)` - exported async method: after
  pending updates render, scrolls the row into view, opening a collapsed
  `<details>` elision holding it, or with `'expand'` first revealing a
  step-sized window centered on a hidden line (`diff_expand_line_range`);
  resolves `false` when no row has the line, as for lines between `hunks`
  (nothing can reveal them until the full diff replaces the hunks)
- `wrap` (unified view only), `nomargin` - layout booleans; remaining props
  spread onto the `<div>`

**`svelte_preprocess_fuz_code`** finds `Code` usages whose `content` is
statically known (strings and ternary chains, resolved through top-level
bindings) and rewrites them to `dangerous_raw_html`. It does the same for
`CodeDiff` usages whose `a` and `b` are static strings: `a` becomes
`dangerous_raw_html` and `b` is removed. The props that shape the rows must
each be absent or a literal (`elide` can be any static string), since the rows
are rendered at build time; a `split` expression that isn't a boolean literal
gets both views pre-rendered behind it (`(expr) ? split_html : unified_html`),
so a view toggle stays static, and a quoted `split` is left to runtime. It
skips usages with spreads, a custom `syntax_styler`, a `highlight`,
`elide="expand"`, or a
non-static or unregistered `lang`, leaving them to runtime. The `code_imports` and
`code_diff_imports` options name the import sources that resolve to each
component.

## Supported languages

As registered in `syntax_styler_global`:

| id          | aliases                          | lexer              |
| ----------- | -------------------------------- | ------------------ |
| `markup`    | `html`, `mathml`, `svg`          | `lexer_markup.ts`  |
| `xml`       | `ssml`, `atom`, `rss`            | `lexer_markup.ts`  |
| `svelte`    | —                                | `lexer_svelte.ts`  |
| `md`        | `markdown`                       | `lexer_md.ts`      |
| `ts`        | `typescript`, `js`, `javascript` | `lexer_ts.ts`      |
| `css`       | —                                | `lexer_css.ts`     |
| `json`      | —                                | `lexer_json.ts`    |
| `sh`        | `bash`, `shell`                  | `lexer_bash.ts`    |
| `rust`      | `rs`                             | `lexer_rust.ts`    |
| `plaintext` | —                                | `syntax_styler.ts` |

## Development guidelines

1. **No regular expressions in lexers** - char-code scanning, native
   `indexOf`, `WordIndex` keyword lookups; no `RegExp` anywhere (speed + Rust-twin
   discipline)
2. **Correct before fast** - a lexer can keep state a regular-expression
   grammar can't (bracket kinds, pending contexts), and classifying by it is
   the reason to have one. Take a correctness gain that costs a few percent;
   weigh it against speed only when it would make some input pathological
3. **Never throw, always cover** - any input (mid-keystroke, malformed) yields
   a valid event stream; unterminated constructs extend to their natural
   boundary (damage propagates editor-style rather than being contained — a
   malformed interior may consume its construct's closing delimiter)
4. **Progress discipline** - every scan loop advances position or
   emits+advances
5. **Nesting discipline** - no JS-call-stack recursion that scales with input
   nesting. Flat single-pass loops wherever the grammar allows (css, markup,
   svelte, json, md, and rust need no stacks); an explicit pooled frame machine
   only where a construct's interior re-enters the same grammar (`lexer_ts.ts`
   templates/generics/annotations, `lexer_bash.ts` substitutions — use these as
   the template, including their inline fast paths for bodies without
   nesting). An interior frame discovers its own closing delimiter during the
   real scan (a terminator char + depth counter on the frame) — never prescan
   for it: a prescan is a second, dumber tokenizer that can disagree with the
   real one, and it makes full-depth nesting quadratic. Cross-language
   interiors go through `Lexer.embed` or `Lexer.embed_to_brace`, which are
   depth-capped rather than framed.
6. **Keep hidden classes alive and stable** - V8 embeds the hidden classes of
   objects in optimized code and drops that code when a major GC clears one.
   An object made per `lex` call (`Lexer`, the probe caches) holds a class
   nothing else does, so: never store a double (`Infinity`, `NaN`, a fraction)
   into a field that holds integers — use an integer sentinel like
   `PROBE_NOT_FOUND`, since the store changes the field's representation and
   with it the class — and give a new per-call class a static instance like
   `Lexer.shape_anchor` (a module variable doesn't work: V8 frees one no
   function reads, and bundlers drop an unused export)
7. **Append few pieces, and flat ones** - `render_syntax_html` builds its
   result with `+=`, which in V8 makes a rope that the first read copies into
   one string, at a cost per piece. A piece that is itself a rope costs
   several: a string precomputed with `+` and at least 13 chars long stays a
   tree, and every use carries the tree into the output. Build precomputed
   pieces with `[…].join('')` (the open tags, `TokenTypeInfo.char_spans`), and
   slice clean text rather than scanning it. A benchmark that discards the
   result never pays for the copy, so read a character of it inside the clock
8. **Follow patterns and fixtures** - use existing `lexer_*.ts` modules as
   templates; all changes must pass the fixture tests

### Adding a new language

1. Create `src/lib/lexer_{lang}.ts` exporting a `SyntaxLang`, per the
   guidelines above, and register it via `add_lang` in
   `syntax_styler_global.ts`
2. Style new token types in `theme.css` and `theme_highlight.css`, or alias
   them onto existing types (`token_type('macro', 'function')`), as the rust
   lexer does
3. Add `src/test/fixtures/samples/sample_{variant}.{ext}` — the extension
   becomes the sample's `lang`, so it must be a registered id or alias
4. Add the extension to the `file_filter` regexes in both
   `src/routes/samples/all.gen.ts` and `src/test/fixtures/helpers.ts`
   (separate copies; a sample the filter misses is silently skipped)
5. Add it to `sample_langs` in `code_sample.ts` (order drives the docs), to
   `src/routes/lang_color.ts` (a `Record<SampleLang, string>`, so typecheck
   catches a miss), and to `languages` in
   `src/routes/benchmark/benchmark_fixtures.ts` (the browser benchmark's
   fixed list)
6. Add `src/test/lexer_{lang}.test.ts` (targeted cases, prefix resilience,
   determinism — mirror the existing suites), then generate fixtures and test

## Testing

Component tests mount with svelte's `mount` in a file marked
`@vitest-environment jsdom`; `vite.config.ts` resolves the `browser`
condition in test mode so `mount` gets Svelte's client build. A test that
changes props uses `$state`, so its file is `*.svelte.test.ts`.

Fixture workflow:

1. Edit `src/test/fixtures/samples/sample_{variant}.{ext}`
2. `gro task src/test/fixtures/update.task.ts` — runs `gen` first, so it also refreshes
   `src/routes/samples/all.ts`
3. `gro test src/test/fixtures/check`
4. Review with `git diff src/test/fixtures/`

Generated fixtures in `generated/{ext}/` are named `{ext}_{variant}`, as
`.html` (rendered output) and `.txt` (token debug output). The exception is
`generated/code_diff/*.ssr.html`, `CodeDiff`'s server render that the
hydration test reads: a file snapshot, rewritten by
`vitest -u src/test/CodeDiff.test.ts` (a Svelte upgrade changes its
hydration markers).

## Performance

```bash
npm run benchmark            # internal benchmark, compared against benchmark/baseline.json
npm run benchmark:save       # …and write benchmark/results.md + baseline.json
npm run benchmark:clean      # delete baseline.json (re-seeded on next --save)
npm run benchmark:cost       # cost model, compared against its own baseline (seconds)
npm run benchmark:cost:save  # …and save that baseline
```

The internal benchmark covers every sample at normal and 100x sizes, plus a
`pathological:` group (32KB adversarial inputs from `src/test/pathological.ts`,
the same generators behind the linearity suite) that tracks worst-case
constants. Each run also prints deterministic output metrics (spans and utf8
HTML bytes per case — DOM-cost proxies, not timed). Every timed `stylize` call
passes its result to `sink_html` (`benchmark/html_sink.ts`), which reads one
character so the copy that flattens the string is inside the clock.

### Cost model

`npm run benchmark:cost -- [<lang>] [--corpus <dir>]` is the tool for
iterating on a lexer: a full run takes seconds, one language a second or two.
The internal benchmark above is the regression gate, and cross-library numbers
come from the separate
[syntax-highlighter-bench](https://github.com/ryanatkn/syntax-highlighter-bench)
repo ([site](https://syntax-highlighter-bench.ryanatkn.com/)). For each language it
prints:

- **constructs** - `benchmark/constructs.ts` lists short units of source that
  each take one path through the lexer (`'const '`, `'a: T = b; '`). Each is
  repeated into one input and timed: ns per unit and per token, and the ratio
  to the floor lexer on the same text. Repetition makes every branch
  predictable, so these are the cheap end of a path's cost; they compare paths
  with each other and a change with the code before it
- **samples** - the fixture samples (or every file under `--corpus <dir>`, by
  extension; a language with many lists only their total): ns per char and per
  token, the ratio to the floor, and how much of a `stylize` is the renderer
- **budget** - a census of the samples' tokens times the cost of the construct
  that prices each kind, as shares of the measured lex time. The remainder is
  token kinds no construct covers (listed under the table), whitespace and
  plain text, and what a repeated unit can't show: context and lookahead

A **floor lexer** (`benchmark/floor_lexer.ts`) knows no grammar: one table
lookup per char, then skip whitespace and identifiers and emit a leaf for
each number, string, comment, and punctuation run, through the same `Lexer`.
A real lexer's time over it is what the grammar costs, the part that tuning
can reach. It is a reference, not a strict bound (a specialized scan can beat
it on one construct).

`--save` writes `benchmark/cost_model.local.json` (gitignored), one baseline
per set of cases, and later runs print each case's change against the one for
the same cases: save and compare with the same arguments. What makes the
numbers repeat to a few percent, all in `benchmark/timing.ts` and
`cost_model.ts`:

- batches make a fixed number of calls and nothing is sized by the clock, and
  the timing processes run V8 with `--single-threaded` and fixed `--hash-seed`
  and `--random-seed`, so a run compiles the same code at the same points
  every time. Sized by elapsed time, short repetitive inputs land on one of
  several levels 20–40% apart
- a few processes time the cases side by side, pinned to separate cores where
  the OS allows, and each case takes the median: an occasional process puts a
  case 10–20% off
- changes are read relative to the floor lexers' median change, which tracks
  the machine (a laptop slows a few percent as back-to-back runs warm it).
  A change to the emitters or helpers in `lexer.ts` moves the floor too, and
  the last line of a run says how far it moved
- a case's cost depends on what ran before it in the process: the same
  construct can time tens of percent apart between a one-language run, a full
  run, and a corpus run. So a cost is read within a run and against that
  run's own baseline, and a baseline from another Node version is not used

The scripts run `node` directly, not `gro run`: the entry point starts its
own timing processes with those V8 flags.

Comparisons with other libraries (Prism, Shiki, Twinkleplop) live in
syntax-highlighter-bench, which times each library in its own process on a
neutral corpus. Its results back the speed claims in the README and on the
benchmark docs page, whose figures are copied from a bench run along with
that run's versions, date, and machine.

Result files:

- `benchmark/results.md` - `--save` rewrites only the region between
  `<!-- node-bench:start -->` and `<!-- node-bench:end -->` (it errors if the
  sentinels are missing). The `## Browser Benchmark Results` section is
  hand-pasted from the browser benchmark UI and left untouched
- `benchmark/baseline.json` - gitignored, per machine. The compare runs before
  the save, so a `--save` run still reports changes against the prior baseline
  (10% regression threshold, 30-day staleness warning); a corrupt or
  schema-outdated baseline is ignored with a warning and replaced by `--save`

## Experimental: CSS Custom Highlight API

`CodeHighlight.svelte` renders via the CSS Custom Highlight API (`mode`:
`'auto'`, `'ranges'`, or `'html'`); `CodeTextarea.svelte` is an editable
`<textarea>` with live range highlighting; `HighlightManager` manages
highlights per element. `theme_highlight.css` provides both `.token_*` classes
and `::highlight()` rules. Limited browser support, and ranges can't apply
font-weight/font-style — use `Code.svelte` for production.

## Color variables

The themes reference fuz_css's palette at the `60` stop, the text-safe one
that holds AA contrast on the page in light themes as well as dark, where
`50` falls short (`--palette_c_60` is unused):

- `--text_60` - punctuation, doctype, cdata, processing instructions,
  attribute `=`
- `--palette_a_60` - keywords, tags, constants, symbols, booleans, null,
  headings
- `--palette_b_60` - comments, char literals, blockquotes, inserted
- `--palette_d_60` - at-keywords, urls
- `--palette_e_60` - selectors, functions, regex, variables, important
- `--palette_f_60` - atrules
- `--palette_g_60` - special keywords, namespaces, rules
- `--palette_h_60` - strings, attribute values, inline code
- `--palette_i_60` - attribute names, properties, decorators, link text
- `--palette_j_60` - builtins, class names, numbers

Rust's extra token types alias onto existing ones (`lifetime`→`symbol`,
`macro`→`function`, `attribute`→`attr_name`, `doc_comment`→`comment`), so
they need no theme rules. `theme_variables.css`, the fallback for consumers
without fuz_css, declares these variables as sRGB snapshots of fuz_css's OKLCH
palette, with `light-dark()` values, along with the `--positive_*` and
`--negative_*` stops `theme_diff.css` tints diff rows with.

## Project standards

Skill(fuz-stack) covers shared conventions. Repo-specific: tsv formatting
(`gro format`) with tabs and 100 char width; Node >= 24.14.

## Related projects

- [`fuz_css`](../fuz_css/CLAUDE.md) - CSS framework (provides the color variables)
- [`fuz_ui`](../fuz_ui/CLAUDE.md) - UI components
- [`fuz_template`](../fuz_template/CLAUDE.md) - starter template using fuz_code
