<script lang="ts">
	import TomeContent from '@fuzdev/fuz_ui/TomeContent.svelte';
	import TomeLink from '@fuzdev/fuz_ui/TomeLink.svelte';
	import ModuleLink from '@fuzdev/fuz_ui/ModuleLink.svelte';
	import DeclarationLink from '@fuzdev/fuz_ui/DeclarationLink.svelte';
	import TomeSection from '@fuzdev/fuz_ui/TomeSection.svelte';
	import TomeSectionHeader from '@fuzdev/fuz_ui/TomeSectionHeader.svelte';
	import { tome_get_by_slug } from '@fuzdev/fuz_ui/tome.ts';

	import Code from '#lib/Code.svelte';
	import { syntax_styler_global } from '#lib/syntax_styler_global.ts';

	const TOME_SLUG = 'usage';
	const tome = tome_get_by_slug(TOME_SLUG);

	const programmatic_example = `const x: number = 42;`;
	const programmatic_result = syntax_styler_global.stylize(programmatic_example, 'ts');
</script>

<!-- eslint-disable svelte/no-useless-mustaches -->

<TomeContent {tome}>
	<section>
		<p>
			fuz_code tokenizes code with one lexer per language, without regular expressions, and
			generates HTML with <code>.token_*</code> classes for a theme to style. The
			<DeclarationLink name="Code" /> Svelte component is the typical entry point.
		</p>
		<p>To use it, import the default theme or your own:</p>
		<Code
			lang="ts"
			content="// +layout.svelte
import '@fuzdev/fuz_code/theme.css'; // add this"
		/>
		<p>then use <DeclarationLink name="Code" />:</p>
		<Code
			content={'<' +
				`script>\n\t// Something.svelte\n\timport Code from '@fuzdev/fuz_code/Code.svelte';\n</script>\n\n<Code content="<header>hello world</header>" />`}
		/>
		<p>outputs:</p>
		<Code content="<header>hello world</header>" />
	</section>
	<TomeSection>
		<TomeSectionHeader text="Dependencies" />
		<p>
			The default theme reads color-scheme-aware color variables from
			<a href="https://css.fuz.dev">fuz_css</a>; see its
			<a href="https://css.fuz.dev/docs/introduction#Usage">usage docs</a> for setup. Without
			fuz_css, import <code>theme_variables.css</code> or define the variables yourself:
		</p>
		<Code
			lang="ts"
			content="// +layout.svelte
import '@fuzdev/fuz_code/theme.css';
// if not using fuz_css, add this too:
import '@fuzdev/fuz_code/theme_variables.css';"
		/>
		<p>
			The dark colors of <code>theme_variables.css</code> apply where the page opts in to a dark
			color scheme, as with <code>{':root { color-scheme: light dark; }'}</code>.
		</p>
	</TomeSection>
	<TomeSection>
		<TomeSectionHeader text="Preprocessor" />
		<p>
			The
			<ModuleLink module_path="svelte_preprocess_fuz_code.ts">
				svelte_preprocess_fuz_code
			</ModuleLink> preprocessor styles static <DeclarationLink name="Code" /> and
			<DeclarationLink name="CodeDiff" /> content at build time:
		</p>
		<Code
			lang="ts"
			content={`// vite.config.ts
import {defineConfig} from 'vite';
import {sveltekit} from '@sveltejs/kit/vite';
import {vitePreprocess} from '@sveltejs/vite-plugin-svelte';
import {svelte_preprocess_fuz_code} from '@fuzdev/fuz_code/svelte_preprocess_fuz_code.ts';

export default defineConfig({
  plugins: [
    sveltekit({
      preprocess: [
        svelte_preprocess_fuz_code(),
        vitePreprocess(),
      ],
    }),
  ],
});`}
		/>
		<p>
			A <code>content</code> that is statically known (a string, a top-level constant, or a ternary
			of those) is replaced with pre-rendered HTML when <code>lang</code> is absent or a static,
			registered language and the usage has no spread or <code>syntax_styler</code>. Anything else
			is left for runtime styling.
		</p>
		<p>
			A <DeclarationLink name="CodeDiff" /> whose <code>a</code> and <code>b</code> are statically
			known strings can be pre-rendered too (see
			<DeclarationLink name="svelte_preprocess_fuz_code" />). Its <code>split</code> can be any
			expression: a dynamic one gets both views pre-rendered, so switching between them needs no
			diffing at runtime.
		</p>
	</TomeSection>
	<TomeSection>
		<TomeSectionHeader text="Svelte support" />
		<p>
			The Svelte support was originally based on
			<a href="https://github.com/pngwn/prism-svelte"><code>prism-svelte</code></a> by
			<a href="https://github.com/pngwn">@pngwn</a> (<a href="https://pngwn.at/">pngwn.at</a>).
			<DeclarationLink name="Code" /> styles <a href="https://svelte.dev/">Svelte</a> by default:
		</p>
		<Code content={'<Code content="<scr..." />'} />
		<p>styled:</p>
		<div>
			<Code
				content={'<' +
					`script lang="ts">
	import Card from '@fuzdev/fuz_ui/Card.svelte';
	console.log('hello Card', Card);
</script>

<Card>
	<div class="greeting">hi {friend}</div>
</Card>`}
			/>
		</div>
	</TomeSection>
	<TomeSection>
		<TomeSectionHeader text="TypeScript support" />
		<p>
			<DeclarationLink name="Code" /> supports TypeScript with <code>lang="ts"</code>:
		</p>
		<Code content={`<Code lang="ts" content="export type A<T> = ('b' | 3) & T;" />`} />
		<div>
			<Code lang="ts" content={`export type A<T> = ('b' | 3) & T;`} />
		</div>
	</TomeSection>
	<TomeSection>
		<TomeSectionHeader text="Markdown support" />
		<p>
			<DeclarationLink name="Code" /> supports Markdown with <code>lang="md"</code>, and fenced
			blocks for the built-in languages except <code>xml</code>:
		</p>
		<Code content={`<Code lang="md" content="# hello \`world\` ..." />`} />
		<div>
			<Code lang="md" content={`# hello \`world\`\n\n\`\`\`ts\n\tconst a = 1;\n\`\`\``} />
		</div>
	</TomeSection>
	<TomeSection>
		<TomeSectionHeader text="Disabling styling" />
		<p>
			Passing <code>lang={'{'}null}</code> disables syntax styling:
		</p>
		<Code content={'<Code lang={null} content="<aside>all is gray</aside>" />'} />
		<Code lang={null} content={`<aside>all is gray</aside>`} />
		<p>
			The <code>plaintext</code> language does the same by name. Every
			<DeclarationLink name="SyntaxStyler" /> registers it, so it also works with
			<code>stylize</code>:
		</p>
		<Code content={'<Code lang="plaintext" content="<aside>all is gray</aside>" />'} />
		<Code lang="plaintext" content={`<aside>all is gray</aside>`} />
		<p>
			A <code>lang</code> that isn't registered also renders as plain text in
			<DeclarationLink name="Code" />, and logs an error in development. Called directly,
			<code>stylize</code> and <code>lex</code> throw on an unregistered language, so check with
			<code>has_lang</code> first or fall back to <code>plaintext</code>:
		</p>
		<Code
			lang="ts"
			content={`const html = syntax_styler_global.stylize(
	text,
	syntax_styler_global.has_lang(lang) ? lang : 'plaintext'
);`}
		/>
	</TomeSection>
	<TomeSection>
		<TomeSectionHeader text="Layout" />
		<p>
			<DeclarationLink name="Code" /> is a block by default:
		</p>
		<div>ab<Code content="c" /></div>
		<Code content={'<div>ab<Code content="c" /></div>'} />
		<p>
			It can be inlined with <Code inline content={`<Code inline content="..." />`} />
		</p>
	</TomeSection>
	<TomeSection>
		<TomeSectionHeader text="Programmatic usage" />
		<p>
			fuz_code can be used directly from TypeScript without Svelte. Import
			<DeclarationLink name="syntax_styler_global" /> for a pre-configured instance with all
			built-in languages:
		</p>
		<Code
			lang="ts"
			content={`import {syntax_styler_global} from '@fuzdev/fuz_code/syntax_styler_global.ts';

const html = syntax_styler_global.stylize('${programmatic_example}', 'ts');`}
		/>
		<p>returns an HTML string:</p>
		<Code content={programmatic_result} />
		<p>then rendered with:</p>
		<Code content={'<code data-lang="ts">{@html programmatic_result}</code>'} />
		<p>renders:</p>
		<p>
			<!-- eslint-disable-next-line svelte/no-at-html-tags -->
			<code data-lang="ts">{@html programmatic_result}</code>
		</p>
		<p>
			For a custom configuration, create your own <DeclarationLink name="SyntaxStyler" /> and
			register only the languages you need:
		</p>
		<Code
			lang="ts"
			content={`import {SyntaxStyler} from '@fuzdev/fuz_code/syntax_styler.ts';
import {lexer_markup} from '@fuzdev/fuz_code/lexer_markup.ts';
import {lexer_css} from '@fuzdev/fuz_code/lexer_css.ts';

const styler = new SyntaxStyler();
styler.add_lang(lexer_markup);
styler.add_lang(lexer_css);

const html = styler.stylize('<div class="example">hello</div>', 'html');`}
		/>
	</TomeSection>
	<TomeSection>
		<TomeSectionHeader text="Diff viewer" />
		<p>
			<DeclarationLink name="CodeDiff" /> renders a syntax-highlighted diff of two versions of a
			source text, unified or side by side with <code>split</code>, keeping the normal token styling
			and overlaying the diff information. Import <code>theme_diff.css</code> alongside the main
			theme. See <TomeLink slug="diff" />.
		</p>
	</TomeSection>
	<TomeSection>
		<TomeSectionHeader text="Experimental highlighting API" />
		<p>
			fuz_code also has experimental support for the CSS Custom Highlight API with
			<DeclarationLink name="CodeHighlight" /> and <DeclarationLink name="CodeTextarea" />, an
			editable input. Import <code>theme_highlight.css</code> instead of <code>theme.css</code> for
			them. See <TomeLink slug="samples" /> and <TomeLink slug="textarea" />.
		</p>
	</TomeSection>
</TomeContent>
