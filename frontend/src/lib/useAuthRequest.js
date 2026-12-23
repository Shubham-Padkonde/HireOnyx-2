import { useLayoutEffect, useRef } from 'react';

// A late response must not sign the visitor in after they left this form.
// Cancel before the next screen is painted, including on browser Back.
export function useAuthRequest() {
  const request = useRef(null);
  useLayoutEffect(() => () => request.current?.abort(), []);
  return () => {
    request.current?.abort();
    request.current = new AbortController();
    return request.current.signal;
  };
}
