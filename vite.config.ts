import { defineConfig } from 'vite'
import { devtools } from '@tanstack/devtools-vite'

import { tanstackStart } from '@tanstack/react-start/plugin/vite'

import viteReact from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { nitro } from 'nitro/vite'

const config = defineConfig({
  resolve: {
    tsconfigPaths: true,
  },
  plugins: [
    devtools(),
    // Pins nitro preset behavior to the date matching the pinned nitro-nightly
    // release below, independent of the nightly channel's ongoing changes.
    nitro({
      rollupConfig: { external: [/^@sentry\//] },
      compatibilityDate: '2026-06-28',
    }),
    tailwindcss(),
    tanstackStart(),
    viteReact(),
  ],
})

export default config
