import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const isPublicRelease = process.env.NUB_PUBLIC_RELEASE === '1';
const basePath = process.env.VITE_BASE_PATH || '/';

export default defineConfig({
  base: basePath,
  plugins: [react(), tailwindcss()],
  define: isPublicRelease
    ? {
        // 公开构建（GitHub Pages / GitHub Releases）强制清空本机个人 API Key，确保公开发行版零密钥泄漏
        'import.meta.env.VITE_NUB_LOCAL_ZHIPU_KEY': JSON.stringify(''),
      }
    : undefined,
  server: {
    port: 5173,
    strictPort: false,
    proxy: {
      // 同源代理常见大模型接口，解决浏览器直连 CORS 预检限制
      '/api/ai-proxy/zhipu': {
        target: 'https://open.bigmodel.cn/api/paas/v4',
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/api\/ai-proxy\/zhipu/, ''),
      },
      '/api/ai-proxy/deepseek': {
        target: 'https://api.deepseek.com',
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/api\/ai-proxy\/deepseek/, ''),
      },
      '/api/ai-proxy/qwen': {
        target: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/api\/ai-proxy\/qwen/, ''),
      },
      '/api': {
        target: 'http://127.0.0.1:3456',
        changeOrigin: true,
        ws: true,
      },
      '/mcp': {
        target: 'http://127.0.0.1:3456',
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          if (id.includes('elkjs')) return 'elk-vendor';
          if (id.includes('@xyflow')) return 'xyflow-vendor';
          if (id.includes('react-markdown') || id.includes('remark') || id.includes('unified') || id.includes('micromark') || id.includes('mdast')) {
            return 'markdown-vendor';
          }
          if (id.includes('lucide-react')) return 'icons-vendor';
          return undefined;
        },
      },
    },
  },
});
