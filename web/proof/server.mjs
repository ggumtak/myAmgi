import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { web, out } from './build.mjs';

const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css',
  '.webp': 'image/webp', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.pack': 'application/octet-stream', '.glb': 'model/gltf-binary', '.woff2': 'font/woff2', '.json': 'application/json',
};

export async function serve(fixture, production=resolve(web,'dist')) {
  const prefix = { ui: production, portraits: resolve(out,'portraits'),
    reference: resolve(out,'reference'),
    friends: resolve(web,'public/friends') };
  const server = createServer(async (request, response) => {
    try {
      let path = decodeURIComponent(new URL(request.url, 'http://localhost').pathname).slice(1);
      if (fixture && await fixture.handle(request,response,path)) return;
      if (path==='media/__amgi_frame.html') path='ui/card-frame.html';
      const [dir,...parts] = path.split('/');
      const base = Object.hasOwn(prefix,dir) ? prefix[dir] : resolve(out,'web');
      const file = resolve(base, Object.hasOwn(prefix,dir) ? parts.join('/') || 'index.html' : path || 'proof.html');
      if (!file.startsWith(base+sep) || !(extname(file) in types)) throw new Error('path');
      const data = await readFile(file);
      response.writeHead(200, { 'content-type': types[extname(file)], 'cache-control': 'public,max-age=600' });
      response.end(data);
    } catch {
      response.writeHead(404);
      response.end();
    }
  });
  await new Promise((ok,fail) => server.once('error',fail).listen(0,'127.0.0.1',ok));
  return { origin: 'http://127.0.0.1:'+server.address().port, close: () => new Promise(done => {
    server.close(done);
    server.closeAllConnections();
  }) };
}
