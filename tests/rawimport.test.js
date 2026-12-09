/**
 * Containment in the ?raw handler of rawImportMiddleware.
 *
 * The middleware serves roBrowserLegacy's sources unbundled under ENABLE_STATIC_SERVE, and ?raw wraps
 * whatever it reads in "export default", so anything it can reach becomes downloadable. Its guard used
 * to be resolved.startsWith(path.resolve(rootDir)) with no separator boundary, which also accepted any
 * sibling directory whose name merely begins with the root -- and with rootDir at .../roBrowserLegacy
 * the sibling is .../roBrowserLegacy-RemoteClient-JS, this server's own checkout.
 */
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';

import createRawImportMiddleware from '../src/middlewares/rawImportMiddleware.js';

// A sibling whose name starts with the root's name is the case the old guard let through.
const ROOT = path.resolve(import.meta.dirname, '..', '..', 'roBrowserLegacy');

/**
 * Drive the middleware with a fake req/res and report what it did.
 *
 * The import-rewriter branch answers from an fs.stat callback, so this resolves once the middleware
 * has actually finished rather than reading the outcome synchronously.
 */
function request(urlPath, query = { raw: '' }) {
  const handler = createRawImportMiddleware(ROOT);
  return new Promise((resolve) => {
    const outcome = { status: null, body: null, nexted: false };
    const settle = () => resolve(outcome);
    const res = {
      status(code) { outcome.status = code; return this; },
      send(body) { outcome.body = body; queueMicrotask(settle); return this; },
      set() { return this; },
      type() { return this; },
      end() { queueMicrotask(settle); return this; },
    };
    handler({ method: 'GET', path: urlPath, query, headers: {} }, res, () => {
      outcome.nexted = true;
      settle();
    });
    // Nothing answered synchronously and no callback fired: treat as "did not handle".
    setTimeout(settle, 1500);
  });
}

const MUST_FORBID = [
  ['/../roBrowserLegacy-RemoteClient-JS/.env', 'sibling checkout whose name starts with the root'],
  ['/../roBrowserLegacy-RemoteClient-JS/index.js', 'sibling checkout, source file'],
  ['/../../../Windows/win.ini', 'classic traversal above the root'],
  ['/.env', 'dot-file at the root'],
  ['/.git/config', 'dot-directory at the root'],
  ['/src/../.git/config', 'dot-directory reached through a normal directory'],
];

for (const [urlPath, why] of MUST_FORBID) {
  test(`?raw: 403 for ${urlPath} — ${why}`, async () => {
    const { status } = await request(urlPath);
    assert.strictEqual(status, 403, `expected 403, middleware answered ${status}`);
  });
}

// The import-rewriter branch (no ?raw, .js under /src/ or /node_modules/) had the same weak guard.
// Its prefix test is satisfied by "/src/..." even when the path then climbs out, so this served the
// sibling checkout's source verbatim — 6462 bytes of this project's own src/routes/index.js.
const REWRITER_MUST_FORBID = [
  '/src/../../roBrowserLegacy-RemoteClient-JS/src/routes/index.js',
  '/src/../../roBrowserLegacy-RemoteClient-JS/index.js',
  '/node_modules/../../roBrowserLegacy-RemoteClient-JS/src/controllers/clientController.js',
];

for (const urlPath of REWRITER_MUST_FORBID) {
  test(`rewriter: 403 for ${urlPath}`, async () => {
    const { status, body } = await request(urlPath, {});
    assert.strictEqual(
      status,
      403,
      `escaped the root and answered ${status} with ${body && String(body).length} bytes`
    );
  });
}

test('a request the middleware does not own is passed along untouched', async () => {
  const { nexted, status } = await request('/applications/pwa/index.html', {});
  assert.ok(nexted, 'unrelated requests must fall through to express.static');
  assert.strictEqual(status, null);
});

test('the alias table covers every bare specifier the sources import', () => {
  const source = fs.readFileSync(
    path.resolve(import.meta.dirname, '..', 'src', 'middlewares', 'rawImportMiddleware.js'),
    'utf8'
  );
  // A browser cannot read package.json "exports", so every bare specifier needs a literal path here.
  // rijndael-js is deliberately absent: it ships CommonJS only and cannot be served as an ES module.
  for (const specifier of ['bson', 'lodash', 'granny-ro-js/wasm']) {
    assert.ok(
      source.includes(`'${specifier}'`),
      `IMPORT_ALIASES lost the mapping for '${specifier}' — the module graph will fail to resolve it`
    );
  }
});

// ?url (Vite-style URL import, e.g. 'Vendors/liblua5.1.wasm?url') must keep the same containment.
for (const [urlPath, why] of MUST_FORBID) {
  test(`?url: 403 for ${urlPath} — ${why}`, async () => {
    const { status } = await request(urlPath, { url: '' });
    assert.strictEqual(status, 403, `expected 403, middleware answered ${status}`);
  });
}

test('?url: answers a JS module whose default export is the file URL', async () => {
  const dir = fs.mkdtempSync(path.join(import.meta.dirname, 'tmp-url-'));
  try {
    fs.mkdirSync(path.join(dir, 'src', 'Vendors'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'src', 'Vendors', 'liblua5.1.wasm'), Buffer.from([0, 97, 115, 109]));
    const handler = createRawImportMiddleware(dir);
    const outcome = await new Promise((resolve) => {
      const out = { status: 200, body: null, type: null };
      const res = {
        status(code) { out.status = code; return this; },
        set(name, value) { if (name === 'Content-Type') out.type = value; return this; },
        send(body) { out.body = body; resolve(out); return this; },
        end() { resolve(out); return this; },
      };
      handler({ method: 'GET', path: '/src/Vendors/liblua5.1.wasm', query: { url: '' }, headers: {} }, res, () => resolve(out));
    });
    assert.strictEqual(outcome.status, 200);
    assert.match(outcome.type, /javascript/);
    assert.strictEqual(outcome.body, 'export default new URL("./liblua5.1.wasm", import.meta.url).href;\n');

    const missing = await new Promise((resolve) => {
      const out = { status: 200 };
      const res = { status(c) { out.status = c; return this; }, set() { return this; }, send() { resolve(out); return this; } };
      handler({ method: 'GET', path: '/src/Vendors/nope.wasm', query: { url: '' }, headers: {} }, res, () => resolve(out));
    });
    assert.strictEqual(missing.status, 404);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('aliases are rewritten relative to the importing module, so a path prefix still works', async () => {
  const dir = fs.mkdtempSync(path.join(import.meta.dirname, 'tmp-rel-'));
  try {
    fs.mkdirSync(path.join(dir, 'src', 'UI', 'Components'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'src', 'main.js'), "import Online from 'App/Online.js';\nimport('Core/Configs.js');\n");
    fs.writeFileSync(
      path.join(dir, 'src', 'UI', 'Components', 'Box.js'),
      "import $ from 'jquery';\nimport { x } from 'lodash';\nimport y from './y.js';\n"
    );
    const handler = createRawImportMiddleware(dir);
    const get = (urlPath) => new Promise((resolve) => {
      const res = {
        status() { return this; },
        set() { return this; },
        send(body) { resolve(body); return this; },
        end() { resolve(null); return this; },
      };
      handler({ method: 'GET', path: urlPath, query: {}, headers: {} }, res, () => resolve(null));
    });

    assert.strictEqual(
      await get('/src/main.js'),
      "import Online from './App/Online.js';\nimport('./Core/Configs.js');\n"
    );
    assert.strictEqual(
      await get('/src/UI/Components/Box.js'),
      "import $ from '../../Vendors/jquery-1.9.1.js';\nimport { x } from '../../../node_modules/lodash-es/lodash.default.js';\nimport y from './y.js';\n"
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('?raw: the module is revalidated on every load, so a deploy cannot pair new JS with old HTML', async () => {
  const dir = fs.mkdtempSync(path.join(import.meta.dirname, 'tmp-raw-'));
  try {
    fs.mkdirSync(path.join(dir, 'src', 'UI'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'src', 'UI', 'Window.html'), '<div class="grid"></div>');
    const handler = createRawImportMiddleware(dir);
    const outcome = await new Promise((resolve) => {
      const out = { status: 200, headers: {}, body: null };
      const res = {
        status(code) { out.status = code; return this; },
        set(name, value) { out.headers[name] = value; return this; },
        send(body) { out.body = body; resolve(out); return this; },
        end() { resolve(out); return this; },
      };
      handler({ method: 'GET', path: '/src/UI/Window.html', query: { raw: '' }, headers: {} }, res, () => resolve(out));
    });
    assert.strictEqual(outcome.status, 200);
    assert.strictEqual(outcome.body, 'export default "<div class=\\"grid\\"></div>";\n');
    assert.strictEqual(outcome.headers['Cache-Control'], 'no-cache');
    assert.ok(outcome.headers.ETag, 'an ETag keeps revalidation a cheap 304');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
