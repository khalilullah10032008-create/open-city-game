import { createServer } from 'node:http';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer as createViteServer } from 'vite';

const root = dirname(fileURLToPath(import.meta.url));
const worldFile = join(root, 'worlds', 'open-city-world.json');
const assetDir = join(root, 'public', 'editor-assets');
const port = Number(process.env.PORT || 5173);

const vite = await createViteServer({
  configFile: false,
  root,
  server: { middlewareMode: true, hmr: { port: port + 1 } },
  appType: 'spa'
});

const server = createServer(async (req, res) => {
  const url = new URL(req.url || '/', 'http://localhost');
  if (url.pathname === '/__open-city/world' && req.method === 'GET') {
    try {
      const data = await readFile(worldFile);
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(data);
    } catch (error) {
      res.writeHead(error.code === 'ENOENT' ? 404 : 500);
      res.end(error.code === 'ENOENT' ? 'No saved world yet' : 'Could not read world file');
    }
    return;
  }
  if (url.pathname === '/__open-city/world' && req.method === 'PUT') {
    try {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const data = Buffer.concat(chunks);
      JSON.parse(data.toString('utf8'));
      await mkdir(dirname(worldFile), { recursive: true });
      await writeFile(worldFile, data);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, file: 'worlds/open-city-world.json' }));
    } catch (error) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: error.message }));
    }
    return;
  }
  const assetMatch = url.pathname.match(/^\/__open-city\/asset\/([a-zA-Z0-9_-]+)$/);
  if (assetMatch && req.method === 'PUT') {
    try {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const data = Buffer.concat(chunks);
      if (!data.length) throw new Error('Empty model file');
      await mkdir(assetDir, { recursive: true });
      await writeFile(join(assetDir, assetMatch[1] + '.glb'), data);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    } catch (error) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: error.message }));
    }
    return;
  }
  vite.middlewares(req, res, error => {
    if (error) {
      res.statusCode = 500;
      res.end(error.message);
    } else if (!res.writableEnded) {
      res.statusCode = 404;
      res.end('Not found');
    }
  });
});

server.listen(port, '0.0.0.0', () => {
  console.log(`OPEN CITY local editor ready: http://localhost:${port}`);
  console.log('World saves go to worlds/open-city-world.json');
});
