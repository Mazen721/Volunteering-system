import { useEffect, useState } from 'react';
import { fetchPhotoObjectUrl } from '../utils/photoBlobCache';

export type PhotoBlobStatus = 'initials' | 'loading' | 'loaded' | 'failed';

export interface UsePhotoBlobResult {
  objectUrl: string | null;
  status: PhotoBlobStatus;
}

/**
 * Shared blob hook consumed by Avatar (003 research §7, M22). A null or
 * undefined photoUrl means the identity renders as initials and NO request
 * is ever issued. Otherwise the state is 'loading' until the shared-cache
 * fetch settles: 'loaded' with the object URL, or 'failed' when the fetch
 * resolves null or throws. Unmount never revokes — the cache owns the URLs.
 */
export function usePhotoBlob(photoUrl: string | null | undefined): UsePhotoBlobResult {
  const [result, setResult] = useState<{
    forUrl: string;
    objectUrl: string | null;
    status: 'loaded' | 'failed';
  } | null>(null);

  useEffect(() => {
    if (!photoUrl) return;
    let cancelled = false;
    fetchPhotoObjectUrl(photoUrl)
      .then((url) => {
        if (cancelled) return;
        setResult(
          url
            ? { forUrl: photoUrl, objectUrl: url, status: 'loaded' }
            : { forUrl: photoUrl, objectUrl: null, status: 'failed' }
        );
      })
      .catch(() => {
        if (!cancelled) setResult({ forUrl: photoUrl, objectUrl: null, status: 'failed' });
      });
    return () => {
      cancelled = true;
    };
  }, [photoUrl]);

  if (!photoUrl) return { objectUrl: null, status: 'initials' };
  if (!result || result.forUrl !== photoUrl) return { objectUrl: null, status: 'loading' };
  return { objectUrl: result.objectUrl, status: result.status };
}
