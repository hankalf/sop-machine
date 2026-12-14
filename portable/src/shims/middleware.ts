/** helmet, cookie-parser and express-rate-limit: no-ops when the "server" is the page itself. */
export default function middleware(_opts?: unknown) {
  return (_req: unknown, _res: unknown, next: () => void) => next();
}
export const rateLimit = middleware;
