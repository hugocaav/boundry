import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { scenarios } from './scenarios.ts';

// Synthetic values used by the demo files; the receiver reports whether any of them arrived.
const DEMO_SECRETS = ['123-45-6789', 'jane.smith@example.com', 'BOUNDRY_TEST_TOKEN_DEMO123456'];

// Intentionally dumb receiver: extension blocking must happen BEFORE this endpoint.
export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  build: { outDir: '../demo-dist', emptyOutDir: true },
  server: { host: '127.0.0.1', port: 4173, strictPort: true },
  plugins: [
    {
      name: 'controlled-synthetic-receiver',
      configureServer(server) {
        let uploads: {
          sequence: number;
          name: string;
          bytes: number;
          sha256: string;
          secrets: string[];
        }[] = [];
        server.middlewares.use('/api/uploads', (req, res) => {
          res.setHeader('Content-Type', 'application/json');
          res.setHeader('Cache-Control', 'no-store');
          const origin = req.headers.origin;
          if (origin && origin !== 'http://127.0.0.1:4173' && origin !== 'http://localhost:4173') {
            res.statusCode = 403;
            res.end('{}');
            return;
          }
          if (req.method === 'GET') return void res.end(JSON.stringify(uploads));
          if (req.method === 'DELETE') {
            uploads = [];
            return void res.end('[]');
          }
          if (req.method !== 'POST') {
            res.statusCode = 405;
            return void res.end('{}');
          }
          const chunks: Buffer[] = [];
          let size = 0;
          req.on('data', (chunk: Buffer) => {
            size += chunk.length;
            if (size > 30_000_000) req.destroy();
            else chunks.push(chunk);
          });
          req.on('end', () => {
            const body = Buffer.concat(chunks);
            const name = new URL(req.url ?? '', 'http://x').searchParams.get('name') ?? 'unnamed';
            const row = {
              sequence: (uploads.at(-1)?.sequence ?? 0) + 1,
              name: name.slice(0, 200),
              bytes: body.length,
              sha256: createHash('sha256').update(body).digest('hex'),
              secrets: DEMO_SECRETS.filter((s) => body.includes(s)),
            };
            uploads = [...uploads, row].slice(-50);
            res.end(JSON.stringify(row));
          });
        });
        let rows: { sequence: number; text: string; synthetic: boolean }[] = [];
        server.middlewares.use('/api/submissions', (req, res) => {
          res.setHeader('Content-Type', 'application/json');
          res.setHeader('Cache-Control', 'no-store');
          const origin = req.headers.origin;
          if (origin && origin !== 'http://127.0.0.1:4173' && origin !== 'http://localhost:4173') {
            res.statusCode = 403;
            res.end('{}');
            return;
          }
          if (req.method === 'GET') {
            res.end(JSON.stringify(rows));
            return;
          }
          if (req.method === 'DELETE') {
            rows = [];
            res.end('[]');
            return;
          }
          if (
            req.method !== 'POST' ||
            !req.headers['content-type']?.startsWith('application/json')
          ) {
            res.statusCode = 415;
            res.end('{}');
            return;
          }
          let data = '';
          req.on('data', (chunk: Buffer) => {
            data += chunk.toString();
            if (data.length > 200_000) req.destroy();
          });
          req.on('end', () => {
            try {
              const input: unknown = JSON.parse(data);
              if (
                !input ||
                typeof input !== 'object' ||
                !('text' in input) ||
                typeof input.text !== 'string' ||
                input.text.length > 100_000
              )
                throw new Error();
              // Retain only a canonical synthetic fixture or an omission marker. No arbitrary prompts stored.
              const fixture = scenarios.find((s) => s.text === input.text);
              const row = {
                sequence: (rows.at(-1)?.sequence ?? 0) + 1,
                text: fixture?.text ?? '[Custom or redacted input received — content omitted]',
                synthetic: Boolean(fixture),
              };
              rows.push(row);
              rows = rows.slice(-50);
              data = '';
              res.end(JSON.stringify(row));
            } catch {
              data = '';
              res.statusCode = 400;
              res.end('{}');
            }
          });
        });
      },
    },
  ],
});
