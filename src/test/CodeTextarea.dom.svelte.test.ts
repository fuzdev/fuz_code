/**
 * @vitest-environment jsdom
 */
import { describe, test, assert, afterEach } from 'vitest';
import { flushSync, hydrate, mount, unmount } from 'svelte';

import CodeTextarea from '#lib/CodeTextarea.svelte';

let mounted: { instance: any; container: HTMLElement } | null = null;

afterEach(() => {
	if (!mounted) return;
	void unmount(mounted.instance);
	mounted.container.remove();
	mounted = null;
});

describe('CodeTextarea', () => {
	test('the backdrop shows the text, and a typed change to it', () => {
		const container = document.createElement('div');
		document.body.append(container);
		const instance = mount(CodeTextarea, { target: container, props: { value: 'a' } });
		flushSync();
		mounted = { instance, container };
		const root = container.querySelector('.code_textarea')!;
		const backdrop = root.querySelector('.code_textarea_backdrop')!;
		const textarea = root.querySelector('textarea')!;
		assert.isTrue(root.classList.contains('mounted'));
		assert.strictEqual(backdrop.textContent, 'a\n');
		textarea.value = 'ab';
		textarea.dispatchEvent(new Event('input', { bubbles: true }));
		flushSync();
		assert.strictEqual(backdrop.textContent, 'ab\n');
	});

	test('the backdrop takes the scroll position from before hydration', () => {
		const container = document.createElement('div');
		document.body.append(container);
		// the component's server render, which jsdom's client build of it can't make
		container.innerHTML =
			'<!--[--><div class="code_textarea" data-lang="svelte">' +
			'<pre class="code_textarea_backdrop" aria-hidden="true">a\n</pre> ' +
			'<textarea spellcheck="false">a</textarea></div><!--]-->';
		const textarea = container.querySelector('textarea')!;
		textarea.scrollTop = 20;
		const instance = hydrate(CodeTextarea, { target: container, props: { value: 'a' } });
		flushSync();
		mounted = { instance, container };
		assert.strictEqual(container.querySelector('textarea'), textarea);
		assert.strictEqual(container.querySelector('.code_textarea_backdrop')!.scrollTop, 20);
	});
});
