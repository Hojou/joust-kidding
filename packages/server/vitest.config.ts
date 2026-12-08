import { defineConfig } from 'vitest/config';

// Resolve @game/shared to its TypeScript source, as typecheck and tsx dev already do,
// so tests never need a prebuilt shared/dist.
export default defineConfig({
  resolve: { conditions: ['@game/source'] },
  ssr: { resolve: { conditions: ['@game/source'] } },
});
