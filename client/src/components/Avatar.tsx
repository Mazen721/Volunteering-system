import { useState } from 'react';
import { resolveApiUrl } from '../api/client';
import { getAvatarIdentity } from '../utils/avatar';

interface AvatarProps {
  name: string;
  /**
   * Signed render URL (DTO avatarSrc / avatarThumbSrc / userAvatar*Src) or
   * null when the user has no photo. Rendered with a native <img> so the
   * browser's own image pipeline (parallel loads, HTTP cache, 304s) does
   * the work — no JS blob fetch (photo-loading fix).
   */
  src: string | null;
  size?: number;
  className?: string;
}

/**
 * Shared identity rendering (003 research §7, M22; photo-loading fix): when
 * a photo exists it renders over a calm navy placeholder and fades in on
 * load — the initials NEVER appear for a user who has a photo, so there is
 * no initials→photo flash on load, refresh, or menu open. The coloured
 * initials are reserved for users with genuinely no photo, and for the
 * (rare) case of the photo request failing outright.
 */
export function Avatar({ name, src, size = 32, className = '' }: AvatarProps) {
  const identity = getAvatarIdentity(name);
  const [loadState, setLoadState] = useState<{ forSrc: string; failed: boolean } | null>(null);

  const showPhoto = Boolean(src) && !(loadState?.forSrc === src && loadState.failed);

  return (
    <span
      role="img"
      aria-label={name}
      className={`relative inline-flex shrink-0 select-none items-center justify-center overflow-hidden rounded-full ${className}`}
      style={{ width: size, height: size }}
    >
      {showPhoto && src ? (
        <>
          {/* Calm navy placeholder: fills the circle until the photo paints. */}
          <span aria-hidden="true" className="absolute inset-0 bg-mnu-600" />
          <img
            key={src}
            src={resolveApiUrl(src)}
            alt=""
            aria-hidden="true"
            onLoad={() => setLoadState({ forSrc: src, failed: false })}
            onError={() => setLoadState({ forSrc: src, failed: true })}
            className={`relative h-full w-full object-cover motion-safe:transition-opacity motion-safe:duration-200 ${
              loadState?.forSrc === src ? 'opacity-100' : 'opacity-0'
            }`}
          />
        </>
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
