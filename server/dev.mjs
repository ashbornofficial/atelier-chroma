import { BRAND_NAME } from '../src/store/brand.ts';
import { createServer } from 'vite';
import { createStoreApp } from './app.mjs';

const store = await createStoreApp({ staticRoot: null, dev: true });
const vite = await createServer({
  server: { middlewareMode: true, allowedHosts: process.env.CODEX_PREVIEW_HOST ? [process.env.CODEX_PREVIEW_HOST] : [] },
  appType: 'spa',
});
store.app.use(vite.middlewares);
const port = Number(process.env.PORT || 3000);
const server = store.app.listen(port, process.env.HOST || '0.0.0.0', () => {
  console.log(`${BRAND_NAME} development server is listening on port ${port}.`);
});
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, async () => {
    await vite.close();
    server.close(async () => { await store.close(); });
  });
}
