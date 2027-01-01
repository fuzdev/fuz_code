# fuz_code

> syntax styling - single-pass lexers, one per language

fuz_code (`@fuzdev/fuz_code`) is a runtime syntax styling library that
generates HTML with CSS classes. It originated as a fork of Prism and has since
been rewritten: each language has a lexer that scans without regular
expressions and emits tokens as a flat stream in a typed array, an idea
borrowed from pngwn's Twinkleplop.

It is published before 1.0, and minor releases carry breaking changes. The
modules built on the
[CSS Custom Highlight API](#experimental-css-custom-highlight-api) are
experimental.

Conventions and standing rules: the [fuz-stack skill](https://docs.fuz.dev/skills/fuz-stack).

```bash
gro check # typecheck, test, gen check, format check (run before committing)
```

It runs neither ESLint nor a build, which CI adds, and no benchmark: time a
change to a lexer or to the HTML renderer (see [Performance](#performance)). Its
format check covers `src/` and the gro and Vite configs, so format a file in
`benchmark/` by naming it: `gro format benchmark/cost_model.ts`.

Where to look:

- **A lexer**: the development guidelines below, then the module comment of
  `src/lib/lexer.ts` for the event stream and that of the language's `lexer_*.ts`
  for how it reads the language. The styler over them is `syntax_styler.ts`.
- **A new language**: [the recipe](#adding-a-new-language).
- **Diffs**: the module comment of `src/lib/diff_html.ts` for the stages, each
  export's comment for its contract, and `theme_diff.css` for the layout.
  Computing a diff and parsing a patch are in fuz_util's `diff.ts`, not here.
- **A component's props**: the comments on them in its `.svelte` file.
- **Token colors**: [Color variables](#color-variables).
- **Registered ids and aliases**: [the README's list](README.md#languages).

## Dependencies

- `esm-env` (required peer) - the `DEV` flag
- `@fuzdev/fuz_util` (required peer) - preprocessor helpers, and the diff
  data the diff viewer renders
- `svelte` (optional peer) - the components, and the parser that
  `svelte_preprocess_fuz_code` uses
- `@fuzdev/fuz_css` (optional peer) - color variables for the theme
- `magic-string`, `zimmerframe` (`dependencies`) - used only by
  `svelte_preprocess_fuz_code`

Keep the lexers and `SyntaxStyler` free of imports from outside the package: the
README and the docs site say they have none.

## Scope

A runtime syntax styler: lexers (built-in, or your own `SyntaxLang`) produce
HTML with `.token_*` classes, plus an optional `Code.svelte` component and a
build-time preprocessor that pre-renders static `Code` and `CodeDiff`
content. Diffs render syntax-highlighted too, unified and side-by-side
(`CodeDiff.svelte` over `diff_html.ts`).

Out of scope:

- a build-time/SSR-only architecture (use Shiki) — the preprocessor
  pre-renders static content, but the model is runtime lexing
- TextMate grammar compatibility (some edge cases differ from IDE
  highlighting) and VS Code themes
- line numbers outside diffs, or a code editor (the experimental
  `CodeTextarea` is a styled input only)
- syntax validation or error reporting

## Architecture

### Lexer engine

`lexer.ts` plus one `lexer_*.ts` per language. A lex is a single pass emitting
leaf/open/close events into one `Int32Array` with interned type ids; plain text
is implicit between events (recovered from offsets). `render_syntax_html`
streams HTML from it in one forward pass, wrapping spans in classes like
`.token_keyword` (styled by `theme.css`).

- `lexer_ts.ts` - TypeScript, also serving `js` — TS is a syntactic superset,
  so there's no separate JS lexer.
- `lexer_markup.ts` is one scanner for HTML, XML and Svelte, and `lexer_md.ts`
  lexes raw markup with it, so a change to it can reach all four.
- Look in `lexer.ts` for a scanning helper before writing one. Search ahead for a
  char that may be missing with its `advance_probe`, or `index_within` for a search
  that must stop at the window's end: a plain `indexOf` repeated along the text is
  quadratic. The linearity suite checks only the inputs in
  `src/test/pathological.ts`, so add one that stresses a new lookahead.
- The next lex can overwrite a result's events; `copy_lexed_syntax(lexed)` keeps
  one past it (as `RangeHighlighting` and `DiffSide` do)
- `lex` and `stylize` throw on an unregistered language — guard with
  `has_lang`, or use `plaintext`, the no-op lexer every instance registers
  (escaped, unstyled text).

### Diff viewer

`diff_html.ts` renders syntax-highlighted diffs in three cacheable stages.

- The renderers read only `DiffRowSource`, so that a patch's hunks without the
  texts (`DiffPatchSource`) render through the same code as a `DiffModel`.
  Pairing and emphasis are the full model's; highlighting is approximate, since
  a hunk can start inside a construct opened above it
- Row identity is attributes, never wrappers, so the grid layouts stay flat
  and unified ranges compose by concatenation at any cut (split ranges only
  at cuts outside a change, since a change lays out as a unit)
- Copied text stays clean code: the gutters are unselectable, and the `+` and `-`
  markers are generated content in `theme_diff.css`, never in the HTML
- A split selection stays in one column only by `CodeDiff`'s `select_one_side` and
  the cells' `diff_a` and `diff_b` classes. Don't tell the sides apart in CSS with
  `:nth-child(… of .diff_cell)`, which takes quadratic time in WebKit
- With `elide: 'expand'`, the server render includes the expand buttons, inert
  until hydration, so the hydrated markup is the server's.

### Preprocessor

`svelte_preprocess_fuz_code` renders static `Code` and `CodeDiff` usages at build
time, and its comment says which usages count. `transform_code_diff_usage` reads
the props that shape a diff's rows one by one, so a new one has to be read there
too. Otherwise it's ignored, and the rows are rendered without it.

This repo's site pre-renders its static examples with the preprocessor from
`dist/` (`vite.config.ts`), so after a change to a lexer or a renderer they show
the old output until `gro build`. The samples page renders at runtime from
`src/lib`.

### Generated files

`gro gen` writes them:

- `highlight_priorities.gen.ts` → `highlight_priorities.ts` - the
  `HighlightTokenName` type and per-token priorities, from the
  `::highlight(…)` rules in `theme_highlight.css`: rule order, above the containers
  its `CONTAINERS` lists. Add a token that is styled and can hold other styled ones there.
  `HighlightManager` registers the highlights in this order and sets no `priority`,
  since different ones can crash WebKit
- `src/routes/samples/all.gen.ts` → `all.ts` - the fixture samples as
  `CodeSample` records for the docs site and internal benchmark

## Development guidelines

1. **No regular expressions in lexers** - char-code scanning, native
   `indexOf`, `WordIndex` keyword lookups; no `RegExp` anywhere, for speed
   and to keep a Rust port possible (none exists)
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
3. Add `src/test/fixtures/samples/sample_complex.{ext}`: tests read that variant
   for every entry of `sample_langs`, and the benchmarks' large inputs repeat it.
   Other variants are optional. The extension becomes the sample's `lang`, so it
   must be a registered id or alias
4. Add the extension to the `file_filter` regexes in both
   `src/routes/samples/all.gen.ts` and `src/test/fixtures/helpers.ts`
   (separate copies: a fixture test catches a miss in `helpers.ts`, but no test
   catches one in `all.gen.ts`, which leaves the language out of the docs samples
   and the benchmarks)
5. Add it to `sample_langs` in `code_sample.ts` (order drives the docs), to
   `src/routes/lang_color.ts` (a `Record<SampleLang, string>`, so typecheck
   catches a miss), and to `languages` in
   `src/routes/benchmark/benchmark_fixtures.ts` (the browser benchmark's
   fixed list)
6. List it in the README's languages. To highlight it in Markdown fences, add an
   `add_fence_lang` call in `lexer_md.ts` with the words that can follow the
   backticks, since a fence with any other word stays plain. For the cost model,
   add its units to `benchmark/constructs.ts` and its floor lexer to
   `benchmark/floor_lexer.ts`
7. Add `src/test/lexer_{lang}.test.ts` (targeted cases, prefix resilience,
   determinism — mirror the existing suites) and the language's worst cases to
   `src/test/pathological.ts`, then generate fixtures and test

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
`.html` (rendered output) and `.txt` (token debug output). The same task renders
each pair in `fixtures/diff/`, in both views, into `generated/diff/`. The
exception is `generated/code_diff/*.ssr.html`, `CodeDiff`'s server render that the
hydration test reads: a file snapshot, rewritten by
`npx vitest run src/test/CodeDiff.test.ts -u` (the flag goes last, or it takes the
path as its value; a Svelte upgrade changes its hydration markers).

The patches in `src/test/fixtures/patch/` are real `git diff` output, made by hand
with the command in `diff_html.patch.test.ts`, and check `DiffPatchSource` against
the full model.

## Performance

The internal benchmark (`npm run benchmark`) covers every sample at normal and
100x sizes, plus a `pathological:` group (32KB adversarial inputs from
`src/test/pathological.ts`, the same generators behind the linearity suite) that
tracks worst-case constants. Every timed `stylize` call passes its result to `sink_html`
(`benchmark/html_sink.ts`), which reads one character so the copy that flattens
the string is inside the clock.

### Cost model

`npm run benchmark:cost -- [<lang>] [--corpus <dir>]` is the tool for
iterating on a lexer: a full run takes seconds, one language a second or two.
The internal benchmark above is the regression gate.

The cost model times each lexer beside a floor lexer, which knows no grammar
(`benchmark/floor_lexer.ts`), so the difference is what the grammar costs. The
module comment of `benchmark/cost_model.ts` says what a run measures, and
`time_cases` in `benchmark/timing.ts` says what makes the numbers repeat: read it
before changing the harness.

`--save` writes `benchmark/cost_model.local.json` (gitignored), one baseline
per set of cases, and later runs print each case's change against the one for
the same cases: save and compare with the same arguments. Changes are read
relative to the floor lexers. A change to the emitters or helpers in `lexer.ts`
moves the floor too, and the last line of a run says how far it moved. A case's
cost depends on what ran before it in the process: the same construct can time
tens of percent apart between a one-language run, a full run, and a corpus run.
So a cost is read within a run and against that run's own baseline.

The cost model's scripts run `node` directly, not `gro run`: the entry point
starts its own timing processes with fixed V8 flags.

Comparisons with other libraries (Prism, Shiki, Twinkleplop) live in the separate
[syntax-highlighter-bench](https://github.com/ryanatkn/syntax-highlighter-bench)
repo ([site](https://syntax-highlighter-bench.ryanatkn.com/)), which times each
library in its own process on a neutral corpus. Its results back the speed
claims in the README and on the benchmark docs page. The figures in the page's
table are copied from one bench run, with that run's versions, date, and
machine, and the README's is the geometric mean of the page's Shiki column:
update them together.

The internal benchmark's result files:

- `benchmark/results.md` - `--save` rewrites only the region between
  `<!-- node-bench:start -->` and `<!-- node-bench:end -->` (it errors if the
  sentinels are missing). The `## Browser Benchmark Results` section is
  hand-pasted from the browser benchmark UI and left untouched
- `benchmark/baseline.json` - gitignored, per machine, written by the same
  `--save`. A run reports regressions against it, and none without it, so save
  one before the change you want to time. The compare runs before the save, so a
  `--save` run still reports changes against the prior baseline. Save without a
  filter: a filtered save replaces both files' results with only the cases it ran

## Experimental: CSS Custom Highlight API

`CodeHighlight.svelte` and `CodeTextarea.svelte` color ranges of plain text with it,
through `HighlightManager`. Limited browser support, and ranges can't apply
font-weight/font-style — use `Code.svelte` for production.

## Color variables

The syntax themes reference fuz_css's palette at the `60` stop, the text-safe one
that holds AA contrast on the page in light themes as well as dark, where
`50` falls short (`--palette_c_60` is unused).

`theme.css` styles the HTML and `theme_highlight.css` the Highlight API's ranges, with
the same rules, so a change to one file goes in both. A test compares them. They stay
apart because a browser without the API drops a rule that lists a `::highlight()`.

`theme_variables.css`, the fallback for consumers without fuz_css, declares these
variables, and the other color stops `theme_diff.css` reads, as sRGB snapshots of
fuz_css's OKLCH palette, with `light-dark()` values. The snapshots are taken by
hand: add one when a theme reads another stop, and take them again when fuz_css's
palette changes.
