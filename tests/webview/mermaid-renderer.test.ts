import { beforeEach, describe, expect, it, vi } from 'vitest';
import createDOMPurify from 'dompurify';

async function importRenderer() {
	vi.resetModules();
	return import('../../src/webview/shared/mermaid-renderer.js');
}

let render: ReturnType<typeof vi.fn>;
let initialize: ReturnType<typeof vi.fn>;

beforeEach(() => {
	render = vi.fn().mockResolvedValue({ svg: '<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0"/></svg>' });
	initialize = vi.fn();
	(window as any).__kustoMermaid = { initialize, render };
	(window as any).DOMPurify = { sanitize: vi.fn((svg: string) => svg) };
	(window as any).__kustoQueryEditorConfig = {};
	document.body.innerHTML = '';
});

describe('Mermaid Markdown rendering', () => {
	it('extracts Mermaid fences without treating other fenced code as diagrams', async () => {
		const { extractMermaidCodeBlocks } = await importRenderer();
		expect(extractMermaidCodeBlocks([
			'```kql',
			'StormEvents | take 1',
			'```',
			'~~~Mermaid',
			'flowchart LR',
			'  A --> B',
			'~~~',
		].join('\n')).sources).toEqual(['flowchart LR\n  A --> B']);
	});

	it('renders beside but never replaces the authored Markdown code block', async () => {
		const { renderMermaidBlocks } = await importRenderer();
		const root = document.createElement('article');
		root.innerHTML = '<pre><code class="language-mermaid">flowchart LR\n  A --&gt; B</code></pre>';
		document.body.append(root);
		const code = root.querySelector('code')!;
		const originalSource = code.textContent;

		await renderMermaidBlocks(root);

		expect(root.querySelector('pre')?.nextElementSibling?.classList.contains('kw-mermaid-diagram')).toBe(true);
		expect(root.querySelector('.kw-mermaid-diagram svg')).not.toBeNull();
		expect(code.textContent).toBe(originalSource);
		expect(initialize).toHaveBeenCalledWith(expect.objectContaining({
			startOnLoad: false,
			securityLevel: 'strict',
			htmlLabels: false,
			maxTextSize: 30_000,
		}));
		expect((window as any).DOMPurify.sanitize).toHaveBeenCalledWith(
			expect.stringContaining('<svg'),
			expect.objectContaining({ USE_PROFILES: { svg: true, svgFilters: true } }),
		);
	});

	it('recognizes TOAST UI viewer language metadata', async () => {
		const { renderMermaidBlocks } = await importRenderer();
		const root = document.createElement('article');
		root.innerHTML = '<pre class="lang-mermaid"><code data-language="mermaid">flowchart LR\\n  A --&gt; B</code></pre>';
		document.body.append(root);

		await renderMermaidBlocks(root);

		expect(root.querySelector('.kw-mermaid-diagram svg')).not.toBeNull();
		expect(root.querySelector('pre code')?.textContent).toContain('flowchart LR');
	});

	it('blocks generated SVG containing links or external resources', async () => {
		render.mockResolvedValue({ svg: '<svg><a href="https://example.test"><text>open</text></a></svg>' });
		const { renderMermaidBlocks } = await importRenderer();
		const root = document.createElement('article');
		root.innerHTML = '<pre><code class="language-mermaid">flowchart LR\n  A --> B</code></pre>';
		document.body.append(root);

		await renderMermaidBlocks(root);

		expect(root.querySelector('.kw-mermaid-diagram')?.textContent).toContain('blocked link or external resource');
		expect(root.querySelector('.kw-mermaid-diagram svg')).toBeNull();
		expect((window as any).DOMPurify.sanitize).not.toHaveBeenCalled();
	});

	it('preserves SVG geometry and safe internal marker references', async () => {
		render.mockResolvedValue({
			svg: '<svg xmlns="http://www.w3.org/2000/svg" width="100%" viewBox="0 0 10 10"><path d="M0 0L10 10" marker-end="url(#arrow)"/></svg>',
		});
		const { renderMermaidBlocks } = await importRenderer();
		const root = document.createElement('article');
		root.innerHTML = '<pre><code class="language-mermaid">flowchart LR\n  A --> B</code></pre>';
		document.body.append(root);

		await renderMermaidBlocks(root);

		const svg = root.querySelector('.kw-mermaid-diagram svg');
		expect(svg?.getAttribute('viewBox')).toBe('0 0 10 10');
		expect(svg?.querySelector('path')?.getAttribute('d')).toBe('M0 0L10 10');
		expect(svg?.querySelector('path')?.getAttribute('marker-end')).toBe('url(#arrow)');
		const sanitize = (window as any).DOMPurify.sanitize;
		expect(sanitize).toHaveBeenCalledWith(expect.stringContaining('<svg'), expect.any(Object));
		expect(sanitize.mock.calls[0][1]).not.toHaveProperty('ALLOWED_URI_REGEXP');
	});

	it('uses the real DOMPurify sanitizer to remove unsafe SVG event attributes', async () => {
		render.mockResolvedValue({
			svg: '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><path d="M0 0L1 1"/></svg>',
		});
		(window as any).DOMPurify = createDOMPurify(window);
		const { renderMermaidBlocks } = await importRenderer();
		const root = document.createElement('article');
		root.innerHTML = '<pre><code class="language-mermaid">flowchart LR\n  A --> B</code></pre>';
		document.body.append(root);

		await renderMermaidBlocks(root);

		const svg = root.querySelector('.kw-mermaid-diagram svg');
		expect(svg).not.toBeNull();
		expect(svg?.hasAttribute('onload')).toBe(false);
		expect(svg?.querySelector('path')?.getAttribute('d')).toBe('M0 0L1 1');
	});

	it('rejects Mermaid configuration directives and interactive click commands before invoking Mermaid', async () => {
		const { renderMermaidSources } = await importRenderer();
		const mount = document.createElement('div');
		document.body.append(mount);

		await renderMermaidSources(mount, ['%%{init: {"securityLevel":"loose"}}%%', 'flowchart LR\n  click A "https://example.test"']);

		expect(render).not.toHaveBeenCalled();
		expect(mount.textContent).toContain('configuration directives are disabled');
		expect(mount.textContent).toContain('click actions are disabled');
	});

	it('keeps an oversized source readable and reports that it was not rendered', async () => {
		const { renderMermaidSources } = await importRenderer();
		const mount = document.createElement('div');
		document.body.append(mount);

		await renderMermaidSources(mount, ['x'.repeat(30_001)]);

		expect(mount.textContent).toContain('exceeds 30,000 characters');
		expect(render).not.toHaveBeenCalled();
	});

	it('does not publish a stale render after a newer document revision', async () => {
		let finishOldRender: ((value: { svg: string }) => void) | undefined;
		render.mockImplementationOnce(() => new Promise((resolve) => { finishOldRender = resolve; }));
		const { renderMermaidSources } = await importRenderer();
		const mount = document.createElement('div');
		document.body.append(mount);
		const first = renderMermaidSources(mount, ['flowchart LR\n  A --> B']);
		await vi.waitFor(() => expect(finishOldRender).toBeDefined());
		await renderMermaidSources(mount, ['flowchart TD\n  C --> D']);
		finishOldRender!({ svg: '<svg><text>stale</text></svg>' });
		await first;

		expect(mount.textContent).not.toContain('stale');
		expect(mount.querySelectorAll('.kw-mermaid-diagram svg')).toHaveLength(1);
	});
});

describe('single-diagram rendering', () => {
	const svgFor = (text: string) => ({ svg: `<svg xmlns="http://www.w3.org/2000/svg"><text>${text}</text></svg>` });

	it('publishes the SVG into the given host and labels it', async () => {
		const { createMermaidDiagramContainer, renderMermaidDiagram } = await importRenderer();
		const host = createMermaidDiagramContainer(1);
		document.body.append(host);

		await renderMermaidDiagram(host, 'flowchart LR\n  A --> B', 1);

		expect(host.querySelector('svg')).not.toBeNull();
		expect(host.classList.contains('is-error')).toBe(false);
		expect(host.getAttribute('role')).toBe('img');
		expect(host.getAttribute('aria-label')).toBe('Mermaid diagram 2');
	});

	it('reports disallowed sources without calling Mermaid', async () => {
		const { createMermaidDiagramContainer, renderMermaidDiagram } = await importRenderer();
		const host = createMermaidDiagramContainer(0);
		document.body.append(host);

		await renderMermaidDiagram(host, '%%{init: {"securityLevel":"loose"}}%%\nflowchart LR\n  A --> B');
		expect(host.classList.contains('is-error')).toBe(true);
		expect(host.textContent).toContain('configuration directives are disabled');

		await renderMermaidDiagram(host, 'flowchart LR\n  click A "https://example.test"');
		expect(host.textContent).toContain('click actions are disabled');
		expect(render).not.toHaveBeenCalled();
	});

	it('shows a render failure and recovers cleanly when the source is fixed', async () => {
		render.mockRejectedValueOnce(new Error('Parse error on line 2'));
		const { createMermaidDiagramContainer, renderMermaidDiagram } = await importRenderer();
		const host = createMermaidDiagramContainer(0);
		document.body.append(host);

		await renderMermaidDiagram(host, 'flowchart LR\n  A -->');
		expect(host.classList.contains('is-error')).toBe(true);
		expect(host.textContent).toContain('Parse error on line 2');
		expect(host.querySelector('svg')).toBeNull();

		await renderMermaidDiagram(host, 'flowchart LR\n  A --> B');
		expect(host.classList.contains('is-error')).toBe(false);
		expect(host.style.color).toBe('');
		expect(host.getAttribute('role')).toBe('img');
		expect(host.querySelector('svg')).not.toBeNull();
		expect(host.textContent).not.toContain('Parse error');
	});

	it('lets a newer render of the same host win over an older one that finishes later', async () => {
		let finishOld: ((value: { svg: string }) => void) | undefined;
		render.mockImplementationOnce(() => new Promise((resolve) => { finishOld = resolve; }));
		const { createMermaidDiagramContainer, renderMermaidDiagram } = await importRenderer();
		const host = createMermaidDiagramContainer(0);
		document.body.append(host);

		const older = renderMermaidDiagram(host, 'flowchart LR\n  A --> B');
		await vi.waitFor(() => expect(finishOld).toBeDefined());
		render.mockResolvedValueOnce(svgFor('newer'));
		await renderMermaidDiagram(host, 'flowchart LR\n  C --> D');
		finishOld!(svgFor('older'));
		await older;

		expect(host.textContent).toBe('newer');
	});

	it('does not publish into a host that was removed while rendering', async () => {
		let finish: ((value: { svg: string }) => void) | undefined;
		render.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
		const { createMermaidDiagramContainer, renderMermaidDiagram } = await importRenderer();
		const host = createMermaidDiagramContainer(0);
		document.body.append(host);

		const pending = renderMermaidDiagram(host, 'flowchart LR\n  A --> B');
		await vi.waitFor(() => expect(finish).toBeDefined());
		host.remove();
		finish!(svgFor('orphan'));
		await pending;

		expect(host.textContent).toBe('');
	});
});

describe('Mermaid follows the VS Code theme', () => {
	const themeOf = (call: unknown[]) => (call[0] as { theme: string }).theme;
	const svgFor = () => ({
		svg: `<svg xmlns="http://www.w3.org/2000/svg"><text>${themeOf(initialize.mock.lastCall!)}</text></svg>`,
	});

	beforeEach(() => {
		document.body.className = '';
		render.mockImplementation(async () => svgFor());
	});

	it.each([
		['vscode-dark', 'dark'],
		['vscode-high-contrast', 'dark'],
		['vscode-light', 'default'],
		['vscode-high-contrast vscode-high-contrast-light', 'default'],
	])('uses the %s palette with Mermaid theme %s', async (bodyClass, expected) => {
		document.body.className = bodyClass;
		const { createMermaidDiagramContainer, renderMermaidDiagram } = await importRenderer();
		const host = createMermaidDiagramContainer(0);
		document.body.append(host);

		await renderMermaidDiagram(host, 'flowchart LR\n  A --> B');

		expect(initialize).toHaveBeenCalledTimes(1);
		expect(themeOf(initialize.mock.calls[0])).toBe(expected);
		expect(initialize).toHaveBeenCalledWith(expect.objectContaining({
			securityLevel: 'strict',
			htmlLabels: false,
			maxTextSize: 30_000,
		}));
		expect(host.textContent).toBe(expected);
	});

	it('initializes Mermaid once while the theme stays the same', async () => {
		document.body.className = 'vscode-dark';
		const { createMermaidDiagramContainer, renderMermaidDiagram } = await importRenderer();
		for (let i = 0; i < 3; i++) {
			const host = createMermaidDiagramContainer(i);
			document.body.append(host);
			await renderMermaidDiagram(host, 'flowchart LR\n  A --> B', i);
		}

		expect(initialize).toHaveBeenCalledTimes(1);
	});

	it('re-renders connected diagrams with the new palette when the theme is switched', async () => {
		document.body.className = 'vscode-dark';
		const { createMermaidDiagramContainer, renderMermaidDiagram, renderMermaidBlocks } = await importRenderer();
		const single = createMermaidDiagramContainer(0);
		document.body.append(single);
		await renderMermaidDiagram(single, 'flowchart LR\n  A --> B');
		const article = document.createElement('article');
		article.innerHTML = '<pre><code class="language-mermaid">flowchart LR\n  C --&gt; D</code></pre>';
		document.body.append(article);
		await renderMermaidBlocks(article);
		const fromBlock = article.querySelector('.kw-mermaid-diagram')!;
		expect(single.textContent).toBe('dark');
		expect(fromBlock.textContent).toBe('dark');
		const rendersBeforeSwitch = render.mock.calls.length;

		document.body.className = 'vscode-light';

		await vi.waitFor(() => {
			expect(single.textContent).toBe('default');
			expect(fromBlock.textContent).toBe('default');
		});
		expect(initialize).toHaveBeenCalledTimes(2);
		expect(themeOf(initialize.mock.calls[1])).toBe('default');
		// Exactly one re-render per diagram: re-tracking during the pass must not feed back into it.
		await new Promise((resolve) => setTimeout(resolve, 20));
		expect(render.mock.calls.length - rendersBeforeSwitch).toBe(2);
	});

	it('re-renders a host from its latest source after a theme switch', async () => {
		document.body.className = 'vscode-dark';
		const { createMermaidDiagramContainer, renderMermaidDiagram } = await importRenderer();
		const host = createMermaidDiagramContainer(0);
		document.body.append(host);
		await renderMermaidDiagram(host, 'flowchart LR\n  A --> B');
		await renderMermaidDiagram(host, 'flowchart LR\n  A --> B\n  B --> C');
		const rendersBeforeSwitch = render.mock.calls.length;

		document.body.className = 'vscode-light';

		await vi.waitFor(() => expect(host.textContent).toBe('default'));
		expect(render).toHaveBeenLastCalledWith(expect.any(String), 'flowchart LR\n  A --> B\n  B --> C');
		// A host rendered several times is still re-rendered once per switch, and again once on the way back.
		await new Promise((resolve) => setTimeout(resolve, 20));
		expect(render.mock.calls.length - rendersBeforeSwitch).toBe(1);
		document.body.className = 'vscode-dark';
		await vi.waitFor(() => expect(host.textContent).toBe('dark'));
		await new Promise((resolve) => setTimeout(resolve, 20));
		expect(render.mock.calls.length - rendersBeforeSwitch).toBe(2);
	});

	it('does not re-render diagrams that are no longer in the document', async () => {
		document.body.className = 'vscode-dark';
		const { createMermaidDiagramContainer, renderMermaidDiagram } = await importRenderer();
		const kept = createMermaidDiagramContainer(0);
		const removed = createMermaidDiagramContainer(1);
		document.body.append(kept, removed);
		await renderMermaidDiagram(kept, 'flowchart LR\n  A --> B');
		await renderMermaidDiagram(removed, 'flowchart LR\n  C --> D', 1);
		removed.remove();
		const rendersBeforeSwitch = render.mock.calls.length;

		document.body.className = 'vscode-light';

		await vi.waitFor(() => expect(kept.textContent).toBe('default'));
		expect(removed.textContent).toBe('dark');
		expect(render.mock.calls.length - rendersBeforeSwitch).toBe(1);
	});

	it('ignores body class changes that do not change the palette', async () => {
		document.body.className = 'vscode-dark';
		const { createMermaidDiagramContainer, renderMermaidDiagram } = await importRenderer();
		const host = createMermaidDiagramContainer(0);
		document.body.append(host);
		await renderMermaidDiagram(host, 'flowchart LR\n  A --> B');
		const rendersBefore = render.mock.calls.length;

		document.body.className = 'vscode-dark vscode-reduce-motion';
		await new Promise((resolve) => setTimeout(resolve, 20));

		expect(initialize).toHaveBeenCalledTimes(1);
		expect(render.mock.calls.length).toBe(rendersBefore);
	});
});
