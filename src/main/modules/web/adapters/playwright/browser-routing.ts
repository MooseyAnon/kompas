import type { Route } from 'playwright-core';
import { isAllowedRequestUrl } from '../../url-safety';

/** Shared URL enforcement for operation pages and context-level fallbacks. */
export function routeBrowserRequest(route: Route, allowLoopback = false): void {
  const request = route.request();

  if (!isAllowedRequestUrl(request.url(), { allowLoopback })) {
    void route.abort();
    return;
  }

  void route.continue();
}
