/** Sends the app's /api requests to the in-page server instead of the network. */
import { handle } from '../server/backend';

const isLocal = (url: string) => url.startsWith('/api/') || url.startsWith('/render-assets/');

export function installFetchShim() {
  const realFetch = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (!isLocal(url)) return realFetch(input, init);
    const req = input instanceof Request ? input : null;
    const method = (init.method ?? req?.method ?? 'GET').toUpperCase();
    const headers = new Headers(init.headers ?? req?.headers);
    const body = init.body ?? (req && method !== 'GET' && method !== 'HEAD' ? await req.blob() : undefined);
    return handle(method, url, headers, body as BodyInit | null | undefined);
  };
}
