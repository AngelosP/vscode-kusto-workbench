# Change Log

All notable changes to the "vscode-kusto-workbench" extension will be documented in this file.
Check [Keep a Changelog](http://keepachangelog.com/) for recommendations on how to structure this file.

## [5.2.0] - Unreleased

* Mermaid diagrams now render wherever Markdown does (Markdown sections, standalone `.md`/`.mdx`/`.kqlx`/`.sqlx` files, Copilot chat and tutorials). In the editor the diagram appears directly under its code block, updates as you type, follows the VS Code theme, and is never saved into the Markdown file.
* Added a native External Tools Integration walkthrough covering setup, Copilot CLI, Vera, Scout, Microsoft Copilot Local Code, other MCP clients, verification, and cleanup.
* Better search experience for Kusto and SQL schemas.
* Reduced Kusto language-worker memory usage by avoiding large decoded source copies and sharing cached database symbols across cluster/database aliases.
* Better default settings for the chart axis (less overlapping text by default, etc.).
* Added opt-in external MCP integration for local Windows x64 clients. A stable STDIO connector discovers and explicitly routes to Kusto Workbench VS Code windows over secured named pipes and loopback Streamable HTTP MCP.
* External MCP clients now see only `list-tools` and `execute-tool`; a compact Scout/Code skill lists every operation, while the connector validates arguments against the current schema and supplies it on demand. The native VS Code agent retains its existing tools.
* Added supported automatic Copilot CLI MCP registration, so normal CLI sessions can orchestrate complete report workflows from natural-language requests without switching agents. Reconfiguration removes only an unchanged Workbench-managed legacy CLI agent; user-owned or edited files are preserved.
* Microsoft Scout setup automatically registers the MCP server alongside its managed Kusto Workbench skill using Scout's verified local configuration format. Existing manual registrations and unrelated settings are preserved; new registration and managed removal require Scout to be closed.
* Added Microsoft Copilot (Code) as a third named external client. Setup installs an account-scoped plugin with the MCP server and Workbench skill through Code's bundled plugin installer, independently of terminal Copilot CLI and Scout. Managed updates support rollback; cleanup preserves unowned or edited plugins. Chat and Cowork are not configured.
* External-tools configuration remains available after setup as a rerunnable Configure command, including retargeting connector cold launches between an installed named VS Code profile and the default profile.
* External agents can launch a new Workbench window, create and edit reports without taking focus, save exact files, and route concurrent work across multiple windows.
* External discovery is restricted to current-user local Workbench pipes and IPv4 loopback MCP endpoints, stale announcements are removed after host exit, and setup repairs corrupt installed connector runtimes from a verified local archive cache.
* The external MCP connector's pinned Node.js runtime is now downloaded from `nodejs.org` and SHA-256 verified during first setup instead of being embedded in the VSIX, substantially reducing the extension package size.
* External-client guidance now documents explicit instance routing and ambiguous-mutation handling; setup preserves conflicting registrations and user-edited files, while selective removal deletes only unchanged Kusto Workbench-managed customizations.
* Provider enable, disable, restart, and deactivation are latest-wins and race-safe. Files created with `reveal: false` remain explicitly host-owned through background edits and save, even while a hidden editor is still starting.
* Background creation never overwrites existing main or sidecar files, and mutation, Save, Close, activation, direct rename, and containing-folder rename now share one lossless per-file lifecycle.
* Copilot Chat now shows cumulative tool calls while generating and no longer stops after 100 model requests.
* Saved query data and legacy metadata are preserved across authentication/account changes, missing connections or targets, policy changes, Save, and reopen. Leave No Trace prevents saving NEW result data; it does not retroactively remove existing bytes. Supported explicit result/section clear remains user intent.
* Bugs
    * Microsoft Copilot setup now directs users to Local Code sessions and normal MCP approvals instead of promising that local plugins appear in Customize.
    * Microsoft Copilot (Code) setup now accepts a UTF-8 byte-order mark in its runtime manifest instead of incorrectly reporting that the manifest is invalid.
    * Notebooks retain development-note and dashboard access after prolonged hidden-tab use with many historical files open, including after an ordinary switch back. First activation of large historical notebooks is also more reliable.
    * Fresh hidden MDX files accept their first Markdown-mode update using inventory-provided section IDs without requiring activation.
    * Reports created in the background hand ownership back to real user input without letting stale projections overwrite newer edits or interfere with native Save.
    * Markdown sections added to background reports remain editable before their hidden editor has initialized, without activating the report.
    * KQL/CSL and SQL compatibility editors coalesce tab-hide metadata captures, avoiding false timeout errors for delayed background replies. Obsolete replies cannot invalidate newer edits or overwrite later Save results.
    * Timely metadata replies no longer time out while waiting for host-side processing, and harmless background snapshot supersession no longer produces error notifications.
    * Requested metadata snapshots report section-capture failures instead of accepting partial content. Close still offers Save, Discard, or recovery for the latest acknowledged dirty draft when final capture fails.
    * Removed a premature Kusto connection request that could produce policy-snapshot-not-applied warnings during startup.
    * Search results for columns deep link to the table correctly now.
    * Exported Power BI Import models now disable Kusto result truncation, preventing refresh failures when datasets exceed the default 64 MB or 500,000-row limits.
    * A malformed same-document reload keeps the last good view while locking editing and saving.
    * Popups now dismiss only when a mouse press starts outside them, so dragging from inside and releasing outside no longer closes them unexpectedly.

## [5.1.1] - 2026.09.13

* Scrollbar styling matches new VS Code scrollbar styling.
* Bugs
    * SQL Copilot now renders conversational replies, shows advancing model rounds, honors tool selections, and reliably responds to Stop and Escape.
    * Agent-delegated SQL requests no longer overwrite drafts or return stale editor queries.

## [5.1.0] - 2026.08.21

* Support for multiple results within a single query section (Run All).
* Improvements to the 'Compare queries' and 'Optimize query' UX.
* Kusto Copilot clarifications started by the Workbench agent are now answered and retried by that agent from available context. The user is asked only when a genuinely unresolved choice could materially change the result.
* Result-table headers now show compact datatype glyphs with the full declared type available on hover.
* Result tables can show complete complex-value text beside each existing `View` action, enable it from the toolbar or an eligible column menu, configure that column's existing width cap, and highlight table-search matches inside the preview.
* Sorting columns now keeps the button toggled 'on'.

## [5.0.0] - 2026.08.18

* New first-launch setup helps you choose which file types Kusto Workbench should open and whether editing helpers such as schema autocomplete, Smart documentation, and Copilot inline suggestions should be enabled.
* Default Copilot model changed to `gpt-5.6-sol@1.0` across Workbench and its custom agents.
* [Added more Kusto sign-in options, including clusters that require a specific tenant or authority.](https://github.com/AngelosP/vscode-kusto-workbench/issues/25) This helps when your Entra ID account is a guest in the tenant that owns the Kusto cluster.
* Kusto sections now show a thin readiness indicator so it is easier to tell when schema loading, preparation, or background work is still in progress.
* SQL sections are more dependable in installed builds. Query execution, database browsing, schema loading, IntelliSense, and cancellation now use Microsoft's SQL Tools Service, which Kusto Workbench downloads and verifies automatically on first use.
* Leave No Trace protections were strengthened for SQL connections, including cancellation of in-progress work when policy changes and restrictions on new local data retention. Earlier restoration restrictions are superseded by the saved-data preservation contract in Unreleased; Leave No Trace is not a retroactive purge.
* Existing `.kqlx` files and companion `.kql.json` result caches gained legacy restoration support. The earlier hide-on-unverified behavior is superseded by the Unreleased contract: saved payloads and legacy metadata are preserved without automatic removal.
* Copilot conversations are easier to follow. When the Kusto Workbench agent asks a clarifying question, your reply now returns to the agent flow that asked it.
* Kusto diagnostics and autocomplete are more accurate for existing `.kql` and `.csl` files, including fewer stale errors from old schema information and better handling of function result schemas.
* Dashboard and Power BI export/publish flows are more resilient, with stronger validation before publishing and more reliable handling of generated report artifacts.
* Connection handling, query execution, cancellation, and recovery paths for Kusto and SQL were rebuilt in several areas to reduce stale UI state and make future fixes faster.
* Bugs
    * Kusto cluster URLs that look different but point to the same cluster are now handled more consistently across embedded links, HTML, and saved files.
    * SQL Tools Service downloads are integrity-checked, installed atomically, and shared safely across editor windows.
    * SQL Tools Service recovery now handles failed startup attempts, retries cleanly after stable recovery, and restores open SQL editor language sessions when possible.
    * SQL execution no longer depends on an external Node runtime that was missing from some installed VSIX scenarios.

## [4.7.4] - 2026.07.04

* Improved 'file open' performance.
* Better icons for import and export connections.
* Bugs
    * Some models would occasionally show tool call errors in versions v1.122.0+ of VS Code (more edge cases fixed)
    * Connection Manager would in certain cases require you to scroll before it would display the databases of the selected cluster (scroll view bug)
    * Adding / removing from favorites while files were open meant the files had to be re-opened before they saw the changes.
    * Renaming files but keeping most of the filename the same would cause weird situations where both files would appear side-by-side.
    * Connection Manager: the text across a single row was not vertically aligned.
    * Connection Manager: fixed some scrollbar bugs.
    * Kusto Editor: Schema auto-completion did not work for Kusto functions that returns tabular results.

## [4.7.3] - 2026.06.08

* Bugs
    * Scrolling tabular results using the keyboard arrow keys only worked up / down and not left / right.
    * Opening .md files fails (change in VS Code's latest stable release).

## [4.7.2] - 2026.06.03

* Bugs
    * Some models would occasionally show tool call errors in versions v1.121.0+ of VS Code (more edge cases fixed)

## [4.7.1] - 2026.06.03

* Bugs
    * Adding a connection from certain entry points would sometimes not show the 'Test Connection' button.
    * Some models would occasionally show tool call errors in versions v1.121.0+ of VS Code.
    * Navigating to a new cluster / database via the connection manager would not render the right UI.

## [4.7.0] - 2026.05.06

* [Ability to pan and zoom in the plots · Issue #6 · AngelosP/vscode-kusto-workbench](https://github.com/AngelosP/vscode-kusto-workbench/issues/6)
* In-section notifications when an HTML section is not 100% up with the latest exporting capabilities and can use a quick update from the Kusto Workbench agent.
* Finalized UX of 'Did you know?' feature that lets users know of product functionality in piece-meal fashion.
* Bugs
    * When the chart type changes from Area to Pie, the X axis column is visible selected in the Label column of the pie chart, but the chart area still complains no columns is selected.
    * Exporting Power BI reports that involved '.' and '/' characters in specific combinations tripped out our logic of stripping out comments during the export and generation of the Power BI artifacts.
    * When opening a .kql/.csl file we remember the connection last used and we restore it, but the value was being restored in a way that it bypassed related logic, like making sure the button Run Query is enabled, etc.
    * When the file is a .sql with a compansion .json file, the Chart section type would not pick up the data from the SQL section type.
    * In line / area / bar graphs when the X axis is a string and it is sorted alphabetically, it doesn't redraw the chart only redraws the axis values; which means the chart becomes incorrect.

## [4.6.3] - 2026.05.03

* [Feature request: configurable `maxResultRows` for MCP tool responses · Issue #19 · AngelosP/vscode-kusto-workbench](https://github.com/AngelosP/vscode-kusto-workbench/issues/19)
* Bugs
    * Fixed bad README.md change.

## [4.6.2] - 2026.05.03

* [Feat: Add column and line cursor location to the VS Code status bar · Issue #22 · AngelosP/vscode-kusto-workbench](https://github.com/AngelosP/vscode-kusto-workbench/issues/22)
* Bugs
    * [Intellisense is not showing the error with a red squiggly · Issue #23 · AngelosP/vscode-kusto-workbench](https://github.com/AngelosP/vscode-kusto-workbench/issues/23)
    * [In a kqlx Notebook, click "Cancel query" does not cancel the query · Issue #21 · AngelosP/vscode-kusto-workbench](https://github.com/AngelosP/vscode-kusto-workbench/issues/21)
    * Icons on in the Activity Bar were not the correct ones in a couple of places.
    * Some non-user settings were exposed in the extension's settings, like debugging MD sections, so removed those.

## [4.6.1] - 2026-05-01

* Bugs
    * Clicking inside a Kusto section's editor would sometimes be 'off' by a few lines
    * Deploying Power BI reports would get the Kusto cluster URL wrong (truncated) and make it impossible to configure data refresh.

## [4.6.0] - 2026-05-01

* Connections in Connection Manager are now listed alphabetically (d'oh).
* Adding / removing favorites in Connection Manager gives you a chance to enter a friendly name for the connection (d'oh).
* Alpha build of 'tutorials' included
* Bugs
    * Fixed poor scrolling performance after implementing VS Code like look and feel (what we do in the name of looks).
    * Fixed poor resizing performance horzontally.
    * Fixed mouse click from outside the monaco editor inside the monaco editor on a row that is a fully qualified table causing a temporary freeze.

## [4.5.2] - 2026-04-30

* Added support for VS Code v1.118.1 which contained breaking (for our use cases) changes

## [4.5.1] - 2026-04-29

* Added support for conditional formatting in HTML dashboard tables.
* Added support for repeated tables in HTML dashboards that group by a dimension.
* Added support for stacked barcharts with multiple colors.
* Added support for embedding stacked barcharts inside table cells.

## [4.5.0] - 2026-04-28

* Added support for generationg Power BI reports that use 'import' instead of 'direct query' for their data model.
* Added validation step before publish to Power BI kicks off that warns the user about any parts of the dashboard that cannot be exported.
* Added exportable repeated table dashboard bindings for grouped table sections that render consistently in VS Code preview and Power BI export.

## [4.4.1] - 2026-04-28

* Bugs
    * Auto-fit-to-contents for HTML sections did not do the right thing in all situations, especially when the section was taller than it needed to be.

## [4.4.0] - 2026-04-28

* Improved the publish report UX to
    * allow for back-to-back re-publishing
    * show status in 2 lines instead of 3
    * include a link to the report's semantic model's settings
* Improved HTML + dashboarding capabilities.
* Improved the visual fidelity of the generated reports.
* Default model changed to GPT-5.5 (try it on xhigh).
* Bugs
    * Removed extra spacing from around the slicers.

## [4.3.0] - 2026-04-27

* Improved performance when dealing with large datasets
* Improved E2E test coverage
* Bugs
    * Export to Power BI handles slicers better.
    * Export to Power BI handles line charts better.

## [4.2.1] - 2026-04-25

* Bugs
    * Diff view mode stuck initializing and never rendering the actual diff view.
    * Opening .md files was slow and flacky due to messed up scrollbar implementation.

## [4.2.0] - 2026-04-24

* Slicer support for dashboads and exporting them to Power BI

## [4.1.0] - 2026-04-23

* Oh no big deal, just the ability to save locally or upload HTML dashboards as Power BI reports ... that look and behave identitical.
* VS Code style scrollbars wherever it was easy, more tricky ones soon.

## [4.0.0] - 2026-04-21

* T-SQL support!
* Search support in Connection Manager for cluster, database, table, column, view, function ... even function implementation; search for it all.
* Improved the rendering of markdown tables.
* Support for VS Code's "instant tab" feature.
* E2E testing via [vscode-extension-tester](http://github.com/AngelosP/vscode-extension-tester).

## [3.7.0] - 2026-04-11

* Added instructions to make use of a wiki if it has access to it.
* Smart documentation now includes tables, views, and user functions.
* New tool added to the Kusto section 'Copy as inline function' which is a nice shortcut for when you want a function definition to be pasted inline into another query quickly
* New 'Run Function' feature that allows you to execute function definitions and even specify parameters for them.
* Improved git diff view by adding a 'Smart' diff that formats the raw JSON into something nicer to look at.
* Bugs
    * At some point we lost the tooltips on mouse hover inside of the monaco-kusto editor. Probably when we migrated to LIT components.

## [3.6.0] - 2026-04-08

* Copilot inline autocomplete now triggered with CTRL + SHIFT + SPACE (it was SHIFT + SPACE before).
* Bugs:
    * Selecting and copying rows / values into the clipboard didn't work reliably when multiple things were selected in the UI (it would pick up the first selected thing, instead of the last thing you interacted with).
    * Red squiggle would appear telling you that database X is not recognised if you used fully qualified table names like cluster().database().tableName even though that was not true and the schema for the database has been loaded correctly.

## [3.5.0] - 2026-04-02

* New section type: HTML! Use it to create complex and interactive dashboards that tell the story you want to tell. Just let Copilot do the coding...
* Exporting query to Power BI now comes pre-configured to override the 500k row soft limit of the connector and maximize the memory used for joins by Kusto.
* Tooltip for accent colors on hover (newly added section vs changed section since last save)

## [3.4.0] - 2026-03-31

* Extension setting to control if the 'diff' logic applies to all sections and their settings, or only to content.
* New icon that shows which section has been updated / changed by Copilot (any agent via the extension tools) since the last time the file was saved.

## [3.3.0] - 2026-03-31

* Awesome new change indicators per section, and diff view per section (thanks Leo!)
* Insert section gesture! Keep your mouse over the bottom of the section like you would to resize it and you'll see it.
* Finished the implementation of the various axis and other settings for Sankey and Heatmap chart types
* Bugs:
    * Added new chart types and forgot to update the Copilot tools to include them. D'oh.
    * Fixed spacing issues with the title and a couple of the chart types that overlapped their content.

## [3.2.0] - 2026-03-30

* Heatmap chart type improvements
* Bugs: Theming changes are crashing the editor!

## [3.1.0] - 2026-03-30

* Better instructions for performance optimizations. Now expicitely told to try out join optimization techniques as well. (thank you Alexandra Kemper)
* 'Comment / uncomment' toolbar icon for Kusto sections.
* 'Rename' toolbar icon and context menu entry for Kusto sections.
* Section Manager that allows you to re-order and navigate to sections (used to only let you re-order).
* Shortcuts for collapsing / expanding all sections or all sections of a particular type.
* Transformation sections now support joining datasets together, instead of just working on single dataset.
* Improvements to the UX of the 'compare two queries' feature.
* Lots of chart improvements, including new chart types: Stacked variations of Line / Area / Bar, Sankey, Heatmap
* Skill for enabling any agent to operate Kusto Workbench and driving analysis and manipulation of .kqlx and .kql and .csl files
* Bugs:
    * Chart axis get stuck showing column names that no longer exist if the column name is renamed
    * CTRL+ENTER inside a python section did not execute it

## [3.0.3] - 2026-03-25

* Bugs:
    * Table headers became transparent after changes to the VS Code themes ... take #2 :(

## [3.0.2] - 2026-03-25

* Bugs:
    * Connection time-out logic de-tangled + 20 minute default connection timeout implemented.
    * Table headers became transparent after changes to the VS Code themes

## [3.0.1] - 2026-03-23

* Bug: Custom agent disappeared

## [3.0.0] - 2026-03-23

* Added end-to-end tests that drive the UI interactively.
* Complete re-factoring of the entire codebase so it no longer gives humans a stroke when reading.
* Improvements to performance and memory consumption.
* Section re-ordering got cool new UX.

## [2.8.0] - 2026-03-04

* Added connection caching for .kql / .cls files by path. Opening the same .kql / .cls file will now pick the same connection as you last used for that file.
* Added hint on first usage of the Copilot Chat window to let users know of the Kusto Workbench custom agent.
* Bugs
    * Saving .md files stopped working for some reason. I think the fix for the .kql files messed something up and the tests did not catch it, so new tests were added that should catch a regression in the future.

## [2.7.0] - 2026-03-03

* Changed the order in which sections are listed in the Connection Manager
* Preview the top 100 rows through Cluster Explorer
* Bugs
    * Simple .kql files would ask to be saved after opening and after saving the file would be blank

## [2.6.0] - 2026-02-12

* Support for server-side performance statistics. They are now surfaced for single queries on hover over the results label, and also automatically when it tool is doing a performance comparison in the 'How do the two queries compare?' section. It's beautiful.

## [2.5.0] - 2026-02-12

* Support for creating and restoring developement notes per file. Use the command 'Show Development Notes' with a file open to see what metadata the LLM has stored for itself. We'll find a better way to expose this info later on, for now it's good enough.
* Support for VS Code's built-in memory tool.
* Bugs
    * Do not re-scroll the chat window automatically to show me the latest message if I've scrolled it first :)

## [2.4.0] - 2026-02-12

* New custom sub-agent for searching Kusto for anything.
* New tool for the integrated Copilot Chat window that allows it to search the cached schemas for tables, columns, and functions. This should allow it to perform cross-database and cross-cluster joins using fully qualified table names, whereas before we were relying on the orchestating Kusto Workbench custom agent to take care of that scenario.
* Bugs
    * Timing issue where the section would flip from Run Query to Run Query (take 100) due to an internal state reload, and limit the results without the agent knowing it had happened.
    * The tool listKustoSchemas was misbehaving and in hindsight badly designed, so swapped it over for getKustoSchema. The agent was able to get around it by just executing admin commands to figure out the schema of things.

## [2.3.0] - 2026-02-11

* Bugs
    * Timing issue when opening a file and the Kusto Monaco editor would not intialize in time to receive the text for the query. The end result was a blank query section, and if the file was saved, it would blast over the query and save it blank to file. The workaround was to re-open the file without saving, but anybody who saved blasted over it.

## [2.3.0] - 2026-02-11

* <span data-teams="true">When in the connection manager, if you select a database you have the option to create new </span>`<span data-teams="true">.kqlx</span>`<span data-teams="true"> file with the connection details for that database already prefilled, ready to go. </span>
* VS Code wide shortcut for opening the Query Editor is now CTRL+SHIFT+ALT+K and users can change it.

## [2.2.0] - 2026-02-11

* Added 'Share' feature for Kusto sections so they paste nicely into Teams and other rich editors
* Improved the UX of the integrated Copilot Chat to make it look and feel more like the native one
* Trying to improve the UX around resizing everything, hopefully this is a little better now (been watching users and taking notes of common pain points and nobody discovers how the chat window resizes right now).
* Bugs
    * Small alignment issues with resize grips and little things like that
    * Fixed cancelation token propagaton so that users can reliably cancel Kusto query executions

## [2.1.0] - 2026-02-11

* Added walkthroughs! Access them via the command pallete, activity bar, or welcome page.
* Added shortcuts to add a new connection or import connections, directly to the Connection Manager UI under the title.
* Bugs
    * Sometimes the markdown content that gets sent has \\n\\n in it, instead of new lines, and we don't format things correctly.

## [2.0.1] - 2026-02-10

* Bugs
    * This is a bug where the query returned a server-side semantic error, but the UI didn't transition out of the "running" state, so the timer keeps ticking and cancel has nothing to cancel.
    * Timing issue stopped the 'addKustoSection' tool from adding its query contents when the new section is added (monaco editor not fully initialized)

## [2.0.0] - 2026-02-10

* Added support for opening files from remote locations, like GitHub and Sharepoint. Added `Kusto Workbench: Open Remote File` to command pallete and an entry to the Quick Access panel of Activity Bar icon.
* Added function count to schema (i) info UI and removed 1 px break line.
* Handles extremely large Kusto databases with thousands of tables without consuming the entire context window. It prunes the schema until it takes up only 40% of the context window available for the selected model, so it should scale with large context windows (like the 1M+ Opus 4.6 one)
* Bugs
    * Fixed issue where markdown sections sometimes had the '/n' literal in them instead of a proper new lines and looked all messed up.
    * Fixed issue where the Kusto Workbench agent would switch over to 'Run Query' but would still get limited to just 100 results.
    * Fixed issue where even though the query had \`\`\` it was being treated as a new line and it was being split up into multiple queries.
    * Fixed issue where refreshing the schema of the database to find new tables / functions, the schema would refresh, but the Kusto section auto-complete would not refresh.
    * Fixed issue where if the number of rows returned was very large, list virtualization would break and after 50 or so rows it would look like the results ended.

## [1.9.1] - 2026-02-07

* Bugs
    * In some cases the tool calls were not followed up with tool results in the convesation history and the Anthropic API did not love that. Looks like the fix for 1.9.0 was not enough.

## [1.9.0] - 2026-02-07

* Support for displaying and copying the Client Activity ID for Kusto queries in the results UI, and ensures that all Kusto requests are properly tagged with application and activity metadata. The changes improve traceability and user experience by surfacing the Client Activity ID in the results and allowing users to copy it easily for diagnostics or support.
* New tool for Kusto Workbench agent to be able to get the schema of a cluster for which there is no cached data. Helps when it is trying to find data for you across many different connections. If this becomes a use case for people, we can make a dedicated agent that looks for specific data across many different connections.
* Bugs
    * In some cases the tool calls were not followed up with tool results in the convesation history and the Anthropic API did not love that.

## [1.8.0] - 2026-02-06

* Fixed tool calling for integrated Copilot Chat window inside of Kusto sections, it was not using the proper API for tool calls before, oops! Hadn't noticed because up until now the models were reliably obying the instructions. The latest stable release changed that. Previous change in v1.7.0 was a partial fix to the overall problem.

## [1.7.0] - 2026-02-06

* Models no longer listen to instructions about local function tool calling very well. Keep finding instances were previous instructions followed well no longer work. For this case I had to adapt to allow the model to send me narrative back about the various tools it is using, which is not a bad thing in the end, so we'll just adapt.

## [1.6.0] - 2026-02-06

* Much better diff mode
* Now it automatically changes the mode to just 'Run query' when using Kusto Workbench agent to run queries (no sample, no top 100)
* Defaults to Claude Opus 4.6 for the custom agent in VS Code called Kusto Workbench
* Improved labels on X axis (making sure they are always readable)
* Bugs
    * Fixed the issue of the model drop down becoming disabled after a cancelled query.

## [1.5.1] - 2026-02-05

* Latest VS Code update broke tool calling because the LLMs are now prone to using the wrong property names. The fix is to check for both the right property names and the wrong ones ... crazy times we live in.

## [1.5.0] - 2026-02-05

* Improved the data labels in pie charts
* Improved data comparison UX to list the columns that are extra
* Improved min height layout logic for integrated Copilot Chat window
* Bugs
    * Data comparison of two sections would say the data differs even when there are 0 different rows or columns.
    * Removed 1 pixel of unwanted gap between the top of the tabular results and the top border. It made it possible to see the text that was being scrolled, super annoying.
    * Sections that had their data changed were not refreshing automatically and the data source had to be re-picked through the Data picker.

## [1.4.1] - 2026-02-03

* Bugs
    * Stupid markdown editor changes --- to \*\*\* arggg

## [1.4.0] - 2026-02-03

* Notification when a clarifying question has been asked.
* Default to Claude Opus 4.5 unless the user selects something different (please don't unless you know what you are doing)
* New command to allow users to reset their sticky model choice inside the Copilot Chat integrated into Kusto sections.
* Bugs
    * Fixed double-clicking to resize the section did not do the right thing, ended up with the wrong height.
    * Fixed a bug that would leave the markdown sections empty until the file was saved / loaded and then the contents would show up.

## [1.3.0] - 2026-02-03

* Added ability to rename sections through the custom agent.
* Added extension tool for custom agent called 'orderSections'.
* Bugs
    * Fixed the updateMarkdownSection tool to properly display the contents after the changes are made

## [1.2.0] - 2026-02-02

* Better instructions for the custom agent + it now selects its tools automatically

## [1.1.0] - 2026-01-31

* Additional extension tools to allow Kusto Workbench custom agent double check its work, and improvements to custom agent prompt.
* Added the docstring of Kusto tables and views to the response of **`get_extended_schema`.**
* Small README.md fixes
* Bugs
    * Fixed a bug where if the user opened a .kql or .cls file after installing the extension, the built-in editor would open instead of the extension. Problem was that the extension had not activated yet to register for these file types.

## [1.0.0] - 2026-01-30

* [**** IT, WE'LL DO IT LIVE!](https://www.youtube.com/watch?v=dQw4w9WgXcQ)

## [0.9.0] - 2026-01-30

* Added extension tools that allow you to drive Kusto Workbench via VS Code's Copilot Chat ... so you can ask Copilot to ask Copilot to write you a query. Yes, I am certain this is the right architecture.
* Added Copilot tool 'Ask user a clarifying question', so be on the look out for that in the chat window.
* Added shortcut to extension setting sto Activity bar
* Bugs
    * Copilot had to audacity to tell me the reason it added a random timer a couple of releases ago without telling is because, and I quote 'The JS approach was likely written before Container Queries had broad browser support (they became widely available around 2023), or it was just the solution chosen at the time.'. Yeah, OK buddy. Anyway, fixed the random bug of adding new sections that look broken, with controls that have minimal width.
    * Fixed issue with the setting for the activity bar not taking effect.
    * Fixed missing top border from tabular results and CSV files.

## [0.8.0] - 2026-01-29

* After user feedback (thank you Kristen), added an extension icon to the VS Code **Activity Bar** as they call it. It does the same thing as executing the command `Open Query Editor` from the command pallete does. If the extra icon is annoying to you because you prefer a more minimal look, you can turn the extension icon off in the extension's settings.
* After user feedback again (thank you Chris), introduced 'Leave no trace' Kusto clusters to prevent saving new tabular and derived query data while retaining queries and section configuration. This setting is not a retroactive purge of already saved data; see the current contract in Unreleased.
* Added new UX for managing connections called **Connection Manager**. It can be launched either from the command bar, or from the Activity Bar.
* Bugs
    * Randomly started seeing 2 sections at the bottom of .md files. The joys of vibe coding :)

## [0.7.0] - 2026-01-28

* Improved instructions for working with raw data in Kusto.

## [0.6.0] - 2026-01-28

* Many UX improvements for **Charts**. Biggest change is the ability to click on X or Y axis and configure additional settings. Still WIP, so more improvements to come.
* Many UX improvements for **Transformation**. Still WIP, so more improvements to come.
* Double click the resize handle to autofit to the contents of the section (available on all types of sections and editors).
* Export to Power BI has better formatting now, using fewer " characters.
* More responsive UX and better experience at tiny widths.
* Better UX controlling whether results are cached.
* Better toolbar overflow UX.
* Bug fixes
    * Kusto schema based completion dropdown annoyingly showed up when at the end of a term / word, even after successfully accepting a completion for the exact same term / word. I thought I had arleady fixed this, but apparently not. The joys of vibe coding :)

## [0.5.0] - 2026-01-25

* Improved the Copilot integration.
    * The LLM gets general instructions ala copilot-instructions.md in each new conversation.
    * The LLM gets the full conversation history by default.
    * The user gets the ability to manage the conversation history by being able to delete parts (tool calls, returned queries, etc.) on demand through the chat UI.
    * The user gets the ability to inspect the tool calls made.
    * More efficient syntax for Kusto schemas to handle larger databases and be more efficient with the context window.
* Added the **Funnel** chart type.
* Improved UX and error messages when a Kusto connection cannot be established, yet the user is changing the cluster / database selection. Better use of cached schema & better error messages.
* The chart mode buttons are hidden when the section is minimized.
* The markdown mode buttons are hidden when the section is minimized.
* New extension setting for controlling whether it opens .md files by default or not.
* Much better naming strategy for sections: `<Name> | 'Unamed' [section #<number]`
* Updated 'Add X / Y / Z' buttons at the bottom of the file to not repeat 'Add'.
* Updated README.
* Bug fixes
    * Various CTRL+ shortcuts that are used by VS Code were being interfering with editing markdown sections or files. This is an old bug that returned, so fixed it again.
    * Search box within a single kusto editor box (e.g., .cls, or .kql file) was losing focus automatically making it impossible to actually search.
    * Chart types Bar, Chart, and Line had UI alignment issues.
    * It used to trigger the auto-complete dropdown when the cursor was at the very end of a term or string, right after the last character and before white space which just ruins the flow of typing with the auto-trigger completions feature enabled.
    * It used to always copy the table header into the clipboard and it was annoying when we were only trying to copy a single cell or two. So now it only includes the headers when you are copying entire rows.
    * Focus was not being assigned to the correct controls at the correct time, which lead to table cells being selected and then CTRL+C would not copy their contents into the clipboard, which of course was wrong.
    * Undo inside a .md file would reset the view and move the cursor to the very top of the file, position 0,0.
    * Paste into a .md file would reset the view and move the cursor to the very top of the file, position 0,0.

## [0.4.0] - 2026-01-22

* Added extension settings for controlling whether the extension opens .kql and .cls files
* Copilot inline auto-complete (ghost text) support + new toolbar button turning it on / off
* Bug fixes
    * When a single editor contained multiple queries, it would complain about the non-active statements when they should be getting completely ignored.

## [0.3.0] - 2026-01-15

* Data Transformations. New type of section that allows you to manipulate data that comes from a kusto query, a .csv file, or another data transformation.
* Cell Value Viewer. Improved the tabular control with the ability to double click any cell and open its contents up into a 'cell viewer' with search capabilities. This should help with scenarios where the value is just a string, not JSON, but still a very long string that makes it uncomfortable to deal with.
* Search UX and functionality improvements. Now able to search using either simple wildcards or using full blown regex.
* Auto-complete can now be toggled to auto-show via the toolbar
* The files .kql and .csl now have feature parity with .kqlx files via a sidecar json file
* Bug fixes
    * Fixed bug that affected CTRL+C in the tabular control.
    * Fixed bug that stopped query results from being saved to file.
    * Fixed bug that made VS Code flicker the 'file has changes' indicator for the session.kqlx file.
    * Fixed bug when editing Kusto code at the end of the file without enough space to show a drop-down auto-complete menu
    * Fixed bug that stopped the file from remembering the size of charts

## [0.2.1] - 2026-01-12

* Fixed embarassing bug that stopped the cluster and database drop-downs from being usable. If I was a user of this thing, I'd be screaming. I'm sorry everybody!

## [0.2.0] - 2026-01-10

* Initial support for charts
* Initial support for diff views
* Integrated the official Kusto editor https://github.com/Azure/monaco-kusto
* A ton of other bug fixes and improvements, but instead of documenting them I was playing Civ VI (deity is BS)

## [0.1.8] - 2026-01-06

* Support for large datasets
* Improved syntax support (more work to be done there, please send examples that don't work perfectly as that helps a lot)
* Gutter indicator for the currently active Kusto statements (only visible when there are mutliple ones)
* Toolbar buttons groupped better for less clutter
* Renamed 'Smart documentation tooltips' to just 'Smart documentation' now that it is a banner and not a tooltip any more (better user experience that way)
* Added 'Share query as URL' feature that is compatible with Azure Data Explorer
* Fixed 'fit to contents' behavior that resulted in the wrong size
* Implemented smart default connection for .KQL files by looking at the tables being used
    Fixed VS Code PROBLEMS diagnostics getting stuck (e.g., KW\_UNKNOWN\_TABLE) after switching cluster/database: diagnostics now refresh immediately as the selection changes.

## [0.1.7] - 2026-01-06

* Run query: Ctrl+Enter and Ctrl+Shift+Enter now both execute (Cmd variants on macOS too)
* Run query: when the cursor is inside the editor, only the Kusto statement under the cursor executes (statements separated by one or more blank lines)

## [0.1.6] - 2025-12-21

* Auto-complete improvements and fixes
* Filter tabular results improvements and fixes
* Search support for all file types

## [0.1.5] - 2025-12-20

* Version bump and packaging for the v0.1.5 release.

## [0.1.4]

* Reset database dropdown to an empty placeholder on invalid/unreachable cluster addresses (e.g., ENOTFOUND).
* Clear stale database-load errors when switching clusters.
* Disable "Run query" until a valid cluster + database (or favorite) selection is available; keep run-mode selection available.
* Show a helpful tooltip when "Run query" is disabled.

## [0.1.3]

* Added support for Kusto dot control commands across autocomplete, docs, and diagnostics.
* Improved caret-docs banner behavior (argument tracking, focus freeze, and boundary correctness).
* Fixed false "Unknown table" diagnostics for tabular user-defined function parameters.

## [0.1.2]

* Made the schema "(cached)" indicator a hyperlink that opens the cached values viewer.
* Implemented a viewer + editor for all the cached values (authentication tokens, database names, etc.)
* Improved authentication logic to better handle multi-account scenarios

## [0.1.1]

* Added a 'ask for link' at the bottom of the files
* Fixed the issue with images + markdown files

## [0.1.0]

* Improved multi-account authentication flow: clicking "Refresh databases" now prompts for the correct VS Code/Microsoft account when needed, and retries after 401/403 authentication failures.
* Prevented an empty refresh result from wiping a previously loaded database list.

## [0.0.9]

* Fixed the glaring issue with the editing toolbar in the markdown section not staying always visible as you scroll (oops, sorry!)
* Fixed the incosistent behavior of drop down menus (should be able to navigate with keyboard now as well)
* Proper per-cluster authentication: remember which work account was used per Kusto cluster and retry known accounts silently before prompting.

## [0.0.8]

* Markdown section massively improved thanks to the folks @ toast-ui who have built an awesome control!
* Created re-usable drop-down control and ... then well ... re-used it.
* Made the Kusto editor's autocomplete drop-down be smarter in terms of its size and overall behavior

## [0.0.7]

* Tables sorting (even advanced multi-column scenarios are supported)
* Table filtering (both value based and rule based supported).
* Kusto query sections can now be hidden / viewed just like URL sections.
* Red squiggly line support for Kusto editor.
* Auto-complete for Kusto editor is now context aware, multi-line aware, variable aware and their suggestions are expected to match the red squiggly line behavior.
* New ability to add cluster + database connection pairs as favorites and pick them.
* Fix: Switching favorites across clusters no longer reuses the wrong cluster client.

## [0.0.6]

* Bug fixes and UX improvements

## [0.0.5]

* Initial Release