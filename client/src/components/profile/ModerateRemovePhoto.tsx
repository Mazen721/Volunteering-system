import { useState } from 'react';
import { AlertTriangle, ImageOff } from 'lucide-react';
import { extractApiErrorMessage } from '../../api/client';
import { isModerationConflict, moderateRemovePhoto } from '../../api/profilePhoto';
import { AR } from '../../constants/ar';
import { useAuth } from '../../context/authContext';
import { useToast } from '../../context/toastContext';
import { ModalFrame } from '../ModalFrame';

interface ModerateRemovePhotoButtonProps {
  /** The target's linked user-account id; null/undefined renders nothing. */
  userId: string | null | undefined;
  fullName: string;
  hasPhoto: boolean;
  /** The photo version shown on this surface — sent as expectedPhotoVersion. */
  photoVersion: number;
  /** Called after a successful removal (the surface flips/refreshes the row). */
  onRemoved?: () => void;
  /** Called after a 409 conflict (the surface refreshes the row's newer photo). */
  onConflict?: () => void;
}

/**
 * The ONE shared admin moderation action (003 T050/T051, FR-018): offered on
 * the user-management rows, the Volunteers list rows, and the volunteer
 * profile — always with the same contract, so it cannot drift between
 * surfaces. Admin-only (renders nothing for dean/student, and nothing when
 * the target has no photo or no linked account). Confirmation asks for an
 * optional reason; the house ConfirmDialog cannot host that textarea, so
 * this dialog is built on ModalFrame directly. Success → the surface flips
 * the row to initials via onRemoved; 409 → the server's conflict message is
 * toasted and the surface refreshes the row via onConflict — success is
 * never claimed for a removal that did not happen (M1).
 */
export function ModerateRemovePhotoButton({
  userId,
  fullName,
  hasPhoto,
  photoVersion,
  onRemoved,
  onConflict,
}: ModerateRemovePhotoButtonProps) {
  const { user } = useAuth();
  const { showToast } = useToast();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);

  if (user?.role !== 'admin' || !hasPhoto || !userId) {
    return null;
  }

  async function handleConfirm() {
    if (!userId) return;
    setSubmitting(true);
    try {
      await moderateRemovePhoto(userId, photoVersion, reason);
      showToast({ type: 'success', message: AR.profilePhoto.moderationSuccess });
      setOpen(false);
      setReason('');
      onRemoved?.();
    } catch (err) {
      if (isModerationConflict(err)) {
        showToast({ type: 'error', message: extractApiErrorMessage(err) });
        setOpen(false);
        setReason('');
        onConflict?.();
      } else {
        showToast({ type: 'error', message: extractApiErrorMessage(err) });
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      <button
        type="button"
        aria-label={`${AR.profilePhoto.moderationRemove} ${fullName}`}
        title={AR.profilePhoto.moderationRemove}
        onClick={() => setOpen(true)}
        className="p-2 rounded-xl bg-rose-50 hover:bg-rose-600 hover:text-white text-rose-600 transition cursor-pointer"
      >
        <ImageOff className="w-3.5 h-3.5" />
      </button>

      <ModalFrame
        isOpen={open}
        onClose={() => {
          if (!submitting) {
            setOpen(false);
            setReason('');
          }
        }}
        title={AR.profilePhoto.moderationTitle}
        subtitle={fullName}
        maxWidthClass="max-w-md"
        icon={
          <div className="w-11 h-11 rounded-2xl bg-rose-50 text-rose-600 flex items-center justify-center shrink-0">
            <AlertTriangle className="w-6 h-6" />
          </div>
        }
      >
        <div className="space-y-4">
          <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
            {AR.profilePhoto.moderationBody}
          </p>

          <div className="space-y-1.5">
            <label
              htmlFor="moderation-reason"
              className="block text-xs font-bold text-slate-700"
            >
              {AR.profilePhoto.moderationReasonLabel}
            </label>
            <textarea
              id="moderation-reason"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              rows={3}
              className="w-full px-3 py-2.5 bg-white/80 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-rose-500/40"
            />
          </div>

          <div className="flex items-center justify-end gap-3 pt-1">
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                setReason('');
              }}
              disabled={submitting}
              className="px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition cursor-pointer"
            >
              {AR.common.cancel}
            </button>
            <button
              type="button"
              onClick={() => void handleConfirm()}
              disabled={submitting}
              className="px-5 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white text-xs font-bold transition shadow-md cursor-pointer"
            >
              {AR.profilePhoto.moderationRemove}
            </button>
          </div>
        </div>
      </ModalFrame>
    </>
  );
}
