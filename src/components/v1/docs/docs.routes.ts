import { Router, type Request, type Response } from 'express';

import { sendError } from '../../../utils/apiResponse';
import { openApiSpec } from './openapi';

/**
 * Whether the API docs are served.
 *
 * `API_DOCS_ENABLED=true|false` wins; otherwise docs are on everywhere
 * except production, so they are gated by default in prod.
 */
export const isApiDocsEnabled = (
    env: NodeJS.ProcessEnv = process.env
): boolean => {
    if (env.API_DOCS_ENABLED === 'true') return true;
    if (env.API_DOCS_ENABLED === 'false') return false;
    return env.NODE_ENV !== 'production';
};

/**
 * Self-contained docs UI: no external assets, so it works under the
 * app's helmet CSP. Fetches ./docs/openapi.json (relative to /api/v1/)
 * and renders every operation with its parameters and responses.
 */
export const docsHtml = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Fundable Backend API Docs</title>
<style>
  body { font-family: system-ui, sans-serif; margin: 2rem auto; max-width: 960px; padding: 0 1rem; color: #1a1a1a; }
  h1 { font-size: 1.6rem; } .muted { color: #555; }
  .op { border: 1px solid #ddd; border-radius: 8px; margin: 0.75rem 0; padding: 0.75rem 1rem; }
  .method { font-weight: 700; text-transform: uppercase; margin-right: 0.5rem; }
  .get { color: #0a7d2c; } .post { color: #b26a00; } .patch { color: #6a1bb2; }
  code, pre { background: #f5f5f5; border-radius: 4px; }
  pre { padding: 0.75rem; overflow-x: auto; font-size: 0.8rem; }
  summary { cursor: pointer; }
</style>
</head>
<body>
<h1 id="title">Fundable Backend API</h1>
<p class="muted" id="description"></p>
<p class="muted">OpenAPI 3.1 spec: <a href="/api/v1/docs/openapi.json">/api/v1/docs/openapi.json</a></p>
<div id="ops">Loading…</div>
<script>
fetch('/api/v1/docs/openapi.json')
  .then(function (r) { return r.json(); })
  .then(function (spec) {
    document.getElementById('title').textContent = spec.info.title + ' ' + spec.info.version;
    document.getElementById('description').textContent = spec.info.description || '';
    var html = '';
    Object.keys(spec.paths).forEach(function (path) {
      Object.keys(spec.paths[path]).forEach(function (method) {
        var op = spec.paths[path][method];
        html += '<details class="op"><summary><span class="method ' + method + '">' + method +
          '</span><code>' + path + '</code> — ' + (op.summary || '') + '</summary>' +
          '<pre>' + JSON.stringify(op, null, 2).replace(/</g, '&lt;') + '</pre></details>';
      });
    });
    document.getElementById('ops').innerHTML = html;
  })
  .catch(function (err) {
    document.getElementById('ops').textContent = 'Failed to load spec: ' + err.message;
  });
</script>
</body>
</html>`;

const router = Router();

router.get('/openapi.json', (_req: Request, res: Response) => {
    if (!isApiDocsEnabled()) {
        return sendError(res, 404, {
            code: 'NOT_FOUND',
            message: 'API docs are disabled',
        });
    }
    return res.json(openApiSpec);
});

router.get('/', (_req: Request, res: Response) => {
    if (!isApiDocsEnabled()) {
        return sendError(res, 404, {
            code: 'NOT_FOUND',
            message: 'API docs are disabled',
        });
    }
    return res.type('html').send(docsHtml);
});

export default router;
