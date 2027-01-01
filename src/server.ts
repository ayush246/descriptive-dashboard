import {
  AngularNodeAppEngine,
  createNodeRequestHandler,
  isMainModule,
  writeResponseToNodeResponse,
} from '@angular/ssr/node';
import compression from 'compression';
import express from 'express';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { extname, join, sep } from 'node:path';
import { promisify } from 'node:util';
import { brotliCompress, constants } from 'node:zlib';

const browserDistFolder = join(import.meta.dirname, '../browser');

const app = express();
const angularApp = new AngularNodeAppEngine();

app.disable('x-powered-by');

const COMPRESSED = /\.(js|css|svg|glb|json|txt)$/;
/** Compressed once and kept, because doing it for every request would tie up the processor. */
const packed = new Map<string, Promise<Packed | null>>();
interface Packed {
  body: Buffer;
  tag: string;
}

async function pack(name: string): Promise<Packed | null> {
  const path = join(browserDistFolder, name);
  // Never outside the folder, whatever the address says.
  if (!path.startsWith(browserDistFolder + sep)) return null;
  const file = await readFile(path).catch(() => null);
  if (!file) return null;
  const body = await promisify(brotliCompress)(file, {
    params: { [constants.BROTLI_PARAM_QUALITY]: 9 },
  });
  return { body, tag: `"${createHash('sha1').update(body).digest('base64url')}"` };
}

/** Names with a hash never change what they hold. Other files, like the pictures, can. */
const cacheFor = (name: string): string =>
  !/[\\/]art[\\/]/.test(name) && /-[\w-]{8}\.\w+$/.test(name)
    ? 'public, max-age=31536000, immutable'
    : 'public, max-age=3600, stale-while-revalidate=86400';

app.use(async (req, res, next) => {
  const name = req.path;
  const wanted = req.method === 'GET' || req.method === 'HEAD';
  if (!wanted || !COMPRESSED.test(name) || !req.acceptsEncodings('br')) return next();
  let found = packed.get(name);
  if (!found) {
    found = pack(name);
    packed.set(name, found);
  }
  const data = await found;
  if (!data) {
    // Not remembered, or made-up addresses would fill the memory.
    packed.delete(name);
    return next();
  }
  res.set({
    'Cache-Control': cacheFor(name),
    'Content-Encoding': 'br',
    ETag: data.tag,
    Vary: 'Accept-Encoding',
  });
  res.type(extname(name)).send(data.body);
});

/** For browsers without Brotli, and for the page itself. */
app.use(compression());

/**
 * Serve static files from /browser
 */
app.use(
  express.static(browserDistFolder, {
    index: false,
    redirect: false,
    setHeaders: (res, path) => void res.setHeader('Cache-Control', cacheFor(path)),
  }),
);

/** A file that does not exist is an error, not a page. */
app.use((req, res, next) => {
  if (extname(req.path)) res.status(404).type('txt').send('Not found');
  else next();
});

/**
 * Handle all other requests by rendering the Angular application.
 */
app.use((req, res, next) => {
  angularApp
    .handle(req)
    .then((response) => (response ? writeResponseToNodeResponse(response, res) : next()))
    .catch((error) => {
      // The visitor left before the page was ready. Under load that is normal, not an error.
      if (res.destroyed || req.destroyed) return;
      next(error);
    });
});

/**
 * Start the server if this module is the main entry point, or it is ran via PM2.
 * The server listens on the port defined by the `PORT` environment variable, or defaults to 4000.
 */
if (isMainModule(import.meta.url) || process.env['pm_id']) {
  const port = process.env['PORT'] || 4000;
  app.listen(port, (error) => {
    if (error) {
      throw error;
    }

    console.log(`Node Express server listening on http://localhost:${port}`);
  });
}

/**
 * Request handler used by the Angular CLI (for dev-server and during build) or Firebase Cloud Functions.
 */
export const reqHandler = createNodeRequestHandler(app);
