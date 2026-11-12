import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig } from 'vitest/config';

export default defineConfig({
	plugins: [svelte()],
	// The browser build of Svelte, or mount() is the server one and refuses to run.
	resolve: { conditions: ['browser'] },
	test: { include: ['src/**/*.test.ts'], environment: 'happy-dom' }
});
