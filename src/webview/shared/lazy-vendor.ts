// Lazy loaders for heavy vendor scripts (ECharts, TOAST UI Editor, Mermaid).
// Each loader injects a <script> tag on first call and returns a cached promise.
// Multiple calls return the same promise (idempotent).

const _win = window as any;
let _amdDisabledScriptSettlement: Promise<void> = Promise.resolve();

function loadGlobalScriptOnce(
	url: string,
	name: string,
	isAvailable: () => boolean,
	setPromise: (promise: Promise<void> | null) => void,
	getPromise: () => Promise<void> | null,
	options?: { disableAmd?: boolean; nonce?: string }
): Promise<void> {
	if (isAvailable()) return Promise.resolve();
	const existing = getPromise();
	if (existing) return existing;
	if (!url) return Promise.resolve();

	const load = () => new Promise<void>((resolve, reject) => {
		let restore: (() => void) | null = null;
		if (options?.disableAmd) {
			try {
				const saved = {
					defineAmd: _win.define?.amd,
					module: _win.module,
					exports: _win.exports,
				};
				try { if (_win.define?.amd) _win.define.amd = undefined; } catch { /* ignore */ }
				try { _win.module = undefined; _win.exports = undefined; } catch { /* ignore */ }
				restore = () => {
					try { if (_win.define) _win.define.amd = saved.defineAmd; } catch { /* ignore */ }
					try { _win.module = saved.module; _win.exports = saved.exports; } catch { /* ignore */ }
				};
			} catch { restore = null; }
		}

		const el = document.createElement('script');
		el.src = url;
		if (options?.nonce) el.nonce = options.nonce;
		el.onload = () => {
			try { restore?.(); } catch { /* ignore */ }
			if (isAvailable()) {
				resolve();
			} else {
				setPromise(null);
				reject(new Error(`Failed to load ${name}: expected global was not registered`));
			}
		};
		el.onerror = () => {
			try { restore?.(); } catch { /* ignore */ }
			setPromise(null);
			reject(new Error(`Failed to load ${name}`));
		};
		(document.head || document.documentElement).appendChild(el);
	});
	const promise = options?.disableAmd
		? _amdDisabledScriptSettlement.catch(() => undefined).then(load)
		: load();
	if (options?.disableAmd) _amdDisabledScriptSettlement = promise.catch(() => undefined);
	setPromise(promise);
	return promise;
}

// ── ECharts ──────────────────────────────────────────────────────────────────

let _echartsPromise: Promise<void> | null = null;

/**
 * Ensures ECharts is loaded. Returns immediately if already available.
 * Injects a `<script>` tag on first call and resolves when `window.echarts` is available.
 */
export function ensureEchartsLoaded(): Promise<void> {
	if (_win.echarts && typeof _win.echarts.init === 'function') return Promise.resolve();
	if (_echartsPromise) return _echartsPromise;

	const url = _win.__kustoQueryEditorConfig?.echartsUrl;
	if (!url) return Promise.resolve();

	_echartsPromise = new Promise<void>((resolve, reject) => {
		const el = document.createElement('script');
		el.src = url;
		el.onload = () => resolve();
		el.onerror = () => {
			_echartsPromise = null; // allow retry
			reject(new Error('Failed to load ECharts'));
		};
		(document.head || document.documentElement).appendChild(el);
	});
	return _echartsPromise;
}

// ── TOAST UI Editor ──────────────────────────────────────────────────────────

let _toastUiPromise: Promise<void> | null = null;
let _toastUiCssInjected = false;
let _markedPromise: Promise<void> | null = null;
let _domPurifyPromise: Promise<void> | null = null;

/**
 * Ensures TOAST UI Editor is loaded. Returns immediately if already available.
 * Injects CSS `<link>` tags (once) and a `<script>` tag on first call.
 * Temporarily disables AMD detection for the UMD sub-bundles inside TOAST UI.
 */
export function ensureToastUiLoaded(): Promise<void> {
	if (_win.toastui?.Editor) return Promise.resolve();
	if (_toastUiPromise) return _toastUiPromise;

	const cfg = _win.__kustoQueryEditorConfig;
	const url = cfg?.toastUiEditorUrl;
	if (!url) return Promise.resolve();

	// Inject CSS files once (before JS so styles are ready when editor renders).
	if (!_toastUiCssInjected) {
		_toastUiCssInjected = true;
		const cssUrls: string[] = cfg?.toastUiCssUrls || [];
		for (const cssUrl of cssUrls) {
			const link = document.createElement('link');
			link.rel = 'stylesheet';
			link.href = cssUrl;
			(document.head || document.documentElement).appendChild(link);
		}
	}

	return loadGlobalScriptOnce(
		url,
		'TOAST UI Editor',
		() => !!_win.toastui?.Editor,
		(promise) => { _toastUiPromise = promise; },
		() => _toastUiPromise,
		{ disableAmd: true },
	);
}

// ── Markdown helpers (marked + DOMPurify) ────────────────────────────────────

export function ensureMarkedLoaded(): Promise<void> {
	return loadGlobalScriptOnce(
		_win.__kustoQueryEditorConfig?.markedUrl || '',
		'marked',
		() => typeof _win.marked?.parse === 'function',
		(promise) => { _markedPromise = promise; },
		() => _markedPromise,
		{ disableAmd: true }
	);
}

export function ensureDomPurifyLoaded(): Promise<void> {
	return loadGlobalScriptOnce(
		_win.__kustoQueryEditorConfig?.purifyUrl || '',
		'DOMPurify',
		() => typeof _win.DOMPurify?.sanitize === 'function',
		(promise) => { _domPurifyPromise = promise; },
		() => _domPurifyPromise,
		{ disableAmd: true }
	);
}

let _mermaidPromise: Promise<void> | null = null;

export function ensureMermaidLoaded(): Promise<void> {
	if (typeof _win.__kustoMermaid?.render === 'function') return Promise.resolve();
	const config = _win.__kustoQueryEditorConfig;
	const url = config?.mermaidUrl;
	if (typeof url !== 'string' || !url.trim()) {
		return Promise.reject(new Error('Mermaid is required to render diagram code blocks, but no local Mermaid asset is configured.'));
	}
	return loadGlobalScriptOnce(
		url,
		'Mermaid',
		() => typeof _win.__kustoMermaid?.render === 'function',
		(promise) => { _mermaidPromise = promise; },
		() => _mermaidPromise,
		{ disableAmd: true, nonce: config?.scriptNonce }
	);
}

export async function ensureMarkdownPreviewLibsLoaded(): Promise<void> {
	await ensureMarkedLoaded();
	await ensureDomPurifyLoaded();
}
