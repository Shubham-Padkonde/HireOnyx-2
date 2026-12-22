import { notices } from './notices.mjs'
import { defineConfig } from 'vite'
import { viteSingleFile } from 'vite-plugin-singlefile'
export default defineConfig(({ mode }) => ({
  base: './',
  publicDir: false,
  esbuild: { jsx: 'automatic' },
  plugins: [mode === 'summit' && {
    name:'summit-entry',
    transformIndexHtml: {
      order:'pre',
      handler: html => html.replace('./main.jsx', './summit.jsx').replace('Five design directions', 'Summit')
    }
  }, viteSingleFile(), {
    name:'offline-preview',
    apply:'build',
    transformIndexHtml: {
      order:'post',
      handler: html => html.replace("</body>", () => notices() + "</body>").replace('<head>', `<head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: blob:; font-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'none'; base-uri 'none'; form-action 'none'; object-src 'none'">`)
    },
  }],
  build: {
    outDir: mode === 'summit' ? 'dist/summit' : 'dist',
    emptyOutDir: mode === 'summit',
    target: 'es2022', cssCodeSplit:false, sourcemap:false, assetsInlineLimit: 15000000, chunkSizeWarningLimit:12000, rollupOptions: {
    onwarn(message,warn) {
      if (message.code === 'MODULE_LEVEL_DIRECTIVE' && message.message.includes('use client')) return;
      warn(message)
    }
  }}
}))
