'use client';

import { useEffect, useRef } from 'react';

/**
 * Scalar API Reference via CDN — no npm dependency. Scalar reads the
 * #api-reference element's data-url and mounts its UI over the whole page.
 */
export function ScalarEmbed() {
  const mounted = useRef(false);
  useEffect(() => {
    if (mounted.current) return;
    mounted.current = true;
    const script = document.createElement('script');
    script.id = 'api-reference';
    script.dataset.url = '/api/openapi.json';
    script.dataset.configuration = JSON.stringify({ theme: 'purple', hideModels: false, metaData: { title: 'IamHujju API Reference' } });
    script.src = 'https://cdn.jsdelivr.net/npm/@scalar/api-reference';
    document.body.appendChild(script);
    return () => {
      script.remove();
    };
  }, []);
  return <div className="min-h-[70vh]" />;
}
