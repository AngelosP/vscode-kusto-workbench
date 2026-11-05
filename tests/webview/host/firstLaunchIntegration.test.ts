import { existsSync, mkdtempSync, readFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { dirname, isAbsolute, join } from 'path';
import { runInNewContext } from 'vm';
import * as ts from 'typescript';
import * as vscode from 'vscode';
import { describe, expect, it, vi } from 'vitest';
import { ConnectionManager, type KustoConnection } from '../../../src/host/connectionManager';
import { KustoAuthPreferenceService } from '../../../src/host/kustoAuthPreferenceService';
import { KustoQueryClient } from '../../../src/host/kustoClient';
import {
	createKqlxOrMdxFileWithDefaultSection, parseKqlxText, stringifyKqlxFile,
} from '../../../src/host/kqlxFormat';
import { extractSchemaFromJson } from '../../../src/host/kustoClientUtils';
import { STORAGE_KEYS } from '../../../src/host/queryEditorTypes';
import { SCHEMA_CACHE_VERSION, schemaCacheKey, type CachedSchemaEntry } from '../../../src/host/schemaCache';
import { kustoClusterKey } from '../../../src/shared/kustoClusterUrls';
import { createPrimaryResultArtifactIdentity, type PersistedResultArtifactV1 } from '../../../src/shared/resultArtifact';

const root = process.cwd();
const packageJson = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
	activationEvents: string[];
	capabilities?: { agentsWindow?: { supported: boolean } };
	scripts: { package: string };
	dependencies: Record<string, string>;
	contributes: {
		customEditors: Array<{
			viewType: string;
			selector: Array<{ filenamePattern: string }>;
			priority: string;
		}>;
		commands: Array<{ command: string; title: string }>;
		walkthroughs: Array<{
			id: string;
			title: string;
			steps: Array<{ id: string; title: string; description: string; completionEvents?: string[]; media: { markdown: string } }>;
		}>;
		menus: {
			commandPalette: Array<{ command: string; when?: string }>;
			'view/title': Array<{ command: string; group?: string; when?: string }>;
		};
		configuration: { properties: Record<string, { scope?: string; default?: unknown }> };
	};
};
const externalMcpBootstrapPackageJson = JSON.parse(
	readFileSync(join(root, 'external-mcp-bootstrap', 'package.json'), 'utf8'),
) as { activationEvents: string[]; extensionKind: string[] };
const externalMcpBootstrapSource = readFileSync(join(root, 'external-mcp-bootstrap', 'extension.js'), 'utf8');
const extensionSource = readFileSync(join(root, 'src', 'host', 'extension.ts'), 'utf8');
const remoteSource = readFileSync(join(root, 'src', 'host', 'remoteFileOpener.ts'), 'utf8');
const queryToolbarSource = readFileSync(join(root, 'src', 'webview', 'sections', 'kw-query-toolbar.ts'), 'utf8');
const testHelpersSource = readFileSync(join(root, 'src', 'webview', 'core', 'test-helpers.ts'), 'utf8');
const esbuildSource = readFileSync(join(root, 'esbuild.js'), 'utf8');
const sizeReportSource = readFileSync(join(root, 'scripts', 'bundle-size.mjs'), 'utf8');
const sizeGateSource = readFileSync(join(root, 'scripts', 'bundle-size-gate.mjs'), 'utf8');

const extensionGatedCommands = [
	'kusto.openQueryEditor',
	'kusto.openTutorials',
	'kusto.manageConnections',
	'kusto.deleteAllConnections',
	'kusto.openKqlxFile',
	'kusto.openMdxFile',
	'kusto.saveKqlxAs',
	'kusto.seeCachedValues',
	'kusto.showDevelopmentNotes',
	'kusto.resetCopilotModelSelection',
	'kusto.openCustomAgent',
	'kusto.exportSkill',
];

function deferred() {
	let resolve!: () => void;
	const promise = new Promise<void>(resolvePromise => { resolve = resolvePromise; });
	return { promise, resolve };
}

function extensionCommandCallback(commandId: string): string {
	const sourceFile = ts.createSourceFile('extension.ts', extensionSource, ts.ScriptTarget.Latest, true);
	const initializers = new Map<string, ts.Expression>();
	let callback: ts.Expression | undefined;
	const visit = (node: ts.Node): void => {
		if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
			initializers.set(node.name.text, node.initializer);
		}
		if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)
			&& node.expression.name.text === 'registerCommand'
			&& node.arguments[0] && ts.isStringLiteral(node.arguments[0])
			&& node.arguments[0].text === commandId) {
			callback = node.arguments[1];
		}
		ts.forEachChild(node, visit);
	};
	visit(sourceFile);
	const callbackSource = (callback && ts.isIdentifier(callback) ? initializers.get(callback.text) : callback)?.getText(sourceFile);
	expect(callbackSource, commandId).toBeDefined();
	return callbackSource!;
}

describe('persisted-result offline fixture', () => {
	function fixture(holdAssertion = false) {
		const account = { id: 'kusto-workbench-persisted-result-test-account', label: 'Kusto Workbench persisted-result test account' };
		const clusterUrl = 'https://persisted-results-e2e.kusto.windows.net';
		const database = 'PersistedDb';
		type Connection = { id: string; name: string; clusterUrl: string; database: string; authorityId: string };
		const connection: Connection = {
			id: 'fixture-connection', name: 'E2E Persisted Result Fixture Kusto', clusterUrl, database, authorityId: 'organizations',
		};
		const accountPartition = `${connection.authorityId}/${account.id}`;
		const connections = new Map<string, Connection>();
		const preferences = new Map<string, string>();
		const databases = new Map<string, string[]>();
		const schemas = new Map<string, CachedSchemaEntry>();
		const files = new Map<string, string>();
		const initialCachesReady = deferred();
		const assertionHeld = deferred();
		if (!holdAssertion) assertionHeld.resolve();
		let authTail = Promise.resolve();
		let lifecycleTail = Promise.resolve();
		const clearCaches = vi.fn(() => { databases.clear(); schemas.clear(); });
		const auth = {
			waitForProviderAccountRefresh: vi.fn().mockResolvedValue(undefined),
			getPreferredAccountId: vi.fn((connectionId: string) => preferences.get(connectionId)),
			getConnectionSessionGeneration: vi.fn(() => 4),
			getAccountPartition: (authorityId: string, accountId: string) => `${authorityId}/${accountId}`,
			setExplicitAccount: vi.fn(async (connectionId: string, selected: typeof account) => { preferences.set(connectionId, selected.id); }),
			setTokenOverride: vi.fn(async () => {
				authTail = authTail.then(() => { lifecycleTail = lifecycleTail.then(() => { clearCaches(); }); });
			}),
			waitForWriteSettlement: vi.fn(async () => { await authTail; }),
		};
		const snapshot = { globallyBlocked: false, clusterKeys: [] as string[], revocationGenerations: {} as Record<string, number> };
		const connectionManager = {
			getConnections: () => [...connections.values()],
			addConnection: vi.fn(async () => { connections.set(connection.id, connection); return connection; }),
			getConnectionIncarnation: vi.fn(() => 1),
			getLeaveNoTraceRevision: () => 0,
			waitForSettlement: vi.fn(async () => {
				await lifecycleTail;
				if (schemas.size) { initialCachesReady.resolve(); await assertionHeld.promise; }
			}),
			runWithLeaveNoTraceSnapshotLock: async (action: (current: typeof snapshot) => Promise<void>) => action(snapshot),
		};
		const cacheKey = (connectionId: string, partition: string) => JSON.stringify([connectionId, partition]);
		const cache = {
			getDatabases: vi.fn((connectionId: string, partition: string) => databases.get(cacheKey(connectionId, partition)) ?? []),
			setDatabases: vi.fn(async (connectionId: string, partition: string, values: string[]) => {
				databases.set(cacheKey(connectionId, partition), values);
				return true;
			}),
		};
		const writeSchema = vi.fn(async (_storage: unknown, key: string, entry: CachedSchemaEntry) => {
			schemas.set(key, entry);
			return true;
		});
		const readSchema = vi.fn(async (_storage: unknown, cluster: string, target: string, connectionId: string, partition: string) =>
			schemas.get(schemaCacheKey(cluster, target, connectionId, partition)));
		const template = { version: 1, state: { sections: [{
			id: 'query_fixture', type: 'query', query: 'PersistedFixture', connectionIdHint: 'old-connection',
			kustoAccountPartition: 'old-partition', kustoLeaveNoTraceRevision: 9,
			resultJson: JSON.stringify({ columns: ['RowId'], rows: [[7]], metadata: { preserved: true } }),
		}] } };
		type Uri = { fsPath: string };
		const afterWrite = vi.fn<(fsPath: string, bytes: Uint8Array) => void>();
		const writeFile = vi.fn(async (uri: Uri, bytes: Uint8Array) => {
			files.set(uri.fsPath, Buffer.from(bytes).toString('utf8'));
			afterWrite(uri.fsPath, bytes);
		});
		const nodeWriteFile = vi.fn(async (fsPath: string, bytes: Uint8Array) => {
			files.set(fsPath, Buffer.from(bytes).toString('utf8'));
			afterWrite(fsPath, bytes);
		});
		const closeFile = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
		const openLocalFile = vi.fn(async (fsPath: string, _flags: string) => {
			if (files.has(fsPath)) throw Object.assign(new Error('Fixture output already exists.'), { code: 'EEXIST' });
			files.set(fsPath, '');
			return { writeFile: (bytes: Uint8Array) => nodeWriteFile(fsPath, bytes), close: closeFile };
		});
		const deleteFile = vi.fn(async (uri: Uri) => { files.delete(uri.fsPath); });
		const readFile = vi.fn(async () => Buffer.from(JSON.stringify(template)));
		const stat = vi.fn(async (uri: Uri) => {
			const bytes = files.get(uri.fsPath);
			if (bytes === undefined) throw Object.assign(new Error('Missing fixture output.'), { code: 'FileNotFound' });
			return { type: 1, ctime: 0, mtime: 0, size: Buffer.byteLength(bytes) };
		});
		const cleanupPersistedResultFixtureState = vi.fn().mockResolvedValue(undefined);
		const createdAt = 1_728_000_000_123;
		const context = { extensionPath: root, globalStorageUri: { fsPath: join(root, 'fixture-storage') } };
		const prepare = runInNewContext(ts.transpileModule(`(${extensionCommandCallback('kustoWorkbench.test.preparePersistedResultFixture')});`, {
			compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
		}).outputText, {
			Buffer, openLocalFile, path: { dirname, isAbsolute, join }, context, Date: { now: () => createdAt },
			vscode: {
				Uri: { file: (fsPath: string) => ({ fsPath }), joinPath: (uri: Uri, name: string) => ({ fsPath: join(uri.fsPath, name) }) },
				workspace: { fs: {
					readFile, stat,
					createDirectory: vi.fn().mockResolvedValue(undefined), writeFile,
					delete: deleteFile,
				} },
			},
			persistedResultFixtureStartupCleanup: Promise.resolve(), cleanupPersistedResultFixtureState,
			persistedResultFixturePrefix: 'E2E Persisted Result Fixture', persistedResultKustoCluster: clusterUrl,
			persistedResultKustoDatabase: database, persistedResultAuthAccount: account,
			testAuthPreferences: auth, testConnectionCache: cache, connectionManager,
			SCHEMA_CACHE_VERSION, schemaCacheKey, createPrimaryResultArtifactIdentity,
			writeCachedSchemaToDisk: writeSchema, readCachedSchemaFromDiskByCluster: readSchema,
			getKustoConnectionIdentityKey: (cluster: string, authority: string) => JSON.stringify([cluster, authority]),
			kustoClusterKey: (cluster: string) => cluster,
		}) as (request: {
			engine: string; templatePath: string; outputPath: string; legacyKusto?: boolean;
			exposeToActiveContent?: unknown; existingConnectionId?: string; database?: string;
		}) => Promise<{ outputPath: string; connectionId: string }>;
		const request = { engine: 'kusto', templatePath: 'template.kqlx', outputPath: 'output.kqlx', legacyKusto: true };
		return {
			prepare, request, connection, account, accountPartition, connections, preferences, databases, schemas, files,
			auth, cache, writeSchema, readSchema, writeFile, clearCaches, connectionManager, snapshot, initialCachesReady, assertionHeld,
			template, readFile, stat, cleanupPersistedResultFixtureState, createdAt,
			afterWrite, nodeWriteFile, openLocalFile, closeFile, deleteFile,
		};
	}

	function expectPublishedFixture(setup: ReturnType<typeof fixture>, legacyKusto: boolean) {
		expect(setup.cache.getDatabases(setup.connection.id, setup.accountPartition)).toEqual(['PersistedDb']);
		expect([...setup.schemas.values()]).toEqual([expect.objectContaining({
			connectionId: setup.connection.id, accountPartition: setup.accountPartition,
			database: 'PersistedDb', clusterUrl: setup.connection.clusterUrl, version: SCHEMA_CACHE_VERSION,
			schema: { tables: ['PersistedFixture'], columnTypesByTable: { PersistedFixture: { RowId: 'long' } } },
		})]);
		expect(setup.files.size).toBe(1);
		expect(setup.writeFile).toHaveBeenCalledTimes(1);
		expect(setup.openLocalFile).not.toHaveBeenCalled();
		expect(setup.nodeWriteFile).not.toHaveBeenCalled();
		expect(setup.closeFile).not.toHaveBeenCalled();
		expect(setup.deleteFile).not.toHaveBeenCalled();
		expect(setup.files.get(join(root, 'output.kqlx'))).toBe(`${JSON.stringify({ version: 1, state: { sections: [{
			id: 'query_fixture', type: 'query', query: 'PersistedFixture',
			...(legacyKusto ? {} : { kustoAccountPartition: setup.accountPartition, kustoLeaveNoTraceRevision: 0 }),
			resultJson: JSON.stringify({ columns: ['RowId'], rows: [[7]], metadata: {
				preserved: true, cluster: setup.connection.clusterUrl, database: 'PersistedDb',
			} }),
			clusterUrl: setup.connection.clusterUrl, authorityId: 'organizations', database: 'PersistedDb',
		}] } }, null, 2)}\n`);
	}

	it.each([true, false].flatMap(legacyKusto =>
		[undefined, false, 'true', 1].map(exposeToActiveContent => ({ legacyKusto, exposeToActiveContent })),
	))('preserves exact output without synthetic artifact privileges (legacyKusto=$legacyKusto, exposeToActiveContent=$exposeToActiveContent)', async ({ legacyKusto, exposeToActiveContent }) => {
		const setup = fixture();
		await expect(setup.prepare({
			...setup.request, legacyKusto,
			...(exposeToActiveContent === undefined ? {} : { exposeToActiveContent }),
		})).resolves.toEqual({
			outputPath: join(root, 'output.kqlx'), connectionId: setup.connection.id,
		});
		expect(setup.auth.setTokenOverride).toHaveBeenCalledTimes(1);
		expect(setup.cache.setDatabases).toHaveBeenCalledTimes(1);
		expect(setup.writeSchema).toHaveBeenCalledTimes(1);
		expect(setup.stat).not.toHaveBeenCalled();
		expectPublishedFixture(setup, legacyKusto);
	});

	it.each([[1, 4, 'PersistedDb'], [3, 9, 'FixtureDb']] as const)(
		'authors canonical active-only bytes for the settled owner (revision=%s, session=%s, database=%s)',
		async (connectionRevision, authSessionGeneration, database) => {
			const setup = fixture(true);
			setup.connectionManager.getConnectionIncarnation.mockReturnValue(connectionRevision);
			setup.template.state.sections[0].query = 'PersistedFixture | take 1';
			const preparing = setup.prepare({ ...setup.request, legacyKusto: false, exposeToActiveContent: true, database });
			try {
				await Promise.race([preparing, setup.initialCachesReady.promise]);
				expect(setup.writeFile).not.toHaveBeenCalled();
				expect(setup.nodeWriteFile).not.toHaveBeenCalled();
				setup.auth.getConnectionSessionGeneration.mockReturnValue(authSessionGeneration);
			} finally {
				setup.assertionHeld.resolve();
			}
			await expect(preparing).resolves.toEqual({ outputPath: join(root, 'output.kqlx'), connectionId: setup.connection.id });
			const connectionIdentityKey = JSON.stringify([setup.connection.clusterUrl, setup.connection.authorityId]);
			const artifact: PersistedResultArtifactV1 = {
				version: 1, artifactId: 'result:query_fixture:1', sourceBoxId: 'query_fixture', revision: 1, createdAt: setup.createdAt,
				producer: {
					engine: 'kusto', boxId: 'query_fixture', executionId: 'persisted-result-fixture-execution',
					sectionInstanceId: 'persisted-result-fixture-section', targetGeneration: 1, reservationSequence: 1,
					query: setup.template.state.sections[0].query, producer: 'manual', connectionId: setup.connection.id, database,
					dispatch: {
						clusterEndpoint: setup.connection.clusterUrl, authorityId: setup.connection.authorityId,
						accountPartition: setup.accountPartition, authSessionGeneration, leaveNoTraceRevision: 0,
						connectionRevision, connectionIdentityKey,
					},
				},
				policy: {
					accountPartition: setup.accountPartition, authSessionGeneration, leaveNoTraceRevision: 0,
					connectionRevision, connectionIdentityKey, exposeToActiveContent: true,
				},
			};
			const expected = { version: 1, state: { sections: [{
				...setup.template.state.sections[0], connectionIdHint: setup.connection.id,
				kustoAccountPartition: setup.accountPartition, kustoLeaveNoTraceRevision: 0,
				resultJson: JSON.stringify({ columns: ['RowId'], rows: [[7]], metadata: {
					preserved: true, cluster: setup.connection.clusterUrl, database,
				} }),
				clusterUrl: setup.connection.clusterUrl, authorityId: setup.connection.authorityId, database, resultArtifact: artifact,
			}] } };
			expect(setup.files.get(join(root, 'output.kqlx'))).toBe(`${JSON.stringify(expected, null, 2)}\n`);
			expect(setup.cache.getDatabases(setup.connection.id, setup.accountPartition)).toEqual([database]);
			expect(setup.stat).toHaveBeenCalledExactlyOnceWith({ fsPath: join(root, 'output.kqlx') });
			expect(setup.openLocalFile).toHaveBeenCalledExactlyOnceWith(join(root, 'output.kqlx'), 'wx');
			expect(setup.nodeWriteFile).toHaveBeenCalledExactlyOnceWith(
				join(root, 'output.kqlx'), Buffer.from(`${JSON.stringify(expected, null, 2)}\n`, 'utf8'),
			);
			expect(setup.closeFile).toHaveBeenCalledTimes(1);
			expect(setup.writeFile).not.toHaveBeenCalled();
			expect(setup.deleteFile).not.toHaveBeenCalled();
		},
	);

	it.each([
		['legacy Kusto', { legacyKusto: true }], ['SQL', { engine: 'sql', legacyKusto: false }],
	] as const)('rejects explicit active-content authoring for %s before effects', async (_engine, request) => {
		const setup = fixture();
		await expect(setup.prepare({ ...setup.request, ...request, exposeToActiveContent: true }))
			.rejects.toMatchObject({ message: 'Active-content fixture authoring requires non-legacy Kusto.' });
		expect(setup.cleanupPersistedResultFixtureState).not.toHaveBeenCalled();
		expect(setup.auth.waitForProviderAccountRefresh).not.toHaveBeenCalled();
		expect(setup.connectionManager.addConnection).not.toHaveBeenCalled();
		expect(setup.readFile).not.toHaveBeenCalled();
		expect(setup.writeFile).not.toHaveBeenCalled();
		expect(setup.stat).not.toHaveBeenCalled();
		expect(setup.files.size).toBe(0);
	});

	it.each([null, {}, { version: 1, ...createPrimaryResultArtifactIdentity('query_fixture', 1, 1) }])(
		'refuses an own artifact field in a new active-content template (%j)', async resultArtifact => {
			const setup = fixture();
			Object.assign(setup.template.state.sections[0], { resultArtifact });
			await expect(setup.prepare({ ...setup.request, legacyKusto: false, exposeToActiveContent: true }))
				.rejects.toMatchObject({ message: 'Active-content fixture authoring requires a descriptor-free template.' });
			expect(setup.connectionManager.addConnection).not.toHaveBeenCalled();
			expect(setup.auth.setTokenOverride).not.toHaveBeenCalled();
			expect(setup.writeFile).not.toHaveBeenCalled();
			expect(setup.files.size).toBe(0);
		},
	);

	it('refuses the same template and output for new active-content authoring', async () => {
		const setup = fixture();
		const original = JSON.stringify(setup.template);
		setup.files.set(join(root, 'template.kqlx'), original);
		await expect(setup.prepare({ ...setup.request, legacyKusto: false, exposeToActiveContent: true, outputPath: setup.request.templatePath }))
			.rejects.toMatchObject({ message: 'Active-content fixture authoring requires different template and output paths.' });
		expect(setup.connectionManager.addConnection).not.toHaveBeenCalled();
		expect(setup.writeFile).not.toHaveBeenCalled();
		expect([...setup.files]).toEqual([[join(root, 'template.kqlx'), original]]);
	});

	it.each([false, true])('refuses an existing active-content output at publication (late=%s)', async late => {
		const setup = fixture(late);
		const outputPath = join(root, 'output.kqlx');
		if (!late) setup.files.set(outputPath, 'unchanged baseline bytes');
		const preparing = setup.prepare({ ...setup.request, legacyKusto: false, exposeToActiveContent: true });
		if (late) {
			try {
				await Promise.race([preparing, setup.initialCachesReady.promise]);
				setup.files.set(outputPath, 'unchanged baseline bytes');
			} finally {
				setup.assertionHeld.resolve();
			}
		}
		await expect(preparing).rejects.toMatchObject({ message: 'Active-content fixture authoring requires a new output file.' });
		expect(setup.stat).toHaveBeenCalledExactlyOnceWith({ fsPath: outputPath });
		expect(setup.writeFile).not.toHaveBeenCalled();
		expect(setup.openLocalFile).not.toHaveBeenCalled();
		expect(setup.nodeWriteFile).not.toHaveBeenCalled();
		expect(setup.deleteFile).not.toHaveBeenCalled();
		expect([...setup.files]).toEqual([[outputPath, 'unchanged baseline bytes']]);
	});

	it('refuses reuse of a successfully authored active-content output', async () => {
		const setup = fixture();
		const request = { ...setup.request, legacyKusto: false, exposeToActiveContent: true };
		await setup.prepare(request);
		const original = setup.files.get(join(root, 'output.kqlx'));
		await expect(setup.prepare(request)).rejects.toMatchObject({ message: 'Active-content fixture authoring requires a new output file.' });
		expect(setup.openLocalFile).toHaveBeenCalledExactlyOnceWith(join(root, 'output.kqlx'), 'wx');
		expect(setup.nodeWriteFile).toHaveBeenCalledTimes(1);
		expect(setup.closeFile).toHaveBeenCalledTimes(1);
		expect(setup.writeFile).not.toHaveBeenCalled();
		expect(setup.deleteFile).not.toHaveBeenCalled();
		expect(setup.files.get(join(root, 'output.kqlx'))).toBe(original);
	});

	it('retains an output created between stat and exclusive open without overwriting or deleting it', async () => {
		const setup = fixture();
		const outputPath = join(root, 'output.kqlx');
		const original = 'concurrent original bytes';
		const stat = setup.stat.getMockImplementation()!;
		setup.stat.mockImplementationOnce(async uri => {
			try { return await stat(uri); }
			finally { setup.files.set(uri.fsPath, original); }
		});
		const failure = await setup.prepare({ ...setup.request, legacyKusto: false, exposeToActiveContent: true })
			.then(() => undefined, (error: unknown) => error);
		expect([...setup.files]).toEqual([[outputPath, original]]);
		expect(failure).toMatchObject({ message: 'Active-content fixture authoring requires a new output file.' });
		expect(setup.stat).toHaveBeenCalledExactlyOnceWith({ fsPath: outputPath });
		expect(setup.openLocalFile).toHaveBeenCalledExactlyOnceWith(outputPath, 'wx');
		expect(setup.nodeWriteFile).not.toHaveBeenCalled();
		expect(setup.closeFile).not.toHaveBeenCalled();
		expect(setup.writeFile).not.toHaveBeenCalled();
		expect(setup.deleteFile).not.toHaveBeenCalled();
	});

	it.each([undefined, 'EACCES'])('propagates exclusive-open errors other than EEXIST (%s)', async code => {
		const setup = fixture();
		const failure = Object.assign(new Error('Exclusive output open failed.'), code === undefined ? {} : { code });
		setup.openLocalFile.mockRejectedValueOnce(failure);
		await expect(setup.prepare({ ...setup.request, legacyKusto: false, exposeToActiveContent: true })).rejects.toBe(failure);
		expect(setup.openLocalFile).toHaveBeenCalledExactlyOnceWith(join(root, 'output.kqlx'), 'wx');
		expect(setup.nodeWriteFile).not.toHaveBeenCalled();
		expect(setup.closeFile).not.toHaveBeenCalled();
		expect(setup.writeFile).not.toHaveBeenCalled();
		expect(setup.deleteFile).not.toHaveBeenCalled();
		expect(setup.files.size).toBe(0);
	});

	it.each([undefined, 'NoPermissions', 'Unavailable'])('propagates output stat errors other than FileNotFound (%s)', async code => {
		const setup = fixture();
		const failure = Object.assign(new Error('Output stat failed.'), code === undefined ? {} : { code });
		setup.stat.mockRejectedValueOnce(failure);
		await expect(setup.prepare({ ...setup.request, legacyKusto: false, exposeToActiveContent: true })).rejects.toBe(failure);
		expect(setup.writeFile).not.toHaveBeenCalled();
		expect(setup.files.size).toBe(0);
	});

	it.each([true, false])('preserves default in-place fixture reuse (legacyKusto=%s)', async legacyKusto => {
		const setup = fixture();
		setup.request.templatePath = setup.request.outputPath;
		setup.files.set(join(root, 'output.kqlx'), JSON.stringify(setup.template));
		await setup.prepare({ ...setup.request, legacyKusto });
		expect(setup.stat).not.toHaveBeenCalled();
		expectPublishedFixture(setup, legacyKusto);
	});

	it.each([true, false])('preserves exact existing-connection bytes and all capabilities (legacyKusto=%s)', async legacyKusto => {
		const setup = fixture();
		setup.connection.name = 'Existing Unit Owner';
		setup.connection.clusterUrl = 'https://existing-unit-owner.invalid';
		setup.connections.set(setup.connection.id, setup.connection);
		setup.preferences.set(setup.connection.id, setup.account.id);
		await setup.cache.setDatabases(setup.connection.id, setup.accountPartition, ['PersistedDb']);
		setup.request.templatePath = setup.request.outputPath;
		Object.assign(setup.template.state.sections[0], { resultArtifact: { version: 1 } });
		setup.files.set(join(root, 'output.kqlx'), JSON.stringify(setup.template));
		const request = { ...setup.request, legacyKusto, existingConnectionId: setup.connection.id };
		await setup.prepare(request);
		const original = setup.files.get(join(root, 'output.kqlx'))!;
		const published = JSON.parse(original) as { state: { sections: Array<{ resultArtifact: PersistedResultArtifactV1 }> } };
		expect(published.state.sections[0].resultArtifact.policy).toEqual({
			accountPartition: setup.accountPartition, authSessionGeneration: 4, leaveNoTraceRevision: 0,
			connectionRevision: 1, connectionIdentityKey: JSON.stringify([setup.connection.clusterUrl, setup.connection.authorityId]),
			exposeToActiveContent: true, sendToModel: true, shareToClipboard: true, exportToCsv: true,
		});
		for (const exposeToActiveContent of legacyKusto ? [false, 'true', 1] : [false, 'true', 1, true]) {
			await setup.prepare({ ...request, exposeToActiveContent });
			expect(setup.files.get(join(root, 'output.kqlx'))).toBe(original);
		}
		expect(published.state.sections[0].resultArtifact.lineage).toEqual([]);
		expect(setup.openLocalFile).not.toHaveBeenCalled();
		expect(setup.nodeWriteFile).not.toHaveBeenCalled();
		expect(setup.closeFile).not.toHaveBeenCalled();
		expect(setup.deleteFile).not.toHaveBeenCalled();
		expect(setup.stat).not.toHaveBeenCalled();
		expect(setup.connectionManager.addConnection).not.toHaveBeenCalled();
		expect(setup.auth.setTokenOverride).not.toHaveBeenCalled();
	});

	it.each(['database', 'schema', 'incarnation', 'policy revision', 'protected cluster'] as const)(
		'revalidates %s after active-content publication without overwriting or deleting the output', async drift => {
			const setup = fixture();
			setup.afterWrite.mockImplementationOnce(() => {
				switch (drift) {
					case 'database': setup.databases.clear(); break;
					case 'schema': setup.schemas.clear(); break;
					case 'incarnation': setup.connectionManager.getConnectionIncarnation.mockReturnValue(2); break;
					case 'policy revision': setup.snapshot.revocationGenerations[setup.connection.clusterUrl] = 1; break;
					case 'protected cluster': setup.snapshot.clusterKeys.push(setup.connection.clusterUrl); break;
				}
			});
			await expect(setup.prepare({ ...setup.request, legacyKusto: false, exposeToActiveContent: true }))
				.rejects.toMatchObject({ message: expect.stringContaining('Persisted-result Kusto fixture owner did not settle:') });
			expect([...setup.files]).toEqual([[
				join(root, 'output.kqlx'), Buffer.from(setup.afterWrite.mock.calls[0][1]).toString('utf8'),
			]]);
			expect(setup.openLocalFile).toHaveBeenCalledExactlyOnceWith(join(root, 'output.kqlx'), 'wx');
			expect(setup.nodeWriteFile).toHaveBeenCalledTimes(1);
			expect(setup.closeFile).toHaveBeenCalledTimes(1);
			expect(setup.writeFile).not.toHaveBeenCalled();
			expect(setup.deleteFile).not.toHaveBeenCalled();
		},
	);

	it.each(['identical', 'changed'] as const)('retains a concurrent %s replacement after late owner failure', async replacement => {
		const setup = fixture();
		const outputPath = join(root, 'output.kqlx');
		let replacementBytes = '';
		setup.afterWrite.mockImplementationOnce((fsPath, bytes) => {
			replacementBytes = replacement === 'identical' ? Buffer.from(bytes).toString('utf8') : 'concurrent replacement bytes';
			setup.files.set(fsPath, replacementBytes);
			setup.databases.clear();
		});
		await expect(setup.prepare({ ...setup.request, legacyKusto: false, exposeToActiveContent: true }))
			.rejects.toMatchObject({ message: expect.stringContaining('Persisted-result Kusto fixture owner did not settle:') });
		expect([...setup.files]).toEqual([[outputPath, replacementBytes]]);
		expect(setup.openLocalFile).toHaveBeenCalledExactlyOnceWith(outputPath, 'wx');
		expect(setup.nodeWriteFile).toHaveBeenCalledTimes(1);
		expect(setup.closeFile).toHaveBeenCalledTimes(1);
		expect(setup.writeFile).not.toHaveBeenCalled();
		expect(setup.deleteFile).not.toHaveBeenCalled();
	});

	it.each(['write', 'close', 'write and close'] as const)('rejects %s failure, closes the handle, and retains fixture evidence', async failureKind => {
		const setup = fixture();
		const outputPath = join(root, 'output.kqlx');
		const writeFailure = new Error('Partial fixture write failed.');
		const closeFailure = new Error('Fixture handle close failed.');
		if (failureKind !== 'close') {
			setup.nodeWriteFile.mockImplementationOnce(async (fsPath, bytes) => {
				setup.files.set(fsPath, Buffer.from(bytes).subarray(0, 12).toString('utf8'));
				throw writeFailure;
			});
		}
		if (failureKind !== 'write') setup.closeFile.mockRejectedValueOnce(closeFailure);
		const failure = await setup.prepare({ ...setup.request, legacyKusto: false, exposeToActiveContent: true })
			.then(() => undefined, (error: unknown) => error);
		expect(setup.openLocalFile).toHaveBeenCalledExactlyOnceWith(outputPath, 'wx');
		expect(setup.nodeWriteFile).toHaveBeenCalledTimes(1);
		expect(setup.closeFile).toHaveBeenCalledTimes(1);
		const expectedBytes = Buffer.from(setup.nodeWriteFile.mock.calls[0][1]);
		expect([...setup.files]).toEqual([[
			outputPath, (failureKind === 'close' ? expectedBytes : expectedBytes.subarray(0, 12)).toString('utf8'),
		]]);
		if (failureKind === 'write and close') {
			expect(failure).toMatchObject({ name: 'AggregateError', errors: [writeFailure, closeFailure] });
		} else {
			expect(failure).toBe(failureKind === 'write' ? writeFailure : closeFailure);
		}
		expect(setup.writeFile).not.toHaveBeenCalled();
		expect(setup.deleteFile).not.toHaveBeenCalled();
	});

	it.each([true, false])('preserves default workspace-writer cleanup after late owner failure (legacyKusto=%s)', async legacyKusto => {
		const setup = fixture();
		setup.afterWrite.mockImplementationOnce(() => { setup.databases.clear(); });
		await expect(setup.prepare({ ...setup.request, legacyKusto }))
			.rejects.toMatchObject({ message: expect.stringContaining('Persisted-result Kusto fixture owner did not settle:') });
		expect(setup.writeFile).toHaveBeenCalledTimes(1);
		expect(setup.deleteFile).toHaveBeenCalledExactlyOnceWith(
			{ fsPath: join(root, 'output.kqlx') }, { recursive: false, useTrash: false },
		);
		expect(setup.openLocalFile).not.toHaveBeenCalled();
		expect(setup.nodeWriteFile).not.toHaveBeenCalled();
		expect(setup.closeFile).not.toHaveBeenCalled();
		expect(setup.files.size).toBe(0);
	});

	it('rebuilds synthetic caches after provider refresh drops the account during setup', async () => {
		const setup = fixture();
		let refreshCount = 0;
		setup.auth.waitForProviderAccountRefresh.mockImplementation(async () => {
			if (++refreshCount === 2) setup.preferences.delete(setup.connection.id);
		});

		await expect(setup.prepare(setup.request)).resolves.toEqual({
			outputPath: join(root, 'output.kqlx'), connectionId: setup.connection.id,
		});
		expect(refreshCount).toBeGreaterThanOrEqual(3);
		expect(setup.auth.setTokenOverride).toHaveBeenCalledTimes(2);
		expectPublishedFixture(setup, true);
	});

	it.each([undefined, 'previous-account'])('recovers both caches after preference loss (%s) before publication', async previousAccount => {
		const setup = fixture(true);
		const authStarted = deferred();
		const authHeld = deferred();
		const lifecycleStarted = deferred();
		const lifecycleHeld = deferred();
		const preparing = setup.prepare(setup.request);
		try {
			await Promise.race([preparing, setup.initialCachesReady.promise]);
			expect(setup.databases.size).toBe(1);
			expect(setup.schemas.size).toBe(1);
			expect(setup.writeFile).not.toHaveBeenCalled();
			if (previousAccount) setup.preferences.set(setup.connection.id, previousAccount);
			else setup.preferences.delete(setup.connection.id);
			const settleAuth = setup.auth.waitForWriteSettlement.getMockImplementation()!;
			const settleLifecycle = setup.connectionManager.waitForSettlement.getMockImplementation()!;
			setup.auth.waitForWriteSettlement.mockImplementationOnce(async () => {
				authStarted.resolve(); await authHeld.promise; await settleAuth();
			});
			setup.connectionManager.waitForSettlement.mockImplementationOnce(async () => {
				lifecycleStarted.resolve(); await lifecycleHeld.promise; await settleLifecycle();
			});
			setup.assertionHeld.resolve();
			await Promise.race([preparing, authStarted.promise]);
			expect(setup.cache.setDatabases).toHaveBeenCalledTimes(1);
			expect(setup.writeSchema).toHaveBeenCalledTimes(1);
			expect(setup.writeFile).not.toHaveBeenCalled();
			authHeld.resolve();
			await Promise.race([preparing, lifecycleStarted.promise]);
			expect(setup.cache.setDatabases).toHaveBeenCalledTimes(1);
			expect(setup.writeSchema).toHaveBeenCalledTimes(1);
			expect(setup.writeFile).not.toHaveBeenCalled();
		} finally {
			setup.assertionHeld.resolve(); authHeld.resolve(); lifecycleHeld.resolve();
		}
		await expect(preparing).resolves.toEqual({ outputPath: join(root, 'output.kqlx'), connectionId: setup.connection.id });
		expect(setup.auth.setTokenOverride).toHaveBeenCalledTimes(2);
		expect(setup.clearCaches).toHaveBeenCalledTimes(2);
		expect(setup.cache.setDatabases).toHaveBeenCalledTimes(2);
		expect(setup.writeSchema).toHaveBeenCalledTimes(2);
		expect(setup.preferences.get(setup.connection.id)).toBe(setup.account.id);
		expectPublishedFixture(setup, true);
	});

	it.each([
		['database', '"cachedDatabases":[]'],
		['schema', '"hasCachedSchema":false'],
		['duplicate owner', '"matchingOwnerIds":["fixture-connection","duplicate"]'],
		['incarnation', '"connectionIncarnationMatches":false'],
		['policy revision', '"leaveNoTraceRevision":1'],
		['protected cluster', '"protectedResult":true'],
		['late preference loss', '"partitionMatches":false'],
	])('rejects %s drift without read-miss repairs or publication', async (drift, detail) => {
		const setup = fixture(true);
		const preparing = setup.prepare(setup.request);
		try {
			await Promise.race([preparing, setup.initialCachesReady.promise]);
			switch (drift) {
				case 'database': setup.databases.clear(); break;
				case 'schema': setup.schemas.clear(); break;
				case 'duplicate owner': setup.connections.set('duplicate', { ...setup.connection, id: 'duplicate' }); break;
				case 'incarnation': setup.connectionManager.getConnectionIncarnation.mockReturnValue(2); break;
				case 'policy revision': setup.snapshot.revocationGenerations[setup.connection.clusterUrl] = 1; break;
				case 'protected cluster': setup.snapshot.clusterKeys.push(setup.connection.clusterUrl); break;
				case 'late preference loss': {
					const readSchema = setup.readSchema.getMockImplementation()!;
					setup.readSchema.mockImplementationOnce(async (...args) => {
						setup.preferences.delete(setup.connection.id);
						await setup.auth.setTokenOverride();
						await setup.auth.waitForWriteSettlement();
						await setup.connectionManager.waitForSettlement();
						return readSchema(...args);
					});
					break;
				}
			}
		} finally {
			setup.assertionHeld.resolve();
		}
		await expect(preparing).rejects.toMatchObject({ message: expect.stringContaining(detail) });
		expect(setup.auth.setTokenOverride).toHaveBeenCalledTimes(drift === 'late preference loss' ? 2 : 1);
		expect(setup.cache.setDatabases).toHaveBeenCalledTimes(1);
		expect(setup.writeSchema).toHaveBeenCalledTimes(1);
		expect(setup.writeFile).not.toHaveBeenCalled();
		expect(setup.files.size).toBe(0);
	});

	it.each([
		['initial', 'database', false], ['initial', 'schema', false],
		['recovery', 'database', false], ['recovery', 'schema', false],
		['recovery', 'database', true], ['recovery', 'schema', true],
	] as const)('rejects a %s %s cache write (throws=%s) without publishing', async (phase, failedWrite, throws) => {
		const setup = fixture(phase === 'recovery');
		const failure = new Error(`${failedWrite} storage failure`);
		const writer = failedWrite === 'database' ? setup.cache.setDatabases : setup.writeSchema;
		const rejectWrite = () => throws ? writer.mockRejectedValueOnce(failure) : writer.mockResolvedValueOnce(false);
		if (phase === 'initial') rejectWrite();
		const preparing = setup.prepare(setup.request);
		if (phase === 'recovery') {
			try {
				await Promise.race([preparing, setup.initialCachesReady.promise]);
				setup.preferences.delete(setup.connection.id);
				rejectWrite();
			} finally {
				setup.assertionHeld.resolve();
			}
		}
		if (throws) {
			await expect(preparing).rejects.toBe(failure);
		} else {
			await expect(preparing).rejects.toMatchObject({
				message: `Persisted-result Kusto fixture ${failedWrite} cache write was superseded.`,
			});
		}
		if (failedWrite === 'database') expect(setup.writeSchema).toHaveBeenCalledTimes(phase === 'initial' ? 0 : 1);
		expect(setup.writeFile).not.toHaveBeenCalled();
		expect(setup.files.size).toBe(0);
	});
});

describe('Copilot clarification offline fixture', () => {
	function fixture(holdSideEffects = false, failedWrite?: 'database' | 'schema') {
		const account = { id: 'kusto-copilot-clarification-e2e-account', label: 'Kusto Copilot clarification E2E account' };
		const clusterUrl = 'https://copilot-clarification-e2e.invalid';
		type Connection = { id: string; name: string; clusterUrl: string; database: string; authorityId: string };
		const userConnection: Connection = {
			id: 'user-connection', name: 'User Connection', clusterUrl, database: 'UserDb', authorityId: 'organizations',
		};
		const connections = new Map<string, Connection>([[userConnection.id, userConnection]]);
		const preferences = new Map([[userConnection.id, 'user-account']]);
		const tokens = new Map([['organizations/user-account', 'user-token']]);
		const databases = new Map([[userConnection.id, { accountPartition: 'organizations/user-account', databases: ['UserDb'] }]]);
		const schemas = new Map<string, CachedSchemaEntry>([['user-schema', {
			connectionId: userConnection.id, accountPartition: 'organizations/user-account',
			schema: { tables: ['UserTable'], columnTypesByTable: {} }, version: SCHEMA_CACHE_VERSION, timestamp: 1,
		}]]);
		const originalUserSchema = schemas.get('user-schema');
		const authHeld = deferred();
		const lifecycleHeld = deferred();
		const authStarted = deferred();
		const lifecycleStarted = deferred();
		if (!holdSideEffects) { authHeld.resolve(); lifecycleHeld.resolve(); }
		let authTail = Promise.resolve();
		let lifecycleTail = Promise.resolve();
		const clearCaches = (connectionId: string) => {
			databases.delete(connectionId);
			for (const [cacheKey, entry] of schemas) if (entry.connectionId === connectionId) schemas.delete(cacheKey);
		};
		const queueAuthChange = (connectionId: string) => {
			authTail = authTail.then(async () => {
				await authHeld.promise;
				lifecycleTail = lifecycleTail.then(async () => { await lifecycleHeld.promise; clearCaches(connectionId); });
			});
		};
		const auth = {
			waitForProviderAccountRefresh: vi.fn().mockResolvedValue(undefined),
			waitForWriteSettlement: vi.fn(async () => { authStarted.resolve(); await authTail; }),
			getAccountPartition: (authorityId: string, accountId: string) => `${authorityId}/${accountId}`,
			setExplicitAccount: async (connectionId: string, selected: typeof account) => {
				preferences.set(connectionId, selected.id); queueAuthChange(connectionId);
			},
			setTokenOverride: async (authorityId: string, accountId: string, token: string, connectionIds: string[]) => {
				tokens.set(`${authorityId}/${accountId}`, token);
				for (const connectionId of connectionIds) queueAuthChange(connectionId);
			},
			clearTokenOverride: vi.fn(async (authorityId: string, accountId: string, connectionIds: string[]) => {
				tokens.delete(`${authorityId}/${accountId}`);
				for (const connectionId of connectionIds) queueAuthChange(connectionId);
			}),
			removeConnection: async (connectionId: string) => { preferences.delete(connectionId); queueAuthChange(connectionId); },
		};
		let nextConnectionId = 0;
		const connectionManager = {
			getConnections: () => [...connections.values()],
			addConnection: async (configuration: Omit<Connection, 'id' | 'authorityId'>) => {
				const connection = { ...configuration, id: `fixture-${++nextConnectionId}`, authorityId: 'organizations' };
				connections.set(connection.id, connection);
				return connection;
			},
			removeConnection: async (connectionId: string) => { connections.delete(connectionId); },
			waitForSettlement: vi.fn(async () => { lifecycleStarted.resolve(); await lifecycleTail; }),
		};
		const cache = {
			setDatabases: vi.fn(async (connectionId: string, accountPartition: string, values: string[]) => {
				if (failedWrite === 'database') return false;
				databases.set(connectionId, { accountPartition, databases: values });
				return true;
			}),
			clearConnection: vi.fn(async (connectionId: string) => { databases.delete(connectionId); }),
		};
		const writeSchema = vi.fn(async (_storage: string, cacheKey: string, entry: CachedSchemaEntry) => {
			if (failedWrite === 'schema') return false;
			schemas.set(cacheKey, entry);
			return true;
		});
		const deleteSchemas = vi.fn(async (_storage: string, connectionIds: ReadonlySet<string>) => {
			for (const [cacheKey, entry] of schemas) if (connectionIds.has(entry.connectionId!)) schemas.delete(cacheKey);
		});
		const post = vi.fn(async (message: { type: string; connection: Connection; database: string }) => {
			const partition = auth.getAccountPartition(message.connection.authorityId, account.id);
			return {
				database: databases.get(message.connection.id),
				schema: schemas.get(schemaCacheKey(clusterUrl, message.database, message.connection.id, partition)),
			};
		});
		const callbacks = ['seedCopilotClarificationConnection', 'removeCopilotClarificationConnection']
			.map(command => extensionCommandCallback(`kustoWorkbench.test.${command}`));
		const [seed, remove] = runInNewContext(ts.transpileModule(`[${callbacks.join(',')}];`, {
			compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
		}).outputText, {
			copilotClarificationConnectionName: 'Kusto Copilot Clarification E2E',
			copilotClarificationCluster: clusterUrl, copilotClarificationAccount: account, copilotClarificationAuth: auth,
			connectionManager, testConnectionCache: cache, context: { globalStorageUri: 'fixture-storage' },
			SCHEMA_CACHE_VERSION, schemaCacheKey, writeCachedSchemaToDisk: writeSchema,
			deleteCachedSchemasForConnections: deleteSchemas, toolOrchestrator: { postToAllWebviews: post },
		}) as [() => Promise<Connection>, () => Promise<void>];
		const assertUserUntouched = () => {
			expect(connections.get(userConnection.id)).toEqual(userConnection);
			expect(preferences.get(userConnection.id)).toBe('user-account');
			expect(tokens.get('organizations/user-account')).toBe('user-token');
			expect(databases.get(userConnection.id)?.databases).toEqual(['UserDb']);
			expect(schemas.get('user-schema')).toBe(originalUserSchema);
		};
		return {
			seed, remove, post, auth, cache, writeSchema, deleteSchemas, connectionManager,
			connections, preferences, tokens, databases, schemas, assertUserUntouched,
			authHeld, lifecycleHeld, authStarted, lifecycleStarted,
		};
	}

	it('publishes only after delayed auth clears settle and both offline caches exist', async () => {
		const setup = fixture(true);
		const seeding = setup.seed();
		try {
			await Promise.race([seeding, setup.authStarted.promise]);
			expect(setup.post).not.toHaveBeenCalled();
			expect(setup.cache.setDatabases).not.toHaveBeenCalled();
			setup.authHeld.resolve();
			await Promise.race([seeding, setup.lifecycleStarted.promise]);
			expect(setup.post).not.toHaveBeenCalled();
			expect(setup.writeSchema).not.toHaveBeenCalled();
		} finally {
			setup.authHeld.resolve(); setup.lifecycleHeld.resolve();
			await seeding;
		}
		const connection = await seeding;
		expect(setup.post).toHaveBeenCalledExactlyOnceWith({ type: 'e2eCopilotClarificationConnection', connection, database: 'ChecklistDb' });
		const published = await setup.post.mock.results[0].value;
		expect(published.database).toEqual({ accountPartition: 'organizations/kusto-copilot-clarification-e2e-account', databases: ['ChecklistDb'] });
		expect(published.schema).toMatchObject({
			connectionId: connection.id, database: 'ChecklistDb', clusterUrl: connection.clusterUrl,
			accountPartition: published.database!.accountPartition, version: SCHEMA_CACHE_VERSION,
			schema: { tables: ['events'], columnTypesByTable: { events: { Timestamp: 'datetime' } } },
		});
		const raw = published.schema!.schema.rawSchemaJson as { Databases: { ChecklistDb: { Tables: { events: { OrderedColumns: unknown } } } } };
		expect(Array.isArray(raw.Databases.ChecklistDb.Tables.events.OrderedColumns)).toBe(true);
		const parsedColumns: Record<string, Record<string, string>> = {};
		extractSchemaFromJson(raw, parsedColumns);
		expect(parsedColumns).toEqual({ events: { Timestamp: 'System.DateTime' } });
		setup.assertUserUntouched();
	});

	it.each(['database', 'schema'] as const)('rejects a superseded %s write without publishing', async failedWrite => {
		const setup = fixture(false, failedWrite);
		await expect(setup.seed()).rejects.toThrow(new RegExp(`${failedWrite} cache write`, 'i'));
		expect(setup.post).not.toHaveBeenCalled();
		if (failedWrite === 'database') expect(setup.writeSchema).not.toHaveBeenCalled();
		await setup.remove();
		expect([...setup.connections.keys()]).toEqual(['user-connection']);
		expect([...setup.databases.keys()]).toEqual(['user-connection']);
		expect([...setup.schemas.keys()]).toEqual(['user-schema']);
		setup.assertUserUntouched();
	});

	it('reseeds and removes only fixture state with awaited cleanup', async () => {
		const setup = fixture();
		const first = await setup.seed();
		const second = await setup.seed();
		expect(second.id).not.toBe(first.id);
		expect(setup.preferences.has(first.id)).toBe(false);
		expect(setup.databases.has(first.id)).toBe(false);
		expect([...setup.schemas.values()].some(entry => entry.connectionId === first.id)).toBe(false);
		setup.auth.waitForWriteSettlement.mockClear();
		setup.connectionManager.waitForSettlement.mockClear();
		await setup.remove();
		expect(setup.auth.waitForWriteSettlement).toHaveBeenCalled();
		expect(setup.connectionManager.waitForSettlement).toHaveBeenCalled();
		expect(setup.cache.clearConnection).toHaveBeenCalledWith(second.id);
		expect(setup.deleteSchemas.mock.calls.at(-1)?.[0]).toBe('fixture-storage');
		expect([...setup.deleteSchemas.mock.calls.at(-1)![1]]).toEqual([second.id]);
		expect([...setup.connections.keys()]).toEqual(['user-connection']);
		expect([...setup.preferences.keys()]).toEqual(['user-connection']);
		expect([...setup.tokens.keys()]).toEqual(['organizations/user-account']);
		expect([...setup.databases.keys()]).toEqual(['user-connection']);
		expect([...setup.schemas.keys()]).toEqual(['user-schema']);
		await setup.remove();
		setup.assertUserUntouched();
	});
});

describe('identity checklist real-service regression probe', () => {
	it.each([
		'none', 'local-update', 'external-replacement', 'delayed-cache-invalidation',
		'database-write-superseded', 'database-write-rejected', 'schema-write-superseded', 'schema-write-rejected',
	] as const)(
		'settles identity caches and reports exact fixture failures (%s)', async lossKind => {
		const { KustoConnectionCache } = await import('../../../src/host/kustoConnectionCache');
		const schemaCache = await import('../../../src/host/schemaCache');
		const fileSystem = await import('node:fs/promises');
		const storagePath = mkdtempSync(join(tmpdir(), 'kusto-identity-preference-probe-'));
		const originalFileSystem = Object.getOwnPropertyDescriptor(vscode.workspace, 'fs')!;
		Object.defineProperty(vscode.workspace, 'fs', { value: {
			...vscode.workspace.fs,
			createDirectory: async (uri: vscode.Uri) => { await fileSystem.mkdir(uri.fsPath, { recursive: true }); },
			stat: async (uri: vscode.Uri) => {
				const stat = await fileSystem.stat(uri.fsPath);
				return { type: stat.isDirectory() ? vscode.FileType.Directory : vscode.FileType.File,
					ctime: stat.birthtimeMs, mtime: stat.mtimeMs, size: stat.size };
			},
			readFile: (uri: vscode.Uri) => fileSystem.readFile(uri.fsPath),
			writeFile: (uri: vscode.Uri, bytes: Uint8Array) => fileSystem.writeFile(uri.fsPath, bytes),
			readDirectory: async (uri: vscode.Uri) => (await fileSystem.readdir(uri.fsPath, { withFileTypes: true }))
				.map(entry => [entry.name, entry.isDirectory() ? 2 : 1]),
			delete: (uri: vscode.Uri, options?: { recursive?: boolean }) => fileSystem.rm(uri.fsPath, { recursive: !!options?.recursive, force: true }),
		} });
		const preferenceKey = 'kusto.auth.connectionPreferences.v1';
		const state: Record<string, unknown> = {};
		let persisted: Record<string, unknown> = {};
		let injectPreferenceLoss = false;
		const preferenceWrites: string[][] = [];
		const secrets = new Map<string, string>();
		const context = {
			extensionMode: 2,
			subscriptions: [] as vscode.Disposable[],
			globalStorageUri: vscode.Uri.file(storagePath),
			globalState: {
				get: (key: string, fallback?: unknown) => state[key] ?? fallback,
				keys: () => Object.keys(state),
				update: async (key: string, value: unknown) => {
					if (value === undefined) delete state[key];
					else state[key] = JSON.parse(JSON.stringify(value));
					if (key === preferenceKey) preferenceWrites.push(Object.keys((state[key] ?? {}) as object));
					if (injectPreferenceLoss && key === STORAGE_KEYS.favorites && Array.isArray(value) && value.length > 0) {
						injectPreferenceLoss = false;
						if (lossKind === 'local-update') await context.globalState.update(preferenceKey, {});
						else delete state[preferenceKey];
					}
					await new Promise(resolve => setTimeout(resolve, 1));
					persisted = JSON.parse(JSON.stringify(state));
				},
			},
			secrets: {
				get: async (key: string) => secrets.get(key),
				keys: async () => [...secrets.keys()],
				store: async (key: string, value: string) => { secrets.set(key, value); },
				delete: async (key: string) => { secrets.delete(key); },
			},
		} as unknown as vscode.ExtensionContext;
		const auth = KustoAuthPreferenceService.getInstance(context);
		const getAuth = vi.spyOn(KustoAuthPreferenceService, 'getInstance');
		const manager = new ConnectionManager(context);
		const clients = [new KustoQueryClient(context, undefined, manager), new KustoQueryClient(context, undefined, manager)];
		const databaseCache = new KustoConnectionCache(context);
		let invalidationAdmitted = deferred();
		let releaseInvalidation = deferred();
		let cachePublication = deferred();
		let lifecycleAwaited = deferred();
		let holdInvalidation = false;
		let injectCacheFailure = false;
		let pendingInvalidations = 0;
		let pendingSchemaInvalidations = 0;
		const clearAccountPartition = KustoConnectionCache.prototype.clearAccountPartition;
		const clearPartition = vi.spyOn(KustoConnectionCache.prototype, 'clearAccountPartition').mockImplementation(function (partition) {
			if (!holdInvalidation) return clearAccountPartition.call(this, partition);
			pendingInvalidations++;
			invalidationAdmitted.resolve();
			return releaseInvalidation.promise.then(async () => {
				await clearAccountPartition.call(this, partition);
				pendingInvalidations--;
			});
		});
		const clearSchemaAccountPartitions = schemaCache.deleteCachedSchemasForAccountPartitions;
		const clearSchemaPartitions = vi.spyOn(schemaCache, 'deleteCachedSchemasForAccountPartitions').mockImplementation((...args) => {
			if (!holdInvalidation) return clearSchemaAccountPartitions(...args);
			pendingSchemaInvalidations++;
			return releaseInvalidation.promise.then(async () => {
				const deleted = await clearSchemaAccountPartitions(...args);
				pendingSchemaInvalidations--;
				return deleted;
			});
		});
		const setTokenOverride = auth.setTokenOverride.bind(auth);
		const override = vi.spyOn(auth, 'setTokenOverride').mockImplementation(async (...args) => {
			holdInvalidation = lossKind === 'delayed-cache-invalidation';
			try { await setTokenOverride(...args); }
			finally { holdInvalidation = false; }
		});
		const waitForSettlement = manager.waitForSettlement.bind(manager);
		const settlement = vi.spyOn(manager, 'waitForSettlement').mockImplementation(async () => {
			if (pendingInvalidations) lifecycleAwaited.resolve();
			await waitForSettlement();
		});
		const setDatabases = databaseCache.setDatabases.bind(databaseCache);
		const databaseWrites = vi.spyOn(databaseCache, 'setDatabases').mockImplementation(async (...args) => {
			if (injectCacheFailure && lossKind.startsWith('database-')
				&& manager.getConnections().find(connection => connection.id === args[0])?.name === 'E2E Identity Checklist Foobar') {
				if (lossKind === 'database-write-rejected') throw new Error('database storage unavailable');
				return false;
			}
			return setDatabases(...args);
		});
		const writeSchema = vi.fn(async (...args: Parameters<typeof schemaCache.writeCachedSchemaToDisk>) => {
			cachePublication.resolve();
			if (injectCacheFailure && lossKind.startsWith('schema-')
				&& manager.getConnections().find(connection => connection.id === args[2].connectionId)?.name === 'E2E Identity Checklist Foobar') {
				if (lossKind === 'schema-write-rejected') throw new Error('schema storage unavailable');
				return false;
			}
			return schemaCache.writeCachedSchemaToDisk(...args);
		});
		try {
			expect(getAuth.mock.calls).toEqual([[context], [context]]);
			expect(getAuth.mock.results.map(result => result.value)).toEqual([auth, auth]);
			const names = new Set([
				'testAuthAccount', 'testPrefix', 'testClusters', 'identityClipboardSentinel', 'testClusterKeys', 'isTestCluster',
				'identityChecklistPreviousSelection', 'captureIdentitySelection', 'restoreIdentitySelection',
				'withIdentityPreferenceTrace', 'assertIdentityChecklistReady', 'cleanupIdentityChecklistState',
			]);
			const declarations = new Map<string, string>();
			const sourceFile = ts.createSourceFile('extension.ts', extensionSource, ts.ScriptTarget.Latest, true);
			const visit = (node: ts.Node): void => {
				if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && names.has(node.name.text)) {
					declarations.set(node.name.text, `let ${node.name.text} = ${node.initializer?.getText(sourceFile) ?? 'undefined'};`);
				}
				ts.forEachChild(node, visit);
			};
			visit(sourceFile);
			expect([...declarations.keys()].sort()).toEqual([...names].sort());
			const source = `(() => {
				${[...declarations.values()].join('\n')}
				return { seed: ${extensionCommandCallback('kustoWorkbench.test.seedKustoIdentityChecklist')}, cleanup: cleanupIdentityChecklistState, testAuthAccount, identityClipboardSentinel };
			})();`;
			const clipboardWrite = vi.fn().mockResolvedValue(undefined);
			const fixture = runInNewContext(ts.transpileModule(source, {
				compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
			}).outputText, {
				context, connectionManager: manager, testAuthPreferences: auth, kustoClusterKey, STORAGE_KEYS,
				SCHEMA_CACHE_VERSION, schemaCacheKey,
				vscode: { env: { clipboard: { writeText: clipboardWrite } } },
				ConnectionService: { waitForLastSelectionSettlement: vi.fn().mockResolvedValue(undefined) },
				deleteCachedSchemasForConnections: schemaCache.deleteCachedSchemasForConnections,
				writeCachedSchemaToDisk: writeSchema,
				testConnectionCache: databaseCache,
			}) as {
				seed: () => Promise<{ added: KustoConnection[]; readiness: unknown[] }>;
				cleanup: () => Promise<void>;
				testAuthAccount: { id: string; label: string };
				identityClipboardSentinel: string;
			};
			const userAccount = { id: 'user-account', label: 'User account' };
			const userPartition = auth.getAccountPartition(undefined, userAccount.id);
			const userPrivateCluster = 'https://user-private.kusto.windows.net';
			const userConnection = lossKind === 'local-update' || lossKind === 'external-replacement' ? undefined
				: await manager.addConnection({ name: 'User connection', clusterUrl: 'https://user-identity.kusto.windows.net', database: 'UserDb' });
			let userSchemaBytes = '';
			if (userConnection) {
				await auth.setExplicitAccount(userConnection.id, userAccount);
				await manager.addLeaveNoTrace(userPrivateCluster);
				await auth.waitForWriteSettlement();
				await manager.waitForSettlement();
				expect(await databaseCache.setDatabases(userConnection.id, userPartition, ['UserDb'])).toBe(true);
				const userSchemaKey = schemaCacheKey(userConnection.clusterUrl, 'UserDb', userConnection.id, userPartition);
				expect(await schemaCache.writeCachedSchemaToDisk(context.globalStorageUri, userSchemaKey, {
					schema: { tables: ['UserTable'], columnTypesByTable: { UserTable: { UserValue: 'string' } } },
					timestamp: Date.now(), version: SCHEMA_CACHE_VERSION, clusterUrl: userConnection.clusterUrl,
					database: 'UserDb', connectionId: userConnection.id, accountPartition: userPartition,
				})).toBe(true);
				userSchemaBytes = readFileSync(schemaCache.getSchemaCacheFileUri(context.globalStorageUri, userSchemaKey).fsPath, 'utf8');
				await context.globalState.update(STORAGE_KEYS.lastConnectionId, userConnection.id);
				await context.globalState.update(STORAGE_KEYS.lastDatabase, 'UserDb');
			}
			const assertUserUntouched = async () => {
				if (!userConnection) return;
				expect(manager.getConnections().find(connection => connection.id === userConnection.id)).toEqual(userConnection);
				expect(auth.getPreference(userConnection.id)).toEqual({ mode: 'explicit', accountId: userAccount.id });
				expect(databaseCache.getDatabases(userConnection.id, userPartition, false)).toEqual(['UserDb']);
				const userSchemaKey = schemaCacheKey(userConnection.clusterUrl, 'UserDb', userConnection.id, userPartition);
				expect(readFileSync(schemaCache.getSchemaCacheFileUri(context.globalStorageUri, userSchemaKey).fsPath, 'utf8')).toBe(userSchemaBytes);
				expect(context.globalState.get(STORAGE_KEYS.lastConnectionId)).toBe(userConnection.id);
				expect(context.globalState.get(STORAGE_KEYS.lastDatabase)).toBe('UserDb');
				expect(await manager.runWithLeaveNoTraceSnapshotLock(async snapshot => snapshot.clusterKeys))
					.toContain(kustoClusterKey(userPrivateCluster));
			};
			const allIds = new Set<string>();
			for (let iteration = 0; iteration < 2; iteration++) {
				invalidationAdmitted = deferred();
				releaseInvalidation = deferred();
				cachePublication = deferred();
				lifecycleAwaited = deferred();
				databaseWrites.mockClear();
				writeSchema.mockClear();
				const originalGet = context.globalState.get;
				const originalUpdate = context.globalState.update;
				if (iteration === 1 && (lossKind === 'local-update' || lossKind === 'external-replacement')) {
					injectPreferenceLoss = true;
					const message = await fixture.seed().then(() => '', (error: Error) => error.message);
					expect(message).toContain('at fixture-complete:');
					expect(message).not.toContain('kusto-workbench-identity-e2e-token');
					const trace = JSON.parse(message.split(' preferenceTrace=')[1]) as Array<{
						event: string; storageKey?: string; snapshot: { present: boolean; keys: string[]; explicitTestKeys: string[] }; stack?: string;
					}>;
					const assignedAt = trace.findLastIndex(event => event.event === 'write-request' && event.snapshot.explicitTestKeys.length === 5);
					expect(assignedAt).toBeGreaterThanOrEqual(0);
					const afterAssignment = trace.slice(assignedAt + 1);
					expect(afterAssignment.some(event => event.event === 'write-request' && event.snapshot.keys.length === 0)).toBe(lossKind === 'local-update');
					expect(afterAssignment).toContainEqual(expect.objectContaining({
						snapshot: { present: lossKind === 'local-update', keys: [], explicitTestKeys: [] },
					}));
					if (lossKind === 'local-update') {
						expect(afterAssignment).toContainEqual(expect.objectContaining({
							event: 'write-request', storageKey: preferenceKey, stack: expect.stringContaining('update'),
						}));
					}
					expect(manager.getConnections()).toHaveLength(5);
					for (const connection of manager.getConnections()) expect(auth.getPreference(connection.id)).toEqual({ mode: 'automatic' });
					expect(context.globalState.get).toBe(originalGet);
					expect(context.globalState.update).toBe(originalUpdate);
					break;
				}
				if (iteration === 1 && (lossKind.startsWith('database-') || lossKind.startsWith('schema-'))) {
					injectCacheFailure = true;
					const failedCache = lossKind.startsWith('database-') ? 'database' : 'schema';
					const message = await fixture.seed().then(() => '', (error: Error) => error.message);
					expect(message).toContain(lossKind.endsWith('rejected') ? `${failedCache} storage unavailable`
						: `Identity checklist ${failedCache} cache write was superseded for E2E Identity Checklist Foobar.`);
					expect(databaseWrites).toHaveBeenCalledTimes(4);
					expect(writeSchema).toHaveBeenCalledTimes(failedCache === 'database' ? 3 : 4);
					for (const connection of manager.getConnections().filter(connection => connection.id !== userConnection?.id)) {
						expect(auth.getPreference(connection.id)).toEqual({ mode: 'explicit', accountId: fixture.testAuthAccount.id });
					}
					expect(context.globalState.get).toBe(originalGet);
					expect(context.globalState.update).toBe(originalUpdate);
					await assertUserUntouched();
					break;
				}
				const seeding = fixture.seed();
				let writesBeforeInvalidationSettled = 0;
				if (lossKind === 'delayed-cache-invalidation') {
					await invalidationAdmitted.promise;
					await Promise.race([cachePublication.promise, lifecycleAwaited.promise]);
					writesBeforeInvalidationSettled = databaseWrites.mock.calls.length + writeSchema.mock.calls.length;
					expect(pendingInvalidations).toBe(2);
					expect(pendingSchemaInvalidations).toBe(2);
					releaseInvalidation.resolve();
				}
				const result = await seeding;
				await auth.waitForWriteSettlement();
				await manager.waitForSettlement();
				expect(writesBeforeInvalidationSettled).toBe(0);
				expect(pendingInvalidations + pendingSchemaInvalidations).toBe(0);
				expect(clipboardWrite).toHaveBeenLastCalledWith(fixture.identityClipboardSentinel);
				expect(result.added).toHaveLength(5);
				expect(result.readiness).toHaveLength(5);
				const expected: Record<string, unknown> = userConnection
					? { [userConnection.id]: { mode: 'explicit', accountId: userAccount.id } } : {};
				for (const connection of result.added) {
					expect(allIds.has(connection.id)).toBe(false);
					allIds.add(connection.id);
					expect(auth.getPreference(connection.id)).toEqual({ mode: 'explicit', accountId: fixture.testAuthAccount.id });
					const accountPartition = auth.getAccountPartition(connection.authorityId, fixture.testAuthAccount.id);
					expect(databaseCache.getDatabases(connection.id, accountPartition, false)).toEqual(
						kustoClusterKey(connection.clusterUrl) === kustoClusterKey('identityadx.westus') ? ['ChecklistDb', 'CachedOnlyDb'] : ['ChecklistDb'],
					);
					expect(await schemaCache.readCachedSchemaFromDiskByCluster(
						context.globalStorageUri, connection.clusterUrl, 'ChecklistDb', connection.id, accountPartition,
					)).toMatchObject({
						connectionId: connection.id, accountPartition, database: 'ChecklistDb', version: SCHEMA_CACHE_VERSION,
						schema: { tables: ['NeedleTable'], columnTypesByTable: { NeedleTable: { Timestamp: 'datetime', Value: 'long' } } },
					});
					expected[connection.id] = { mode: 'explicit', accountId: fixture.testAuthAccount.id };
				}
				expect(state[preferenceKey], JSON.stringify(preferenceWrites)).toEqual(expected);
				expect(persisted[preferenceKey]).toEqual(expected);
				expect(manager.getConnections().map(connection => connection.id).sort()).toEqual(Object.keys(expected).sort());
				expect(context.globalState.get).toBe(originalGet);
				expect(context.globalState.update).toBe(originalUpdate);
				await assertUserUntouched();
			}
			expect(allIds.size).toBe(lossKind === 'none' || lossKind === 'delayed-cache-invalidation' ? 10 : 5);
			await fixture.cleanup();
			await auth.waitForWriteSettlement();
			await manager.waitForSettlement();
			await assertUserUntouched();
			expect(manager.getConnections()).toEqual(userConnection ? [userConnection] : []);
			expect(databaseCache.getEntries().map(entry => entry.connectionId)).toEqual(userConnection ? [userConnection.id] : []);
			expect((await fileSystem.readdir(schemaCache.getSchemaCacheDirUri(context.globalStorageUri).fsPath))).toHaveLength(userConnection ? 1 : 0);
		} finally {
			releaseInvalidation.resolve();
			await auth.waitForWriteSettlement();
			await waitForSettlement();
			databaseWrites.mockRestore();
			settlement.mockRestore();
			override.mockRestore();
			clearPartition.mockRestore();
			clearSchemaPartitions.mockRestore();
			getAuth.mockRestore();
			for (const client of clients) client.dispose();
			auth.dispose();
			manager.dispose();
			await waitForSettlement();
			Object.defineProperty(vscode.workspace, 'fs', originalFileSystem);
			rmSync(storagePath, { recursive: true, force: true });
		}
	});
});

describe('first-launch integration inventory', () => {
	it('stages external MCP setup assets for compile and development watch', () => {
		expect(packageJson.scripts['prepare:external-mcp']).toContain('stage-mcp-connector-runtime.mjs');
		expect(packageJson.scripts['prepare:external-mcp']).toContain('package-external-mcp-bootstrap.mjs');
		expect(packageJson.scripts.compile).toContain('npm run prepare:external-mcp');
		expect(packageJson.scripts.prewatch).toBe('npm run prepare:external-mcp');
		const tasks = JSON.parse(readFileSync(join(root, '.vscode', 'tasks.json'), 'utf8')
			.replace(/^\s*\/\/.*$/gm, '')) as { tasks: Array<{ label?: string; dependsOn?: string[] }> };
		const watch = tasks.tasks.find(task => task.label === 'watch');
		expect(watch?.dependsOn).toContain('npm: prepare:external-mcp');
	});

	it('activates for every supported cold-open language and extension URI', () => {
		for (const event of ['onLanguage:kql', 'onLanguage:kqlx', 'onLanguage:sqlx', 'onLanguage:sql', 'onLanguage:markdown', 'onUri']) {
			expect(packageJson.activationEvents).toContain(event);
		}
	});

	it('declares support for installed extensions in the Agents window', () => {
		expect(packageJson.capabilities?.agentsWindow?.supported).toBe(true);
	});

	it('preserves all custom-editor selectors and automatic-opening priorities across windows', () => {
		expect(packageJson.contributes.customEditors.map(editor => ({
			viewType: editor.viewType,
			patterns: editor.selector.map(selector => selector.filenamePattern),
			priority: editor.priority,
		}))).toEqual([
			{ viewType: 'kusto.kqlxEditor', patterns: ['*.kqlx', '*.mdx', '*.sqlx'], priority: 'default' },
			{ viewType: 'kusto.mdCompatEditor', patterns: ['*.md'], priority: 'option' },
			{ viewType: 'kusto.kqlCompatEditor', patterns: ['*.kql', '*.csl'], priority: 'option' },
			{ viewType: 'kusto.sqlCompatEditor', patterns: ['*.sql'], priority: 'option' },
		]);
	});

	it('activates identity fixture setup before opening an editor', () => {
		for (const command of [
			'cleanupKustoIdentityChecklist',
			'prepareKustoIdentitySelectionBaseline',
			'seedKustoIdentityChecklist',
		]) {
			expect(packageJson.activationEvents).toContain(`onCommand:kustoWorkbench.test.${command}`);
		}
	});

	it('cold-activates legacy external integration command aliases', () => {
		for (const command of [
			'kusto.connectCopilotCli',
			'kusto.createExternalCopilotCliConnection',
			'kusto.disconnectCopilotCli',
		]) {
			expect(packageJson.activationEvents).toContain(`onCommand:${command}`);
		}
	});

	it('settles identity cleanup and structure before assigning fixture principals', () => {
		const cleanup = extensionSource.slice(
			extensionSource.indexOf('const cleanupIdentityChecklistState'),
			extensionSource.indexOf('context.subscriptions.push(', extensionSource.indexOf('const cleanupIdentityChecklistState')),
		);
		const removeConnection = cleanup.indexOf('await connectionManager.removeConnection(connection.id)');
		const removePreference = cleanup.indexOf('await testAuthPreferences.removeConnection(connection.id)');
		expect(removeConnection).toBeGreaterThanOrEqual(0);
		expect(removePreference).toBeGreaterThanOrEqual(0);
		expect(removeConnection).toBeLessThan(removePreference);

		const seed = extensionSource.slice(
			extensionSource.indexOf("registerCommand('kustoWorkbench.test.seedKustoIdentityChecklist'"),
			extensionSource.indexOf("registerCommand('kustoWorkbench.test.assertClipboardContains'"),
		);
		const addConnection = seed.indexOf('await connectionManager.addConnection(');
		const addLeaveNoTrace = seed.indexOf('await connectionManager.addLeaveNoTrace(');
		const setExplicitAccount = seed.indexOf('testAuthPreferences.setExplicitAccounts(');
		const persistFavorites = seed.indexOf('await context.globalState.update(STORAGE_KEYS.favorites, favorites)');
		const setTokenOverride = seed.indexOf('await testAuthPreferences.setTokenOverride(');
		const setDatabases = seed.indexOf('await testConnectionCache.setDatabases(');
		const setClipboardSentinel = seed.indexOf('await vscode.env.clipboard.writeText(identityClipboardSentinel)');
		for (const marker of [addConnection, addLeaveNoTrace, setExplicitAccount, persistFavorites, setTokenOverride, setDatabases, setClipboardSentinel]) {
			expect(marker).toBeGreaterThanOrEqual(0);
		}
		expect(addConnection).toBeLessThan(addLeaveNoTrace);
		expect(addLeaveNoTrace).toBeLessThan(setExplicitAccount);
		expect(seed).toContain('added.map(connection => connection.id)');
		expect(setExplicitAccount).toBeLessThan(persistFavorites);
		expect(persistFavorites).toBeLessThan(setTokenOverride);
		expect(setTokenOverride).toBeLessThan(setDatabases);
		expect(seed).toContain('if (!schemaWritten)');
		expect(extensionSource).toContain('Clipboard assertion requires non-empty text.');
		expect(extensionSource).toContain('selection.lastConnectionIdPresent');
		expect(extensionSource).toContain('selection.lastDatabasePresent');
		expect(extensionSource).toContain('identityChecklistPreviousSelection = captureIdentitySelection();');
		expect(extensionSource).toContain("registerCommand('kustoWorkbench.test.assertAndCleanupKustoIdentitySelectionBaseline'");
		expect(extensionSource).toContain('if (previousSelection) await restoreIdentitySelection(previousSelection)');
		const baseline = extensionSource.slice(
			extensionSource.indexOf("registerCommand('kustoWorkbench.test.prepareKustoIdentitySelectionBaseline'"),
			extensionSource.indexOf("registerCommand('kustoWorkbench.test.assertAndCleanupKustoIdentitySelectionBaseline'"),
		);
		expect(baseline.indexOf('await supplementalStartupCleanup'))
			.toBeLessThan(baseline.indexOf('await cleanupIdentityChecklistState()'));
		expect(baseline.indexOf('await cleanupIdentityChecklistState()'))
			.toBeLessThan(baseline.indexOf('identitySelectionBaselinePreviousSelection = captureIdentitySelection()'));
		expect(extensionSource).toContain("rawSchemaJson: {");
		expect(extensionSource).toContain('setExplicitAccounts(');
		expect(testHelpersSource).toContain('admitKustoPublicationHostMessage(event.data)');
		expect(testHelpersSource).toContain("message.payload.policyRequestId === policyRequestId");
		expect(testHelpersSource).toContain("message.type !== 'kustoPublicationCommit'");
		expect(testHelpersSource).toContain("const shortConnection = { ...regional, clusterUrl: E2E_KUSTO_IDENTITY_CHECKLIST.regionalKey }");
		expect(testHelpersSource).toContain('shortSectionClusterUrl: shortConfigured.clusterUrl');
	});

	it('keeps the text-diagnostics seed selected after deferred supplemental startup cleanup', async () => {
		const cleanupWriteStarted = deferred();
		const releaseCleanup = deferred();
		const startupAwaited = deferred();
		const storageKeys = {
			lastConnectionId: 'kusto.lastConnectionId',
			lastDatabase: 'kusto.lastDatabase',
			cachedDatabases: 'kusto.cachedDatabases',
		};
		const previousSelectionKey = 'kusto.test.supplementalPreviousSelection';
		const state = new Map<string, unknown>([
			[storageKeys.lastConnectionId, 'user-connection'],
			[storageKeys.lastDatabase, 'UserDb'],
			[storageKeys.cachedDatabases, {}],
			['kusto.fileConnectionCache', {}],
		]);
		type FixtureConnection = { id: string; name: string; clusterUrl: string; database: string; authorityId: string };
		type SeedResult = { connectionId: string; clusterUrl: string; database: string };
		type SeedSchema = {
			connectionId: string;
			database: string;
			accountPartition: string;
			schema: { tables: string[]; columnTypesByTable: Record<string, Record<string, string>> };
		};
		const userConnection: FixtureConnection = {
			id: 'user-connection', name: 'User Connection', clusterUrl: 'https://user.kusto.windows.net',
			database: 'UserDb', authorityId: 'organizations',
		};
		const connections = new Map<string, FixtureConnection>([
			[userConnection.id, userConnection],
			['supplemental-connection', {
				id: 'supplemental-connection', name: 'E2E Supplemental Schema Interrupted',
				clusterUrl: 'https://supplemental-remote.westus.kusto.windows.net',
				database: 'TelemetryDb', authorityId: 'organizations',
			}],
		]);
		const preferences = new Map<string, { id: string; label: string }>();
		const databases = new Map<string, { accountPartition: string; databases: string[] }>();
		const schemas = new Map<string, SeedSchema>();
		const commands = new Map<string, () => Promise<SeedResult>>();
		const getConnections = vi.fn(() => [...connections.values()]);
		const warn = vi.fn();
		const schemaCacheKey = (clusterUrl: string, database: string, connectionId: string, accountPartition: string) =>
			JSON.stringify([clusterUrl, database, connectionId, accountPartition]);
		const seedCommandId = 'kustoWorkbench.test.seedKustoTextDiagnosticsState';
		const declarationNames = [
			'textDiagnosticsTestName', 'textDiagnosticsTestCluster', 'textDiagnosticsTestDatabase',
			'supplementalTestPrefix', 'supplementalCurrentCluster', 'supplementalRemoteCluster',
			'supplementalDatabase', 'supplementalPreviousSelectionKey', 'supplementalClusterKeys', 'testAuthAccount',
			'isSupplementalConnection', 'cleanupSupplementalSchemaDiagnosticsState',
			'hasSupplementalStartupResidue', 'supplementalStartupCleanup',
		];
		const declarations = new Map<string, string>();
		let seedRegistration: string | undefined;
		const sourceFile = ts.createSourceFile('extension.ts', extensionSource, ts.ScriptTarget.Latest, true);
		const visit = (node: ts.Node): void => {
			if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && declarationNames.includes(node.name.text)) {
				declarations.set(node.name.text, `const ${node.getText(sourceFile)};`);
			}
			if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)
				&& node.expression.name.text === 'registerCommand'
				&& node.arguments[0] && ts.isStringLiteral(node.arguments[0])
				&& node.arguments[0].text === seedCommandId) {
				seedRegistration = node.getText(sourceFile);
			}
			ts.forEachChild(node, visit);
		};
		visit(sourceFile);
		for (const name of declarationNames) expect(declarations.has(name), name).toBe(true);
		expect(seedRegistration).toBeDefined();
		const fixtureSource = ts.transpileModule(`
			${declarationNames.map(name => declarations.get(name)).join('\n')}
			((supplementalStartupCleanup) => {
				${seedRegistration};
			})(observeStartupCleanup(supplementalStartupCleanup));
			supplementalStartupCleanup;
		`, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }).outputText;
		const startupCleanup = runInNewContext(fixtureSource, {
			STORAGE_KEYS: storageKeys,
			SCHEMA_CACHE_VERSION: 1,
			context: {
				globalStorageUri: 'fixture-storage',
				globalState: {
					keys: () => [...state.keys()],
					get: (key: string) => state.get(key),
					update: async (key: string, value: unknown) => {
						if (value === undefined) state.delete(key);
						else state.set(key, value);
						if (key === previousSelectionKey && value !== undefined) {
							cleanupWriteStarted.resolve();
							await releaseCleanup.promise;
						}
					},
				},
			},
			connectionManager: {
				getConnections,
				removeConnection: async (connectionId: string) => { connections.delete(connectionId); },
				addConnection: async (configuration: Omit<FixtureConnection, 'id' | 'authorityId'>) => {
					const connection = { ...configuration, id: 'seed-connection', authorityId: 'organizations' };
					connections.set(connection.id, connection);
					return connection;
				},
			},
			testAuthPreferences: {
				removeConnection: async (connectionId: string) => { preferences.delete(connectionId); },
				setExplicitAccount: async (connectionId: string, account: { id: string; label: string }) => {
					preferences.set(connectionId, account);
				},
				getAccountPartition: (authorityId: string, accountId: string) => `${authorityId}/${accountId}`,
			},
			testConnectionCache: {
				clearConnection: async (connectionId: string) => { databases.delete(connectionId); },
				setDatabases: async (connectionId: string, accountPartition: string, values: string[]) => {
					databases.set(connectionId, { accountPartition, databases: values });
				},
			},
			kustoClusterKey: (clusterUrl: string) => new URL(clusterUrl).hostname,
			schemaCacheKey,
			getSchemaCacheFileUri: (_storage: string, cacheKey: string) => cacheKey,
			writeCachedSchemaToDisk: async (_storage: string, cacheKey: string, schema: SeedSchema) => {
				schemas.set(cacheKey, schema);
				return true;
			},
			vscode: {
				commands: {
					registerCommand: (command: string, handler: () => Promise<SeedResult>) => { commands.set(command, handler); },
				},
				workspace: { fs: { delete: async (cacheKey: string) => { schemas.delete(cacheKey); } } },
			},
			getWorkbenchLogger: () => ({ warn }),
			observeStartupCleanup: (pending: Promise<unknown>): PromiseLike<unknown> => ({
				then(onfulfilled, onrejected) {
					startupAwaited.resolve();
					return pending.then(onfulfilled, onrejected);
				},
			}),
		}) as Promise<unknown>;
		await cleanupWriteStarted.promise;
		expect(state.get(previousSelectionKey)).toMatchObject({
			lastConnectionId: 'user-connection', lastConnectionIdPresent: true,
			lastDatabase: 'UserDb', lastDatabasePresent: true,
		});
		const readsBeforeSeed = getConnections.mock.calls.length;
		const seedPromise = commands.get(seedCommandId)!();
		let readsWhileCleanupHeld = 0;
		try {
			await Promise.race([seedPromise, startupAwaited.promise]);
			readsWhileCleanupHeld = getConnections.mock.calls.length - readsBeforeSeed;
		} finally {
			releaseCleanup.resolve();
			await Promise.all([startupCleanup, seedPromise]);
		}
		expect(warn).not.toHaveBeenCalled();
		expect(await startupCleanup).toEqual({ verified: true, restoredFilePinCount: 0, restoredCachedDatabaseCount: 0 });
		const seeded = await seedPromise;
		expect(seeded).toEqual({
			connectionId: 'seed-connection', clusterUrl: 'https://kw-diagnostics-seed.kusto.windows.net', database: 'SeedDb',
		});
		const accountPartition = 'organizations/kusto-workbench-test-account';
		const seedCacheKey = schemaCacheKey(seeded.clusterUrl, seeded.database, seeded.connectionId, accountPartition);
		const cachedDatabases = databases.get(seeded.connectionId);
		expect({
			lastConnectionId: state.get(storageKeys.lastConnectionId),
			lastDatabase: state.get(storageKeys.lastDatabase),
			authPartition: preferences.get(seeded.connectionId)?.id === 'kusto-workbench-test-account'
				&& cachedDatabases?.accountPartition === accountPartition,
			databases: cachedDatabases?.databases,
			schemaExists: schemas.has(seedCacheKey),
		}).toEqual({
			lastConnectionId: 'seed-connection', lastDatabase: 'SeedDb',
			authPartition: true, databases: ['SeedDb'], schemaExists: true,
		});
		expect(readsWhileCleanupHeld).toBe(0);
		expect(schemas.get(seedCacheKey)).toMatchObject({
			connectionId: seeded.connectionId, database: 'SeedDb', accountPartition,
			schema: { tables: ['KnownOnly'], columnTypesByTable: { KnownOnly: { Timestamp: 'datetime', Value: 'long' } } },
		});
		expect(connections.get(userConnection.id)).toEqual(userConnection);
		expect(connections.has('supplemental-connection')).toBe(false);
		expect(state.has(previousSelectionKey)).toBe(false);
	});

	it.each([
		['isolated reset', true, 'populated', false, vscode.ExtensionMode.Development],
		['isolated fresh session', true, 'missing', false, vscode.ExtensionMode.Development],
		['ordinary existing empty session', false, 'empty', false, vscode.ExtensionMode.Development],
		['ordinary missing session', false, 'missing', false, vscode.ExtensionMode.Development],
		['E2E existing empty session', false, 'empty', true, vscode.ExtensionMode.Development],
		['E2E missing session', false, 'missing', true, vscode.ExtensionMode.Development],
		['E2E populated session', false, 'populated', true, vscode.ExtensionMode.Development],
		['production session with E2E environment', false, 'populated', true, vscode.ExtensionMode.Production],
	] as const)('opens %s with canonical creation and locked writes before reveal', async (_scenario, isolated, initial, bypass, extensionMode) => {
		const callbackSource = extensionCommandCallback('kusto.openQueryEditor');
		const savedSession = stringifyKqlxFile({
			kind: 'kqlx', version: 1, state: { sections: [{
				type: 'query', query: 'print Old=1', clusterUrl: 'https://old.kusto.windows.net',
				database: 'OldDb', resultJson: '{"rows":[[1]]}',
			}] },
		});
		let bytes = initial === 'missing' ? undefined : new TextEncoder().encode(initial === 'empty' ? '' : savedSession);
		const originalBytes = bytes?.slice();
		const sessionUri = join('fixture-storage', 'session.kqlx');
		const shouldWrite = isolated || initial === 'missing';
		const shouldWait = isolated || (bypass && extensionMode !== vscode.ExtensionMode.Production);
		let releaseWrite!: () => void;
		let markWriteStarted!: () => void;
		const writeHeld = new Promise<void>(resolve => { releaseWrite = resolve; });
		const writeStarted = new Promise<void>(resolve => { markWriteStarted = resolve; });
		const closeHeld = deferred();
		const closeStarted = deferred();
		const initializationHeld = deferred();
		const initializationStarted = deferred();
		const events: string[] = [];
		let locked = false;
		const createFresh = vi.fn(createKqlxOrMdxFileWithDefaultSection);
		const close = vi.fn(async (uri: string) => {
			expect(uri).toBe(sessionUri);
			expect(locked).toBe(false);
			events.push('close');
			closeStarted.resolve();
			await closeHeld.promise;
			events.push('closed');
		});
		const writeFile = vi.fn(async (uri: string, content: Uint8Array) => {
			expect(uri).toBe(sessionUri);
			expect(locked).toBe(true);
			markWriteStarted();
			await writeHeld;
			bytes = content.slice();
			events.push('write');
		});
		const reveal = vi.fn(async (uri: string) => {
			expect(uri).toBe(sessionUri);
			expect(locked).toBe(false);
			events.push('reveal');
		});
		const waitForInitialization = vi.fn(async (uri: string, timeoutMs: number) => {
			expect(uri).toBe(sessionUri);
			expect(timeoutMs).toBe(30_000);
			expect(locked).toBe(false);
			events.push('wait');
			initializationStarted.resolve();
			await initializationHeld.promise;
			events.push('ready');
			return true;
		});
		const open = runInNewContext(ts.transpileModule(`(${callbackSource});`, {
			compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
		}).outputText, {
			TextEncoder, stringifyKqlxFile, testIsolateKustoConnections: isolated,
			process: { env: { KUSTO_WORKBENCH_E2E_BYPASS_FIRST_LAUNCH: bypass ? '1' : undefined } },
			createKqlxOrMdxFileWithDefaultSection: createFresh,
			afterFirstLaunch: (handler: () => Promise<void>) => handler,
			context: { globalStorageUri: 'fixture-storage', extensionMode },
			vscode: { ExtensionMode: vscode.ExtensionMode, Uri: { joinPath: join }, workspace: { fs: {
				createDirectory: vi.fn().mockResolvedValue(undefined), writeFile,
				stat: async (uri: string) => {
					expect(uri).toBe(sessionUri);
					expect(locked).toBe(true);
					if (bytes === undefined) throw Object.assign(new Error('missing'), { code: 'FileNotFound' });
					return { size: bytes.length };
				},
			} } },
			withKqlxDocumentWriteLock: async (uri: string, writer: () => Promise<void>) => {
				expect(uri).toBe(sessionUri);
				locked = true;
				events.push('lock');
				try { await writer(); } finally { locked = false; events.push('unlock'); }
			},
			revealOrOpenQueryEditorSession: reveal,
			closeQueryEditorSessionTabs: close,
			KqlxEditorProvider: { waitForOpenEditorInitialized: waitForInitialization },
		}) as () => Promise<void>;
		const settled = vi.fn();
		const opening = open().then(settled);
		try {
			if (isolated) {
				await Promise.race([closeStarted.promise, opening]);
				expect(events).toEqual(['close']);
				expect(writeFile).not.toHaveBeenCalled();
				expect(reveal).not.toHaveBeenCalled();
				expect(settled).not.toHaveBeenCalled();
				closeHeld.resolve();
			}
			await Promise.race([writeStarted, initializationStarted.promise, opening]);
			expect(bytes).toEqual(originalBytes);
			expect(writeFile).toHaveBeenCalledTimes(shouldWrite ? 1 : 0);
			expect(reveal).toHaveBeenCalledTimes(shouldWrite ? 0 : 1);
			releaseWrite();
			await Promise.race([initializationStarted.promise, opening]);
			expect(waitForInitialization).toHaveBeenCalledTimes(shouldWait ? 1 : 0);
			if (shouldWait) expect(settled).not.toHaveBeenCalled();
		} finally {
			closeHeld.resolve();
			releaseWrite();
			initializationHeld.resolve();
			await opening;
		}
		expect(close).toHaveBeenCalledTimes(isolated ? 1 : 0);
		expect(createFresh.mock.calls).toEqual(shouldWrite ? [['kqlx']] : []);
		expect(events).toEqual([
			...(isolated ? ['close', 'closed'] : []),
			'lock', ...(shouldWrite ? ['write'] : []), 'unlock', 'reveal', ...(shouldWait ? ['wait', 'ready'] : []),
		]);
		if (shouldWrite) {
			expect(bytes).toEqual(new TextEncoder().encode(stringifyKqlxFile(createKqlxOrMdxFileWithDefaultSection('kqlx'))));
			expect(parseKqlxText(new TextDecoder().decode(bytes))).toEqual({
				ok: true, file: { kind: 'kqlx', version: 1, state: { sections: [{ type: 'query', expanded: true, query: '' }] } },
			});
		} else {
			expect(bytes).toEqual(originalBytes);
		}
	});

	it('preserves file-opening defaults as profile-only application settings', () => {
		for (const [key, defaultValue] of [
			['openKqlFiles', true],
			['openCslFiles', true],
			['openMdFiles', false],
			['openSqlFiles', false],
		] as const) {
			expect(packageJson.contributes.configuration.properties[`kustoWorkbench.${key}`], key)
				.toMatchObject({ scope: 'application', default: defaultValue });
		}
	});

	it('declares editing defaults as application settings for cross-window propagation', () => {
		for (const key of ['autoTriggerAutocompleteEnabled', 'copilotInlineCompletionsEnabled', 'caretDocsEnabled']) {
			expect(packageJson.contributes.configuration.properties[`kustoWorkbench.editing.${key}`]?.scope, key).toBe('application');
		}
	});

	it('gates every contributed production command except the configure command', () => {
		const contributed = packageJson.contributes.commands.map(command => command.command);
		const expected = [
			...extensionGatedCommands,
			'kusto.openRemoteFile',
			'kusto.configureFirstLaunchSetup',
			'kusto.enableExternalTools',
			'kusto.showExternalToolsStatus',
			'kusto.disableExternalTools',
			'kusto.startExternalMcpProvider',
			'kusto.stopExternalMcpProvider',
		].sort();
		expect(contributed.sort()).toEqual(expected);
		for (const command of extensionGatedCommands) {
			const registration = extensionSource.slice(extensionSource.indexOf(`registerCommand('${command}'`));
			expect(registration.slice(0, 180), command).toContain('afterFirstLaunch(');
		}
		expect(remoteSource).toMatch(/registerCommand\('kusto\.openRemoteFile', async \(\) => \{\s+await beforeOpen\(\);/);
		expect(extensionSource).toContain("registerCommand('kusto.configureFirstLaunchSetup', () => firstLaunchCoordinator.openConfiguration())");
	});

	it('keeps external MCP integration default-off, automatic, and client-independent', () => {
		const setting = packageJson.contributes.configuration.properties['kustoWorkbench.externalTools.enabled'] as {
			type?: string;
			scope?: string;
			default?: boolean;
		};
		expect(setting).toMatchObject({ type: 'boolean', scope: 'application', default: false });
		expect(packageJson.activationEvents).not.toContain('onStartupFinished');
		expect(externalMcpBootstrapPackageJson.activationEvents).toEqual(['onStartupFinished']);
		expect(externalMcpBootstrapPackageJson.extensionKind).toEqual(['ui']);
		expect(externalMcpBootstrapSource).toContain("get('externalTools.enabled', false)");
		expect(externalMcpBootstrapSource).toContain("executeCommand('kusto.startExternalMcpProvider')");
		expect(Object.fromEntries(packageJson.contributes.commands
			.filter(command => command.command.includes('ExternalTools'))
			.map(command => [command.command, command.title]))).toEqual({
			'kusto.enableExternalTools': 'External Tools - Configure integration...',
			'kusto.showExternalToolsStatus': 'External tools - Show integration status',
			'kusto.disableExternalTools': 'External tools - Disable or remove integration...',
		});
		const configureMenu = packageJson.contributes.menus.commandPalette
			.find((entry: { command: string; when?: string }) => entry.command === 'kusto.enableExternalTools');
		expect(configureMenu).toEqual({ command: 'kusto.enableExternalTools' });
		expect(extensionSource).toContain("registerCommand('kusto.enableExternalTools'");
		expect(extensionSource).toContain("registerCommand('kusto.showExternalToolsStatus'");
		expect(extensionSource).toContain("registerCommand('kusto.disableExternalTools'");
		expect(extensionSource).toContain("registerCommand('kusto.connectCopilotCli'");
		expect(extensionSource).toContain("registerCommand('kusto.createExternalCopilotCliConnection'");
		expect(extensionSource).toContain("registerCommand('kusto.disconnectCopilotCli'");
		expect(extensionSource).toContain("'dist', 'external-mcp-provider.js'");
		expect(extensionSource).toContain("'dist', 'external-mcp-setup.js'");
		expect(extensionSource).not.toContain('copilot-cli-integration.js');
		expect(extensionSource).not.toContain('startWorkbenchMcpBridge(');
		const setupRegistration = extensionSource.slice(extensionSource.indexOf("registerCommand('kusto.enableExternalTools'"));
		expect(setupRegistration).toContain('afterFirstLaunch(');
		expect(setupRegistration).toContain('runExternalMcpSetup');
		expect(extensionSource).toContain('applyExternalMcpProviderSetting(context)');
	});

	it('keeps the external-tools walkthrough in Welcome without a palette command', () => {
		const commandId = 'kusto.openExternalToolsWalkthrough';
		expect(packageJson.contributes.walkthroughs.some(item => item.id === 'kustoWorkbench.externalTools')).toBe(true);
		expect(packageJson.contributes.commands.some(command => command.command === commandId)).toBe(false);
		expect(packageJson.contributes.menus.commandPalette.some(entry => entry.command === commandId)).toBe(false);
		expect(extensionSource).not.toContain(`registerCommand('${commandId}'`);
	});

	it('ships all external-tools walkthrough pages and links the compact README to the native guide', () => {
		const walkthrough = packageJson.contributes.walkthroughs.find(item => item.id === 'kustoWorkbench.externalTools')!;
		expect(walkthrough.title).toBe('Kusto Workbench: External Tools Integration');
		expect(walkthrough.steps.map(step => step.id)).toEqual([
			'externalTools.setup', 'externalTools.copilotCli', 'externalTools.vera', 'externalTools.scout',
			'externalTools.copilotCode', 'externalTools.other', 'externalTools.verify',
		]);
		expect(walkthrough.steps[0].completionEvents).toEqual(['onContext:config.kustoWorkbench.externalTools.enabled']);
		const commands = new Set(packageJson.contributes.commands.map(command => command.command));
		for (const step of walkthrough.steps) {
			expect(step.media.markdown).toMatch(/^media\/walkthroughs\/external-[\w-]+\.md$/);
			const text = readFileSync(join(root, step.media.markdown), 'utf8');
			expect(text.startsWith('# '), step.id).toBe(true);
			for (const match of step.description.matchAll(/command:([\w.]+)/g)) {
				expect(commands.has(match[1]), match[1]).toBe(true);
			}
			for (const match of text.matchAll(/!\[[^\]]*\]\(([^)]+)\)/g)) {
				expect(existsSync(join(root, dirname(step.media.markdown), match[1])), match[1]).toBe(true);
			}
		}
		const ignore = readFileSync(join(root, '.vscodeignore'), 'utf8');
		expect(ignore.indexOf('!media/walkthroughs/external-*.md')).toBeGreaterThan(ignore.indexOf('media/walkthroughs/**'));
		expect(ignore.split(/\r?\n/)).toContain('reports/**');
		const readme = readFileSync(join(root, 'README.md'), 'utf8');
		expect(readme).toContain('[read the setup guide](media/walkthroughs/external-01-setup.md)');
		expect(readme).not.toContain('](command:');
		expect(readme).toContain('media/marketplace/external-tools-clients.png');
		expect(readme).toContain('Welcome > Walkthroughs > Kusto Workbench: External Tools Integration');
		expect(readme).not.toContain('External tools - Open walkthrough');
	});

	it('validates remote URI input before consuming first use', () => {
		const uriHandler = remoteSource.slice(remoteSource.indexOf('async handleUri(uri: vscode.Uri)'));
		expect(uriHandler.indexOf('const validationError = validateRemoteUrl(fileUrl);')).toBeGreaterThan(-1);
		expect(uriHandler.indexOf('const validationError = validateRemoteUrl(fileUrl);'))
			.toBeLessThan(uriHandler.indexOf('await beforeOpen();'));
	});

	it('places external-tools configuration below skill export and removes only the status toolbar shortcut', () => {
		const templateStart = extensionSource.indexOf('webviewView.webview.html = `');
		expect(templateStart).toBeGreaterThan(-1);
		const template = extensionSource.slice(templateStart, extensionSource.indexOf('</html>`;', templateStart));
		const container = document.createElement('div');
		container.innerHTML = template.slice(template.indexOf('<body>'), template.indexOf('</body>'));
		const exportCard = container.querySelector("button[onclick=\"sendCommand('exportSkill')\"]")?.closest('.card');
		const externalTools = container.querySelector('[data-testid="quick-access-external-tools"]');
		expect(externalTools).not.toBeNull();
		expect(exportCard?.nextElementSibling).toBe(externalTools);
		const configureButton = externalTools?.querySelector('[data-testid="configure-external-tools"]');
		expect(configureButton?.textContent?.trim()).toBe('Configure...');
		expect(configureButton?.getAttribute('onclick')).toBe("sendCommand('configureExternalTools')");
		expect(extensionSource).toMatch(/case 'configureExternalTools':\s+await vscode\.commands\.executeCommand\('kusto\.enableExternalTools'\);/);
		const toolbarCommands = packageJson.contributes.menus['view/title'].map(entry => entry.command);
		expect(toolbarCommands).toContain('kusto.enableExternalTools');
		expect(toolbarCommands).not.toContain('kusto.showExternalToolsStatus');
		expect(packageJson.contributes.commands.some(command => command.command === 'kusto.showExternalToolsStatus')).toBe(true);
	});

	it('does not persist application editing toggles into notebook documents', () => {
		for (const functionName of [
			'toggleAutoTriggerAutocompleteEnabled',
			'toggleCopilotInlineCompletionsEnabled',
			'toggleCaretDocsEnabled',
		]) {
			const start = queryToolbarSource.indexOf(`export function ${functionName}`);
			const body = queryToolbarSource.slice(start, queryToolbarSource.indexOf('\n}', start) + 2);
			expect(body, functionName).not.toContain('schedulePersist()');
		}
	});

	it('awaits first-launch bootstrap and rethrows failure before other infrastructure starts', () => {
		const bootstrap = extensionSource.slice(extensionSource.indexOf('const firstLaunchCoordinator = new FirstLaunchCoordinator'));
		expect(bootstrap.indexOf('await firstLaunchCoordinator.initialize();')).toBeGreaterThan(-1);
		expect(bootstrap.indexOf('throw error;')).toBeGreaterThan(bootstrap.indexOf('await firstLaunchCoordinator.initialize();'));
		expect(bootstrap).toContain("process.env.KUSTO_WORKBENCH_E2E_BYPASS_FIRST_LAUNCH === '1'");
		expect(bootstrap.indexOf('const editorCursorStatusBar = new EditorCursorStatusBar();'))
			.toBeGreaterThan(bootstrap.indexOf('throw error;'));
	});

	it('stops the external provider before draining unrelated extension owners during deactivation', () => {
		const deactivation = extensionSource.slice(extensionSource.indexOf('export async function deactivate()'));
		expect(deactivation.indexOf('externalProviderCoordinator?.dispose()')).toBeGreaterThanOrEqual(0);
		expect(deactivation.indexOf('externalProviderCoordinator?.dispose()'))
			.toBeLessThan(deactivation.indexOf('ConnectionService.waitForLastSelectionSettlement()'));
		expect(deactivation).toContain('externalProviderDisposal');
		expect(deactivation).toContain('connectionManager?.waitForSettlement()');
	});

	it('isolates optional external provider startup failures from Workbench activation', () => {
		const startup = extensionSource.slice(
			extensionSource.indexOf("get<boolean>(EXTERNAL_TOOLS_ENABLED_SETTING, false)"),
			extensionSource.indexOf('context.subscriptions.push(\n\t\tvscode.workspace.onWillRenameFiles'),
		);
		expect(startup).toContain('await applyExternalMcpProviderSetting(context);');
		expect(startup).toContain('Optional provider startup failed; Kusto Workbench activation will continue');
		expect(startup).toContain('catch (error)');
	});

	it('tracks both tab selection and editor-group activation for background ownership handoff', () => {
		expect(extensionSource).toContain('tabGroups.onDidChangeTabs');
		expect(extensionSource).toContain('tabGroups.onDidChangeTabGroups');
		expect(extensionSource).toContain('handleTabsActivated(activeTab ? [activeTab] : [])');
	});

	it('registers the setup artifact in initial copy, watch copy, bundle, and both size tools', () => {
		const artifact = 'first-launch-setup.bundle.js';
		expect(esbuildSource.match(new RegExp(artifact.replaceAll('.', '\\.'), 'g'))?.length).toBeGreaterThanOrEqual(2);
		expect(esbuildSource.match(/first-launch-setup\.html/g)?.length).toBeGreaterThanOrEqual(4);
		expect(sizeReportSource).toContain(artifact);
		expect(sizeGateSource).toContain(artifact);
	});

	it('loads Markdown UMD globals before Monaco establishes AMD in the query editor', () => {
		const queryEditorTemplate = readFileSync(join(process.cwd(), 'src', 'webview', 'queryEditor.html'), 'utf8');
		expect(queryEditorTemplate.indexOf('<script src="{{markedUrl}}"></script>')).toBeGreaterThan(-1);
		expect(queryEditorTemplate.indexOf('<script src="{{purifyUrl}}"></script>'))
			.toBeGreaterThan(queryEditorTemplate.indexOf('<script src="{{markedUrl}}"></script>'));
		expect(queryEditorTemplate.indexOf('<script src="{{monacoLoaderUri}}"></script>'))
			.toBeGreaterThan(queryEditorTemplate.indexOf('<script src="{{purifyUrl}}"></script>'));
	});

	it('cleans production output and makes first-launch bundle failures fatal', () => {
		expect(packageJson.scripts.package).toContain("rmSync('dist'");
		const firstLaunchCatch = esbuildSource.slice(esbuildSource.indexOf("console.warn('[watch] failed to bundle first-launch setup" ) - 100);
		expect(firstLaunchCatch.slice(0, 180)).toContain('if (production)');
		expect(firstLaunchCatch.slice(0, 180)).toContain('throw e;');
		const assetCopyCatch = esbuildSource.slice(esbuildSource.indexOf("console.warn('[watch] failed to copy webview runtime assets") - 100);
		expect(assetCopyCatch.slice(0, 180)).toContain('if (production)');
		expect(assetCopyCatch.slice(0, 180)).toContain('throw e;');
		expect(esbuildSource).toContain("'webview/first-launch-setup.html'");
		expect(esbuildSource).toContain('Missing required production artifact');
		expect(packageJson.dependencies['proper-lockfile']).toBeTruthy();
	});
});