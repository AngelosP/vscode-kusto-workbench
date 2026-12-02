import { readFileSync } from 'fs';
import { join } from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import * as vscode from 'vscode';
import { getQueryEditorHtml } from '../../../src/host/queryEditorHtml.js';

async function writeMockFile(uri: vscode.Uri, text: string): Promise<void> {
	await vscode.workspace.fs.writeFile(uri, new TextEncoder().encode(text));
}

describe('query editor Mermaid asset configuration', () => {
	afterEach(() => {
		(vscode as any).__mockFileSystem?.clear?.();
	});

	it('configures a local Mermaid asset without eagerly adding it to the HTML scripts', async () => {
		const root = process.cwd();
		const extensionUri = vscode.Uri.file('/extension');
		const webviewTemplateUri = vscode.Uri.joinPath(extensionUri, 'dist', 'webview', 'queryEditor.html');
		const cssBundleUri = vscode.Uri.joinPath(extensionUri, 'dist', 'webview', 'styles', 'queryEditor.bundle.css');
		const overlayCssUri = vscode.Uri.joinPath(extensionUri, 'dist', 'webview', 'styles', 'overlayscrollbars.min.css');
		await writeMockFile(webviewTemplateUri, readFileSync(join(root, 'src', 'webview', 'queryEditor.html'), 'utf8'));
		await writeMockFile(cssBundleUri, '.app{color:var(--vscode-foreground);}');
		await writeMockFile(overlayCssUri, '.os-scrollbar{display:block;}');

		const webview = {
			asWebviewUri: (uri: vscode.Uri) => ({ toString: () => `webview-resource:${uri.fsPath}` }),
			cspSource: 'webview-resource:',
		} as unknown as vscode.Webview;
		const context = {
			extension: { packageJSON: { version: 'test-version' } },
			extensionMode: vscode.ExtensionMode.Production,
		} as unknown as vscode.ExtensionContext;

		const html = await getQueryEditorHtml(webview, extensionUri, context);

		expect(html).not.toContain('{{mermaidUrl}}');
		expect(html).toMatch(/mermaidUrl:\s*"webview-resource:[^"]*vendor[\\/]+mermaid[\\/]+mermaid\.webview\.js/);
		expect(html).not.toContain('<script src="{{mermaidUrl}}"');
	});
});
