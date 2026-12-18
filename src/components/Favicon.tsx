import { useState } from 'react';
import { Globe } from 'lucide-react';
import { faviconSrc } from '../lib/urls';

/** Favicon served locally by Chrome's favicon cache — never fetched from the network. */
export function Favicon({ url, size = 16 }: { url: string; size?: number }) {
  const [failed, setFailed] = useState(false);
  if (failed) return <Globe size={size} className="favicon favicon-fallback" aria-hidden="true" />;
  return (
    <img
      className="favicon"
      src={faviconSrc(url, size * 2)}
      width={size}
      height={size}
      alt=""
      loading="lazy"
      onError={() => setFailed(true)}
    />
  );
}
