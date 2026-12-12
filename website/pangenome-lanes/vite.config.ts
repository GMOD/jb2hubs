import { fileURLToPath } from 'node:url'

import { defineConfig } from 'vite'

import { LANES_PAGE_PATH } from './src/lanesQuery.ts'

export default defineConfig({
  base: LANES_PAGE_PATH,
  oxc: { jsx: { runtime: 'automatic' } },
  build: {
    outDir: fileURLToPath(
      new URL(`../public${LANES_PAGE_PATH}`, import.meta.url),
    ),
    emptyOutDir: true,
    target: 'es2022',
    rolldownOptions: {
      onwarn(warning, warn) {
        if (warning.code !== 'MODULE_LEVEL_DIRECTIVE') {
          warn(warning)
        }
      },
    },
  },
})
