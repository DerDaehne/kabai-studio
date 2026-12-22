import adapter from '@sveltejs/adapter-node';
import { sveltekit } from '@sveltejs/kit/vite';
import { resolveVersion } from './src/lib/version.ts';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
	// SvelteKit marks this package external to share it with instrumentation.server.ts, which studio does not have,
	// and the image ships no node_modules. An alias to the file is not matched by that rule, so it gets bundled.
	resolve: {
		alias: {
			'@opentelemetry/api': fileURLToPath(
				new URL('./node_modules/@opentelemetry/api/build/esm/index.js', import.meta.url)
			)
		}
	},
	plugins: [
		sveltekit({
			compilerOptions: {
				// Force runes mode for the project, except for libraries. Can be removed in svelte 6.
				runes: ({ filename }) =>
					filename.split(/[/\\]/).includes('node_modules') ? undefined : true
			},
			adapter: adapter()
		})
	],
	// Evaluated once per `vite build`/`vite dev` start — see src/lib/version.ts for the precedence.
	define: {
		__STUDIO_VERSION__: JSON.stringify(resolveVersion()),
		__STUDIO_BUILD_DATE__: JSON.stringify(new Date().toISOString().slice(0, 10))
	},
	// Scoped to src so `vitest run` never picks up tests/browser/ (Playwright) or
	// stray *.test.ts files under .direnv's flake-input source copies.
	test: {
		projects: [
			{
				extends: true,
				test: {
					name: 'unit',
					include: ['src/**/*.test.ts']
				}
			},
			{
				// Effects only run under the client runtime; the default server runtime ignores them.
				extends: true,
				resolve: { conditions: ['browser'] },
				test: {
					name: 'client',
					include: ['src/**/*.client.test.svelte.ts'],
					environment: './src/test/client-environment.ts'
				}
			}
		]
	}
});
