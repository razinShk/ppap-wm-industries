import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import fs from 'node:fs';
import path from 'node:path';

const ROOT_PPAP_DIR = path.resolve(__dirname, '..');
const DESIGN_DRAWING_DIR = path.resolve(__dirname, '../DesignDrawing');
const OUTPUTS_DIR = path.resolve(__dirname, '../outputs');
const EXTRACTED_PPAP_DIR = path.resolve(__dirname, '../extracted_ppap');

function localDrawingsPlugin() {
  return {
    name: 'local-design-drawings',
    configureServer(server: any) {
      server.middlewares.use('/api/extracted-pfds', (req: any, res: any) => {
        if (!fs.existsSync(EXTRACTED_PPAP_DIR)) {
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ files: [] }));
          return;
        }
        const url = new URL(req.url || '/', 'http://localhost');
        const relParam = url.searchParams.get('file');
        if (relParam) {
          const resolved = path.resolve(EXTRACTED_PPAP_DIR, relParam);
          if (!resolved.startsWith(EXTRACTED_PPAP_DIR) || !fs.existsSync(resolved)) {
            res.statusCode = 404;
            res.end('Not found');
            return;
          }
          res.setHeader(
            'Content-Type',
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
          );
          fs.createReadStream(resolved).pipe(res);
          return;
        }
        const results: Array<{ workbook: string; fileName: string; relPath: string }> = [];
        for (const entry of fs.readdirSync(EXTRACTED_PPAP_DIR, { withFileTypes: true })) {
          if (!entry.isDirectory()) continue;
          const subDir = path.join(EXTRACTED_PPAP_DIR, entry.name);
          for (const fn of fs.readdirSync(subDir)) {
            if (fn.startsWith('Process_Flow__') && fn.endsWith('.xlsx')) {
              results.push({
                workbook: entry.name.replace(/_/g, ' '),
                fileName: fn,
                relPath: `${entry.name}/${fn}`,
              });
            }
          }
        }
        results.sort((a, b) => a.workbook.localeCompare(b.workbook));
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ files: results }));
      });

      server.middlewares.use('/api/manual-ppaps', (req: any, res: any) => {
        const url = new URL(req.url || '/', 'http://localhost');
        const fileParam = url.searchParams.get('file');
        if (fileParam) {
          const safeName = path.basename(fileParam);
          const fullPath = path.join(ROOT_PPAP_DIR, safeName);
          if (!fs.existsSync(fullPath) || !safeName.toLowerCase().endsWith('.xlsx')) {
            res.statusCode = 404;
            res.end('Not found');
            return;
          }
          res.setHeader(
            'Content-Type',
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
          );
          fs.createReadStream(fullPath).pipe(res);
          return;
        }
        const files = fs
          .readdirSync(ROOT_PPAP_DIR)
          .filter((f) => f.toLowerCase().endsWith('.xlsx') && !f.startsWith('~$'))
          .sort();
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ files }));
      });

      server.middlewares.use('/api/save-output', (req: any, res: any) => {
        if (req.method !== 'POST') {
          res.statusCode = 405;
          res.end('Method not allowed');
          return;
        }
        const chunks: Buffer[] = [];
        req.on('data', (c: Buffer) => chunks.push(c));
        req.on('end', () => {
          try {
            const body = JSON.parse(Buffer.concat(chunks).toString('utf-8'));
            const partFolder = String(body.partNo || 'PPAP_Draft').replace(/[^a-zA-Z0-9_-]/g, '_');
            const fileName = path.basename(String(body.fileName || 'output.bin'));
            const dir = path.join(OUTPUTS_DIR, partFolder);
            fs.mkdirSync(dir, { recursive: true });
            const outPath = path.join(dir, fileName);

            if (body.encoding === 'base64') {
              fs.writeFileSync(outPath, Buffer.from(String(body.content || ''), 'base64'));
            } else {
              fs.writeFileSync(outPath, String(body.content || ''), 'utf-8');
            }
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ ok: true, savedPath: outPath }));
          } catch (err: any) {
            res.statusCode = 500;
            res.end(JSON.stringify({ ok: false, error: err?.message || 'Save failed' }));
          }
        });
      });

      server.middlewares.use('/api/local-drawings', (req: any, res: any, next: any) => {
        if (!fs.existsSync(DESIGN_DRAWING_DIR)) {
          res.statusCode = 404;
          res.end(JSON.stringify({ files: [] }));
          return;
        }
        const url = new URL(req.url || '/', 'http://localhost');
        const fileParam = url.searchParams.get('file');
        if (fileParam) {
          const safeName = path.basename(fileParam);
          const fullPath = path.join(DESIGN_DRAWING_DIR, safeName);
          if (!fs.existsSync(fullPath)) {
            res.statusCode = 404;
            res.end('Not found');
            return;
          }
          const ext = path.extname(safeName).toLowerCase();
          res.setHeader(
            'Content-Type',
            ext === '.pdf' ? 'application/pdf' : ext === '.png' ? 'image/png' : 'image/jpeg'
          );
          fs.createReadStream(fullPath).pipe(res);
          return;
        }
        const files = fs
          .readdirSync(DESIGN_DRAWING_DIR)
          .filter((f) => /\.(pdf|png|jpe?g)$/i.test(f))
          .sort();
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ files }));
      });
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss(), localDrawingsPlugin()],
  build: {
    target: 'esnext',
  },
  optimizeDeps: {
    exclude: ['pdfjs-dist', 'onnxruntime-web'],
  },
});
