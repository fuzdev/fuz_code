export interface CodeSample {
	name: string;
	lang: string;
	content: string;
}

/** The languages of the samples, as ids or aliases, in the order the docs site lists them. */
export const sample_langs = ['json', 'css', 'ts', 'rs', 'html', 'svelte', 'md', 'sh'] as const;

export type SampleLang = (typeof sample_langs)[number];
