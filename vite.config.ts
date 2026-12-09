import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { defineConfig, type Plugin } from 'vite'
import vue from '@vitejs/plugin-vue'

// Bundle ffmpeg.wasm's core inside the extension (MV3 forbids remotely hosted code).
function copyFfmpegCore(): Plugin {
  return {
    name: 'copy-ffmpeg-core',
    generateBundle() {
      for (const f of ['ffmpeg-core.js', 'ffmpeg-core.wasm']) {
        this.emitFile({
          type: 'asset',
          fileName: `ffmpeg/${f}`,
          source: readFileSync(resolve(__dirname, 'node_modules/@ffmpeg/core/dist/esm', f)),
        })
      }
    },
  }
}

export default defineConfig({
  plugins: [vue(), copyFfmpegCore()],
  base: './',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'chrome116',
    sourcemap: true,
    chunkSizeWarningLimit: 2000,
    rollupOptions: {
      input: {
        app: resolve(__dirname, 'app.html'),
        spike: resolve(__dirname, 'spike.html'),
        background: resolve(__dirname, 'src/background.ts'),
      },
      output: {
        entryFileNames: (chunk) => (chunk.name === 'background' ? 'background.js' : 'assets/[name]-[hash].js'),
      },
    },
  },
  worker: { format: 'es' },
  optimizeDeps: { exclude: ['@ffmpeg/ffmpeg', '@ffmpeg/util'] },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    setupFiles: ['tests/setup.ts'],
  },
} as never)
