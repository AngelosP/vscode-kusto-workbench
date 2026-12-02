Feature: Mermaid Markdown rendering

  A Mermaid code block shows its diagram directly under the block, inside the editor column,
  while the authored fence stays the only thing that is saved.

  Background:
    Given the extension is in a clean state
    And I wait 2 seconds

  Scenario: A standalone Markdown file shows its diagram inline, follows edits and mode changes, and saves only the source
    Then I collect JSON artifact "md-fixture" from extension host expression:
      """
      (async () => {
        const fs = process.getBuiltinModule('node:fs');
        const path = process.getBuiltinModule('node:path');
        const root = vscode.Uri.file(fs.mkdtempSync(path.join(process.env.TEMP || process.cwd(), 'kw-mermaid-md-')));
        const uri = vscode.Uri.joinPath(root, 'diagram.md');
        const text = ['# Architecture', '', '```mermaid', 'flowchart LR', '  A[Source] --> B[Diagram]', '```', '', 'Closing paragraph', ''].join(String.fromCharCode(10));
        await vscode.workspace.fs.writeFile(uri, Buffer.from(text, 'utf8'));
        globalThis.__mermaidMd = { root, uri };
        await vscode.commands.executeCommand('vscode.openWith', uri, 'kusto.mdCompatEditor', { preview: false });
        return { path: uri.fsPath };
      })()
      """
    When I wait for ".toastui-editor-ww-container .ProseMirror .kw-mermaid-diagram svg" in the webview for 30 seconds
    Then I collect JSON artifact "md-inline-placement" from webview expression:
      """
      (async () => {
        const until = async (fn, label) => { const end = Date.now() + 15000; while (Date.now() < end) { const value = fn(); if (value) return value; await new Promise(resolve => setTimeout(resolve, 100)); } throw new Error('Timed out waiting for ' + label); };
        const section = document.querySelector('kw-markdown-section');
        const pm = await until(() => document.querySelector('.toastui-editor-ww-container .ProseMirror'), 'the WYSIWYG editor');
        const diagram = await until(() => { const host = pm.querySelector('.kw-mermaid-diagram'); return host && host.querySelector('svg') ? host : null; }, 'the inline diagram');
        const block = diagram.previousElementSibling;
        if (!block || !block.querySelector('code[data-language="mermaid"]')) throw new Error('The diagram is not directly under its Mermaid code block');
        if (section.querySelector('.kw-markdown-mermaid-preview') || section.classList.contains('is-mermaid-wysiwyg')) throw new Error('A side pane is still used instead of the inline diagram');
        const d = diagram.getBoundingClientRect();
        const b = block.getBoundingClientRect();
        const p = pm.getBoundingClientRect();
        if (d.width < 40 || d.height < 40) throw new Error('The diagram has no visible size: ' + d.width + 'x' + d.height);
        if (d.top < b.bottom - 1) throw new Error('The diagram is not below its code block');
        if (d.left < p.left - 1 || d.right > p.right + 1) throw new Error('The diagram sits outside the editor column: ' + JSON.stringify({ dl: d.left, dr: d.right, pl: p.left, pr: p.right }));
        const labels = diagram.textContent || '';
        if (!labels.includes('Source') || !labels.includes('Diagram')) throw new Error('The diagram does not show its labels: ' + labels);
        const rgb = value => (value.match(/[\d.]+/g) || []).map(Number);
        const channel = c => { const v = c / 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
        const luminance = ([r, g, b2]) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b2);
        let background = null;
        for (let node = pm; node && !background; node = node.parentElement) { const color = rgb(getComputedStyle(node).backgroundColor); if (color.length >= 3 && (color.length < 4 || color[3] > 0.5)) background = color; }
        if (!background) { const probe = document.createElement('span'); probe.style.color = 'var(--vscode-editor-background)'; document.body.appendChild(probe); background = rgb(getComputedStyle(probe).color); probe.remove(); }
        const link = diagram.querySelector('.flowchart-link');
        if (!link) throw new Error('The diagram has no connecting line to measure');
        const stroke = rgb(getComputedStyle(link).stroke);
        if (background.length < 3 || stroke.length < 3) throw new Error('Could not read the diagram line or editor colors: ' + JSON.stringify({ background, stroke }));
        const lighter = Math.max(luminance(background), luminance(stroke));
        const darker = Math.min(luminance(background), luminance(stroke));
        const contrast = (lighter + 0.05) / (darker + 0.05);
        if (contrast < 3) throw new Error('The diagram lines are hard to see on this theme: contrast ' + contrast.toFixed(2));
        return { diagramTop: Math.round(d.top), blockBottom: Math.round(b.bottom), diagramLeft: Math.round(d.left), diagramRight: Math.round(d.right), editorLeft: Math.round(p.left), editorRight: Math.round(p.right), contrast: Number(contrast.toFixed(2)) };
      })()
      """
    And I take a screenshot "mermaid-md-inline"
    When I click ".toastui-editor-ww-container .ProseMirror .toastui-editor-ww-code-block code" in the webview
    Then I collect JSON artifact "md-caret-at-end-of-source" from webview expression:
      """
      (async () => {
        const pm = document.querySelector('.toastui-editor-ww-container .ProseMirror');
        const code = pm.querySelector('.toastui-editor-ww-code-block code[data-language="mermaid"]');
        const walker = document.createTreeWalker(code, NodeFilter.SHOW_TEXT);
        let last = null;
        while (walker.nextNode()) last = walker.currentNode;
        if (!last) throw new Error('The Mermaid code block has no text');
        pm.focus();
        const range = document.createRange();
        range.setStart(last, last.length);
        range.collapse(true);
        const selection = getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        await new Promise(resolve => setTimeout(resolve, 400));
        return { caretText: last.textContent };
      })()
      """
    And I press "Enter"
    And I type "  B --> C[Edited]"
    Then I collect JSON artifact "md-edited-live" from webview expression:
      """
      (async () => {
        const until = async (fn, label) => { const end = Date.now() + 15000; while (Date.now() < end) { const value = fn(); if (value) return value; await new Promise(resolve => setTimeout(resolve, 100)); } throw new Error('Timed out waiting for ' + label); };
        const section = document.querySelector('kw-markdown-section');
        const pm = document.querySelector('.toastui-editor-ww-container .ProseMirror');
        await until(() => (section.serialize().text || '').includes('B --> C[Edited]'), 'the typed source to reach the document');
        const diagram = await until(() => { const hosts = pm.querySelectorAll('.kw-mermaid-diagram'); return hosts.length === 1 && (hosts[0].textContent || '').includes('Edited') ? hosts[0] : null; }, 'the diagram to show the edit');
        if (!diagram.previousElementSibling?.querySelector('code[data-language="mermaid"]')) throw new Error('The edited diagram moved away from its code block');
        const text = section.serialize().text;
        if (!text.includes('flowchart LR') || !text.includes('A[Source] --> B[Diagram]')) throw new Error('The authored source was changed: ' + text);
        return { text };
      })()
      """
    And I take a screenshot "mermaid-md-edited"
    Then I collect JSON artifact "md-markdown-mode" from webview expression:
      """
      (async () => {
        const until = async (fn, label) => { const end = Date.now() + 15000; while (Date.now() < end) { const value = fn(); if (value) return value; await new Promise(resolve => setTimeout(resolve, 100)); } throw new Error('Timed out waiting for ' + label); };
        const section = document.querySelector('kw-markdown-section');
        const root = section.shadowRoot;
        const tab = [...root.querySelectorAll('button.md-mode-btn')].find(button => button.getAttribute('aria-label') === 'Markdown' && button.getClientRects().length);
        if (tab) tab.click(); else { const dropdown = root.querySelector('.md-mode-dropdown-btn'); if (!dropdown?.getClientRects().length) throw new Error('No visible Markdown mode control'); dropdown.click(); await section.updateComplete; const option = [...root.querySelectorAll('.md-mode-dropdown-item')].find(item => item.textContent.trim() === 'Markdown'); if (!option) throw new Error('Markdown mode option is missing'); option.click(); }
        await section.updateComplete;
        if (section.serialize().mode !== 'markdown') throw new Error('The mode control did not enter Markdown mode: ' + section.serialize().mode);
        const preview = await until(() => { const host = document.querySelector('.toastui-editor-md-container .toastui-editor-md-preview .kw-mermaid-diagram'); return host && host.querySelector('svg') && (host.textContent || '').includes('Edited') ? host : null; }, 'the Markdown-mode preview diagram');
        if (!preview.previousElementSibling?.matches('pre')) throw new Error('The preview diagram is not under its code block');
        return { mode: section.serialize().mode, control: tab ? 'tab' : 'dropdown' };
      })()
      """
    And I take a screenshot "mermaid-md-markdown-mode"
    Then I collect JSON artifact "md-back-to-wysiwyg" from webview expression:
      """
      (async () => {
        const until = async (fn, label) => { const end = Date.now() + 15000; while (Date.now() < end) { const value = fn(); if (value) return value; await new Promise(resolve => setTimeout(resolve, 100)); } throw new Error('Timed out waiting for ' + label); };
        const section = document.querySelector('kw-markdown-section');
        const root = section.shadowRoot;
        const tab = [...root.querySelectorAll('button.md-mode-btn')].find(button => button.getAttribute('aria-label') === 'WYSIWYG' && button.getClientRects().length);
        if (tab) tab.click(); else { const dropdown = root.querySelector('.md-mode-dropdown-btn'); if (!dropdown?.getClientRects().length) throw new Error('No visible WYSIWYG mode control'); dropdown.click(); await section.updateComplete; const option = [...root.querySelectorAll('.md-mode-dropdown-item')].find(item => item.textContent.trim() === 'WYSIWYG'); if (!option) throw new Error('WYSIWYG mode option is missing'); option.click(); }
        await section.updateComplete;
        if (section.serialize().mode !== 'wysiwyg') throw new Error('The mode control did not return to WYSIWYG: ' + section.serialize().mode);
        const pm = document.querySelector('.toastui-editor-ww-container .ProseMirror');
        const diagram = await until(() => { const hosts = pm.querySelectorAll('.kw-mermaid-diagram'); return hosts.length === 1 && hosts[0].querySelector('svg') && (hosts[0].textContent || '').includes('Edited') ? hosts[0] : null; }, 'exactly one inline diagram after returning to WYSIWYG');
        if (!diagram.previousElementSibling?.querySelector('code[data-language="mermaid"]')) throw new Error('The diagram is not under its code block after the mode round-trip');
        return { diagrams: pm.querySelectorAll('.kw-mermaid-diagram').length };
      })()
      """
    When I execute command "workbench.action.files.save"
    Then I collect JSON artifact "md-saved-bytes" from extension host expression:
      """
      (async () => {
        const uri = globalThis.__mermaidMd.uri;
        const deadline = Date.now() + 15000;
        while (Date.now() < deadline) {
          const text = Buffer.from(await vscode.workspace.fs.readFile(uri)).toString('utf8');
          if (text.includes('B --> C[Edited]')) {
            if (/<svg|kw-mermaid/i.test(text)) throw new Error('Rendered diagram markup was written to the Markdown file: ' + text);
            if (!text.includes('```mermaid') || !text.includes('Closing paragraph')) throw new Error('The saved Markdown lost authored content: ' + text);
            return { text };
          }
          await new Promise(resolve => setTimeout(resolve, 150));
        }
        throw new Error('The edited Mermaid source was not saved');
      })()
      """
    Then I collect JSON artifact "md-closed" from extension host expression "(async () => { const uri = globalThis.__mermaidMd.uri; const tab = vscode.window.tabGroups.all.flatMap(group => group.tabs).find(candidate => candidate.input?.uri?.toString() === uri.toString()); if (!tab || tab.isDirty || !await vscode.window.tabGroups.close(tab)) throw new Error('Could not close the exact clean Markdown fixture'); return { closed: true }; })()"
    Then I collect JSON artifact "md-reopened" from extension host expression "(async () => { await vscode.commands.executeCommand('vscode.openWith', globalThis.__mermaidMd.uri, 'kusto.mdCompatEditor', { preview: false }); return { reopened: true }; })()"
    When I wait for ".toastui-editor-ww-container .ProseMirror .kw-mermaid-diagram svg" in the webview for 30 seconds
    Then I collect JSON artifact "md-restored" from webview expression:
      """
      (async () => {
        const until = async (fn, label) => { const end = Date.now() + 15000; while (Date.now() < end) { const value = fn(); if (value) return value; await new Promise(resolve => setTimeout(resolve, 100)); } throw new Error('Timed out waiting for ' + label); };
        const pm = document.querySelector('.toastui-editor-ww-container .ProseMirror');
        const diagram = await until(() => { const host = pm.querySelector('.kw-mermaid-diagram'); return host && host.querySelector('svg') && (host.textContent || '').includes('Edited') ? host : null; }, 'the restored diagram');
        const block = diagram.previousElementSibling;
        if (!block || !block.querySelector('code[data-language="mermaid"]')) throw new Error('The restored diagram is not under its code block');
        const d = diagram.getBoundingClientRect();
        const p = pm.getBoundingClientRect();
        if (d.left < p.left - 1 || d.right > p.right + 1 || d.height < 40) throw new Error('The restored diagram is outside the editor column or empty');
        return { diagrams: pm.querySelectorAll('.kw-mermaid-diagram').length };
      })()
      """
    And I take a screenshot "mermaid-md-restored"
    Then I collect JSON artifact "md-cleanup" from extension host expression "(async () => { const path = process.getBuiltinModule('node:path'); const fixture = globalThis.__mermaidMd; const root = path.resolve(fixture.root.fsPath); const parent = path.resolve(process.env.TEMP || process.cwd()); if (path.dirname(root).toLowerCase() !== parent.toLowerCase() || !path.basename(root).startsWith('kw-mermaid-md-')) throw new Error('Refusing to delete an unowned Mermaid fixture'); const tab = vscode.window.tabGroups.all.flatMap(group => group.tabs).find(candidate => candidate.input?.uri?.toString() === fixture.uri.toString()); if (tab && !await vscode.window.tabGroups.close(tab)) throw new Error('Could not close the exact Markdown fixture tab'); await vscode.workspace.fs.delete(fixture.root, { recursive: true, useTrash: false }); delete globalThis.__mermaidMd; return { deleted: true }; })()"

  Scenario: An invalid diagram shows a readable inline error and ordinary code blocks get no diagram
    Then I collect JSON artifact "errors-fixture" from extension host expression:
      """
      (async () => {
        const fs = process.getBuiltinModule('node:fs');
        const path = process.getBuiltinModule('node:path');
        const root = vscode.Uri.file(fs.mkdtempSync(path.join(process.env.TEMP || process.cwd(), 'kw-mermaid-errors-')));
        const uri = vscode.Uri.joinPath(root, 'errors.md');
        const lines = ['# Mermaid errors', '', '```mermaid', 'this is not a diagram', '```', '', '```kql', 'StormEvents | take 1', '```', '', '```mermaid', 'flowchart LR', '  A[Good] --> B[Diagram]', '```', ''];
        await vscode.workspace.fs.writeFile(uri, Buffer.from(lines.join(String.fromCharCode(10)), 'utf8'));
        globalThis.__mermaidErrors = { root, uri };
        await vscode.commands.executeCommand('vscode.openWith', uri, 'kusto.mdCompatEditor', { preview: false });
        return { path: uri.fsPath };
      })()
      """
    When I wait for ".toastui-editor-ww-container .ProseMirror .kw-mermaid-diagram svg" in the webview for 30 seconds
    Then I collect JSON artifact "errors-inline" from webview expression:
      """
      (async () => {
        const until = async (fn, label) => { const end = Date.now() + 15000; while (Date.now() < end) { const value = fn(); if (value) return value; await new Promise(resolve => setTimeout(resolve, 100)); } throw new Error('Timed out waiting for ' + label); };
        const section = document.querySelector('kw-markdown-section');
        const pm = document.querySelector('.toastui-editor-ww-container .ProseMirror');
        const hosts = await until(() => { const found = [...pm.querySelectorAll('.kw-mermaid-diagram')]; return found.length === 2 && found[0].classList.contains('is-error') && found[1].querySelector('svg') ? found : null; }, 'one error and one diagram');
        const [bad, good] = hosts;
        if (!(bad.textContent || '').trim()) throw new Error('The invalid diagram shows no readable error');
        if (bad.querySelector('svg')) throw new Error('The invalid diagram still shows a drawing');
        if (!bad.previousElementSibling?.querySelector('code[data-language="mermaid"]') || !good.previousElementSibling?.querySelector('code[data-language="mermaid"]')) throw new Error('A diagram is not directly under a Mermaid block');
        const kql = pm.querySelector('.toastui-editor-ww-code-block code[data-language="kql"]');
        if (!kql || kql.closest('.toastui-editor-ww-code-block').nextElementSibling?.classList.contains('kw-mermaid-diagram')) throw new Error('A non-Mermaid code block received a diagram');
        const text = section.serialize().text;
        if (!text.includes('this is not a diagram') || !text.includes('StormEvents | take 1') || !text.includes('A[Good] --> B[Diagram]')) throw new Error('The authored source was changed: ' + text);
        return { error: (bad.textContent || '').trim().slice(0, 120) };
      })()
      """
    And I take a screenshot "mermaid-md-error"
    Then I collect JSON artifact "errors-cleanup" from extension host expression "(async () => { const path = process.getBuiltinModule('node:path'); const fixture = globalThis.__mermaidErrors; const root = path.resolve(fixture.root.fsPath); const parent = path.resolve(process.env.TEMP || process.cwd()); if (path.dirname(root).toLowerCase() !== parent.toLowerCase() || !path.basename(root).startsWith('kw-mermaid-errors-')) throw new Error('Refusing to delete an unowned Mermaid fixture'); const tab = vscode.window.tabGroups.all.flatMap(group => group.tabs).find(candidate => candidate.input?.uri?.toString() === fixture.uri.toString()); if (tab && !await vscode.window.tabGroups.close(tab)) throw new Error('Could not close the exact Markdown fixture tab'); await vscode.workspace.fs.delete(fixture.root, { recursive: true, useTrash: false }); delete globalThis.__mermaidErrors; return { deleted: true }; })()"

  Scenario: A Markdown section inside a rich Kusto Workbench document shows its diagram inline
    Then I collect JSON artifact "rich-fixture" from extension host expression:
      """
      (async () => {
        const fs = process.getBuiltinModule('node:fs');
        const path = process.getBuiltinModule('node:path');
        const root = vscode.Uri.file(fs.mkdtempSync(path.join(process.env.TEMP || process.cwd(), 'kw-mermaid-rich-')));
        const uri = vscode.Uri.joinPath(root, 'diagram.mdx');
        const text = ['Notes before', '', '```mermaid', 'sequenceDiagram', '  Alice->>Bob: Hello', '```', ''].join(String.fromCharCode(10));
        await vscode.workspace.fs.writeFile(uri, Buffer.from(JSON.stringify({ kind: 'mdx', version: 1, state: { sections: [{ id: 'diagram_note', type: 'markdown', title: 'Diagram', text, expanded: true }] } }), 'utf8'));
        globalThis.__mermaidRich = { root, uri };
        await vscode.commands.executeCommand('vscode.openWith', uri, 'kusto.kqlxEditor', { preview: false });
        return { path: uri.fsPath };
      })()
      """
    When I wait for "#diagram_note .toastui-editor-ww-container .ProseMirror .kw-mermaid-diagram svg" in the webview "diagram.mdx" for 30 seconds
    Then I collect JSON artifact "rich-inline" from webview expression:
      """
      (async () => {
        const section = document.getElementById('diagram_note');
        const pm = section.querySelector('.toastui-editor-ww-container .ProseMirror');
        const diagram = pm.querySelector('.kw-mermaid-diagram');
        if (!diagram?.querySelector('svg') || !diagram.previousElementSibling?.querySelector('code[data-language="mermaid"]')) throw new Error('The diagram is not directly under its Mermaid block');
        const d = diagram.getBoundingClientRect();
        const p = pm.getBoundingClientRect();
        if (d.left < p.left - 1 || d.right > p.right + 1 || d.height < 40) throw new Error('The diagram sits outside the editor column or is empty');
        if (!(diagram.textContent || '').includes('Alice') || !(diagram.textContent || '').includes('Hello')) throw new Error('The sequence diagram does not show its labels');
        if (section.serialize().text.includes('<svg')) throw new Error('Rendered markup leaked into the document');
        return { height: Math.round(d.height) };
      })()
      """
    And I take a screenshot "mermaid-mdx-inline"
    Then I collect JSON artifact "rich-cleanup" from extension host expression "(async () => { const path = process.getBuiltinModule('node:path'); const fixture = globalThis.__mermaidRich; const root = path.resolve(fixture.root.fsPath); const parent = path.resolve(process.env.TEMP || process.cwd()); if (path.dirname(root).toLowerCase() !== parent.toLowerCase() || !path.basename(root).startsWith('kw-mermaid-rich-')) throw new Error('Refusing to delete an unowned Mermaid fixture'); const tab = vscode.window.tabGroups.all.flatMap(group => group.tabs).find(candidate => candidate.input?.uri?.toString() === fixture.uri.toString()); if (tab && !await vscode.window.tabGroups.close(tab)) throw new Error('Could not close the exact Mermaid fixture tab'); await vscode.workspace.fs.delete(fixture.root, { recursive: true, useTrash: false }); delete globalThis.__mermaidRich; return { deleted: true }; })()"
