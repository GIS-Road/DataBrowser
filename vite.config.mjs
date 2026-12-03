import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

// 渲染进程用 Vite 打包；主进程 / preload 保持 CommonJS，不参与构建。
// 开发态由 scripts/dev.cjs 起 dev server，生产态由主进程 loadFile 加载 dist。
export default defineConfig({
  root: 'src/renderer',
  base: './',
  plugins: [vue()],
  build: {
    outDir: '../../dist/renderer',
    emptyOutDir: true,
    target: 'chrome140',
    chunkSizeWarningLimit: 1200
  },
  server: {
    port: 5173,
    strictPort: true
  }
})
