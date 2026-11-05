Feature: Installed custom editors in the Agents file list

  Background:
    Then I collect JSON artifact "installed-agents-host" from extension host expression:
      """
      (async () => {
        const root = process.env.KW_AGENTS_TEST_ROOT;
        const port = process.env.KW_AGENTS_TEST_CDP_PORT;
        const nonce = process.env.KW_AGENTS_TEST_NONCE;
        if (!root || !port || !nonce || process.env.KW_AGENTS_EXPECTED_WINDOW !== 'agents') {
          throw new Error('Use an isolated, installed-product Agents host with explicit test identity.');
        }
        const targets = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
        const pages = targets.filter(target => target.type === 'page' && target.url.startsWith('vscode-file:'));
        if (pages.length !== 1 || !pages[0].url.endsWith('/vs/sessions/electron-browser/sessions.html')) {
          throw new Error('The test requires exactly one owned Agents main page, not a regular editor.');
        }
        const extension = vscode.extensions.getExtension('angelos-petropoulos.vscode-kusto-workbench');
        const installedRoot = vscode.Uri.joinPath(vscode.Uri.file(root), 'extensions').toString() + '/';
        if (extension && !extension.extensionUri.toString().startsWith(installedRoot)) {
          throw new Error('Workbench must be normally installed in the isolated extensions directory.');
        }
        if ((await vscode.commands.getCommands(true)).includes('kustoWorkbench.test.getCursorStatusBar')) {
          throw new Error('Development-mode Workbench bypasses the eligibility behavior under test.');
        }
        if (vscode.workspace.getConfiguration('extensions').get('supportAgentsWindow')?.['angelos-petropoulos.vscode-kusto-workbench'] !== undefined) {
          throw new Error('A product support override would bypass the eligibility behavior under test.');
        }
        const configuration = vscode.workspace.getConfiguration('kustoWorkbench');
        const preferences = Object.fromEntries(
          ['openKqlFiles', 'openCslFiles', 'openMdFiles', 'openSqlFiles']
            .map(key => [key, configuration.inspect(key)?.globalValue ?? null])
        );
        if (Object.values(preferences).some(value => value !== true)) {
          throw new Error('Prepare all four opt-ins using the real configuration controls before this routing matrix.');
        }
        await configuration.update('editing.copilotInlineCompletionsEnabled', false, vscode.ConfigurationTarget.Global);
        await vscode.workspace.getConfiguration('editor').update('inlineSuggest.enabled', false, vscode.ConfigurationTarget.Global);
        const workspace = vscode.Uri.joinPath(vscode.Uri.file(root), 'workspace');
        if (!vscode.workspace.workspaceFolders?.some(folder => folder.uri.toString() === workspace.toString())) {
          throw new Error('Select the disposable fixture folder using the Agents workspace picker first.');
        }
        const ownedTabs = vscode.window.tabGroups.all.flatMap(group => group.tabs).filter(tab =>
          (tab.input instanceof vscode.TabInputCustom || tab.input instanceof vscode.TabInputText)
          && tab.input.uri.toString().startsWith(workspace.toString() + '/')
        );
        if (ownedTabs.some(tab => tab.isDirty)) throw new Error('A previous fixture is still dirty.');
        if (ownedTabs.length && !await vscode.window.tabGroups.close(ownedTabs)) {
          throw new Error('Could not close the exact owned fixture tabs.');
        }
        const fixtures = [
          ['agent-report.kqlx', JSON.stringify({ version: 1, kind: 'kqlx', state: { sections: [
            { id: 'query_agents_kqlx', type: 'query', query: 'print AgentsWindowProbe=1' }
          ] } }) + '\n'],
          ['agent-report.mdx', JSON.stringify({ version: 1, kind: 'mdx', state: { sections: [
            { id: 'markdown_agents_mdx', type: 'markdown', text: '# Agents Markdown notebook\n\nRevision one.' }
          ] } }) + '\n'],
          ['agent-report.sqlx', JSON.stringify({ version: 1, kind: 'sqlx', state: { sections: [
            { id: 'sql_agents_sqlx', type: 'sql', query: 'SELECT 1 AS AgentsWindowProbe' }
          ] } }) + '\n'],
          ['agent-query.kql', 'print AgentsKqlProbe=1\n'],
          ['agent-query.csl', 'print AgentsCslProbe=1\n'],
          ['agent-query.sql', 'SELECT 1 AS AgentsSqlProbe\n'],
          ['agent-notes.md', '# Agents Markdown document\n\nRevision one.\n'],
          ['linked-query.kql', 'print AgentsLinked=1\n'],
          ['linked-query.sql', 'SELECT 1 AS AgentsLinked\n'],
          ['linked-query.kql.json', JSON.stringify({ kind: 'kqlx', version: 1, state: { sections: [
            { id: 'linked_primary', type: 'query', linkedQueryPath: 'linked-query.kql', expanded: true },
            { id: 'linked_note', type: 'markdown', text: 'Agents metadata one.' }
          ] } }) + '\n'],
          ['linked-query.sql.json', JSON.stringify({ kind: 'sqlx', version: 1, state: { sections: [
            { id: 'linked_primary', type: 'sql', linkedQueryPath: 'linked-query.sql', expanded: true },
            { id: 'linked_note', type: 'markdown', text: 'Agents metadata one.' }
          ] } }) + '\n'],
          ['agent-original.kql', 'print AgentsOriginal=1\n'],
          ['unrelated.json', '{"probe":"ordinary JSON"}\n']
        ];
        for (const [name, content] of fixtures) {
          const uri = vscode.Uri.joinPath(workspace, name);
          let previous;
          try {
            previous = new TextDecoder().decode(await vscode.workspace.fs.readFile(uri));
          } catch (error) {
            if (error.code !== 'FileNotFound') throw error;
          }
          if (previous !== content) {
            await vscode.workspace.fs.writeFile(uri, new TextEncoder().encode(content));
          }
        }
        const fixtureContents = new Map(fixtures);
        const openingDefinitions = [
          ['openKqlFiles', '*.kql', 'kusto.kqlCompatEditor'],
          ['openCslFiles', '*.csl', 'kusto.kqlCompatEditor'],
          ['openMdFiles', '*.md', 'kusto.mdCompatEditor'],
          ['openSqlFiles', '*.sql', 'kusto.sqlCompatEditor'],
        ];
        const initialDiffAssociations = vscode.workspace.getConfiguration('workbench').inspect('diffEditorAssociations')?.globalValue ?? null;
        const fixtureUri = name => {
          if (!fixtureContents.has(name)) throw new Error('Unknown owned fixture: ' + name);
          return vscode.Uri.joinPath(workspace, name);
        };
        globalThis.__agentsFixture = {
          reveal: async name => {
            const uri = fixtureUri(name);
            const tabs = vscode.window.tabGroups.all.flatMap(group => group.tabs).filter(tab =>
              (tab.input instanceof vscode.TabInputCustom || tab.input instanceof vscode.TabInputText)
              && tab.input.uri.toString().startsWith(workspace.toString() + '/')
            );
            if (tabs.some(tab => tab.isDirty)) throw new Error('Refusing to close a dirty fixture: ' + name);
            if (tabs.length && !await vscode.window.tabGroups.close(tabs)) throw new Error('Exact fixture close failed.');
            if (tabs.length) await new Promise(resolve => setTimeout(resolve, 1000));
            await vscode.commands.executeCommand('revealInExplorer', uri);
            return { uri: uri.toString() };
          },
          editor: async (name, requested) => {
            const uri = fixtureUri(name);
            let expected = requested;
            if (requested === 'native') {
              const pattern = '*' + name.slice(name.lastIndexOf('.'));
              const associations = vscode.workspace.getConfiguration('workbench').get('editorAssociations') ?? {};
              const association = associations[pattern] ?? 'default';
              if (openingDefinitions.some(([, , viewType]) => viewType === association)) {
                throw new Error('The prepared native association still selects Workbench.');
              }
              expected = association === 'default' ? 'text' : association;
            }
            const deadline = Date.now() + 10000;
            while (Date.now() < deadline) {
              const tab = vscode.window.tabGroups.activeTabGroup.activeTab;
              const input = tab?.input;
              if ((input instanceof vscode.TabInputCustom || input instanceof vscode.TabInputText)
                && input.uri.toString() === uri.toString()) {
                const actual = input instanceof vscode.TabInputCustom ? input.viewType : 'text';
                if (actual !== expected) throw new Error(name + ' selected ' + actual + ', expected ' + expected);
                return { uri: uri.toString(), viewType: actual, dirty: tab.isDirty };
              }
              await new Promise(resolve => setTimeout(resolve, 50));
            }
            throw new Error('The real file-list action did not open ' + name);
          },
          preferences: async expected => {
            if (Object.keys(expected).length !== 4) throw new Error('Assert all four independent preferences.');
            const deadline = Date.now() + 10000;
            while (Date.now() < deadline) {
              const configuration = vscode.workspace.getConfiguration('kustoWorkbench');
              const workbench = vscode.workspace.getConfiguration('workbench');
              const associations = workbench.inspect('editorAssociations')?.globalValue ?? {};
              const values = Object.fromEntries(openingDefinitions.map(([key]) => [key, configuration.inspect(key)?.globalValue]));
              const matches = openingDefinitions.every(([key, pattern, viewType]) =>
                values[key] === expected[key] && (expected[key] ? associations[pattern] === viewType : associations[pattern] !== viewType)
              );
              const setupOpen = vscode.window.tabGroups.all.some(group => group.tabs.some(tab => tab.label === 'Configure Kusto Workbench'));
              if (matches && !setupOpen) {
                const disk = JSON.parse(new TextDecoder().decode(await vscode.workspace.fs.readFile(
                  vscode.Uri.joinPath(vscode.Uri.file(root), 'user-data', 'User', 'settings.json')
                )));
                for (const [key, value] of Object.entries(expected)) {
                  if (disk['kustoWorkbench.' + key] !== value) throw new Error('Preference is not durable: ' + key);
                }
                if (JSON.stringify(workbench.inspect('diffEditorAssociations')?.globalValue ?? null) !== JSON.stringify(initialDiffAssociations)) {
                  throw new Error('File preferences changed unrelated diff associations.');
                }
                return { values, associations };
              }
              await new Promise(resolve => setTimeout(resolve, 50));
            }
            throw new Error('File preference controls did not settle their exact settings and associations.');
          },
          saved: async (name, expected) => {
            const uri = fixtureUri(name);
            const rich = /\.(kqlx|mdx|sqlx)$/.test(name);
            const initial = rich ? JSON.parse(fixtureContents.get(name)) : undefined;
            const field = initial?.kind === 'mdx' ? 'text' : 'query';
            const deadline = Date.now() + 10000;
            let observed;
            while (Date.now() < deadline) {
              const document = vscode.workspace.textDocuments.find(candidate => candidate.uri.toString() === uri.toString());
              const text = new TextDecoder().decode(await vscode.workspace.fs.readFile(uri));
              const file = rich ? JSON.parse(text) : undefined;
              const section = file?.state?.sections?.[0];
              const content = rich ? section?.[field] : text;
              const identityMatches = !rich || (file.kind === initial.kind && file.state.sections.length === 1
                && section?.id === initial.state.sections[0].id && section?.type === initial.state.sections[0].type);
              observed = { dirty: document?.isDirty ?? null, content, identityMatches };
              if (document && !document.isDirty && document.getText() === text && content === expected && identityMatches) {
                return { uri: uri.toString(), content, dirty: false, bytes: new TextEncoder().encode(text).length };
              }
              await new Promise(resolve => setTimeout(resolve, 50));
            }
            throw new Error('Native Save did not settle exact source and identity for ' + name + ': ' + JSON.stringify(observed));
          },
          sidecar: async (name, kind, expected) => {
            const uri = fixtureUri(name + '.json');
            const deadline = Date.now() + 10000;
            while (Date.now() < deadline) {
              const file = JSON.parse(new TextDecoder().decode(await vscode.workspace.fs.readFile(uri)));
              const [primary, note] = file.state.sections;
              if (file.kind === kind && file.state.sections.length === 2
                && primary.id === 'linked_primary' && primary.linkedQueryPath === name
                && note.id === 'linked_note' && note.type === 'markdown' && note.text === expected) {
                return { uri: uri.toString(), kind: file.kind, linkedQueryPath: primary.linkedQueryPath, text: note.text };
              }
              await new Promise(resolve => setTimeout(resolve, 50));
            }
            throw new Error('Linked companion metadata did not persist for ' + name);
          },
        };
        return {
          nonce, version: vscode.version, window: pages[0].url, preferences,
          extensionPath: extension?.extensionUri.fsPath ?? null,
          capability: extension?.packageJSON.capabilities?.agentsWindow?.supported ?? null
        };
      })()
      """

  Scenario Outline: Opening <filename> from the Agents Explorer selects the existing Workbench editor
    Then I collect JSON artifact "reveal-<filename>" from extension host expression "(async () => { const uri = vscode.Uri.joinPath(vscode.Uri.file(process.env.KW_AGENTS_TEST_ROOT), 'workspace', '<filename>'); await vscode.commands.executeCommand('revealInExplorer', uri); return { uri: uri.toString() }; })()"
    When I execute command "sessions.files.explorer.focus"
    And I press "Enter"
    Then I collect JSON artifact "opened-<filename>" from extension host expression "(async () => { const expected = vscode.Uri.joinPath(vscode.Uri.file(process.env.KW_AGENTS_TEST_ROOT), 'workspace', '<filename>'); const deadline = Date.now() + 10000; while (Date.now() < deadline) { const tab = vscode.window.tabGroups.activeTabGroup.activeTab; const input = tab?.input; if ((input instanceof vscode.TabInputCustom || input instanceof vscode.TabInputText) && input.uri.toString() === expected.toString()) return { uri: input.uri.toString(), actualEditor: input instanceof vscode.TabInputCustom ? input.viewType : 'text', dirty: tab.isDirty }; await new Promise(resolve => setTimeout(resolve, 50)); } throw new Error('The expected file did not open from the actual Agents Explorer: <filename>'); })()"
    And I take a focus-free screenshot of window "Agents" as "<filename>-routing"
    Then I collect JSON artifact "editor-<filename>" from extension host expression "(() => { const tab = vscode.window.tabGroups.activeTabGroup.activeTab; if (!(tab?.input instanceof vscode.TabInputCustom) || tab.input.viewType !== '<viewType>') { const actual = tab?.input instanceof vscode.TabInputText ? 'text' : tab?.input?.viewType ?? 'unknown'; throw new Error('Opening <filename> from the Agents file list must select <viewType>; actual editor is ' + actual); } if (tab.isDirty) throw new Error('Opening the fixture unexpectedly dirtied its document.'); return { uri: tab.input.uri.toString(), viewType: tab.input.viewType, dirty: tab.isDirty }; })()"
    When I wait for "<section>" in the webview "<filename>" for 30 seconds
    And I wait for "<content>" in the webview "<filename>" for 30 seconds
    Then element "<content>" should have text "<text>"
    And I take a focus-free screenshot of window "Agents" as "<filename>-rendered"

    Examples:
      | filename          | viewType              | section             | content                     | text                     |
      | agent-report.kqlx | kusto.kqlxEditor      | kw-query-section    | .view-lines                 | AgentsWindowProbe        |
      | agent-report.mdx  | kusto.kqlxEditor      | kw-markdown-section | .toastui-editor-contents h1  | Agents Markdown notebook |
      | agent-report.sqlx | kusto.kqlxEditor      | kw-sql-section      | .view-lines                 | AgentsWindowProbe        |
      | agent-query.kql   | kusto.kqlCompatEditor | kw-query-section    | .view-lines                 | AgentsKqlProbe           |
      | agent-query.csl   | kusto.kqlCompatEditor | kw-query-section    | .view-lines                 | AgentsCslProbe           |
      | agent-query.sql   | kusto.sqlCompatEditor | kw-sql-section      | .view-lines                 | AgentsSqlProbe           |
      | agent-notes.md    | kusto.mdCompatEditor  | kw-markdown-section | .toastui-editor-contents h1  | Agents Markdown document |

  Scenario Outline: Query edits in <filename> survive native Save and Explorer reopen
    Then I collect JSON artifact "edit-reveal-<filename>" from extension host expression "globalThis.__agentsFixture.reveal('<filename>')"
    When I execute command "sessions.files.explorer.focus"
    And I press "Enter"
    And I wait for "<section> .monaco-editor textarea.inputarea" in the webview "<filename>" for 30 seconds
    And I focus "<section> .monaco-editor textarea.inputarea" in the webview
    And I press "Ctrl+A"
    And I type "<first>"
    Then I collect JSON artifact "first-live-<filename>" from webview expression "(() => { const state = document.querySelector('<section>')?.serialize(); if (state?.query !== '<first>') throw new Error('Real query input did not reach the section: ' + JSON.stringify(state)); return { query: state.query }; })()"
    When I press "Ctrl+S"
    Then I collect JSON artifact "first-save-<filename>" from extension host expression "globalThis.__agentsFixture.saved('<filename>', '<first>')"
    And I collect JSON artifact "reopen-<filename>" from extension host expression "globalThis.__agentsFixture.reveal('<filename>')"
    When I execute command "sessions.files.explorer.focus"
    And I press "Enter"
    And I wait for "<section> .monaco-editor textarea.inputarea" in the webview "<filename>" for 30 seconds
    Then I collect JSON artifact "restored-<filename>" from webview expression "(() => { const state = document.querySelector('<section>')?.serialize(); if (state?.query !== '<first>') throw new Error('Reopened query did not retain the first edit: ' + JSON.stringify(state)); return { query: state.query }; })()"
    When I focus "<section> .monaco-editor textarea.inputarea" in the webview
    And I press "Ctrl+A"
    And I type "<second>"
    Then I collect JSON artifact "second-live-<filename>" from webview expression "(() => { const state = document.querySelector('<section>')?.serialize(); if (state?.query !== '<second>') throw new Error('Post-reopen typing did not reach the section: ' + JSON.stringify(state)); return { query: state.query }; })()"
    When I press "Ctrl+S"
    Then I collect JSON artifact "second-save-<filename>" from extension host expression "globalThis.__agentsFixture.saved('<filename>', '<second>')"
    And I take a focus-free screenshot of window "Agents" as "<filename>-second-save"

    Examples:
      | filename          | section          | first                      | second                     |
      | agent-report.kqlx | kw-query-section | print AgentsRoundtrip=1     | print AgentsRoundtrip=2     |
      | agent-report.sqlx | kw-sql-section   | SELECT 1 AS AgentsRoundtrip | SELECT 2 AS AgentsRoundtrip |
      | agent-query.kql   | kw-query-section | print AgentsRoundtrip=1     | print AgentsRoundtrip=2     |
      | agent-query.csl   | kw-query-section | print AgentsRoundtrip=1     | print AgentsRoundtrip=2     |
      | agent-query.sql   | kw-sql-section   | SELECT 1 AS AgentsRoundtrip | SELECT 2 AS AgentsRoundtrip |

  Scenario Outline: Markdown edits in <filename> survive native Save and Explorer reopen
    Then I collect JSON artifact "edit-reveal-<filename>" from extension host expression "globalThis.__agentsFixture.reveal('<filename>')"
    When I execute command "sessions.files.explorer.focus"
    And I press "Enter"
    And I wait for "kw-markdown-section" in the webview "<filename>" for 30 seconds
    And I click ".md-mode-btn[aria-label='Markdown']" in the webview
    And I wait for ".toastui-editor-md-container .ProseMirror" in the webview for 30 seconds
    And I focus ".toastui-editor-md-container .ProseMirror" in the webview
    And I press "Ctrl+A"
    And I type "Agents markdown revision one."
    Then I collect JSON artifact "first-live-<filename>" from webview expression "(() => { const state = document.querySelector('kw-markdown-section')?.serialize(); if (state?.text !== 'Agents markdown revision one.') throw new Error('Real Markdown input did not reach the section: ' + JSON.stringify(state)); return { text: state.text }; })()"
    When I press "Ctrl+S"
    Then I collect JSON artifact "first-save-<filename>" from extension host expression "globalThis.__agentsFixture.saved('<filename>', 'Agents markdown revision one.')"
    And I collect JSON artifact "reopen-<filename>" from extension host expression "globalThis.__agentsFixture.reveal('<filename>')"
    When I execute command "sessions.files.explorer.focus"
    And I press "Enter"
    And I wait for "kw-markdown-section" in the webview "<filename>" for 30 seconds
    Then I collect JSON artifact "restored-<filename>" from webview expression "(() => { const state = document.querySelector('kw-markdown-section')?.serialize(); if (state?.text !== 'Agents markdown revision one.') throw new Error('Reopened Markdown lost its edit: ' + JSON.stringify(state)); return { text: state.text }; })()"
    When I click ".md-mode-btn[aria-label='Markdown']" in the webview
    And I wait for ".toastui-editor-md-container .ProseMirror" in the webview for 30 seconds
    And I focus ".toastui-editor-md-container .ProseMirror" in the webview
    And I press "Ctrl+A"
    And I type "Agents markdown revision two."
    Then I collect JSON artifact "second-live-<filename>" from webview expression "(() => { const state = document.querySelector('kw-markdown-section')?.serialize(); if (state?.text !== 'Agents markdown revision two.') throw new Error('Post-reopen Markdown input was lost: ' + JSON.stringify(state)); return { text: state.text }; })()"
    When I press "Ctrl+S"
    Then I collect JSON artifact "second-save-<filename>" from extension host expression "globalThis.__agentsFixture.saved('<filename>', 'Agents markdown revision two.')"
    And I take a focus-free screenshot of window "Agents" as "<filename>-second-save"

    Examples:
      | filename         |
      | agent-report.mdx |
      | agent-notes.md   |

  Scenario: File preferences remain independent and manual Open With does not change the default
    When I start command "kusto.configureFirstLaunchSetup"
    And I wait for "kw-first-launch-setup" in the webview for 30 seconds
    And I click "#file-openKqlFiles" in the webview
    And I click "#file-openSqlFiles" in the webview
    And I click "[data-testid='first-launch-save']" in the webview
    Then I collect JSON artifact "mixed-preferences" from extension host expression "globalThis.__agentsFixture.preferences({openKqlFiles:false,openCslFiles:true,openMdFiles:true,openSqlFiles:false})"
    And I collect JSON artifact "disabled-kql" from extension host expression "globalThis.__agentsFixture.reveal('agent-query.kql')"
    When I execute command "sessions.files.explorer.focus"
    And I press "Enter"
    Then I collect JSON artifact "disabled-kql-editor" from extension host expression "globalThis.__agentsFixture.editor('agent-query.kql','native')"
    And I collect JSON artifact "independent-csl" from extension host expression "globalThis.__agentsFixture.reveal('agent-query.csl')"
    When I execute command "sessions.files.explorer.focus"
    And I press "Enter"
    Then I collect JSON artifact "independent-csl-editor" from extension host expression "globalThis.__agentsFixture.editor('agent-query.csl','kusto.kqlCompatEditor')"
    And I collect JSON artifact "disabled-sql" from extension host expression "globalThis.__agentsFixture.reveal('agent-query.sql')"
    When I execute command "sessions.files.explorer.focus"
    And I press "Enter"
    Then I collect JSON artifact "disabled-sql-editor" from extension host expression "globalThis.__agentsFixture.editor('agent-query.sql','native')"
    When I start command "kusto.configureFirstLaunchSetup"
    And I wait for "kw-first-launch-setup" in the webview for 30 seconds
    And I click "#file-openKqlFiles" in the webview
    And I click "#file-openCslFiles" in the webview
    And I click "#file-openMdFiles" in the webview
    And I click "#file-openSqlFiles" in the webview
    And I click "[data-testid='first-launch-save']" in the webview
    Then I collect JSON artifact "reverse-preferences" from extension host expression "globalThis.__agentsFixture.preferences({openKqlFiles:true,openCslFiles:false,openMdFiles:false,openSqlFiles:true})"
    And I collect JSON artifact "disabled-csl" from extension host expression "globalThis.__agentsFixture.reveal('agent-query.csl')"
    When I execute command "sessions.files.explorer.focus"
    And I press "Enter"
    Then I collect JSON artifact "disabled-csl-editor" from extension host expression "globalThis.__agentsFixture.editor('agent-query.csl','native')"
    And I collect JSON artifact "independent-kql" from extension host expression "globalThis.__agentsFixture.reveal('agent-query.kql')"
    When I execute command "sessions.files.explorer.focus"
    And I press "Enter"
    Then I collect JSON artifact "independent-kql-editor" from extension host expression "globalThis.__agentsFixture.editor('agent-query.kql','kusto.kqlCompatEditor')"
    And I collect JSON artifact "reenabled-sql" from extension host expression "globalThis.__agentsFixture.reveal('agent-query.sql')"
    When I execute command "sessions.files.explorer.focus"
    And I press "Enter"
    Then I collect JSON artifact "reenabled-sql-editor" from extension host expression "globalThis.__agentsFixture.editor('agent-query.sql','kusto.sqlCompatEditor')"
    And I collect JSON artifact "prepare-native-markdown" from extension host expression:
      """
      (async () => {
        if (vscode.workspace.getConfiguration('kustoWorkbench').get('openMdFiles') !== false) {
          throw new Error('Prepare the prior native mapping only while the Markdown preference is off.');
        }
        const configuration = vscode.workspace.getConfiguration('workbench');
        const associations = { ...(configuration.inspect('editorAssociations')?.globalValue ?? {}) };
        delete associations['*.md'];
        await configuration.update('editorAssociations', associations, vscode.ConfigurationTarget.Global);
        return globalThis.__agentsFixture.reveal('agent-notes.md');
      })()
      """
    When I execute command "sessions.files.explorer.focus"
    And I press "Enter"
    Then I collect JSON artifact "native-markdown-editor" from extension host expression "globalThis.__agentsFixture.editor('agent-notes.md','native')"
    And I take a focus-free screenshot of window "Agents" as "native-markdown-default"
    When I start command "workbench.action.reopenWithEditor"
    Then I wait for QuickInput item "Kusto Markdown (.md)"
    When I select "Kusto Markdown (.md)" from the QuickInput
    Then I collect JSON artifact "manual-open-with" from extension host expression "globalThis.__agentsFixture.editor('agent-notes.md','kusto.mdCompatEditor')"
    And I collect JSON artifact "manual-open-with-keeps-preferences" from extension host expression "globalThis.__agentsFixture.preferences({openKqlFiles:true,openCslFiles:false,openMdFiles:false,openSqlFiles:true})"
    When I wait for "kw-markdown-section" in the webview "agent-notes.md" for 30 seconds
    Then I take a focus-free screenshot of window "Agents" as "manual-open-with-workbench"
    And I collect JSON artifact "reopen-after-manual-choice" from extension host expression "globalThis.__agentsFixture.reveal('agent-notes.md')"
    When I execute command "sessions.files.explorer.focus"
    And I press "Enter"
    Then I collect JSON artifact "manual-choice-was-one-off" from extension host expression "globalThis.__agentsFixture.editor('agent-notes.md','native')"
    When I start command "kusto.configureFirstLaunchSetup"
    And I wait for "kw-first-launch-setup" in the webview for 30 seconds
    And I click "#file-openCslFiles" in the webview
    And I click "#file-openMdFiles" in the webview
    And I click "[data-testid='first-launch-save']" in the webview
    Then I collect JSON artifact "all-preferences-restored" from extension host expression "globalThis.__agentsFixture.preferences({openKqlFiles:true,openCslFiles:true,openMdFiles:true,openSqlFiles:true})"
    When I start command "kusto.configureFirstLaunchSetup"
    And I wait for "kw-first-launch-setup" in the webview for 30 seconds
    And I click "#file-openMdFiles" in the webview
    And I click "[data-testid='first-launch-save']" in the webview
    Then I collect JSON artifact "markdown-disabled-again" from extension host expression "globalThis.__agentsFixture.preferences({openKqlFiles:true,openCslFiles:true,openMdFiles:false,openSqlFiles:true})"
    And I collect JSON artifact "native-mapping-restored" from extension host expression "(() => { const associations = vscode.workspace.getConfiguration('workbench').inspect('editorAssociations')?.globalValue ?? {}; if (Object.hasOwn(associations, '*.md')) throw new Error('The originally absent Markdown mapping was not removed.'); return { globalAssociationAbsent: true }; })()"
    And I collect JSON artifact "reopen-restored-native" from extension host expression "globalThis.__agentsFixture.reveal('agent-notes.md')"
    When I execute command "sessions.files.explorer.focus"
    And I press "Enter"
    Then I collect JSON artifact "restored-native-editor" from extension host expression "globalThis.__agentsFixture.editor('agent-notes.md','native')"
    When I start command "kusto.configureFirstLaunchSetup"
    And I wait for "kw-first-launch-setup" in the webview for 30 seconds
    And I click "#file-openMdFiles" in the webview
    And I click "[data-testid='first-launch-save']" in the webview
    Then I collect JSON artifact "final-preferences" from extension host expression "globalThis.__agentsFixture.preferences({openKqlFiles:true,openCslFiles:true,openMdFiles:true,openSqlFiles:true})"

  Scenario: Changing the default preserves a dirty editor and applies on the next file-list open
    Then I collect JSON artifact "dirty-reveal" from extension host expression "globalThis.__agentsFixture.reveal('agent-query.kql')"
    When I execute command "sessions.files.explorer.focus"
    And I press "Enter"
    And I wait for "kw-query-section .monaco-editor textarea.inputarea" in the webview "agent-query.kql" for 30 seconds
    And I focus "kw-query-section .monaco-editor textarea.inputarea" in the webview
    And I press "Ctrl+A"
    And I type "print AgentsDirty=1"
    Then I collect JSON artifact "dirty-input" from webview expression "(() => { const state = document.querySelector('kw-query-section')?.serialize(); if (state?.query !== 'print AgentsDirty=1') throw new Error('Dirty input was not applied.'); return { query: state.query }; })()"
    When I start command "kusto.configureFirstLaunchSetup"
    And I wait for "kw-first-launch-setup" in the webview for 30 seconds
    And I click "#file-openKqlFiles" in the webview
    And I click "[data-testid='first-launch-save']" in the webview
    Then I collect JSON artifact "dirty-preference-disabled" from extension host expression "globalThis.__agentsFixture.preferences({openKqlFiles:false,openCslFiles:true,openMdFiles:true,openSqlFiles:true})"
    And I collect JSON artifact "dirty-editor-preserved" from extension host expression:
      """
      (async () => {
        const uri = vscode.Uri.joinPath(vscode.Uri.file(process.env.KW_AGENTS_TEST_ROOT), 'workspace', 'agent-query.kql');
        const tab = vscode.window.tabGroups.all.flatMap(group => group.tabs).find(candidate =>
          candidate.input instanceof vscode.TabInputCustom && candidate.input.uri.toString() === uri.toString()
        );
        const document = vscode.workspace.textDocuments.find(candidate => candidate.uri.toString() === uri.toString());
        const disk = new TextDecoder().decode(await vscode.workspace.fs.readFile(uri));
        if (tab?.input.viewType !== 'kusto.kqlCompatEditor' || !tab.isDirty || !document?.isDirty
          || document.getText() !== 'print AgentsDirty=1' || disk !== 'print AgentsKqlProbe=1\n') {
          throw new Error('Changing the default replaced, saved, or discarded the dirty document.');
        }
        return { uri: uri.toString(), viewType: tab.input.viewType, dirty: true, source: document.getText() };
      })()
      """
    When I wait for "kw-query-section .monaco-editor textarea.inputarea" in the webview "agent-query.kql" for 30 seconds
    And I focus "kw-query-section .monaco-editor textarea.inputarea" in the webview
    And I press "Ctrl+S"
    Then I collect JSON artifact "dirty-edit-saved" from extension host expression "globalThis.__agentsFixture.saved('agent-query.kql','print AgentsDirty=1')"
    And I collect JSON artifact "dirty-file-reopen" from extension host expression "globalThis.__agentsFixture.reveal('agent-query.kql')"
    When I execute command "sessions.files.explorer.focus"
    And I press "Enter"
    Then I collect JSON artifact "new-default-on-reopen" from extension host expression "globalThis.__agentsFixture.editor('agent-query.kql','native')"
    When I start command "kusto.configureFirstLaunchSetup"
    And I wait for "kw-first-launch-setup" in the webview for 30 seconds
    And I click "#file-openKqlFiles" in the webview
    And I click "[data-testid='first-launch-save']" in the webview
    Then I collect JSON artifact "dirty-case-preferences-restored" from extension host expression "globalThis.__agentsFixture.preferences({openKqlFiles:true,openCslFiles:true,openMdFiles:true,openSqlFiles:true})"
    And I collect JSON artifact "dirty-file-reenabled" from extension host expression "globalThis.__agentsFixture.reveal('agent-query.kql')"
    When I execute command "sessions.files.explorer.focus"
    And I press "Enter"
    And I wait for "kw-query-section .monaco-editor textarea.inputarea" in the webview "agent-query.kql" for 30 seconds
    Then I collect JSON artifact "dirty-edit-restored" from webview expression "(() => { const state = document.querySelector('kw-query-section')?.serialize(); if (state?.query !== 'print AgentsDirty=1') throw new Error('Saved edit was not restored.'); return { query: state.query }; })()"
    When I focus "kw-query-section .monaco-editor textarea.inputarea" in the webview
    And I press "Ctrl+A"
    And I type "print AgentsDirty=2"
    And I press "Ctrl+S"
    Then I collect JSON artifact "dirty-case-second-save" from extension host expression "globalThis.__agentsFixture.saved('agent-query.kql','print AgentsDirty=2')"
    And I take a focus-free screenshot of window "Agents" as "dirty-default-transition"

  Scenario Outline: Existing linked <filename> files retain source and companion metadata across reopen
    Then I collect JSON artifact "linked-reveal-<filename>" from extension host expression "globalThis.__agentsFixture.reveal('<filename>')"
    When I execute command "sessions.files.explorer.focus"
    And I press "Enter"
    And I wait for "<section> .monaco-editor textarea.inputarea" in the webview "<filename>" for 30 seconds
    And I focus "<section> .monaco-editor textarea.inputarea" in the webview
    And I press "Ctrl+A"
    And I type "<query>"
    And I scroll "kw-markdown-section" into view
    And I click ".md-mode-btn[aria-label='Markdown']" in the webview
    And I wait for ".toastui-editor-md-container .ProseMirror" in the webview for 30 seconds
    And I focus ".toastui-editor-md-container .ProseMirror" in the webview
    And I press "Ctrl+A"
    And I type "Agents metadata two."
    Then I collect JSON artifact "linked-live-<filename>" from webview expression "(() => { const query = document.querySelector('<section>')?.serialize().query; const text = document.querySelector('kw-markdown-section')?.serialize().text; if (query !== '<query>' || text !== 'Agents metadata two.') throw new Error('Linked source or metadata input was lost.'); return { query, text }; })()"
    When I press "Ctrl+S"
    Then I collect JSON artifact "linked-source-saved-<filename>" from extension host expression "globalThis.__agentsFixture.saved('<filename>','<query>')"
    And I collect JSON artifact "linked-companion-saved-<filename>" from extension host expression "globalThis.__agentsFixture.sidecar('<filename>','<kind>','Agents metadata two.')"
    And I collect JSON artifact "linked-reopen-<filename>" from extension host expression "globalThis.__agentsFixture.reveal('<filename>')"
    When I execute command "sessions.files.explorer.focus"
    And I press "Enter"
    And I wait for "kw-markdown-section" in the webview "<filename>" for 30 seconds
    Then I collect JSON artifact "linked-restored-<filename>" from webview expression "(() => { const query = document.querySelector('<section>')?.serialize().query; const text = document.querySelector('kw-markdown-section')?.serialize().text; if (query !== '<query>' || text !== 'Agents metadata two.') throw new Error('Reopened linked content was not restored.'); return { query, text }; })()"
    When I scroll "kw-markdown-section" into view
    And I click ".md-mode-btn[aria-label='Markdown']" in the webview
    And I wait for ".toastui-editor-md-container .ProseMirror" in the webview for 30 seconds
    And I focus ".toastui-editor-md-container .ProseMirror" in the webview
    And I press "Ctrl+A"
    And I type "Agents metadata three."
    And I press "Ctrl+S"
    Then I collect JSON artifact "linked-source-unchanged-<filename>" from extension host expression "globalThis.__agentsFixture.saved('<filename>','<query>')"
    And I collect JSON artifact "linked-metadata-only-save-<filename>" from extension host expression "globalThis.__agentsFixture.sidecar('<filename>','<kind>','Agents metadata three.')"
    And I take a focus-free screenshot of window "Agents" as "<filename>-metadata-only-save"

    Examples:
      | filename         | section          | kind | query                    |
      | linked-query.kql | kw-query-section | kqlx | print AgentsLinked=2     |
      | linked-query.sql | kw-sql-section   | sqlx | SELECT 2 AS AgentsLinked |

  Scenario: Native preview, explicit diff associations, and unrelated JSON retain their normal routing
    Then I collect JSON artifact "preview-setup" from extension host expression:
      """
      (async () => {
        const uri = vscode.Uri.joinPath(vscode.Uri.file(process.env.KW_AGENTS_TEST_ROOT), 'workspace', 'agent-query.kql');
        await vscode.commands.executeCommand('vscode.open', uri, { preview: true });
        const tab = vscode.window.tabGroups.activeTabGroup.activeTab;
        if (!(tab?.input instanceof vscode.TabInputCustom) || tab.input.viewType !== 'kusto.kqlCompatEditor'
          || tab.input.uri.toString() !== uri.toString() || !tab.isPreview) {
          throw new Error('The prepared native preview did not use the normal Workbench association.');
        }
        return { uri: uri.toString(), viewType: tab.input.viewType, preview: true };
      })()
      """
    When I execute command "workbench.action.keepEditor"
    Then I collect JSON artifact "preview-pinned" from extension host expression "(() => { const tab = vscode.window.tabGroups.activeTabGroup.activeTab; if (!(tab?.input instanceof vscode.TabInputCustom) || tab.input.viewType !== 'kusto.kqlCompatEditor' || tab.isPreview || tab.isDirty) throw new Error('Keep Open changed editor identity or source.'); return { viewType: tab.input.viewType, preview: false, dirty: false }; })()"
    And I collect JSON artifact "native-diff-scope" from extension host expression:
      """
      (async () => {
        const root = vscode.Uri.joinPath(vscode.Uri.file(process.env.KW_AGENTS_TEST_ROOT), 'workspace');
        const original = vscode.Uri.joinPath(root, 'agent-original.kql');
        const modified = vscode.Uri.joinPath(root, 'agent-query.kql');
        const configuration = vscode.workspace.getConfiguration('workbench');
        const previous = configuration.inspect('diffEditorAssociations')?.globalValue;
        globalThis.__agentsDiffBefore = previous;
        await configuration.update('diffEditorAssociations', { ...(previous ?? {}), '*.kql': 'default' }, vscode.ConfigurationTarget.Global);
        const originalBytes = await vscode.workspace.fs.readFile(original);
        const modifiedBytes = await vscode.workspace.fs.readFile(modified);
        await vscode.commands.executeCommand('vscode.diff', original, modified, 'Agents association scope');
        const tab = vscode.window.tabGroups.activeTabGroup.activeTab;
        if (!(tab?.input instanceof vscode.TabInputTextDiff)
          || tab.input.original.toString() !== original.toString() || tab.input.modified.toString() !== modified.toString()) {
          throw new Error('The explicit native diff association was not respected.');
        }
        for (const [uri, expected] of [[original, originalBytes], [modified, modifiedBytes]]) {
          const actual = await vscode.workspace.fs.readFile(uri);
          if (actual.length !== expected.length || actual.some((value, index) => value !== expected[index])) {
            throw new Error('Opening the review diff changed source bytes.');
          }
        }
        return { original: original.toString(), modified: modified.toString(), nativeTextDiff: true };
      })()
      """
    And I take a focus-free screenshot of window "Agents" as "native-diff-association"
    And I collect JSON artifact "restore-diff-scope" from extension host expression:
      """
      (async () => {
        const root = vscode.Uri.joinPath(vscode.Uri.file(process.env.KW_AGENTS_TEST_ROOT), 'workspace').toString() + '/';
        const tabs = vscode.window.tabGroups.all.flatMap(group => group.tabs).filter(tab =>
          tab.input instanceof vscode.TabInputTextDiff && tab.input.original.toString().startsWith(root)
          && tab.input.modified.toString().startsWith(root)
        );
        if (tabs.some(tab => tab.isDirty) || !await vscode.window.tabGroups.close(tabs)) throw new Error('Exact diff cleanup failed.');
        await vscode.workspace.getConfiguration('workbench').update('diffEditorAssociations', globalThis.__agentsDiffBefore, vscode.ConfigurationTarget.Global);
        return globalThis.__agentsFixture.reveal('unrelated.json');
      })()
      """
    When I execute command "sessions.files.explorer.focus"
    And I press "Enter"
    Then I collect JSON artifact "unrelated-json-editor" from extension host expression "globalThis.__agentsFixture.editor('unrelated.json','text')"
    And I take a focus-free screenshot of window "Agents" as "unrelated-json-stays-native"
