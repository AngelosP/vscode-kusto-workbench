import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { html, render, nothing } from 'lit';
vi.mock('../../src/webview/shared/lazy-vendor.js', async (importOriginal) => {
	const actual = await importOriginal<typeof import('../../src/webview/shared/lazy-vendor.js')>();
	return { ...actual, ensureMarkdownPreviewLibsLoaded: vi.fn() };
});
import '../../src/webview/components/kw-copilot-chat.js';
import type { KwCopilotChat, CopilotTool, ChatMessageEntry } from '../../src/webview/components/kw-copilot-chat.js';
import { ensureMarkdownPreviewLibsLoaded } from '../../src/webview/shared/lazy-vendor.js';

// ── Helpers ───────────────────────────────────────────────────────────────────

let container: HTMLDivElement;
let originalMarkdownGlobals: Record<string, unknown>;

const markdownGlobalKeys = ['marked', 'DOMPurify', '__kustoMermaid'] as const;

function createChat(boxId = 'test_box'): KwCopilotChat {
	render(html`<kw-copilot-chat box-id=${boxId}></kw-copilot-chat>`, container);
	return container.querySelector('kw-copilot-chat')!;
}

async function waitUpdate(el: KwCopilotChat): Promise<void> {
	await el.updateComplete;
}

function getMessages(el: KwCopilotChat): readonly ChatMessageEntry[] {
	return el.getMessages();
}

function getShadowEl(el: KwCopilotChat, selector: string): HTMLElement | null {
	return el.shadowRoot?.querySelector(selector) as HTMLElement | null;
}

function getAllShadowEls(el: KwCopilotChat, selector: string): HTMLElement[] {
	return Array.from(el.shadowRoot?.querySelectorAll(selector) ?? []) as HTMLElement[];
}

// ── Setup/teardown ────────────────────────────────────────────────────────────

beforeEach(() => {
	container = document.createElement('div');
	document.body.appendChild(container);
	originalMarkdownGlobals = Object.fromEntries(markdownGlobalKeys.map((key) => [key, (window as any)[key]]));
	vi.mocked(ensureMarkdownPreviewLibsLoaded).mockReset().mockResolvedValue(undefined);
});

afterEach(() => {
	render(nothing, container);
	container.remove();
	for (const key of markdownGlobalKeys) {
		if (originalMarkdownGlobals[key] === undefined) delete (window as any)[key];
		else (window as any)[key] = originalMarkdownGlobals[key];
	}
	vi.restoreAllMocks();
});

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('kw-copilot-chat — initialization', () => {
	it('renders without errors', async () => {
		const el = createChat();
		await waitUpdate(el);
		expect(el.shadowRoot).toBeTruthy();
	});

	it('renders the header with title and buttons', async () => {
		const el = createChat();
		await waitUpdate(el);
		const title = getShadowEl(el, '.chat-title span');
		expect(title?.textContent).toBe('CHAT');
		expect(getShadowEl(el, '[data-testid="copilot-chat-clear"]')?.getAttribute('aria-label'))
			.toBe('Clear conversation history');
		expect(getShadowEl(el, '.close-btn')).toBeTruthy();
	});

	it('renders the messages container', async () => {
		const el = createChat();
		await waitUpdate(el);
		expect(getShadowEl(el, '.messages')).toBeTruthy();
	});

	it('renders the textarea input', async () => {
		const el = createChat();
		await waitUpdate(el);
		const ta = getShadowEl(el, 'textarea') as HTMLTextAreaElement;
		expect(ta).toBeTruthy();
		expect(ta.placeholder).toBe('Ask Copilot\u2026');
		expect(ta.dataset.testid).toBe('copilot-chat-input');
	});

	it('renders the send button', async () => {
		const el = createChat();
		await waitUpdate(el);
		expect(getShadowEl(el, '.send-btn')).toBeTruthy();
	});

	it('shows the initial tip message on first render', async () => {
		const el = createChat();
		await waitUpdate(el);
		const msgs = getMessages(el);
		expect(msgs.length).toBe(1);
		expect(msgs[0].kind).toBe('notification');
		expect(msgs[0].text).toBe('__TIP__');
		// Verify it renders the tip notification HTML.
		const tipEl = getShadowEl(el, '.msg-notification');
		expect(tipEl).toBeTruthy();
		expect(tipEl!.textContent).toContain('Kusto Workbench custom agent');
	});
});

describe('kw-copilot-chat — Mermaid Markdown', () => {
	it('renders assistant Mermaid fences without replacing their authored code', async () => {
		(window as any).marked = {
			parse: (markdown: string) => markdown.replace(
				/```mermaid\n([\s\S]*?)\n```/g,
				'<pre><code class="language-mermaid">$1</code></pre>',
			),
		};
		(window as any).DOMPurify = { sanitize: (value: string) => value };
		(window as any).__kustoMermaid = {
			initialize: vi.fn(),
			render: vi.fn().mockResolvedValue({ svg: '<svg xmlns="http://www.w3.org/2000/svg"><path/></svg>' }),
		};

		const el = createChat();
		await waitUpdate(el);
		el.appendMessage('assistant', '```mermaid\nflowchart LR\n  A --> B\n```');
		await waitUpdate(el);
		await vi.waitFor(() => expect(getShadowEl(el, '.msg-assistant .kw-mermaid-diagram svg')).toBeTruthy());

		expect(getShadowEl(el, '.msg-assistant pre code')?.textContent).toContain('flowchart LR');
		expect(getShadowEl(el, '.msg-assistant .kw-mermaid-diagram')?.textContent).toBe('');
	});

	it('renders Mermaid in the first assistant message after lazy Markdown libraries load', async () => {
		delete (window as any).marked;
		delete (window as any).DOMPurify;
		delete (window as any).__kustoMermaid;
		let resolveLibraries!: () => void;
		vi.mocked(ensureMarkdownPreviewLibsLoaded).mockReturnValue(new Promise<void>((resolve) => {
			resolveLibraries = resolve;
		}));

		const el = createChat();
		await waitUpdate(el);
		el.appendMessage('assistant', '```mermaid\nflowchart LR\n  A --> B\n```');
		await waitUpdate(el);
		expect(getShadowEl(el, '.msg-assistant .kw-mermaid-diagram')).toBeNull();
		expect(ensureMarkdownPreviewLibsLoaded).toHaveBeenCalledOnce();

		(window as any).marked = {
			parse: () => '<pre><code class="language-mermaid">flowchart LR\n  A --&gt; B</code></pre>',
		};
		(window as any).DOMPurify = { sanitize: (value: string) => value };
		(window as any).__kustoMermaid = {
			initialize: vi.fn(),
			render: vi.fn().mockResolvedValue({ svg: '<svg xmlns="http://www.w3.org/2000/svg"><path/></svg>' }),
		};
		resolveLibraries();

		await vi.waitFor(() => expect(getShadowEl(el, '.msg-assistant .kw-mermaid-diagram svg')).toBeTruthy());
		expect(getShadowEl(el, '.msg-assistant pre code')?.textContent).toContain('flowchart LR');
	});
});

describe('kw-copilot-chat — message appending', () => {
	it('appends a user message', async () => {
		const el = createChat();
		await waitUpdate(el);
		el.appendMessage('user', 'Hello world');
		await waitUpdate(el);
		const userMsgs = getAllShadowEls(el, '.msg-user');
		expect(userMsgs.length).toBe(1);
		expect(userMsgs[0].textContent).toBe('Hello world');
	});

	it('appends an assistant message', async () => {
		const el = createChat();
		await waitUpdate(el);
		el.appendMessage('assistant', 'Here is your query');
		await waitUpdate(el);
		const assistantMsgs = getAllShadowEls(el, '.msg-assistant');
		expect(assistantMsgs.length).toBe(1);
		expect(assistantMsgs[0].textContent).toBe('Here is your query');
	});

	it('appends a notification message', async () => {
		const el = createChat();
		await waitUpdate(el);
		el.appendMessage('notification', 'Select a cluster first.');
		await waitUpdate(el);
		// 2nd notification (1st is the tip).
		const notifs = getAllShadowEls(el, '.msg-notification');
		expect(notifs.length).toBe(2);
		expect(notifs[1].textContent).toBe('Select a cluster first.');
	});

	it('appends a tool response', async () => {
		const el = createChat();
		await waitUpdate(el);
		el.appendToolResponse('get_schema', 'Schema loaded', '{"tables":[]}', 'entry-1');
		await waitUpdate(el);
		const toolMsgs = getAllShadowEls(el, '.msg-tool');
		expect(toolMsgs.length).toBe(1);
		expect(toolMsgs[0].textContent).toContain('get_schema');
		expect(toolMsgs[0].textContent).toContain('Schema loaded');
	});

	it('appends an executed query (success)', async () => {
		const el = createChat();
		await waitUpdate(el);
		el.appendExecutedQuery('StormEvents | take 10', '10 rows', '', 'entry-2', null);
		await waitUpdate(el);
		const toolMsgs = getAllShadowEls(el, '.msg-tool');
		expect(toolMsgs.length).toBe(1);
		expect(toolMsgs[0].textContent).toContain('execute_kusto_query');
		expect(toolMsgs[0].textContent).toContain('10 rows');
		expect(toolMsgs[0].classList.contains('is-error')).toBe(false);
	});

	it('appends an executed query (error)', async () => {
		const el = createChat();
		await waitUpdate(el);
		el.appendExecutedQuery('bad query', 'Error', 'Syntax error', 'entry-3', null);
		await waitUpdate(el);
		const toolMsgs = getAllShadowEls(el, '.msg-tool');
		expect(toolMsgs.length).toBe(1);
		expect(toolMsgs[0].classList.contains('is-error')).toBe(true);
		expect(toolMsgs[0].textContent).toContain('Query failed to execute');
	});

	it('appends general rules link after first user message', async () => {
		const el = createChat();
		await waitUpdate(el);
		el.appendMessage('user', 'Write a query');
		el.appendGeneralRulesLink('/path/to/rules.md', 'Some rules preview', 'entry-4');
		await waitUpdate(el);
		const msgs = getMessages(el);
		// Should be: tip, user, general-rules
		expect(msgs[1].kind).toBe('user');
		expect(msgs[2].kind).toBe('system');
		expect(msgs[2].text).toBe('Loaded query writing guidelines');
	});

	it('appends query snapshot', async () => {
		const el = createChat();
		await waitUpdate(el);
		el.appendQuerySnapshot('StormEvents | take 100', 'entry-5');
		await waitUpdate(el);
		const snapshots = getAllShadowEls(el, '.msg-query-snapshot');
		expect(snapshots.length).toBe(1);
		expect(snapshots[0].textContent).toContain('Existing query');
	});

	it('truncates long query snapshots in preview', async () => {
		const el = createChat();
		await waitUpdate(el);
		const longQuery = 'StormEvents | where StartTime > ago(7d) | project State, EventType, DamageProperty | summarize count() by State | top 10 by count_ desc | render piechart';
		el.appendQuerySnapshot(longQuery, 'entry-6');
		await waitUpdate(el);
		const msgs = getMessages(el);
		const snapshot = msgs[msgs.length - 1];
		expect(snapshot.text.length).toBeLessThanOrEqual(82); // 80 chars + ellipsis
	});

	it('does not append empty query snapshot', async () => {
		const el = createChat();
		await waitUpdate(el);
		const countBefore = getMessages(el).length;
		el.appendQuerySnapshot('', 'entry-7');
		expect(getMessages(el).length).toBe(countBefore);
	});

	it('appends clarifying question', async () => {
		const el = createChat();
		await waitUpdate(el);
		el.appendClarifyingQuestion('Which database do you mean?', 'entry-8');
		await waitUpdate(el);
		const questions = getAllShadowEls(el, '.msg-clarifying-question');
		expect(questions.length).toBe(1);
		expect(questions[0].textContent).toContain('Clarifying question');
		expect(questions[0].textContent).toContain('Which database do you mean?');
	});

	it('appends devnotes context', async () => {
		const el = createChat();
		await waitUpdate(el);
		el.appendDevNotesContext('table has 500k rows', 'entry-9');
		await waitUpdate(el);
		const systemMsgs = getAllShadowEls(el, '.msg-system');
		expect(systemMsgs.length).toBe(1);
		expect(systemMsgs[0].textContent).toContain('Development notes');
	});

	it('appends devnote tool call', async () => {
		const el = createChat();
		await waitUpdate(el);
		el.appendDevNoteToolCall('save', '[perf] This table is huge', 'Saved', 'entry-10');
		await waitUpdate(el);
		const toolMsgs = getAllShadowEls(el, '.msg-tool');
		expect(toolMsgs.length).toBe(1);
		expect(toolMsgs[0].textContent).toContain('update_development_note');
	});
});

describe('kw-copilot-chat — running state', () => {
	it('sets running state while keeping the input focusable and read-only', async () => {
		const el = createChat();
		await waitUpdate(el);
		el.setRunning(true);
		await waitUpdate(el);
		expect(el.isRunning()).toBe(true);
		const ta = getShadowEl(el, 'textarea') as HTMLTextAreaElement;
		expect(ta.disabled).toBe(false);
		expect(ta.readOnly).toBe(true);
		ta.focus();
		expect(el.shadowRoot?.activeElement).toBe(ta);
		const sendBtn = getShadowEl(el, '.send-btn');
		expect(sendBtn!.classList.contains('is-running')).toBe(true);
		expect(sendBtn?.getAttribute('aria-label')).toBe('Stop Copilot request');
	});

	it('clears running state', async () => {
		const el = createChat();
		await waitUpdate(el);
		el.setRunning(true);
		el.setRunning(false);
		await waitUpdate(el);
		expect(el.isRunning()).toBe(false);
		const ta = getShadowEl(el, 'textarea') as HTMLTextAreaElement;
		expect(ta.disabled).toBe(false);
	});

	it('appends status text with notification when setting running', async () => {
		const el = createChat();
		await waitUpdate(el);
		el.setRunning(true, 'Processing...');
		await waitUpdate(el);
		const msgs = getMessages(el);
		const last = msgs[msgs.length - 1];
		expect(last.kind).toBe('notification');
		expect(last.text).toBe('Processing...');
	});

	it('replaces transient progress without appending chat history and clears it on completion', async () => {
		const el = createChat();
		await waitUpdate(el);
		const initialMessages = getMessages(el).length;
		el.setRunning(true);
		el.setProgress('Generating response\u2026');
		el.setProgress('Generating response (2 tool calls)\u2026');
		await waitUpdate(el);

		const progress = getShadowEl(el, '[data-testid="copilot-chat-progress"]');
		expect(progress?.textContent).toBe('Generating response (2 tool calls)\u2026');
		expect(getMessages(el)).toHaveLength(initialMessages);

		el.setRunning(false);
		await waitUpdate(el);
		expect(getShadowEl(el, '[data-testid="copilot-chat-progress"]')).toBeNull();
		el.setProgress('LATE_PROGRESS');
		await waitUpdate(el);
		expect(el.shadowRoot?.textContent).not.toContain('LATE_PROGRESS');
	});
});

describe('kw-copilot-chat — send/cancel', () => {
	it('dispatches copilot-send when user clicks send with text', async () => {
		const el = createChat();
		await waitUpdate(el);
		const ta = getShadowEl(el, 'textarea') as HTMLTextAreaElement;
		ta.value = 'Write a query for me';
		const handler = vi.fn();
		el.addEventListener('copilot-send', handler as any);
		const sendBtn = getShadowEl(el, '.send-btn');
		sendBtn!.click();
		expect(handler).toHaveBeenCalledTimes(1);
		const detail = (handler.mock.calls[0][0] as CustomEvent).detail;
		expect(detail.text).toBe('Write a query for me');
	});

	it('appends notification when sending with empty input', async () => {
		const el = createChat();
		await waitUpdate(el);
		const handler = vi.fn();
		el.addEventListener('copilot-send', handler as any);
		const sendBtn = getShadowEl(el, '.send-btn');
		sendBtn!.click();
		expect(handler).not.toHaveBeenCalled();
		const msgs = getMessages(el);
		const last = msgs[msgs.length - 1];
		expect(last.kind).toBe('notification');
		expect(last.text).toContain('Type what you want');
	});

	it('submits one agent request atomically without changing a manual draft', async () => {
		const el = createChat();
		await waitUpdate(el);
		const ta = getShadowEl(el, 'textarea') as HTMLTextAreaElement;
		ta.value = 'unfinished manual draft';
		const handler = vi.fn();
		el.addEventListener('copilot-send', handler as any);

		expect(el.submitProgrammaticRequest('Agent request', true)).toBe(true);

		expect(ta.value).toBe('unfinished manual draft');
		expect(handler).toHaveBeenCalledOnce();
		expect((handler.mock.calls[0][0] as CustomEvent).detail).toMatchObject({
			text: 'Agent request', requireToolUse: true,
		});
		expect(getMessages(el).at(-1)).toMatchObject({ kind: 'user', text: 'Agent request' });
	});

	it('rejects blank and busy programmatic requests without leaking origin to manual send', async () => {
		const el = createChat();
		await waitUpdate(el);
		const ta = getShadowEl(el, 'textarea') as HTMLTextAreaElement;
		const handler = vi.fn();
		el.addEventListener('copilot-send', handler as any);

		expect(el.submitProgrammaticRequest('  ', true)).toBe(false);
		el.setRunning(true);
		expect(el.submitProgrammaticRequest('Agent request', true)).toBe(false);
		expect(handler).not.toHaveBeenCalled();

		el.setRunning(false);
		ta.value = 'Manual request';
		(getShadowEl(el, '.send-btn') as HTMLButtonElement).click();
		expect(handler).toHaveBeenCalledOnce();
		expect((handler.mock.calls[0][0] as CustomEvent).detail).toMatchObject({
			text: 'Manual request', requireToolUse: false,
		});
	});

	it('dispatches copilot-cancel when running and clicked', async () => {
		const el = createChat();
		await waitUpdate(el);
		el.setRunning(true);
		await waitUpdate(el);
		const handler = vi.fn();
		el.addEventListener('copilot-cancel', handler as any);
		const sendBtn = getShadowEl(el, '.send-btn');
		sendBtn!.click();
		expect(handler).toHaveBeenCalledTimes(1);
	});

	it('clears input after successful send', async () => {
		const el = createChat();
		await waitUpdate(el);
		const ta = getShadowEl(el, 'textarea') as HTMLTextAreaElement;
		ta.value = 'Some request';
		const sendBtn = getShadowEl(el, '.send-btn');
		sendBtn!.click();
		expect(ta.value).toBe('');
	});
});

describe('kw-copilot-chat — clear conversation', () => {
	it('dispatches copilot-clear event', async () => {
		const el = createChat();
		await waitUpdate(el);
		const handler = vi.fn();
		el.addEventListener('copilot-clear', handler as any);
		const clearBtn = getShadowEl(el, '.clear-btn');
		clearBtn!.click();
		expect(handler).toHaveBeenCalledTimes(1);
	});

	it('clearConversation() resets messages to just the tip', async () => {
		const el = createChat();
		await waitUpdate(el);
		el.appendMessage('user', 'Hello');
		el.appendMessage('assistant', 'Hi');
		el.clearConversation();
		await waitUpdate(el);
		const msgs = getMessages(el);
		expect(msgs.length).toBe(1);
		expect(msgs[0].text).toBe('__TIP__');
	});

	it('clearConversation() resets running state', async () => {
		const el = createChat();
		await waitUpdate(el);
		el.setRunning(true);
		el.clearConversation();
		expect(el.isRunning()).toBe(false);
	});
});

describe('kw-copilot-chat — close', () => {
	it('dispatches copilot-close event', async () => {
		const el = createChat();
		await waitUpdate(el);
		const handler = vi.fn();
		el.addEventListener('copilot-close', handler as any);
		const closeBtn = getShadowEl(el, '.close-btn');
		closeBtn!.click();
		expect(handler).toHaveBeenCalledTimes(1);
	});
});

describe('kw-copilot-chat — tools', () => {
	const sampleTools: CopilotTool[] = [
		{ name: 'get_extended_schema', label: 'Get Schema', description: 'Gets schema', enabledByDefault: true },
		{ name: 'execute_kusto_query', label: 'Execute Query', description: 'Runs query', enabledByDefault: true },
		{ name: 'respond_to_all_other_queries', label: 'Respond', description: 'Final answer', enabledByDefault: true },
	];

	it('applyOptions sets tools and enables defaults', async () => {
		const el = createChat();
		await waitUpdate(el);
		el.applyOptions([], '', sampleTools);
		expect(el.getEnabledTools()).toEqual(['get_extended_schema', 'execute_kusto_query', 'respond_to_all_other_queries']);
	});

	it('getEnabledTools filters by known tools', async () => {
		const el = createChat();
		await waitUpdate(el);
		el.applyOptions([], '', sampleTools);
		// Simulate applying a reduced tool set.
		el.applyOptions([], '', [sampleTools[0]]);
		const enabled = el.getEnabledTools();
		expect(enabled).toEqual(['get_extended_schema']);
	});

	it('tools button is disabled when no tools', async () => {
		const el = createChat();
		await waitUpdate(el);
		const toolsBtn = getShadowEl(el, '.tools-btn') as HTMLButtonElement;
		expect(toolsBtn.disabled).toBe(true);
	});

	it('tools button is enabled after applyOptions', async () => {
		const el = createChat();
		await waitUpdate(el);
		el.applyOptions([], '', sampleTools);
		await waitUpdate(el);
		const toolsBtn = getShadowEl(el, '.tools-btn') as HTMLButtonElement;
		expect(toolsBtn.disabled).toBe(false);
	});

	it('toggles tools panel visibility', async () => {
		const el = createChat();
		await waitUpdate(el);
		el.applyOptions([], '', sampleTools);
		await waitUpdate(el);
		const toolsBtn = getShadowEl(el, '.tools-btn')!;
		toolsBtn.click();
		await waitUpdate(el);
		expect(getShadowEl(el, '.tools-panel')).toBeTruthy();
		// Click again to close.
		toolsBtn.click();
		await waitUpdate(el);
		expect(getShadowEl(el, '.tools-panel')).toBeFalsy();
	});

	it('does not install a delayed outside listener after disconnect', async () => {
		vi.useFakeTimers();
		try {
			const el = createChat();
			await waitUpdate(el);
			el.applyOptions([], '', sampleTools);
			await waitUpdate(el);
			const addListener = vi.spyOn(document, 'addEventListener');

			getShadowEl(el, '.tools-btn')!.click();
			await waitUpdate(el);
			el.remove();
			addListener.mockClear();
			vi.runOnlyPendingTimers();

			expect(addListener).not.toHaveBeenCalledWith('mousedown', expect.any(Function), true);
			expect((el as any)._toolsPanelListenerTimer).toBeNull();
		} finally {
			vi.useRealTimers();
		}
	});

	it('returns focus to the Tools trigger when Escape dismisses the panel', async () => {
		const el = createChat();
		await waitUpdate(el);
		el.applyOptions([], '', sampleTools);
		await waitUpdate(el);
		const toolsButton = getShadowEl(el, '.tools-btn') as HTMLButtonElement;
		toolsButton.click();
		await waitUpdate(el);
		(getShadowEl(el, '.tool-checkbox') as HTMLInputElement).focus();

		document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
		await waitUpdate(el);

		expect(getShadowEl(el, '.tools-panel')).toBeNull();
		expect(el.shadowRoot?.activeElement).toBe(toolsButton);
	});

	it('keeps the tools panel open for native mousedown paths inside its shadow tree', async () => {
		const el = createChat();
		await waitUpdate(el);
		el.applyOptions([], '', sampleTools);
		await waitUpdate(el);
		getShadowEl(el, '.tools-btn')!.click();
		await waitUpdate(el);
		await new Promise(resolve => setTimeout(resolve, 0));

		for (const target of [
			getShadowEl(el, '.tool-checkbox'),
			getShadowEl(el, '.tool-item'),
			getShadowEl(el, '.tool-name'),
		]) {
			target!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, composed: true }));
			await waitUpdate(el);
			expect(getShadowEl(el, '.tools-panel')).toBeTruthy();
		}

		document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, composed: true }));
		await waitUpdate(el);
		expect(getShadowEl(el, '.tools-panel')).toBeNull();
	});

	it('uses the composed path when a document capture event is retargeted to the component host', async () => {
		const el = createChat();
		await waitUpdate(el);
		el.applyOptions([], '', sampleTools);
		await waitUpdate(el);
		getShadowEl(el, '.tools-btn')!.click();
		await waitUpdate(el);
		const panel = getShadowEl(el, '.tools-panel')!;
		const checkbox = getShadowEl(el, '.tool-checkbox')!;

		(el as any)._onOutsideClickToolsPanel({
			target: el,
			composedPath: () => [checkbox, panel, el.shadowRoot, el, document.body, document, window],
		});
		await waitUpdate(el);

		expect(getShadowEl(el, '.tools-panel')).toBeTruthy();
	});

	it('dismisses the tools popup before Escape cancels a running request', async () => {
		const el = createChat();
		await waitUpdate(el);
		el.applyOptions([], '', sampleTools);
		el.setRunning(true);
		await waitUpdate(el);
		getShadowEl(el, '.tools-btn')!.click();
		await waitUpdate(el);
		const cancel = vi.fn();
		el.addEventListener('copilot-cancel', cancel as any);

		document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
		await waitUpdate(el);
		expect(getShadowEl(el, '.tools-panel')).toBeNull();
		expect(cancel).not.toHaveBeenCalled();

		const stop = getShadowEl(el, '.send-btn') as HTMLButtonElement;
		stop.focus();
		stop.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, composed: true }));
		expect(cancel).toHaveBeenCalledOnce();
	});

	it('renders tool items with checkboxes in correct groups', async () => {
		const el = createChat();
		await waitUpdate(el);
		el.applyOptions([], '', sampleTools);
		await waitUpdate(el);
		const toolsBtn = getShadowEl(el, '.tools-btn')!;
		toolsBtn.click();
		await waitUpdate(el);
		const groups = getAllShadowEls(el, '.tools-group-title');
		expect(groups.length).toBe(2); // Final step + Optional tools
		expect(groups[0].textContent).toBe('Final step');
		expect(groups[1].textContent).toBe('Optional tools');
	});
});

describe('kw-copilot-chat — remove entry', () => {
	it('marks entry as removed and dispatches event', async () => {
		const el = createChat();
		await waitUpdate(el);
		el.appendToolResponse('get_schema', 'Schema loaded', '{}', 'entry-remove-1');
		await waitUpdate(el);
		const handler = vi.fn();
		el.addEventListener('copilot-remove-entry', handler as any);
		// Click the remove button.
		const removeBtn = getShadowEl(el, '.remove-btn');
		expect(removeBtn).toBeTruthy();
		removeBtn!.click();
		await waitUpdate(el);
		expect(handler).toHaveBeenCalledTimes(1);
		expect((handler.mock.calls[0][0] as CustomEvent).detail.entryId).toBe('entry-remove-1');
		// Message should be marked as removed.
		const msgs = getMessages(el);
		const removed = msgs.find(m => m.entryId === 'entry-remove-1');
		expect(removed?.removed).toBe(true);
	});
});

describe('kw-copilot-chat — view tool', () => {
	it('dispatches copilot-view-tool for tool response', async () => {
		const el = createChat();
		await waitUpdate(el);
		el.appendToolResponse('get_schema', 'Schema loaded', '{"tables":[]}', 'entry-view-1');
		await waitUpdate(el);
		const handler = vi.fn();
		el.addEventListener('copilot-view-tool', handler as any);
		const viewBtn = getShadowEl(el, '.tool-icon-btn');
		viewBtn!.click();
		await waitUpdate(el);
		expect(handler).toHaveBeenCalledTimes(1);
		const detail = (handler.mock.calls[0][0] as CustomEvent).detail;
		expect(detail.tool).toBe('get_schema');
		expect(detail.content).toBe('{"tables":[]}');
	});
});

describe('kw-copilot-chat — insert query', () => {
	it('dispatches copilot-insert-query for executed query', async () => {
		const el = createChat();
		await waitUpdate(el);
		el.appendExecutedQuery('StormEvents | take 5', '5 rows', '', 'entry-insert-1', { columns: [], rows: [] });
		await waitUpdate(el);
		const handler = vi.fn();
		el.addEventListener('copilot-insert-query', handler as any);
		// The insert button (codicon-insert) should be first icon button.
		const insertBtns = getAllShadowEls(el, '.tool-icon-btn');
		const insertBtn = insertBtns.find(b => b.title?.includes('Insert'));
		expect(insertBtn).toBeTruthy();
		insertBtn!.click();
		await waitUpdate(el);
		expect(handler).toHaveBeenCalledTimes(1);
		const detail = (handler.mock.calls[0][0] as CustomEvent).detail;
		expect(detail.query).toBe('StormEvents | take 5');
		expect(detail.result).toEqual({ columns: [], rows: [] });
	});
});

describe('kw-copilot-chat — open preview', () => {
	it('dispatches copilot-open-preview for general rules', async () => {
		const el = createChat();
		await waitUpdate(el);
		el.appendMessage('user', 'Write a query');
		el.appendGeneralRulesLink('/rules.md', 'Preview text', 'entry-preview-1');
		await waitUpdate(el);
		const handler = vi.fn();
		el.addEventListener('copilot-open-preview', handler as any);
		// Find the eye button in the system message.
		const systemMsg = getShadowEl(el, '.msg-system')!;
		const eyeBtn = systemMsg.querySelector('.tool-icon-btn') as HTMLElement;
		expect(eyeBtn).toBeTruthy();
		eyeBtn.click();
		await waitUpdate(el);
		expect(handler).toHaveBeenCalledTimes(1);
		expect((handler.mock.calls[0][0] as CustomEvent).detail.filePath).toBe('/rules.md');
	});
});

describe('kw-copilot-chat — open agent link', () => {
	it('dispatches copilot-open-agent when tip link is clicked', async () => {
		const el = createChat();
		await waitUpdate(el);
		const handler = vi.fn();
		el.addEventListener('copilot-open-agent', handler as any);
		const link = getShadowEl(el, '.msg-notification a') as HTMLAnchorElement;
		expect(link).toBeTruthy();
		link.click();
		expect(handler).toHaveBeenCalledTimes(1);
	});
});

describe('kw-copilot-chat — keyboard', () => {
	it('Enter sends message', async () => {
		const el = createChat();
		await waitUpdate(el);
		const ta = getShadowEl(el, 'textarea') as HTMLTextAreaElement;
		ta.value = 'test message';
		const handler = vi.fn();
		el.addEventListener('copilot-send', handler as any);
		ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
		expect(handler).toHaveBeenCalledTimes(1);
	});

	it('Shift+Enter does not send', async () => {
		const el = createChat();
		await waitUpdate(el);
		const ta = getShadowEl(el, 'textarea') as HTMLTextAreaElement;
		ta.value = 'test message';
		const handler = vi.fn();
		el.addEventListener('copilot-send', handler as any);
		ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true }));
		expect(handler).not.toHaveBeenCalled();
	});

	it('Escape cancels when running', async () => {
		const el = createChat();
		await waitUpdate(el);
		el.setRunning(true);
		await waitUpdate(el);
		const ta = getShadowEl(el, 'textarea') as HTMLTextAreaElement;
		ta.focus();
		expect(ta.readOnly).toBe(true);
		const handler = vi.fn();
		el.addEventListener('copilot-cancel', handler as any);
		ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
		expect(handler).toHaveBeenCalledTimes(1);
	});

	it('Escape cancels when the running Stop button owns focus', async () => {
		const el = createChat();
		await waitUpdate(el);
		el.setRunning(true);
		await waitUpdate(el);
		const stop = getShadowEl(el, '.send-btn') as HTMLButtonElement;
		stop.focus();
		const handler = vi.fn();
		el.addEventListener('copilot-cancel', handler as any);

		stop.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, composed: true }));

		expect(handler).toHaveBeenCalledOnce();
	});

	it.each([
		{ ctrlKey: false, shiftKey: false },
		{ ctrlKey: true, shiftKey: false },
		{ ctrlKey: false, shiftKey: true },
	])('does not send, cancel, or edit on Enter while running: %o', async modifiers => {
		const el = createChat();
		await waitUpdate(el);
		const ta = getShadowEl(el, 'textarea') as HTMLTextAreaElement;
		ta.value = 'draft remains';
		el.setRunning(true);
		await waitUpdate(el);
		const send = vi.fn();
		const cancel = vi.fn();
		el.addEventListener('copilot-send', send as any);
		el.addEventListener('copilot-cancel', cancel as any);
		const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, ...modifiers });
		ta.dispatchEvent(event);

		expect(event.defaultPrevented).toBe(true);
		expect(send).not.toHaveBeenCalled();
		expect(cancel).not.toHaveBeenCalled();
		expect(ta.value).toBe('draft remains');
	});
});

describe('kw-copilot-chat — input resizer', () => {
	it('renders the input resizer', async () => {
		const el = createChat();
		await waitUpdate(el);
		const resizer = getShadowEl(el, '.input-resizer');
		expect(resizer).toBeTruthy();
		expect(resizer!.title).toBe('Drag to resize input area');
	});
});

describe('kw-copilot-chat — streaming append', () => {
	it('appendMessage with detail stores detail', async () => {
		const el = createChat();
		await waitUpdate(el);
		el.appendMessage('assistant', 'Hello', 'Some hidden detail');
		await waitUpdate(el);
		const msgs = getMessages(el);
		const last = msgs[msgs.length - 1];
		expect(last.detail).toBe('Some hidden detail');
	});

	it('multiple assistant messages render in order', async () => {
		const el = createChat();
		await waitUpdate(el);
		el.appendMessage('assistant', 'First');
		el.appendMessage('assistant', 'Second');
		el.appendMessage('assistant', 'Third');
		await waitUpdate(el);
		const assistantMsgs = getAllShadowEls(el, '.msg-assistant');
		expect(assistantMsgs.length).toBe(3);
		expect(assistantMsgs[0].textContent).toBe('First');
		expect(assistantMsgs[1].textContent).toBe('Second');
		expect(assistantMsgs[2].textContent).toBe('Third');
	});
});

describe('kw-copilot-chat — tool call remove action', () => {
	it('marks entry as removed and shows is-removed class', async () => {
		const el = createChat();
		await waitUpdate(el);
		el.appendToolResponse('get_schema', 'Schema result', '{}', 'entry-rm-2');
		await waitUpdate(el);
		const removeBtn = getShadowEl(el, '.remove-btn')!;
		removeBtn.click();
		await waitUpdate(el);
		const toolMsg = getShadowEl(el, '.msg-tool');
		expect(toolMsg!.classList.contains('is-removed')).toBe(true);
	});

	it('remove button disappears after entry is removed', async () => {
		const el = createChat();
		await waitUpdate(el);
		el.appendToolResponse('get_schema', 'Schema', '{}', 'entry-rm-3');
		await waitUpdate(el);
		getShadowEl(el, '.remove-btn')!.click();
		await waitUpdate(el);
		// Remove button should be gone since entry is marked as removed
		const removeBtn = getShadowEl(el, '.remove-btn');
		expect(removeBtn).toBeNull();
	});
});

describe('kw-copilot-chat — query snapshot rendering', () => {
	it('query snapshot has correct icon', async () => {
		const el = createChat();
		await waitUpdate(el);
		el.appendQuerySnapshot('StormEvents | take 5', 'qs-1');
		await waitUpdate(el);
		const snapshot = getShadowEl(el, '.msg-query-snapshot');
		expect(snapshot).toBeTruthy();
		const icon = snapshot!.querySelector('.codicon-code');
		expect(icon).toBeTruthy();
	});

	it('query snapshot view button dispatches copilot-view-tool', async () => {
		const el = createChat();
		await waitUpdate(el);
		el.appendQuerySnapshot('StormEvents | take 5', 'qs-view-1');
		await waitUpdate(el);
		const handler = vi.fn();
		el.addEventListener('copilot-view-tool', handler as any);
		const viewBtn = getShadowEl(el, '.msg-query-snapshot .tool-icon-btn');
		viewBtn!.click();
		await waitUpdate(el);
		expect(handler).toHaveBeenCalledTimes(1);
		const detail = (handler.mock.calls[0][0] as CustomEvent).detail;
		expect(detail.tool).toBe('Existing query');
	});

	it('query snapshot remove button dispatches copilot-remove-entry', async () => {
		const el = createChat();
		await waitUpdate(el);
		el.appendQuerySnapshot('StormEvents | take 5', 'qs-rm-1');
		await waitUpdate(el);
		const handler = vi.fn();
		el.addEventListener('copilot-remove-entry', handler as any);
		const removeBtn = getShadowEl(el, '.msg-query-snapshot .remove-btn');
		expect(removeBtn).toBeTruthy();
		removeBtn!.click();
		await waitUpdate(el);
		expect(handler).toHaveBeenCalledTimes(1);
		expect((handler.mock.calls[0][0] as CustomEvent).detail.entryId).toBe('qs-rm-1');
	});
});

describe('kw-copilot-chat — clear conversation', () => {
	it('clearConversation() preserves tip and removes all other messages', async () => {
		const el = createChat();
		await waitUpdate(el);
		el.appendMessage('user', 'Question 1');
		el.appendMessage('assistant', 'Answer 1');
		el.appendToolResponse('get_schema', 'Schema', '{}', 'e1');
		el.appendQuerySnapshot('T | take 5', 'e2');
		el.appendMessage('user', 'Question 2');
		expect(getMessages(el).length).toBe(6); // tip + 5 messages
		el.clearConversation();
		await waitUpdate(el);
		const msgs = getMessages(el);
		expect(msgs.length).toBe(1);
		expect(msgs[0].text).toBe('__TIP__');
	});
});

describe('kw-copilot-chat — send with empty input', () => {
	it('does not dispatch copilot-send for whitespace-only input', async () => {
		const el = createChat();
		await waitUpdate(el);
		const ta = getShadowEl(el, 'textarea') as HTMLTextAreaElement;
		ta.value = '   ';
		const handler = vi.fn();
		el.addEventListener('copilot-send', handler as any);
		const sendBtn = getShadowEl(el, '.send-btn');
		sendBtn!.click();
		expect(handler).not.toHaveBeenCalled();
		const msgs = getMessages(el);
		const last = msgs[msgs.length - 1];
		expect(last.kind).toBe('notification');
		expect(last.text).toContain('Type what you want');
	});
});

describe('kw-copilot-chat — tool toggle', () => {
	const sampleTools: CopilotTool[] = [
		{ name: 'get_extended_schema', label: 'Get Schema', description: 'Gets schema', enabledByDefault: true },
		{ name: 'execute_kusto_query', label: 'Execute Query', description: 'Runs query', enabledByDefault: true },
		{ name: 'respond_to_all_other_queries', label: 'Respond', description: 'Final answer', enabledByDefault: true },
	];

	it('toggling a tool off removes it from enabled list', async () => {
		const el = createChat();
		await waitUpdate(el);
		el.applyOptions([], '', sampleTools);
		await waitUpdate(el);
		// Open tools panel
		const toolsBtn = getShadowEl(el, '.tools-btn')!;
		toolsBtn.click();
		await waitUpdate(el);
		// Find checkbox for get_extended_schema and uncheck it
		const toolItems = getAllShadowEls(el, '.tool-checkbox') as HTMLInputElement[];
		expect(toolItems.length).toBe(3);
		// Click to toggle off
		toolItems[0].click();
		await waitUpdate(el);
		const enabled = el.getEnabledTools();
		// Should have 2 instead of 3
		expect(enabled.length).toBe(2);
	});

	it('marks userModifiedTools after toggle', async () => {
		const el = createChat();
		await waitUpdate(el);
		el.applyOptions([], '', sampleTools);
		await waitUpdate(el);
		const toolsBtn = getShadowEl(el, '.tools-btn')!;
		toolsBtn.click();
		await waitUpdate(el);
		const toolItems = getAllShadowEls(el, '.tool-checkbox') as HTMLInputElement[];
		toolItems[0].click();
		// After reapplying options, custom state should be preserved
		el.applyOptions([], '', sampleTools);
		const enabled = el.getEnabledTools();
		expect(enabled.length).toBe(2);
	});

	it('distinguishes options not loaded from an explicit all-off selection', async () => {
		const el = createChat();
		await waitUpdate(el);
		expect(el.getEnabledTools()).toBeUndefined();

		el.applyOptions([], '', sampleTools);
		await waitUpdate(el);
		getShadowEl(el, '.tools-btn')!.click();
		await waitUpdate(el);
		for (const checkbox of getAllShadowEls(el, '.tool-checkbox') as HTMLInputElement[]) checkbox.click();
		await waitUpdate(el);

		expect(el.getEnabledTools()).toEqual([]);
		const send = vi.fn();
		el.addEventListener('copilot-send', send as any);
		const ta = getShadowEl(el, 'textarea') as HTMLTextAreaElement;
		ta.value = 'Answer without tools';
		(getShadowEl(el, '.send-btn') as HTMLButtonElement).click();
		expect((send.mock.calls[0][0] as CustomEvent).detail.enabledTools).toEqual([]);
	});
});

describe('kw-copilot-chat — system message actions', () => {
	it('system message with detail shows view button', async () => {
		const el = createChat();
		await waitUpdate(el);
		el.appendDevNotesContext('Some dev notes here', 'sys-1');
		await waitUpdate(el);
		const systemMsg = getShadowEl(el, '.msg-system');
		expect(systemMsg).toBeTruthy();
		const viewBtn = systemMsg!.querySelector('.tool-icon-btn');
		expect(viewBtn).toBeTruthy();
	});

	it('devnote tool call renders with notebook icon', async () => {
		const el = createChat();
		await waitUpdate(el);
		el.appendDevNoteToolCall('save', 'note content', 'Saved', 'dn-1');
		await waitUpdate(el);
		const toolMsg = getShadowEl(el, '.msg-tool');
		expect(toolMsg).toBeTruthy();
		const icon = toolMsg!.querySelector('.codicon-notebook');
		expect(icon).toBeTruthy();
	});
});

describe('kw-copilot-chat — Ctrl+Enter inserts newline', () => {
	it('Ctrl+Enter does not send', async () => {
		const el = createChat();
		await waitUpdate(el);
		const ta = getShadowEl(el, 'textarea') as HTMLTextAreaElement;
		ta.value = 'test';
		const handler = vi.fn();
		el.addEventListener('copilot-send', handler as any);
		ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }));
		expect(handler).not.toHaveBeenCalled();
	});
});

describe('kw-copilot-chat — appendTipMessage', () => {
	it('adds another tip notification', async () => {
		const el = createChat();
		await waitUpdate(el);
		const countBefore = getMessages(el).length;
		el.appendTipMessage();
		const countAfter = getMessages(el).length;
		expect(countAfter).toBe(countBefore + 1);
		const last = getMessages(el)[getMessages(el).length - 1];
		expect(last.text).toBe('__TIP__');
	});
});

describe('kw-copilot-chat — clarifying question rendering', () => {
	it('clarifying question has comment icon', async () => {
		const el = createChat();
		await waitUpdate(el);
		el.appendClarifyingQuestion('What time range?', 'cq-1');
		await waitUpdate(el);
		const cq = getShadowEl(el, '.msg-clarifying-question');
		expect(cq).toBeTruthy();
		const icon = cq!.querySelector('.codicon-comment');
		expect(icon).toBeTruthy();
	});

	it('clarifying question has remove button', async () => {
		const el = createChat();
		await waitUpdate(el);
		el.appendClarifyingQuestion('What table?', 'cq-2');
		await waitUpdate(el);
		const removeBtn = getShadowEl(el, '.msg-clarifying-question .remove-btn');
		expect(removeBtn).toBeTruthy();
	});

	it('manual clarification focuses input and follows the message scroll', async () => {
		const el = createChat();
		await waitUpdate(el);
		const scroll = vi.spyOn(el as any, '_autoScrollIfPinned');

		el.appendClarifyingQuestion('What table?', 'cq-manual');
		await waitUpdate(el);

		expect(el.shadowRoot?.activeElement).toBe(getShadowEl(el, 'textarea'));
		expect(scroll).toHaveBeenCalled();
	});

	it('focuses a manual clarification after running state clears', async () => {
		const el = createChat();
		await waitUpdate(el);
		const textarea = getShadowEl(el, 'textarea') as HTMLTextAreaElement;
		el.setRunning(true);
		await waitUpdate(el);

		el.appendClarifyingQuestion('What table?', 'cq-running');
		await waitUpdate(el);
		expect(textarea.disabled).toBe(false);
		expect(textarea.readOnly).toBe(true);
		expect(el.shadowRoot?.activeElement).not.toBe(textarea);

		el.setRunning(false);
		await waitUpdate(el);
		expect(textarea.readOnly).toBe(false);
		expect(el.shadowRoot?.activeElement).toBe(textarea);
	});

	it('calling-agent clarification remains passive without focus or auto-scroll', async () => {
		const el = createChat();
		await waitUpdate(el);
		const outside = document.createElement('button');
		document.body.appendChild(outside);
		outside.focus();
		const scroll = vi.spyOn(el as any, '_autoScrollIfPinned');

		el.appendClarifyingQuestion('What table?', 'cq-agent', false);
		await waitUpdate(el);

		expect(document.activeElement).toBe(outside);
		expect(scroll).not.toHaveBeenCalled();
		expect(getShadowEl(el, '.msg-clarifying-question')?.textContent).toContain('What table?');
	});
});

describe('kw-copilot-chat — tooltip on tool messages', () => {
	it('mouseenter on tool message creates tooltip', async () => {
		const el = createChat();
		await waitUpdate(el);
		el.appendToolResponse('get_schema', 'Schema', '{"tables":[]}', 'tooltip-1');
		await waitUpdate(el);
		const toolMsg = getShadowEl(el, '.msg-tool')!;
		toolMsg.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
		await waitUpdate(el);
		// Tooltip should be appended to document.body
		const tooltip = document.querySelector('.kusto-copilot-tool-tooltip');
		expect(tooltip).toBeTruthy();
	});

	it('mouseleave on tool message hides tooltip', async () => {
		const el = createChat();
		await waitUpdate(el);
		el.appendToolResponse('get_schema', 'Schema', '{"tables":[]}', 'tooltip-2');
		await waitUpdate(el);
		const toolMsg = getShadowEl(el, '.msg-tool')!;
		toolMsg.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
		toolMsg.dispatchEvent(new MouseEvent('mouseleave', { bubbles: true }));
		// Wait for hide timeout
		await new Promise(r => setTimeout(r, 400));
		const tooltip = document.querySelector('.kusto-copilot-tool-tooltip');
		if (tooltip) {
			expect((tooltip as HTMLElement).style.display).toBe('none');
		}
	});
});

describe('kw-copilot-chat — user message with detail', () => {
	it('user message with detail has help cursor style', async () => {
		const el = createChat();
		await waitUpdate(el);
		el.appendMessage('user', 'Question', 'Extra context');
		await waitUpdate(el);
		const userMsg = getShadowEl(el, '.msg-user');
		expect(userMsg?.style.cursor).toBe('help');
		expect(userMsg?.style.textDecoration).toContain('underline');
	});

	it('user message without detail has no special style', async () => {
		const el = createChat();
		await waitUpdate(el);
		el.appendMessage('user', 'Simple question');
		await waitUpdate(el);
		const userMsg = getShadowEl(el, '.msg-user');
		// No cursor:help when no detail
		expect(userMsg?.style.cursor).toBe('');
	});
});

describe('kw-copilot-chat — error query tooltip', () => {
	it('error query renders with is-error class on tool-result', async () => {
		const el = createChat();
		await waitUpdate(el);
		el.appendExecutedQuery('bad query', 'Error', 'Syntax error', 'err-1', null);
		await waitUpdate(el);
		const toolResult = getShadowEl(el, '.tool-result.is-error');
		expect(toolResult).toBeTruthy();
	});
});

describe('kw-copilot-chat — general rules hover', () => {
	it('general rules system message shows book icon', async () => {
		const el = createChat();
		await waitUpdate(el);
		el.appendMessage('user', 'Hello');
		el.appendGeneralRulesLink('/rules.md', 'Rules preview', 'gr-1');
		await waitUpdate(el);
		const systemMsg = getShadowEl(el, '.msg-system');
		expect(systemMsg).toBeTruthy();
		const icon = systemMsg?.querySelector('.codicon-book');
		expect(icon).toBeTruthy();
	});

	it('general rules message has remove button', async () => {
		const el = createChat();
		await waitUpdate(el);
		el.appendMessage('user', 'Hello');
		el.appendGeneralRulesLink('/rules.md', 'Rules', 'gr-2');
		await waitUpdate(el);
		const removeBtn = getShadowEl(el, '.msg-system .remove-btn');
		expect(removeBtn).toBeTruthy();
	});
});

describe('kw-copilot-chat — message ordering', () => {
	it('messages appear in correct chronological order', async () => {
		const el = createChat();
		await waitUpdate(el);
		el.appendMessage('user', 'Hello');
		el.appendMessage('assistant', 'Hi there');
		el.appendMessage('user', 'Follow-up');
		await waitUpdate(el);
		const msgs = getMessages(el);
		// tip, user, assistant, user
		expect(msgs[1].kind).toBe('user');
		expect(msgs[1].text).toBe('Hello');
		expect(msgs[2].kind).toBe('assistant');
		expect(msgs[3].kind).toBe('user');
		expect(msgs[3].text).toBe('Follow-up');
	});
});

describe('kw-copilot-chat — devnotes system message', () => {
	it('devnotes has notebook icon', async () => {
		const el = createChat();
		await waitUpdate(el);
		el.appendDevNotesContext('some notes', 'dn-sys-1');
		await waitUpdate(el);
		const systemMsg = getShadowEl(el, '.msg-system');
		const icon = systemMsg?.querySelector('.codicon-notebook');
		expect(icon).toBeTruthy();
	});
});
