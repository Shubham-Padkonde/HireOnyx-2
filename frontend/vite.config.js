import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'path'
import process from 'node:process'
import { hostingPolicy, validateApi } from './scripts/deployment-policy.mjs'

export const buildConfig = (staging = null) => defineConfig({
  plugins: [react(), {
    name: 'hireonyx-deployment-policy',
    apply: 'build',
    configResolved({ env }) {
      if ((env.VITE_STAGING_ACCESS === 'true') !== Boolean(staging)) {
        throw new Error('Use build:staging for the invited tester build.')
      }
      validateApi(staging ?? hostingPolicy(), env.VITE_BACKEND_URL, Boolean(staging || process.env.VERCEL))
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
