import { test, assert } from 'vitest';
import { render } from 'svelte/server';

import CodeTextarea from '#lib/CodeTextarea.svelte';

test('the server render leaves the textarea to show its own text', () => {
	const { body } = render(CodeTextarea, { props: { value: 'a < b' } });
	assert.include(body, '<div class="code_textarea');
	assert.notInclude(body, 'mounted');
	assert.include(body, 'a &lt; b</textarea>');
});
