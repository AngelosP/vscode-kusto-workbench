import { isDarkTheme } from '../monaco/theme.js';
import { ensureDomPurifyLoaded, ensureMermaidLoaded } from './lazy-vendor.js';

export const MAX_MERMAID_SOURCE_LENGTH = 30_000;
export const MAX_MERMAID_DIAGRAMS = 20;

interface MermaidBlockCollection {
	sources: string[];
	exceededLimit: boolean;
}

interface MermaidSvgResult {
	svg: string;
}

interface MermaidApi {
	initialize(config: Record<string, unknown>): void;
	render(id: string, source: string): Promise<MermaidSvgResult>;
}

interface RenderState {
	generation: number;
}

type MermaidTheme = 'default' | 'dark';

const renderStates = new WeakMap<Element, RenderState>();
let nextDiagramId = 0;
let initializePromise: Promise<MermaidApi> | undefined;
let readyApi: MermaidApi | undefined;
let appliedTheme: MermaidTheme | undefined;
let themeObserver: MutationObserver | undefined;

// Rendered diagrams are remembered so a VS Code theme switch can re-render them with matching colors.
const diagramSources = new WeakMap<HTMLElement, { source: string; index: number }>();
const trackedDiagrams = new Set<WeakRef<HTMLElement>>();
const trackedRefs = new WeakMap<HTMLElement, WeakRef<HTMLElement>>();
const TRACKED_DIAGRAM_PRUNE_THRESHOLD = 200;

export function extractMermaidCodeBlocks(markdown: string): MermaidBlockCollection {
	const lines = markdown.split(/\r?\n/);
	const sources: string[] = [];
	let opening: { marker: '`' | '~'; length: number } | undefined;
	let current: string[] = [];
	let exceededLimit = false;

	for (const line of lines) {
		if (!opening) {
			const match = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
			if (!match) continue;
			const info = match[2].trim().split(/\s+/, 1)[0]?.toLowerCase();
			if (info !== 'mermaid') continue;
			opening = { marker: match[1][0] as '`' | '~', length: match[1].length };
			current = [];
			continue;
		}

		const close = /^ {0,3}(`+|~+)[ \t]*$/.exec(line);
		if (close && close[1][0] === opening.marker && close[1].length >= opening.length) {
			if (sources.length < MAX_MERMAID_DIAGRAMS) {
				sources.push(current.join('\n'));
			} else {
				exceededLimit = true;
			}
			opening = undefined;
			current = [];
			continue;
		}
		current.push(line);
	}

	return { sources, exceededLimit };
}

export async function renderMermaidBlocks(root: ParentNode & Element): Promise<void> {
	const blocks = Array.from(root.querySelectorAll('pre > code'))
		.filter((code) => code.classList.contains('language-mermaid')
			|| code.getAttribute('data-language')?.toLowerCase() === 'mermaid'
			|| code.parentElement?.classList.contains('lang-mermaid'));
	const sources = blocks.map((code) => ({ code, source: code.textContent ?? '' }));
	await renderMermaidSources(
		root,
		sources.map(({ source }) => source),
		(sourceIndex, container) => blocks[sourceIndex]?.parentElement?.after(container),
	);
}

/** Creates the empty host element that a rendered (or failed) diagram is published into. */
export function createMermaidDiagramContainer(index: number): HTMLDivElement {
	const container = document.createElement('div');
	container.className = 'kw-mermaid-diagram';
	container.setAttribute('role', 'img');
	container.setAttribute('aria-label', `Mermaid diagram ${index + 1}`);
	// The diagram appears in light DOM and in several shadow roots, so layout is set inline.
	container.style.setProperty('display', 'block');
	container.style.setProperty('margin', '8px 0');
	container.style.setProperty('overflow-x', 'auto');
	container.style.setProperty('text-align', 'center');
	return container;
}

export function createMermaidLimitWarning(): HTMLDivElement {
	const warning = document.createElement('div');
	warning.className = 'kw-mermaid-warning';
	warning.setAttribute('role', 'status');
	warning.textContent = `Only the first ${MAX_MERMAID_DIAGRAMS} Mermaid diagrams are rendered.`;
	warning.style.setProperty('margin', '8px 0');
	warning.style.setProperty('font-size', '12px');
	warning.style.setProperty('color', 'var(--vscode-editorWarning-foreground, #cca700)');
	return warning;
}

function getSourceError(source: string): string | undefined {
	if (source.length > MAX_MERMAID_SOURCE_LENGTH) {
		return `Diagram source exceeds ${MAX_MERMAID_SOURCE_LENGTH.toLocaleString()} characters.`;
	}
	if (/^\s*%%\s*\{/.test(source)) return 'Mermaid configuration directives are disabled.';
	if (/^\s*click\s+/im.test(source)) return 'Interactive Mermaid click actions are disabled.';
	return undefined;
}

const containerGenerations = new WeakMap<Element, number>();

/** Renders one source into its own host. A newer call for the same host supersedes an older one. */
export async function renderMermaidDiagram(container: HTMLElement, source: string, index = 0): Promise<void> {
	const generation = (containerGenerations.get(container) ?? 0) + 1;
	containerGenerations.set(container, generation);
	const isCurrent = () => containerGenerations.get(container) === generation && container.isConnected;
	trackDiagram(container, source, index);

	const sourceError = getSourceError(source);
	if (sourceError) {
		showError(container, sourceError);
		return;
	}

	try {
		const api = await getMermaidApi();
		const result = await api.render(`kw-mermaid-${++nextDiagramId}`, source);
		if (!isCurrent()) return;
		const safeSvg = sanitizeSvg(result.svg);
		container.classList.remove('is-error');
		container.style.removeProperty('color');
		container.style.setProperty('text-align', 'center');
		container.setAttribute('role', 'img');
		container.setAttribute('aria-label', `Mermaid diagram ${index + 1}`);
		container.innerHTML = safeSvg;
	} catch (error) {
		if (!isCurrent()) return;
		showError(container, `Unable to render Mermaid diagram: ${error instanceof Error ? error.message : String(error)}`);
	}
}

export async function renderMermaidSources(
	mount: Element,
	sources: readonly string[],
	insert?: (index: number, container: HTMLDivElement) => void,
	exceededLimit = false,
): Promise<void> {
	const previous = renderStates.get(mount) ?? { generation: 0 };
	const generation = previous.generation + 1;
	renderStates.set(mount, { generation });
	mount.querySelectorAll('.kw-mermaid-diagram, .kw-mermaid-warning').forEach((element) => element.remove());

	if (sources.length === 0 && !exceededLimit) return;

	const diagrams = sources.slice(0, MAX_MERMAID_DIAGRAMS).map((source, index) => {
		const container = createMermaidDiagramContainer(index);
		insert?.(index, container);
		if (!insert) mount.appendChild(container);
		trackDiagram(container, source, index);
		return { source, container };
	});

	if (exceededLimit || sources.length > MAX_MERMAID_DIAGRAMS) {
		mount.appendChild(createMermaidLimitWarning());
	}

	const renderable = diagrams.filter(({ source }) => !getSourceError(source));
	for (const { source, container } of diagrams) {
		const sourceError = getSourceError(source);
		if (sourceError) showError(container, sourceError);
	}

	if (renderable.length === 0) return;

	try {
		const api = await getMermaidApi();
		await Promise.all(renderable.map(async ({ source, container }, index) => {
			const currentId = `kw-mermaid-${++nextDiagramId}`;
			try {
				const result = await api.render(currentId, source);
				if (renderStates.get(mount)?.generation !== generation || !mount.isConnected
					|| !container.isConnected) return;
				container.innerHTML = sanitizeSvg(result.svg);
				container.setAttribute('aria-label', `Mermaid diagram ${index + 1}`);
			} catch (error) {
				if (renderStates.get(mount)?.generation !== generation || !container.isConnected) return;
				showError(container, `Unable to render Mermaid diagram: ${error instanceof Error ? error.message : String(error)}`);
			}
		}));
	} catch (error) {
		if (renderStates.get(mount)?.generation !== generation) return;
		for (const { container } of renderable) {
			showError(container, `Mermaid renderer unavailable: ${error instanceof Error ? error.message : String(error)}`);
		}
	}
}

async function getMermaidApi(): Promise<MermaidApi> {
	if (!initializePromise) {
		initializePromise = (async () => {
			await ensureMermaidLoaded();
			const api = window.__kustoMermaid;
			if (!api || typeof api.render !== 'function' || typeof api.initialize !== 'function') {
				throw new Error('The local Mermaid asset did not register its renderer.');
			}
			applyMermaidTheme(api);
			readyApi = api;
			observeThemeChanges();
			return api;
		})().catch((error: unknown) => {
			initializePromise = undefined;
			throw error;
		});
	}
	const api = await initializePromise;
	applyMermaidTheme(api);
	await ensureDomPurifyLoaded();
	return api;
}

/** Initializes Mermaid with the colors matching the current VS Code theme; a no-op when it is already applied. */
function applyMermaidTheme(api: MermaidApi): boolean {
	const theme: MermaidTheme = isDarkTheme() ? 'dark' : 'default';
	if (theme === appliedTheme) return false;
	api.initialize({
		startOnLoad: false,
		securityLevel: 'strict',
		suppressErrorRendering: true,
		maxTextSize: MAX_MERMAID_SOURCE_LENGTH,
		maxEdges: 500,
		htmlLabels: false,
		flowchart: { htmlLabels: false },
		theme,
	});
	appliedTheme = theme;
	return true;
}

function observeThemeChanges(): void {
	if (themeObserver || typeof MutationObserver === 'undefined' || !document.body) return;
	themeObserver = new MutationObserver(() => {
		if (readyApi && applyMermaidTheme(readyApi)) rerenderTrackedDiagrams();
	});
	themeObserver.observe(document.body, { attributes: true, attributeFilter: ['class'] });
}

function trackDiagram(container: HTMLElement, source: string, index: number): void {
	diagramSources.set(container, { source, index });
	if (trackedRefs.has(container)) return;
	if (trackedDiagrams.size >= TRACKED_DIAGRAM_PRUNE_THRESHOLD) {
		for (const ref of trackedDiagrams) {
			const tracked = ref.deref();
			if (!tracked?.isConnected) {
				trackedDiagrams.delete(ref);
				if (tracked) trackedRefs.delete(tracked);
			}
		}
	}
	const ref = new WeakRef(container);
	trackedRefs.set(container, ref);
	trackedDiagrams.add(ref);
}

function rerenderTrackedDiagrams(): void {
	for (const ref of [...trackedDiagrams]) {
		const container = ref.deref();
		if (!container) {
			trackedDiagrams.delete(ref);
			continue;
		}
		const tracked = diagramSources.get(container);
		if (tracked && container.isConnected) void renderMermaidDiagram(container, tracked.source, tracked.index);
	}
}

function sanitizeSvg(svg: string): string {
	if (typeof svg !== 'string' || !/<svg[\s>]/i.test(svg)) {
		throw new Error('Mermaid returned invalid SVG.');
	}
	if (/<(?:a|foreignObject|image|script)\b|\b(?:href|src)\s*=|url\(\s*['"]?(?:https?:|\/\/|data:|javascript:|blob:|file:)|@import\b/i.test(svg)) {
		throw new Error('Mermaid output contains a blocked link or external resource.');
	}
	const purify = window.DOMPurify;
	if (!purify || typeof purify.sanitize !== 'function') {
		throw new Error('DOMPurify is required to safely display Mermaid SVG.');
	}
	const safeSvg = purify.sanitize(svg, {
		USE_PROFILES: { svg: true, svgFilters: true },
		FORBID_TAGS: ['a', 'foreignObject', 'image', 'script'],
		FORBID_ATTR: ['href', 'xlink:href', 'src', 'onload'],
		ALLOW_DATA_ATTR: false,
	});
	if (typeof safeSvg !== 'string' || !/<svg[\s>]/i.test(safeSvg)) {
		throw new Error('Mermaid SVG was rejected by the sanitizer.');
	}
	return safeSvg;
}

function showError(container: HTMLElement, message: string): void {
	container.replaceChildren();
	container.classList.add('is-error');
	container.setAttribute('role', 'status');
	container.setAttribute('aria-label', message);
	container.style.setProperty('text-align', 'left');
	container.style.setProperty('font-size', '12px');
	container.style.setProperty('color', 'var(--vscode-errorForeground, #f14c4c)');
	container.textContent = message;
}
