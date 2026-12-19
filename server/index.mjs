import { BRAND_NAME } from '../src/store/brand.ts';
import { createStoreApp } from './app.mjs';

const store = await createStoreApp();
const port = Number(process.env.PORT || 3000);
const server = store.app.listen(port, process.env.HOST || '0.0.0.0', () => {
  console.log(`${BRAND_NAME} is listening on port ${port}.`);
});
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => server.close(async () => { await store.close(); }));
}
