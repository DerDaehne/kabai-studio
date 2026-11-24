import type { Environment } from 'vitest/runtime';

/** Node with Vite's client transform, so Svelte compiles for the browser and effects actually run. */
const environment: Environment = {
	name: 'svelte-client',
	viteEnvironment: 'client',
	setup: () => ({ teardown: () => {} })
};

export default environment;
