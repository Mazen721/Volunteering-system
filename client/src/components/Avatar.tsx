import { usePhotoBlob } from '../hooks/usePhotoBlob';
import { getAvatarIdentity } from '../utils/avatar';

interface AvatarProps {
  name: string;
  photoUrl: string | null;
  size?: number;
  className?: string;
}

/**
 * Shared identity rendering (003 research §7, M22): the user's photo via the
 * authenticated blob cache when a versioned photoUrl exists, otherwise the
 * deterministic coloured initials. Loading and failed states render the
 * initials in place at the same fixed size — no broken image, no empty
 * circle, no layout shift. The rendered <img> always carries a blob object
 * URL, never a remote src.
 */
export function Avatar({ name, photoUrl, size = 32, className = '' }: AvatarProps) {
  const { objectUrl, status } = usePhotoBlob(photoUrl);
  const identity = getAvatarIdentity(name);

  return (
    <span
      role="img"
      aria-label={name}
      className={`inline-flex shrink-0 select-none items-center justify-center overflow-hidden rounded-full ${className}`}
      style={{ width: size, height: size }}
    >
      {status === 'loaded' && objectUrl ? (
        <img src={objectUrl} alt="" aria-hidden="true" className="h-full w-full object-cover" />
      ) : (
        <span
          aria-hidden="true"
          className="flex h-full w-full items-center justify-center font-bold text-white"
          style={{ backgroundColor: identity.color, fontSize: Math.round(size * 0.42) }}
        >
          {identity.initials || '؟'}
        </span>
      )}
    </span>
  );
}
