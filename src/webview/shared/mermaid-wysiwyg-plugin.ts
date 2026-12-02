import {
	MAX_MERMAID_DIAGRAMS,
	createMermaidDiagramContainer,
	createMermaidLimitWarning,
	renderMermaidDiagram,
} from './mermaid-renderer.js';

const RENDER_DEBOUNCE_MS = 350;

export interface MermaidWysiwygPluginOptions {
	/** Called after a diagram finishes rendering, because it changes the document height. */
	onDiagramRendered?: () => void;
}

interface MermaidBlock {
	/** Document position directly after the code block. */
	end: number;
	source: string;
}

interface DecorationState {
	blocks: MermaidBlock[];
	decorations: unknown;
}

function isMermaidLanguage(language: unknown): boolean {
	return typeof language === 'string' && language.trim().split(/\s+/, 1)[0]?.toLowerCase() === 'mermaid';
}

/**
 * TOAST UI plugin that shows each Mermaid code block's diagram directly beneath the block in the
 * WYSIWYG editor. The diagram is a ProseMirror widget decoration, so it never becomes document
 * content: the authored fence is untouched and the Markdown the editor emits is unchanged.
 */
export function createMermaidWysiwygPlugin(options: MermaidWysiwygPluginOptions = {}) {
	return (context: any) => {
		const { Plugin, PluginKey } = context.pmState;
		const { Decoration, DecorationSet } = context.pmView;

		const createPlugin = () => {
			const pluginKey = new PluginKey('kwMermaidInline');
			const hosts = new Map<number, HTMLDivElement>();
			const renderedSources = new Map<number, string>();
			const timers = new Map<number, ReturnType<typeof setTimeout>>();
			let destroyed = false;

			const getHost = (index: number): HTMLDivElement => {
				let host = hosts.get(index);
				if (!host) {
					host = index < MAX_MERMAID_DIAGRAMS ? createMermaidDiagramContainer(index) : createMermaidLimitWarning();
					// ProseMirror must not treat the diagram as editable content.
					host.setAttribute('contenteditable', 'false');
					hosts.set(index, host);
				}
				return host;
			};

			const collect = (doc: any): DecorationState => {
				const blocks: MermaidBlock[] = [];
				doc.descendants((node: any, pos: number) => {
					if (node.type.name !== 'codeBlock') return true;
					if (isMermaidLanguage(node.attrs.language)) {
						blocks.push({ end: pos + node.nodeSize, source: node.textContent });
					}
					return false;
				});
				// One extra widget carries the "first N diagrams" notice.
				const widgets = blocks.slice(0, MAX_MERMAID_DIAGRAMS + 1).map((block, index) =>
					Decoration.widget(block.end, () => getHost(index), {
						key: `kw-mermaid-${index}`,
						side: 1,
						ignoreSelection: true,
						stopEvent: () => true,
					}));
				return { blocks, decorations: DecorationSet.create(doc, widgets) };
			};

			const cancel = (index: number) => {
				const timer = timers.get(index);
				if (timer !== undefined) clearTimeout(timer);
				timers.delete(index);
			};

			const scheduleRender = (index: number, source: string) => {
				cancel(index);
				const host = getHost(index);
				timers.set(index, setTimeout(() => {
					timers.delete(index);
					if (destroyed) return;
					void renderMermaidDiagram(host, source, index)
						.then(() => { if (!destroyed) options.onDiagramRendered?.(); })
						.catch((error: unknown) => console.error('[kusto] Mermaid WYSIWYG render failed.', error));
				}, RENDER_DEBOUNCE_MS));
			};

			const sync = (view: any) => {
				const state = pluginKey.getState(view.state) as DecorationState | undefined;
				const blocks = state?.blocks ?? [];
				const rendered = Math.min(blocks.length, MAX_MERMAID_DIAGRAMS);
				for (let index = 0; index < rendered; index++) {
					if (renderedSources.get(index) === blocks[index].source) continue;
					renderedSources.set(index, blocks[index].source);
					scheduleRender(index, blocks[index].source);
				}
				for (const index of Array.from(hosts.keys())) {
					const stillNeeded = index < Math.min(blocks.length, MAX_MERMAID_DIAGRAMS + 1);
					if (stillNeeded) continue;
					cancel(index);
					hosts.delete(index);
					renderedSources.delete(index);
				}
			};

			return new Plugin({
				key: pluginKey,
				state: {
					init: (_config: unknown, state: any) => collect(state.doc),
					apply: (tr: any, value: DecorationState) => (tr.docChanged ? collect(tr.doc) : value),
				},
				props: {
					decorations: (state: any) => (pluginKey.getState(state) as DecorationState | undefined)?.decorations,
				},
				view: (view: any) => {
					sync(view);
					return {
						update: (updatedView: any) => sync(updatedView),
						destroy: () => {
							destroyed = true;
							for (const index of Array.from(timers.keys())) cancel(index);
						},
					};
				},
			});
		};

		return { wysiwygPlugins: [createPlugin] };
	};
}
