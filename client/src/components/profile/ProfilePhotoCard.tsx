import { useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import { Camera } from 'lucide-react';
import {
  dismissPhotoRemovalNotice,
  removeMyPhoto,
  uploadMyPhoto,
} from '../../api/profilePhoto';
import { extractApiErrorMessage } from '../../api/client';
import { AR } from '../../constants/ar';
import { useAuth } from '../../context/authContext';
import { useToast } from '../../context/toastContext';
import { CropLoadError, loadCropImage } from '../../utils/cropLoad';
import type { CropLoadErrorCode, LoadedCropImage } from '../../utils/cropLoad';
import { Avatar } from '../Avatar';
import { AvatarCropDialog } from '../AvatarCropDialog';
import { ConfirmDialog } from '../ConfirmDialog';

function loadErrorMessage(code: CropLoadErrorCode): string {
  switch (code) {
    case 'heic':
      return AR.profilePhoto.errors.heic;
    case 'too-large':
      return AR.profilePhoto.errors.fileTooLarge;
    case 'too-small':
      return AR.profilePhoto.errors.tooSmall;
    case 'unreadable':
    default:
      return AR.profilePhoto.errors.unreadable;
  }
}

/**
 * Profile photo card (003 T038/T042): the large avatar with the gold camera
 * badge, change/remove actions, the moderation banner (cleared ONLY by its
 * dismiss action — never by an upload, M1), the crop-dialog flow, and
 * own-photo removal behind the Q4-A confirmation.
 */
export function ProfilePhotoCard() {
  const { user, applyUser } = useAuth();
  const { showToast } = useToast();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [cropImage, setCropImage] = useState<LoadedCropImage | null>(null);
  const [cropLoadId, setCropLoadId] = useState(0);
  const [loadError, setLoadError] = useState('');
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [dismissing, setDismissing] = useState(false);

  if (!user) {
    return null;
  }

  async function handleDismissNotice() {
    setDismissing(true);
    try {
      const updated = await dismissPhotoRemovalNotice();
      applyUser(updated);
    } catch (requestError: unknown) {
      showToast({ type: 'error', message: extractApiErrorMessage(requestError) });
    } finally {
      setDismissing(false);
    }
  }

  async function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    // Reset immediately so re-choosing the SAME file re-fires change (m11).
    event.target.value = '';
    if (!file) return;
    setLoadError('');
    try {
      const loaded = await loadCropImage(file);
      setCropLoadId((current) => current + 1);
      setCropImage(loaded);
    } catch (loadFailure: unknown) {
      if (loadFailure instanceof CropLoadError) {
        setLoadError(loadErrorMessage(loadFailure.code));
      } else {
        setLoadError(AR.profilePhoto.errors.unreadable);
      }
    }
  }

  async function handleCropSave(dataUrl: string) {
    try {
      const updated = await uploadMyPhoto(dataUrl);
      applyUser(updated);
      setCropImage(null);
    } catch (requestError: unknown) {
      // Rethrow with the Arabic message so the dialog stays open, crop intact.
      throw new Error(extractApiErrorMessage(requestError), { cause: requestError });
    }
  }

  async function handleConfirmRemove() {
    setRemoving(true);
    try {
      const updated = await removeMyPhoto();
      applyUser(updated);
      setConfirmRemove(false);
    } catch (requestError: unknown) {
      showToast({ type: 'error', message: extractApiErrorMessage(requestError) });
      setConfirmRemove(false);
    } finally {
      setRemoving(false);
    }
  }

  return (
    <>
      {user.photoRemovedNoticeAt && (
        <section
          role="alert"
          className="rounded-3xl border border-rose-200 bg-rose-50 p-5 sm:p-6 space-y-2"
        >
          <h2 className="text-sm font-black text-rose-700">{AR.profilePhoto.bannerTitle}</h2>
          <p className="text-xs text-rose-600 leading-relaxed">{AR.profilePhoto.bannerBody}</p>
          <button
            type="button"
            onClick={handleDismissNotice}
            disabled={dismissing}
            className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white text-xs font-bold transition cursor-pointer"
          >
            {AR.profilePhoto.bannerDismiss}
          </button>
        </section>
      )}

      <section className="glass-card rounded-3xl p-5 sm:p-6 space-y-4">
        <h2 className="text-sm font-black text-slate-800">{AR.profilePhoto.cardTitle}</h2>
        <div className="flex flex-wrap items-center gap-5">
          <span className="relative inline-block">
            <Avatar name={user.fullName} photoUrl={user.photoUrl} size={96} />
            <span
              aria-hidden="true"
              className="pointer-events-none absolute bottom-0 end-0 flex h-7 w-7 items-center justify-center rounded-full bg-mnu-gold text-white ring-2 ring-white"
            >
              <Camera className="h-4 w-4" />
            </span>
          </span>
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-mnu-500 hover:bg-mnu-600 text-white text-xs font-bold transition active:scale-95 cursor-pointer"
              >
                <Camera className="w-4 h-4" />
                {AR.profilePhoto.change}
              </button>
              {user.hasPhoto && (
                <button
                  type="button"
                  onClick={() => setConfirmRemove(true)}
                  className="px-5 py-2.5 rounded-xl border border-rose-200 bg-white/70 hover:bg-rose-50 text-rose-600 text-xs font-bold transition active:scale-95 cursor-pointer"
                >
                  {AR.profilePhoto.remove}
                </button>
              )}
            </div>
            {loadError && (
              <p role="alert" className="text-[11px] font-bold text-rose-600">
                {loadError}
              </p>
            )}
          </div>
        </div>
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          aria-label={AR.profilePhoto.change}
          onChange={handleFileChange}
        />
      </section>

      <AvatarCropDialog
        key={cropLoadId}
        image={cropImage}
        onClose={() => setCropImage(null)}
        onSave={handleCropSave}
      />

      <ConfirmDialog
        isOpen={confirmRemove}
        title={AR.profilePhoto.removeConfirmTitle}
        message={AR.profilePhoto.removeConfirmBody}
        loading={removing}
        confirmLabel={AR.profilePhoto.removeConfirmAction}
        onConfirm={handleConfirmRemove}
        onCancel={() => setConfirmRemove(false)}
      />
    </>
  );
}
