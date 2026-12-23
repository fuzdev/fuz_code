import {
	lex_syntax,
	render_syntax_html,
	token_types_global,
	TokenTypeRegistry,
	type LexedSyntax,
	type SyntaxLang
} from './lexer.ts';

export interface SyntaxStylerOptions {
	/**
	 * The id space of the registered lexers' token types. Every one of them must
	 * intern into it, and the built-in ones intern into the default, so another
	 * registry is only for a styler with none of those.
	 * @default token_types_global
	 */
	token_types?: TokenTypeRegistry;
}

/** A lexer that emits no events, so its text renders escaped but unstyled. */
const lexer_plaintext: SyntaxLang = {
	id: 'plaintext',
	lex: (l) => {
		l.pos = l.end;
	}
};

/**
 * A set of languages, and the methods that lex text with them and render it as
 * syntax-styled HTML. A new one has only `plaintext`, which leaves text unstyled;
 * `syntax_styler_global` has every built-in language.
 *
 * @example
 * ```ts
 * import {lexer_ts} from '@fuzdev/fuz_code/lexer_ts.ts';
 * import {SyntaxStyler} from '@fuzdev/fuz_code/syntax_styler.ts';
 *
 * const styler = new SyntaxStyler();
 * styler.add_lang(lexer_ts);
 * styler.stylize('let x', 'ts'); // => '<span class="token_keyword">let</span> x'
 * ```
 */
export class SyntaxStyler {
	/** Registered languages, keyed by id and by each alias. */
	langs: Map<string, SyntaxLang> = new Map();

	/** Where the languages' token types are interned (see `SyntaxStylerOptions.token_types`). */
	readonly token_types: TokenTypeRegistry;

	constructor(options: SyntaxStylerOptions = {}) {
		this.token_types = options.token_types ?? token_types_global;
		this.add_lang(lexer_plaintext);
	}

	/**
	 * Registers a language under its id and aliases, replacing any language already
	 * registered under one of them.
	 *
	 * A language that `lang` embeds, such as `ts` and `css` for `lexer_svelte`, must
	 * be registered too. Without it those regions render unstyled, with no error.
	 */
	add_lang(lang: SyntaxLang): void {
		this.langs.set(lang.id, lang);
		if (lang.aliases) {
			for (const alias of lang.aliases) this.langs.set(alias, lang);
		}
	}

	/** Whether a language is registered under `id` (its primary id or an alias). */
	has_lang(id: string): boolean {
		return this.langs.has(id);
	}

	/**
	 * Lexes `text` with the language registered as `lang`, returning the flat
	 * event stream, valid until the next lex by any styler (see `lex_syntax`).
	 *
	 * @throws Error if `lang` is not registered (see `has_lang`)
	 */
	lex(text: string, lang: string): LexedSyntax {
		const l = this.langs.get(lang);
		if (l === undefined) throw Error(`The language "${lang}" is not registered.`);
		return lex_syntax(text, l, this.langs, this.token_types);
	}

	/**
	 * Generates syntax-styled HTML from `text`: spans with `.token_*` classes, with
	 * `&` and `<` in the text escaped (see `render_syntax_html`).
	 *
	 * @throws Error if `lang` is not registered (see `has_lang`)
	 */
	stylize(text: string, lang: string): string {
		return render_syntax_html(this.lex(text, lang));
	}
}
