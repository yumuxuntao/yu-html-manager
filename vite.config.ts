import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import fs from 'node:fs';
import path from 'node:path';

function pdfjsStaticAssetsPlugin(): Plugin {
  const pdfjsRoot = path.resolve(__dirname, 'node_modules/pdfjs-dist');
  const assetDirs = ['cmaps', 'standard_fonts'] as const;

  return {
    name: 'pdfjs-static-assets',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const reqPath = (req.url || '').split('?')[0];
        if (!reqPath.startsWith('/pdfjs/')) {
          next();
          return;
        }
        const rel = reqPath.slice('/pdfjs/'.length);
        const topDir = rel.split('/')[0];
        if (!assetDirs.includes(topDir as (typeof assetDirs)[number])) {
          next();
          return;
        }
        const resolved = path.resolve(pdfjsRoot, rel);
        if (!resolved.startsWith(pdfjsRoot + path.sep) || !fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
          next();
          return;
        }
        res.setHeader('Cache-Control', 'public, max-age=3600');
        fs.createReadStream(resolved).pipe(res);
      });
    },
    writeBundle(options) {
      const outDir = options.dir ? path.resolve(options.dir) : path.resolve(__dirname, 'dist');
      for (const dirName of assetDirs) {
        const src = path.join(pdfjsRoot, dirName);
        const dest = path.join(outDir, 'pdfjs', dirName);
        if (fs.existsSync(src)) {
          fs.cpSync(src, dest, { recursive: true, force: true });
        }
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), pdfjsStaticAssetsPlugin()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
    },
  },
  server: {
    port: 5173,
  },
});
