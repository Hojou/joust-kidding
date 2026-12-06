import { defaultClientConditions, defineConfig } from 'vite';

export default defineConfig({
  resolve: {
    // Resolve @game/shared to its TypeScript source, so dev and build never need a prebuilt shared/dist.
    conditions: ['@game/source', ...defaultClientConditions],
  },
  server: {
    port: 3000,
  },
});
