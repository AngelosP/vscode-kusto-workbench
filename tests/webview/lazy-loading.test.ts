import { beforeEach, describe, expect, it, vi } from 'vitest';

async function importLazyVendor() {
	return import('../../src/webview/shared/lazy-vendor.js');
}

let appendedNodes: Element[] = [];

describe('lazy vendor loading', () => {
	beforeEach(() => {
		vi.resetModules();
		vi.restoreAllMocks();
		document.head.innerHTML = '';
		appendedNodes = [];
		vi.spyOn(document.head, 'appendChild').mockImplementation((node: Node) => {
			appendedNodes.push(node as Element);
			return node;
		});

		delete (window as any).echarts;
		delete (window as any).toastui;
		delete (window as any).marked;
		delete (window as any).DOMPurify;
		delete (window as any).__kustoMermaid;
		delete (window as any).define;
		delete (window as any).module;
		delete (window as any).exports;
		(window as any).__kustoQueryEditorConfig = {
			echartsUrl: 'https://example.test/echarts.webview.js',
			mermaidUrl: 'https://example.test/mermaid.webview.js',
			scriptNonce: 'trusted-tutorial-nonce',
			markedUrl: 'https://example.test/marked.min.js',
			purifyUrl: 'https://example.test/purify.min.js',
			toastUiEditorUrl: 'https://example.test/toastui.webview.js',
			toastUiCssUrls: [
				'https://example.test/toastui-a.css',
				'https://example.test/toastui-b.css',
			],
		};
	});

	it('ensureMermaidLoaded disables AMD during evaluation and restores globals', async () => {
		const amd = { enabled: true };
		const savedDefine = { amd };
		const savedModule = { name: 'module' };
		const savedExports = { name: 'exports' };
		(window as any).define = savedDefine;
		(window as any).module = savedModule;
		(window as any).exports = savedExports;
		const { ensureMermaidLoaded } = await importLazyVendor();
		const loading = ensureMermaidLoaded();
		let script: HTMLScriptElement | undefined;
		await vi.waitFor(() => {
			script = appendedNodes.find((node) => node.tagName === 'SCRIPT') as HTMLScriptElement | undefined;
			expect(script).toBeDefined();
		});
		expect(script!.src).toContain('mermaid.webview.js');
		expect(script!.nonce).toBe('trusted-tutorial-nonce');
		expect(savedDefine.amd).toBeUndefined();
		expect((window as any).module).toBeUndefined();
		expect((window as any).exports).toBeUndefined();
		(window as any).__kustoMermaid = { render: vi.fn() };
		script!.onload?.(new Event('load'));
		await expect(loading).resolves.toBeUndefined();
		expect(savedDefine.amd).toBe(amd);
		expect((window as any).module).toBe(savedModule);
		expect((window as any).exports).toBe(savedExports);
	});

	it('ensureMermaidLoaded reports missing local configuration', async () => {
		(window as any).__kustoQueryEditorConfig.mermaidUrl = '';
		const { ensureMermaidLoaded } = await importLazyVendor();
		await expect(ensureMermaidLoaded()).rejects.toThrow('no local Mermaid asset is configured');
		expect(appendedNodes.filter((node) => node.tagName === 'SCRIPT')).toHaveLength(0);
	});

	it('ensureMarkdownPreviewLibsLoaded is idempotent and injects marked and DOMPurify scripts', async () => {
		const { ensureMarkdownPreviewLibsLoaded } = await importLazyVendor();

		const p1 = ensureMarkdownPreviewLibsLoaded();
		const p2 = ensureMarkdownPreviewLibsLoaded();
		expect(p1).not.toBe(p2);

		let scripts: HTMLScriptElement[] = [];
		await vi.waitFor(() => {
			scripts = appendedNodes.filter((n) => n.tagName === 'SCRIPT') as HTMLScriptElement[];
			expect(scripts).toHaveLength(1);
		});
		expect(scripts[0].src).toContain('marked.min.js');

		(window as any).marked = { parse: () => '' };
		scripts[0].onload?.(new Event('load'));
		await vi.waitFor(() => {
			scripts = appendedNodes.filter((n) => n.tagName === 'SCRIPT') as HTMLScriptElement[];
			expect(scripts).toHaveLength(2);
		});
		expect(scripts[1].src).toContain('purify.min.js');
		(window as any).DOMPurify = { sanitize: () => '' };
		scripts[1].onload?.(new Event('load'));
		await expect(p1).resolves.toBeUndefined();
		await expect(p2).resolves.toBeUndefined();

		await expect(ensureMarkdownPreviewLibsLoaded()).resolves.toBeUndefined();
		expect(appendedNodes.filter((n) => n.tagName === 'SCRIPT')).toHaveLength(2);
	});

	it('serializes TOAST UI and Markdown scripts through one AMD suppression gate', async () => {
		const savedDefine = { amd: { enabled: true } };
		(window as any).define = savedDefine;
		const { ensureMarkdownPreviewLibsLoaded, ensureToastUiLoaded } = await importLazyVendor();

		const toastLoading = ensureToastUiLoaded();
		const markdownLoading = ensureMarkdownPreviewLibsLoaded();
		let scripts: HTMLScriptElement[] = [];
		await vi.waitFor(() => {
			scripts = appendedNodes.filter((n) => n.tagName === 'SCRIPT') as HTMLScriptElement[];
			expect(scripts).toHaveLength(1);
		});
		expect(scripts[0].src).toContain('toastui.webview.js');

		(window as any).toastui = { Editor: function Editor() {} };
		scripts[0].onload?.(new Event('load'));
		await toastLoading;
		await vi.waitFor(() => {
			scripts = appendedNodes.filter((n) => n.tagName === 'SCRIPT') as HTMLScriptElement[];
			expect(scripts).toHaveLength(2);
		});
		expect(scripts[1].src).toContain('marked.min.js');
		(window as any).marked = { parse: () => '' };
		scripts[1].onload?.(new Event('load'));
		await vi.waitFor(() => {
			scripts = appendedNodes.filter((n) => n.tagName === 'SCRIPT') as HTMLScriptElement[];
			expect(scripts).toHaveLength(3);
		});
		expect(scripts[2].src).toContain('purify.min.js');
		(window as any).DOMPurify = { sanitize: () => '' };
		scripts[2].onload?.(new Event('load'));

		await markdownLoading;
		expect((window as any).define.amd).toBe(savedDefine.amd);
	});

	it('ensureEchartsLoaded is idempotent and injects one script', async () => {
		const { ensureEchartsLoaded } = await importLazyVendor();

		const p1 = ensureEchartsLoaded();
		const p2 = ensureEchartsLoaded();
		expect(p1).toBe(p2);

		let scripts: HTMLScriptElement[] = [];
		await vi.waitFor(() => {
			scripts = appendedNodes.filter((n) => n.tagName === 'SCRIPT') as HTMLScriptElement[];
			expect(scripts).toHaveLength(1);
		});
		expect(scripts[0].src).toContain('echarts.webview.js');

		(window as any).echarts = { init: vi.fn() };
		scripts[0].onload?.(new Event('load'));
		await expect(p1).resolves.toBeUndefined();

		await expect(ensureEchartsLoaded()).resolves.toBeUndefined();
		expect(appendedNodes.filter((n) => n.tagName === 'SCRIPT')).toHaveLength(1);
	});

	it('ensureEchartsLoaded resets promise on load error and allows retry', async () => {
		const { ensureEchartsLoaded } = await importLazyVendor();

		const p1 = ensureEchartsLoaded();
		let first: HTMLScriptElement | undefined;
		await vi.waitFor(() => {
			first = appendedNodes.find((n) => n.tagName === 'SCRIPT') as HTMLScriptElement | undefined;
			expect(first).toBeDefined();
		});
		first!.onerror?.(new Event('error'));
		await expect(p1).rejects.toThrow('Failed to load ECharts');

		const p2 = ensureEchartsLoaded();
		let scripts: HTMLScriptElement[] = [];
		await vi.waitFor(() => {
			scripts = appendedNodes.filter((n) => n.tagName === 'SCRIPT') as HTMLScriptElement[];
			expect(scripts).toHaveLength(2);
		});

		(window as any).echarts = { init: vi.fn() };
		scripts[1].onload?.(new Event('load'));
		await expect(p2).resolves.toBeUndefined();
	});

	it('ensureToastUiLoaded is idempotent, injects css/script, and restores globals', async () => {
		const savedDefine = { amd: { enabled: true } };
		(window as any).define = savedDefine;
		(window as any).module = { x: 1 };
		(window as any).exports = { y: 2 };

		const { ensureToastUiLoaded } = await importLazyVendor();
		const p1 = ensureToastUiLoaded();
		const p2 = ensureToastUiLoaded();
		expect(p1).toBe(p2);

		const links = appendedNodes.filter((n) => n.tagName === 'LINK') as HTMLLinkElement[];
		expect(links).toHaveLength(2);
		expect(links[0].href).toContain('toastui-a.css');
		expect(links[1].href).toContain('toastui-b.css');

		let scripts: HTMLScriptElement[] = [];
		await vi.waitFor(() => {
			scripts = appendedNodes.filter((n) => n.tagName === 'SCRIPT') as HTMLScriptElement[];
			expect(scripts).toHaveLength(1);
		});
		expect(scripts[0].src).toContain('toastui.webview.js');

		(window as any).toastui = { Editor: function Editor() {} };
		scripts[0].onload?.(new Event('load'));
		await expect(p1).resolves.toBeUndefined();

		expect((window as any).define.amd).toBe(savedDefine.amd);
		expect((window as any).module).toEqual({ x: 1 });
		expect((window as any).exports).toEqual({ y: 2 });
	});

	it('ensureToastUiLoaded restores globals on error and allows retry', async () => {
		const savedDefine = { amd: { enabled: true } };
		(window as any).define = savedDefine;
		(window as any).module = { m: 1 };
		(window as any).exports = { e: 1 };

		const { ensureToastUiLoaded } = await importLazyVendor();
		const p1 = ensureToastUiLoaded();

		let first: HTMLScriptElement | undefined;
		await vi.waitFor(() => {
			first = appendedNodes.find((n) => n.tagName === 'SCRIPT') as HTMLScriptElement | undefined;
			expect(first).toBeDefined();
		});
		first!.onerror?.(new Event('error'));
		await expect(p1).rejects.toThrow('Failed to load TOAST UI Editor');

		expect((window as any).define.amd).toBe(savedDefine.amd);
		expect((window as any).module).toEqual({ m: 1 });
		expect((window as any).exports).toEqual({ e: 1 });

		const p2 = ensureToastUiLoaded();
		let scripts: HTMLScriptElement[] = [];
		await vi.waitFor(() => {
			scripts = appendedNodes.filter((n) => n.tagName === 'SCRIPT') as HTMLScriptElement[];
			expect(scripts).toHaveLength(2);
		});

		(window as any).toastui = { Editor: function Editor() {} };
		scripts[1].onload?.(new Event('load'));
		await expect(p2).resolves.toBeUndefined();
	});
});
