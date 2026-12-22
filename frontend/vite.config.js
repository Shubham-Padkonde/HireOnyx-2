import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'path'
import process from 'node:process'
import { checkPublicBundle, hostingPolicy, validateApi } from './scripts/deployment-policy.mjs'

export const buildConfig = (staging = null, publicPolicy = null, initialSetup = false) => defineConfig({
  plugins: [react(), {
    name: 'hireonyx-deployment-policy',
    apply: 'build',
    config() {
      return { define: { 'import.meta.env.HIREONYX_INITIAL_SETUP': initialSetup } }
    },
    configResolved({ env }) {
      if (staging ? env.VITE_STAGING_ACCESS !== 'true' : env.VITE_STAGING_ACCESS !== undefined) {
        throw new Error('Use build:staging for the invited tester build.')
      }
      validateApi(staging ?? publicPolicy ?? hostingPolicy(), env.VITE_BACKEND_URL, Boolean(staging || publicPolicy || process.env.VERCEL), Boolean(staging))
    },
    generateBundle: {
      order: 'post',
      handler(_, bundle) {
        if (!staging) checkPublicBundle(bundle, initialSetup)
      },
    },
  }],
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, './src'),
    },
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks: (id) => {
          if (id.includes('node_modules/react') || id.includes('node_modules/react-dom') || id.includes('node_modules/react-router')) return 'react-vendor';
        },
      },
    },
    chunkSizeWarningLimit: 600,
  },
})

export default buildConfig()
