// The other tests run build/ inside the repository, where node_modules/ answers every import the bundler left
// behind. The container image has none, so this lays out what the Dockerfile's runtime stage copies in an empty
// directory and runs it there.
import { expect, test } from '@playwright/test';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { cpSync, existsSync, globSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { isBuiltin } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, dirname, join, parse } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseAst } from 'vite';
import { findFreePort } from './free-port.ts';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));

let image: string;

test.beforeAll(() => {
	image = mkdtempSync(join(tmpdir(), 'kabai-studio-image-'));
	expectNoNodeModulesAbove(image);
	copyRuntimeStage(image);
});

test.afterAll(() => rmSync(image, { recursive: true, force: true }));

function expectNoNodeModulesAbove(directory: string) {
	for (let parent = dirname(directory); ; parent = dirname(parent)) {
		expect(existsSync(join(parent, 'node_modules')), `node_modules in ${parent}`).toBe(false);
		if (parent === parse(parent).root) return;
	}
}

/** Replays the `COPY --from=build /app/<source>… <target>` lines of the Dockerfile. */
function copyRuntimeStage(target: string) {
	const dockerfile = readFileSync(join(ROOT, 'Dockerfile'), 'utf8');
	for (const [, paths] of dockerfile.matchAll(/^COPY --from=build (.+)$/gm)) {
		const sources = paths.trim().split(/\s+/);
		const destination = sources.pop()!;
		for (const source of sources) {
			const path = destination.endsWith('/') ? join(destination, basename(source)) : destination;
			cpSync(join(ROOT, source.replace('/app/', '')), join(target, path), { recursive: true });
		}
	}
}

test('the shipped files start and serve the MCP endpoint without the repository', async () => {
	const port = await findFreePort();
	let output = '';
	const server = spawn(process.execPath, ['server.ts'], {
		cwd: image,
		env: {
			...process.env,
			HOST: '127.0.0.1',
			PORT: String(port),
			ORIGIN: undefined,
			STUDIO_DATA_DIR: join(image, 'data')
		},
		stdio: ['ignore', 'pipe', 'pipe']
	});
	for (const stream of [server.stdout, server.stderr])
		stream.on('data', (chunk: Buffer) => (output += chunk.toString()));
	const exited = once(server, 'exit');
	try {
		await expect(async () => {
			expect(server.exitCode, output).toBeNull();
			expect((await fetch(`http://127.0.0.1:${port}/api/health`)).ok).toBe(true);
		}).toPass({ timeout: 10_000 });
		// Routes load on first use; without a run token the MCP route answers 401 once it has loaded.
		const mcp = await fetch(`http://127.0.0.1:${port}/mcp`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' }
		});
		expect(mcp.status, output).toBe(401);
	} finally {
		server.kill();
		await exited;
	}
});

/** Every module name a file imports, statically or through `import('…')`. */
function importsOf(code: string): string[] {
	const found: string[] = [];
	const visit = (node: unknown) => {
		if (!node || typeof node !== 'object') return;
		const { type, source } = node as { type?: string; source?: { value?: unknown } };
		if (type?.match(/^(Import|Export)/) && typeof source?.value === 'string')
			found.push(source.value);
		Object.values(node).forEach(visit);
	};
	visit(parseAst(code));
	return found;
}

const packageName = (specifier: string) =>
	specifier
		.split('/')
		.slice(0, specifier.startsWith('@') ? 2 : 1)
		.join('/');

const isShipped = (specifier: string) =>
	/^[./]/.test(specifier) ||
	isBuiltin(specifier) ||
	existsSync(join(image, 'node_modules', packageName(specifier)));

// Catches what starting cannot: an `import()` that only runs when its feature is used.
test('the build imports no package the image does not ship', () => {
	const missing = globSync('build/**/*.js', { cwd: image }).flatMap((file) =>
		importsOf(readFileSync(join(image, file), 'utf8'))
			.filter((specifier) => !isShipped(specifier))
			.map((specifier) => `${file}: ${specifier}`)
	);
	expect(missing).toEqual([]);
});
