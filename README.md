# @fuzdev/fuz_code

[<img src="static/logo.svg" alt="a friendly pink spider facing you" align="right" width="192" height="192">](https://code.fuz.dev/)

> syntax styler for TypeScript, Svelte, Markdown, and more 🎨

**[code.fuz.dev](https://code.fuz.dev/)**

`fuz_code` is a syntax styler: it turns source code into HTML with
token CSS classes, or ranges for the
[CSS Custom Highlight API](https://developer.mozilla.org/en-US/docs/Web/API/CSS_Custom_Highlight_API),
and renders syntax-highlighted diffs.
It originated as a fork of [Prism](https://prismjs.com/) by [Lea Verou](https://lea.verou.me/)
and has since been rewritten: each language has a lexer that scans without
regular expressions and emits tokens as a flat stream in a typed array, for high performance.
The flat token stream is an idea borrowed from [pngwn](https://pngwn.at/),
the author of [Twinkleplop](https://twinkleplop.pngwn.at/) (a featureful alternative to fuz_code).

Twinkleplop is the broader project: it compiles declarative grammars, covers more
languages, and ships themes, annotations, and markdown integrations.
fuz_code is narrower, with a lexer written as ordinary code for each of a small
set of languages, and a few Svelte components.

Features:

- a small, explicit API — `stylize(code, lang)` returns HTML,
  `lex(code, lang)` returns the flat token stream
- two outputs: HTML with `.token_*` classes for any framework, or ranges for the
  CSS Custom Highlight API ([experimental](#experimental-highlight-support))
- the lexers and styler have no dependencies
- lexers accept any input, including incomplete code mid-edit, and run in linear time
- built-in languages [listed below](#languages), extensible by writing a lexer

Optional integrations:

- [Svelte](https://svelte.dev/) support:
  - a [Svelte lexer](src/lib/lexer_svelte.ts)
  - Svelte components: [`Code`](src/lib/Code.svelte) renders HTML and
    [`CodeDiff`](src/lib/CodeDiff.svelte) renders diffs; the experimental
    [`CodeHighlight`](src/lib/CodeHighlight.svelte) and
    [`CodeTextarea`](src/lib/CodeTextarea.svelte) use the CSS Custom Highlight API
  - a [build-time preprocessor](src/lib/svelte_preprocess_fuz_code.ts)
    that pre-renders static `Code` and `CodeDiff` content
- the [default theme](src/lib/theme.css) uses
  [fuz_css](https://github.com/fuzdev/fuz_css) variables for colors that adapt
  to the user's `color-scheme` — without fuz_css, import
  [theme_variables.css](src/lib/theme_variables.css)

Compared to [Shiki](https://github.com/shikijs/shiki), fuz_code is one to two
orders of magnitude faster for runtime usage, about 60x at the geometric mean
across languages in
[syntax-highlighter-bench](https://syntax-highlighter-bench.ryanatkn.com/)
([repo](https://github.com/ryanatkn/syntax-highlighter-bench)), which also
covers Prism and [Twinkleplop](https://twinkleplop.pngwn.at/). The
[benchmark page](https://code.fuz.dev/docs/benchmark) has the ratio per language,
and the run's versions and machine. fuz_code runs one single-pass lexer per
language rather than TextMate grammars on a
[regexp engine](https://shiki.style/guide/regex-engines). Shiki targets
build-time use and supports far more languages and themes.

fuz_code is part of the [Fuz stack](https://www.fuz.dev/stack)
([intro post](https://www.fuz.dev/blog/1-fuz-is-a-free-software-stack-for-human-agency), [@fuzdev](https://github.com/fuzdev)).

## Usage

```bash
npm i -D @fuzdev/fuz_code
```

```svelte
<script lang="ts">
	import Code from '@fuzdev/fuz_code/Code.svelte';
</script>

<!-- defaults to Svelte -->
<Code content={svelte_code} />
<!-- select a lang -->
<Code content={ts_code} lang="ts" />
```

```ts
import { syntax_styler_global } from '@fuzdev/fuz_code/syntax_styler_global.ts';

// Generate HTML with syntax styling
const html = syntax_styler_global.stylize(code, 'ts');

// Get the flat event stream for custom processing
const lexed = syntax_styler_global.lex(code, 'ts');
```

Themes are CSS files and work with any framework.

With SvelteKit:

```ts
// +layout.svelte
import '@fuzdev/fuz_code/theme.css';
```

The [default theme](src/lib/theme.css) depends on
[fuz_css](https://github.com/fuzdev/fuz_css)
for [color-scheme](https://css.fuz.dev/docs/themes) awareness.
See the [fuz_css usage docs](https://css.fuz.dev/docs/introduction#Usage) for setup.

If you're not using fuz_css, import `theme_variables.css` alongside `theme.css`:

```ts
// Without fuz_css:
import '@fuzdev/fuz_code/theme.css';
import '@fuzdev/fuz_code/theme_variables.css';
```

The dark colors of `theme_variables.css` apply where the page opts in to a dark
color scheme, as with `:root { color-scheme: light dark; }`.

### Modules

- [@fuzdev/fuz_code/syntax_styler_global.ts](src/lib/syntax_styler_global.ts) -
  pre-configured instance with all built-in languages
- [@fuzdev/fuz_code/syntax_styler.ts](src/lib/syntax_styler.ts) -
  the `SyntaxStyler` class (register your own lexers)
- [@fuzdev/fuz_code/lexer.ts](src/lib/lexer.ts) -
  the lexer substrate: `Lexer`, token types, scanning helpers, HTML rendering
- [@fuzdev/fuz_code/theme.css](src/lib/theme.css) -
  default theme that depends on [fuz_css](https://github.com/fuzdev/fuz_css)
- [@fuzdev/fuz_code/theme_variables.css](src/lib/theme_variables.css) -
  color variables for the themes, `theme_diff.css` included, for use without fuz_css
- [@fuzdev/fuz_code/Code.svelte](src/lib/Code.svelte) -
  Svelte component for syntax styling with HTML generation
- [@fuzdev/fuz_code/svelte_preprocess_fuz_code.ts](src/lib/svelte_preprocess_fuz_code.ts) -
  build-time preprocessor for static `Code` and `CodeDiff` content
- [@fuzdev/fuz_code/CodeDiff.svelte](src/lib/CodeDiff.svelte) -
  Svelte component for syntax-styled diffs, unified or side by side, from
  two texts, a prepared source (a model or a patch source), or a patch's
  hunks, with expandable elision
  and line highlighting
- [@fuzdev/fuz_code/diff_html.ts](src/lib/diff_html.ts) -
  the diff renderers behind them, for use without Svelte: prepared sides
  and models, row-range rendering, and patch sources
- [@fuzdev/fuz_code/theme_diff.css](src/lib/theme_diff.css) -
  diff viewer theme, imported alongside `theme.css`

See [`src/lib`](src/lib) for the full set of modules.

### Languages

Registered by default in `syntax_styler_global`:

- [`markup`](src/lib/lexer_markup.ts) (`html`, `svg`, `mathml`)
- [`xml`](src/lib/lexer_markup.ts) (`rss`, `atom`, `ssml`)
- [`svelte`](src/lib/lexer_svelte.ts)
- [`md`](src/lib/lexer_md.ts) (`markdown`)
- [`ts`](src/lib/lexer_ts.ts) (`typescript`, `js`, `javascript` — JS is a syntactic subset)
- [`css`](src/lib/lexer_css.ts)
- [`json`](src/lib/lexer_json.ts) (`jsonc` — both accept comments)
- [`sh`](src/lib/lexer_bash.ts) (`bash`, `shell` — the POSIX/bash family)
- [`rust`](src/lib/lexer_rust.ts) (`rs`)
- `plaintext` — escapes the text and styles nothing; every `SyntaxStyler` registers it

Add a language by writing a `SyntaxLang` lexer and registering it with
`add_lang` — see the existing `lexer_*.ts` modules.

### Docs

- [code.fuz.dev/docs](https://code.fuz.dev/docs) -
  [usage](https://code.fuz.dev/docs/usage),
  [samples](https://code.fuz.dev/docs/samples),
  [diff](https://code.fuz.dev/docs/diff),
  [textarea](https://code.fuz.dev/docs/textarea),
  [benchmark](https://code.fuz.dev/docs/benchmark), and
  [API](https://code.fuz.dev/docs/api)
- [CLAUDE.md](./CLAUDE.md) - architecture and development guidelines
- [fuz-stack skill](https://docs.fuz.dev/skills/fuz-stack) - coding conventions shared across the Fuz stack
- [sample files](src/test/fixtures/samples/) and [tests](src/test/)

Issues and questions are welcome.

## Experimental highlight support

For browsers that support the
[CSS Custom Highlight API](https://developer.mozilla.org/en-US/docs/Web/API/CSS_Custom_Highlight_API),
fuz_code has two experimental components that use it: `CodeHighlight` in place of
generated HTML, and `CodeTextarea` for editable text.

Browser support is limited, and the API can't apply layout-affecting styles —
bold, italics, font sizes — so themes that use them render differently.
The standard [Code.svelte](src/lib/Code.svelte) component using HTML generation
is recommended for most use cases.

```svelte
<script lang="ts">
	import CodeHighlight from '@fuzdev/fuz_code/CodeHighlight.svelte';
</script>

<!-- auto-detect and use CSS Highlight API when available -->
<CodeHighlight content={code} mode="auto" />
<!-- force HTML mode -->
<CodeHighlight content={code} mode="html" />
<!-- the same as "auto": ranges where supported, HTML otherwise -->
<CodeHighlight content={code} mode="ranges" />
```

Both components need `theme_highlight.css`, and `CodeHighlight` needs `theme.css` too:

```ts
// in +layout.svelte:
import '@fuzdev/fuz_code/theme.css'; // the HTML, where the API is missing
import '@fuzdev/fuz_code/theme_highlight.css'; // the ranges
```

Experimental modules:

- [@fuzdev/fuz_code/CodeHighlight.svelte](src/lib/CodeHighlight.svelte) -
  component supporting both HTML generation and CSS Custom Highlight API
- [@fuzdev/fuz_code/CodeTextarea.svelte](src/lib/CodeTextarea.svelte) -
  editable `<textarea>` with live range highlighting; needs fuz_css
- [@fuzdev/fuz_code/highlight_manager.ts](src/lib/highlight_manager.ts) -
  manages browser [`Highlight`](https://developer.mozilla.org/en-US/docs/Web/API/Highlight)
  and [`Range`](https://developer.mozilla.org/en-US/docs/Web/API/Range) APIs
- [@fuzdev/fuz_code/theme_highlight.css](src/lib/theme_highlight.css) -
  the theme's colors for the CSS Custom Highlight API, imported beside `theme.css`

## Contributing

[fuz.dev/contributing](https://www.fuz.dev/contributing)

## License [🐦](https://wikipedia.org/wiki/Free_and_open-source_software)

Originally forked from [Prism](https://github.com/PrismJS/prism)
([prismjs.com](https://prismjs.com/)) by [Lea Verou](https://lea.verou.me/) —
with the Svelte support originally based on
[`prism-svelte`](https://github.com/pngwn/prism-svelte) by
[@pngwn](https://github.com/pngwn).

[0BSD](LICENSE)
