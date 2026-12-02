import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Schema } from 'prosemirror-model';
import { EditorState, Plugin, PluginKey } from 'prosemirror-state';
import { Decoration, DecorationSet, EditorView } from 'prosemirror-view';

const schema = new Schema({
	nodes: {
		doc: { content: 'block+' },
		paragraph: { group: 'block', content: 'text*', toDOM: () => ['p', 0], parseDOM: [{ tag: 'p' }] },
		codeBlock: {
			group: 'block',
			content: 'text*',
			code: true,
			attrs: { language: { default: null } },
			toDOM: (node) => ['pre', ['code', { 'data-language': node.attrs.language ?? '' }, 0]],
			parseDOM: [{ tag: 'pre', preserveWhitespace: 'full' }],
		},
		text: { group: 'inline' },
	},
});

const TWO_DIAGRAMS_PLUS_OTHER_CODE = [
	['codeBlock', { language: 'mermaid' }, 'flowchart LR\n  A --> B'],
	['paragraph', null, 'between'],
	['codeBlock', { language: 'kql' }, 'StormEvents | take 1'],
	['codeBlock', { language: 'Mermaid extra' }, 'sequenceDiagram\n  A->>B: hi'],
] as const;

let render: ReturnType<typeof vi.fn>;
let initialize: ReturnType<typeof vi.fn>;
let views: EditorView[];

function buildDoc(blocks: ReadonlyArray<readonly [string, Record<string, unknown> | null, string]>) {
	return schema.node('doc', null, blocks.map(([type, attrs, text]) =>
		schema.node(type, attrs, text ? [schema.text(text)] : [])));
}

async function loadPlugin(options: { onDiagramRendered?: () => void } = {}) {
	vi.resetModules();
	const { createMermaidWysiwygPlugin } = await import('../../src/webview/shared/mermaid-wysiwyg-plugin.js');
	const factory = createMermaidWysiwygPlugin(options)({
		pmState: { Plugin, PluginKey },
		pmView: { Decoration, DecorationSet },
	});
	return factory.wysiwygPlugins[0]({}) as Plugin;
}

function mount(doc: ReturnType<typeof buildDoc>, plugin: Plugin) {
	const host = document.createElement('div');
	document.body.append(host);
	const view = new EditorView(host, { state: EditorState.create({ doc, plugins: [plugin] }) });
	views.push(view);
	return view;
}

function diagramHosts(view: EditorView): HTMLElement[] {
	return Array.from(view.dom.querySelectorAll<HTMLElement>('.kw-mermaid-diagram'));
}

async function settle() {
	await vi.advanceTimersByTimeAsync(400);
}

beforeEach(() => {
	vi.useFakeTimers();
	views = [];
	render = vi.fn().mockResolvedValue({ svg: '<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0"/></svg>' });
	initialize = vi.fn();
	(window as any).__kustoMermaid = { initialize, render };
	(window as any).DOMPurify = { sanitize: vi.fn((svg: string) => svg) };
	(window as any).__kustoQueryEditorConfig = {};
	document.body.innerHTML = '';
});

afterEach(() => {
	for (const view of views) view.destroy();
	vi.useRealTimers();
});

describe('Mermaid WYSIWYG inline plugin', () => {
	it('places a diagram directly under each Mermaid code block and nowhere else', async () => {
		const view = mount(buildDoc(TWO_DIAGRAMS_PLUS_OTHER_CODE), await loadPlugin());
		await settle();

		const children = Array.from(view.dom.children);
		expect(children.map((child) => child.tagName + (child.classList.contains('kw-mermaid-diagram') ? '.diagram' : ''))).toEqual([
			'PRE', 'DIV.diagram', 'P', 'PRE', 'PRE', 'DIV.diagram',
		]);
		expect(diagramHosts(view)).toHaveLength(2);
		for (const host of diagramHosts(view)) {
			expect(host.previousElementSibling?.tagName).toBe('PRE');
			expect(host.getAttribute('contenteditable')).toBe('false');
			expect(host.querySelector('svg')).not.toBeNull();
		}
		expect(diagramHosts(view)[0].previousElementSibling?.querySelector('code')?.getAttribute('data-language')).toBe('mermaid');
		expect(render).toHaveBeenCalledTimes(2);
		expect(render.mock.calls.map((call) => call[1])).toEqual(['flowchart LR\n  A --> B', 'sequenceDiagram\n  A->>B: hi']);
	});

	it('never changes the document, so the authored Markdown fence is untouched', async () => {
		const doc = buildDoc(TWO_DIAGRAMS_PLUS_OTHER_CODE);
		const view = mount(doc, await loadPlugin());
		await settle();

		expect(view.state.doc.eq(doc)).toBe(true);
		expect(view.state.doc.childCount).toBe(4);
		expect(view.state.doc.textContent).not.toContain('<svg');
	});

	it('reuses the same diagram element while the source is edited and re-renders only that diagram', async () => {
		const view = mount(buildDoc(TWO_DIAGRAMS_PLUS_OTHER_CODE), await loadPlugin());
		await settle();
		const [first, second] = diagramHosts(view);
		render.mockClear();

		// Insert text at the end of the first diagram's source.
		view.dispatch(view.state.tr.insertText(' --> C', 1 + 'flowchart LR\n  A --> B'.length));
		await settle();

		const after = diagramHosts(view);
		expect(after[0]).toBe(first);
		expect(after[1]).toBe(second);
		expect(render).toHaveBeenCalledTimes(1);
		expect(render.mock.calls[0][1]).toBe('flowchart LR\n  A --> B --> C');
	});

	it('does not re-render when an unrelated paragraph is edited', async () => {
		const view = mount(buildDoc(TWO_DIAGRAMS_PLUS_OTHER_CODE), await loadPlugin());
		await settle();
		render.mockClear();

		const paragraphStart = view.state.doc.child(0).nodeSize + 1;
		view.dispatch(view.state.tr.insertText('!', paragraphStart));
		await settle();

		expect(render).not.toHaveBeenCalled();
		expect(diagramHosts(view)).toHaveLength(2);
	});

	it('coalesces rapid edits into one render of the final source', async () => {
		const view = mount(buildDoc([TWO_DIAGRAMS_PLUS_OTHER_CODE[0]]), await loadPlugin());
		await settle();
		render.mockClear();

		const end = 1 + 'flowchart LR\n  A --> B'.length;
		view.dispatch(view.state.tr.insertText('1', end));
		await vi.advanceTimersByTimeAsync(100);
		view.dispatch(view.state.tr.insertText('2', end + 1));
		await vi.advanceTimersByTimeAsync(100);
		view.dispatch(view.state.tr.insertText('3', end + 2));
		await settle();

		expect(render).toHaveBeenCalledTimes(1);
		expect(render.mock.calls[0][1]).toBe('flowchart LR\n  A --> B123');
	});

	it('removes the diagram when its code block is deleted', async () => {
		const view = mount(buildDoc(TWO_DIAGRAMS_PLUS_OTHER_CODE), await loadPlugin());
		await settle();

		view.dispatch(view.state.tr.delete(0, view.state.doc.child(0).nodeSize));
		await settle();

		expect(diagramHosts(view)).toHaveLength(1);
		expect(view.dom.firstElementChild?.tagName).toBe('P');
	});

	it('shows an error under blocks the renderer refuses, without calling Mermaid', async () => {
		const view = mount(buildDoc([['codeBlock', { language: 'mermaid' }, 'click A "https://example.test"']]), await loadPlugin());
		await settle();

		const [host] = diagramHosts(view);
		expect(host.classList.contains('is-error')).toBe(true);
		expect(host.textContent).toContain('click');
		expect(render).not.toHaveBeenCalled();
	});

	it('shows the Mermaid error text when rendering fails', async () => {
		render.mockRejectedValue(new Error('Parse error on line 1'));
		const view = mount(buildDoc([['codeBlock', { language: 'mermaid' }, 'not a diagram']]), await loadPlugin());
		await settle();

		const [host] = diagramHosts(view);
		expect(host.classList.contains('is-error')).toBe(true);
		expect(host.textContent).toContain('Parse error on line 1');
	});

	it('renders at most 20 diagrams and adds one notice for the rest', async () => {
		const blocks = Array.from({ length: 22 }, (_, i) => ['codeBlock', { language: 'mermaid' }, `flowchart LR\n  A${i} --> B`] as const);
		const view = mount(buildDoc(blocks), await loadPlugin());
		await settle();

		expect(diagramHosts(view)).toHaveLength(20);
		expect(view.dom.querySelectorAll('.kw-mermaid-warning')).toHaveLength(1);
		expect(render).toHaveBeenCalledTimes(20);
	});

	it('notifies the section after a diagram has rendered so it can re-measure its height', async () => {
		const onDiagramRendered = vi.fn();
		mount(buildDoc([TWO_DIAGRAMS_PLUS_OTHER_CODE[0]]), await loadPlugin({ onDiagramRendered }));
		expect(onDiagramRendered).not.toHaveBeenCalled();
		await settle();

		expect(onDiagramRendered).toHaveBeenCalledTimes(1);
	});

	it('cancels pending renders when the editor is destroyed', async () => {
		const onDiagramRendered = vi.fn();
		const view = mount(buildDoc(TWO_DIAGRAMS_PLUS_OTHER_CODE), await loadPlugin({ onDiagramRendered }));

		view.destroy();
		await settle();

		expect(render).not.toHaveBeenCalled();
		expect(onDiagramRendered).not.toHaveBeenCalled();
	});

	it('keeps each editor instance independent', async () => {
		const first = mount(buildDoc([TWO_DIAGRAMS_PLUS_OTHER_CODE[0]]), await loadPlugin());
		const second = mount(buildDoc([TWO_DIAGRAMS_PLUS_OTHER_CODE[3]]), await loadPlugin());
		await settle();

		expect(diagramHosts(first)).toHaveLength(1);
		expect(diagramHosts(second)).toHaveLength(1);
		expect(diagramHosts(first)[0]).not.toBe(diagramHosts(second)[0]);
	});
});
