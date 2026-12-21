'use client';

import { useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';

/**
 * Reads the single-use token that an email link carries in its query string, then removes it from
 * the address bar and the history entry. A token left in the URL ends up in browser history, in
 * screenshots and in anything copied from the address bar; once the page holds it in memory the
 * URL has no further need of it. The cost is that reloading the page loses it, which is acceptable
 * for a link that works once.
 */
export function useUrlToken(name = 'token'): string | null {
  const params = useSearchParams();
  const [token] = useState(() => params.get(name));

  useEffect(() => {
    if (!params.has(name)) return;
    const url = new URL(window.location.href);
    url.searchParams.delete(name);
    window.history.replaceState(
      window.history.state,
      '',
      `${url.pathname}${url.search}${url.hash}`,
    );
  }, [params, name]);

  return token;
}
