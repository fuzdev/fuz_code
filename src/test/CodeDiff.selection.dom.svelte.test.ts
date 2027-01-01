/**
 * @vitest-environment jsdom
 */
import { describe, test, assert, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { createRawSnippet, flushSync, mount, unmount } from 'svelte';

import CodeDiff from '#lib/CodeDiff.svelte';
import { render_diff_split_html } from '#lib/diff_html.ts';

// jsdom selects nothing by mouse and ignores `user-select`, so these check only when the
// side is marked and the selection cleared

const A = 'one\ntwo\nthree\n';
const B = 'one\n2\nthree\nfour\n';

let mounted: { instance: any; container: HTMLElement } | null = null;

const unmount_diff = (): void => {
	if (!mounted) return;
	void unmount(mounted.instance);
	mounted.container.remove();
	mounted = null;
};

afterEach(() => {
	unmount_diff();
	document.getSelection()!.removeAllRanges();
});

const mount_diff = (props: Record<string, unknown>): HTMLElement => {
	const container = document.createElement('div');
	container.innerHTML = '<p>outside</p>';
	document.body.appendChild(container);
	const instance = mount(CodeDiff as any, { target: container, props });
	flushSync();
	mounted = { instance, container };
	return container.querySelector<HTMLElement>('.code_diff')!;
};

const press = (target: Element, init: PointerEventInit = {}): void => {
	target.dispatchEvent(
		new PointerEvent('pointerdown', { bubbles: true, pointerType: 'mouse', button: 0, ...init })
	);
};

/** Moves the pointer out of the cell of `target`, with the button still down by default. */
const leave = (target: Element, buttons = 1): void => {
	const cell = target.closest('.diff_cell')!;
	cell.dispatchEvent(new PointerEvent('pointerleave', { pointerType: 'mouse', buttons }));
};

const drag_from = (target: Element, init?: PointerEventInit): void => {
	press(target, init);
	leave(target);
};

const start_selection = (target: Node): void => {
	target.dispatchEvent(new Event('selectstart', { bubbles: true, cancelable: true }));
};

const select = (node: Node): void => {
	document.getSelection()!.selectAllChildren(node);
};

const has_selection = (): boolean => document.getSelection()!.rangeCount > 0;

const text_in = (root: HTMLElement, side: 'a' | 'b', index = 0): Element =>
	root.querySelectorAll(`.diff_${side} .diff_text`)[index]!;

const marked = (root: HTMLElement): string | null => root.getAttribute('data-select-side');

describe('CodeDiff selection in the split view', () => {
	test('a drag out of a cell marks its side', () => {
		const root = mount_diff({ a: A, b: B, lang: null, split: true });
		assert.isNull(marked(root));
		drag_from(text_in(root, 'a'));
		assert.strictEqual(marked(root), 'a');
		drag_from(text_in(root, 'b'));
		assert.strictEqual(marked(root), 'b');
		drag_from(root.querySelector('.diff_a.diff_spacer')!);
		assert.strictEqual(marked(root), 'a');
	});

	test('a click marks nothing, nor does a later drag from elsewhere through its cell', () => {
		const root = mount_diff({ a: A, b: B, lang: null, split: true });
		press(text_in(root, 'a'));
		assert.isNull(marked(root));
		leave(text_in(root, 'a'), 0);
		assert.isNull(marked(root));
		leave(text_in(root, 'a'));
		assert.isNull(marked(root));
		// the pressed cell is the last one
		press(text_in(root, 'a'));
		press(text_in(root, 'b'));
		leave(text_in(root, 'a'));
		assert.isNull(marked(root));
	});

	test('the theme makes only the other side unselectable', () => {
		const style = document.createElement('style');
		style.textContent = readFileSync('src/lib/theme_diff.css', 'utf8');
		document.head.append(style);
		try {
			const root = mount_diff({ a: A, b: B, lang: null, split: true });
			const values = (): Array<string> =>
				['.diff_a', '.diff_b'].map((s) =>
					getComputedStyle(root.querySelector(s)!).getPropertyValue('user-select')
				);
			assert.deepEqual(values(), ['auto', 'auto']);
			drag_from(text_in(root, 'a'));
			assert.deepEqual(values(), ['auto', 'none']);
			drag_from(text_in(root, 'b'));
			assert.deepEqual(values(), ['none', 'auto']);
		} finally {
			style.remove();
		}
	});

	test('the theme makes count rows unselectable, and not the rows of a details', () => {
		const style = document.createElement('style');
		style.textContent = readFileSync('src/lib/theme_diff.css', 'utf8');
		document.head.append(style);
		try {
			const same = 'same\n'.repeat(9);
			for (const [elide, selector, value] of [
				['omit', 'div.diff_skip', 'none'],
				['expand', 'div.diff_skip', 'none'],
				['details', 'summary', 'none'],
				['details', 'details.diff_skip', 'auto']
			] as const) {
				const root = mount_diff({ a: same + A, b: same + B, lang: null, elide });
				const element = root.querySelector(selector)!;
				const actual = getComputedStyle(element).getPropertyValue('user-select') || 'auto';
				assert.strictEqual(actual, value, `${elide} ${selector}`);
				unmount_diff();
			}
		} finally {
			style.remove();
		}
	});

	test('a press on the other side unmarks and clears the selection', () => {
		const root = mount_diff({ a: A, b: B, lang: null, split: true });
		drag_from(text_in(root, 'a'));
		select(text_in(root, 'a'));
		press(text_in(root, 'a', 1));
		assert.strictEqual(marked(root), 'a');
		assert.isTrue(has_selection());
		press(text_in(root, 'b'));
		assert.isNull(marked(root));
		assert.isFalse(has_selection());
	});

	test('a press for the context menu changes nothing', () => {
		const root = mount_diff({ a: A, b: B, lang: null, split: true });
		drag_from(text_in(root, 'a'));
		select(text_in(root, 'a'));
		drag_from(text_in(root, 'b'), { button: 2 });
		drag_from(text_in(root, 'b'), { ctrlKey: true });
		assert.strictEqual(marked(root), 'a');
		assert.isTrue(has_selection());
	});

	test('a shift press marks when it extends down the side the selection started on', () => {
		const root = mount_diff({ a: A, b: B, lang: null, split: true });
		press(text_in(root, 'a'));
		press(text_in(root, 'a'), { shiftKey: true });
		assert.isNull(marked(root));
		leave(text_in(root, 'a'));
		assert.strictEqual(marked(root), 'a');
		start_selection(document.body);
		press(text_in(root, 'a'));
		press(text_in(root, 'a', 1), { shiftKey: true });
		assert.strictEqual(marked(root), 'a');
	});

	test('a shift press on the other side unmarks and keeps the selection', () => {
		const root = mount_diff({ a: A, b: B, lang: null, split: true });
		drag_from(text_in(root, 'a'));
		select(text_in(root, 'a'));
		// both columns are selected from the first one on, so the later ones don't mark
		for (const index of [0, 1, 0]) {
			drag_from(text_in(root, 'b', index), { shiftKey: true });
			assert.isNull(marked(root));
			assert.isTrue(has_selection());
		}
	});

	test('a touch never marks, and on the other side it unmarks and keeps the selection', () => {
		const root = mount_diff({ a: A, b: B, lang: null, split: true });
		const touch = { pointerType: 'touch' };
		drag_from(text_in(root, 'a'), touch);
		assert.isNull(marked(root));
		drag_from(text_in(root, 'a'));
		select(text_in(root, 'a'));
		drag_from(text_in(root, 'a'), touch);
		assert.strictEqual(marked(root), 'a');
		drag_from(text_in(root, 'b'), touch);
		assert.isNull(marked(root));
		assert.isTrue(has_selection());
	});

	test('a selection that starts outside the cells unmarks', () => {
		const root = mount_diff({ a: A, b: B, lang: null, split: true });
		const outside = mounted!.container.querySelector('p')!;
		const other = document.createElement('div');
		other.innerHTML = render_diff_split_html(A, B, { lang: null });
		mounted!.container.append(other);
		for (const target of [
			outside,
			outside.firstChild!,
			document.body,
			text_in(other, 'a').firstChild!
		]) {
			press(text_in(root, 'a'));
			start_selection(text_in(root, 'a').firstChild!);
			leave(text_in(root, 'a'));
			assert.strictEqual(marked(root), 'a');
			// a press by itself may leave the selection as it is, as one on a button does
			press(outside);
			assert.strictEqual(marked(root), 'a');
			start_selection(target);
			assert.isNull(marked(root));
			// it extends the selection that started outside
			press(text_in(root, 'a', 1), { shiftKey: true });
			assert.isNull(marked(root));
		}
	});

	test('a prevented selectstart outside keeps the mark', () => {
		const root = mount_diff({ a: A, b: B, lang: null, split: true });
		const outside = mounted!.container.querySelector('p')!;
		outside.addEventListener('selectstart', (e) => e.preventDefault());
		drag_from(text_in(root, 'a'));
		start_selection(outside);
		assert.strictEqual(marked(root), 'a');
	});

	test('content that stops the press does not keep its side from being marked', () => {
		const root = mount_diff({ a: A, b: B, lang: null, split: true });
		const text = text_in(root, 'b');
		text.addEventListener('pointerdown', (e) => e.stopPropagation());
		drag_from(text_in(root, 'a'));
		drag_from(text);
		assert.strictEqual(marked(root), 'b');
	});

	test('the unified view marks nothing, and leaving the split view unmarks', () => {
		const props = $state({ a: A, b: B, lang: null, split: false });
		const root = mount_diff(props);
		const press_unified = (): void => {
			const line = root.querySelector('.diff_line')!;
			press(line);
			line.dispatchEvent(new PointerEvent('pointerleave', { buttons: 1 }));
		};
		press_unified();
		assert.isNull(marked(root));

		props.split = true;
		flushSync();
		drag_from(text_in(root, 'b'));
		assert.strictEqual(marked(root), 'b');

		props.split = false;
		flushSync();
		assert.isNull(marked(root));
		press_unified();
		assert.isNull(marked(root));
	});

	test('rows from a children snippet and from pre-rendered HTML mark too', () => {
		const children = createRawSnippet((markup: () => string) => ({
			render: () => `<section>${markup()}</section>`
		}));
		const html = render_diff_split_html(A, B, { lang: null });
		for (const props of [{ a: A, b: B, children }, { dangerous_raw_html: html }]) {
			const root = mount_diff({ ...props, lang: null, split: true });
			drag_from(text_in(root, 'b'));
			assert.strictEqual(marked(root), 'b');
			unmount_diff();
		}
	});

	test('unmounting removes every listener', () => {
		const root = mount_diff({ a: A, b: B, lang: null, split: true });
		const cell = text_in(root, 'a').closest('.diff_cell')!;
		press(cell);
		unmount_diff();
		// the rows are gone from the root, so the cell goes back in to send its events there
		root.append(cell);
		document.body.append(root);
		leave(cell);
		assert.isNull(marked(root));
		drag_from(cell);
		assert.isNull(marked(root));
		root.setAttribute('data-select-side', 'a');
		start_selection(document.body);
		assert.strictEqual(marked(root), 'a');
		root.remove();
	});
});
