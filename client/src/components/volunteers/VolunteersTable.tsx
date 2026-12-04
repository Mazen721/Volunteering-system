import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Award, Ban, FolderOpen, KeyRound, Lock, LockOpen, Pencil, Trash2 } from 'lucide-react';
import { AR } from '../../constants/ar';
import type { Volunteer } from '../../types';
import { formatNumber } from '../../utils/format';
import { Avatar } from '../Avatar';
import { CategoryBadge, EligibilityBadge } from '../badges/StatusBadge';
import { ModerateRemovePhotoButton } from '../profile/ModerateRemovePhoto';

/** «أُوقف مرة واحدة / مرتين / {n} مرات» — Arabic count pluralization. */
export function suspensionsCountLabel(count: number): string {
  if (count === 1) {
    return AR.volunteers.suspendedOnce;
  }
  if (count === 2) {
    return AR.volunteers.suspendedTwice;
  }
  return AR.volunteers.suspendedTimes.replace('{count}', formatNumber(count));
}

function TableSkeletonRows() {
  return (
    <tbody>
      {[0, 1, 2, 3].map((rowIndex) => (
        <tr key={rowIndex} className="border-t border-slate-100">
          <td colSpan={8} className="p-3">
            <div className="h-10 rounded-xl shimmer" />
          </td>
        </tr>
      ))}
    </tbody>
  );
}

interface VolunteerRowProps {
  volunteer: Volunteer;
  photoRemoved: boolean;
  /** Admins only: deans see the suspension state but never the lift action. */
  canLiftSuspension?: boolean;
  liftingSuspension?: boolean;
  onEdit: (volunteer: Volunteer) => void;
  onDelete: (volunteer: Volunteer) => void;
  onResetPassword?: (volunteer: Volunteer) => void;
  onLiftSuspension?: (volunteer: Volunteer) => void;
  onPhotoRemoved: (volunteer: Volunteer) => void;
  onPhotoConflict: (volunteer: Volunteer) => void;
}

function VolunteerRow({
  volunteer,
  photoRemoved,
  canLiftSuspension = false,
  liftingSuspension = false,
  onEdit,
  onDelete,
  onResetPassword,
  onLiftSuspension,
  onPhotoRemoved,
  onPhotoConflict,
}: VolunteerRowProps) {
  const activityWord =
    volunteer.totalActivities === 1 ? AR.common.activitySingular : AR.common.activityPlural;
  // After a moderation removal this row renders initials immediately, without
  // waiting for the parent refetch (T051).
  const hasPhoto = !photoRemoved && Boolean(volunteer.hasPhoto);
  const avatarSrc = photoRemoved ? null : (volunteer.avatarThumbSrc ?? null);

  return (
    <tr className="hover:bg-slate-50/80 transition">
      <td className="p-4 font-bold text-slate-600 whitespace-nowrap">{volunteer.volunteerId}</td>
      <td className="p-4 font-bold text-slate-800">
        <span className="inline-flex items-center gap-2.5">
          <Avatar name={volunteer.fullName} src={avatarSrc} size={32} />
          <span className="flex flex-col items-start gap-1">
            <Link
              to={`/volunteers/${encodeURIComponent(volunteer.volunteerId)}`}
              className="hover:text-mnu-500 transition font-black"
            >
              <span>{volunteer.fullName}</span>
            </Link>
            {volunteer.activitiesSuspended && (
              <span className="inline-flex flex-wrap items-center gap-1">
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-50 text-rose-700 border border-rose-200">
                  <Ban className="w-3 h-3" />
                  {AR.volunteers.suspendedBadge}
                </span>
                {(volunteer.suspensionsCount ?? 0) > 0 && (
                  <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-600 border border-slate-200">
                    {suspensionsCountLabel(volunteer.suspensionsCount ?? 0)}
                  </span>
                )}
              </span>
            )}
          </span>
        </span>
      </td>
      <td className="p-4 whitespace-nowrap">
        <CategoryBadge category={volunteer.category} label={volunteer.categoryLabel} />
      </td>
      <td className="p-4 text-slate-600">{volunteer.faculty}</td>
      <td className="p-4 text-center whitespace-nowrap">
        <span className="inline-block bg-slate-100 text-slate-700 px-2.5 py-1 rounded-lg text-xs font-black border border-slate-200">
          {formatNumber(volunteer.totalActivities)} {activityWord}
        </span>
      </td>
      <td className="p-4 text-center font-black text-mnu-500 text-sm whitespace-nowrap">
        {formatNumber(volunteer.approvedHours)} {AR.common.hourUnit}
      </td>
      <td className="p-4 text-center whitespace-nowrap">
        <EligibilityBadge eligible={volunteer.eligible} remainingHours={volunteer.remainingHours} />
      </td>
      <td className="p-4">
        <div className="flex items-center justify-center gap-1.5">
          {volunteer.activitiesSuspended && volunteer.linkedUserId && canLiftSuspension && (
            <button
              type="button"
              disabled={liftingSuspension}
              onClick={() => onLiftSuspension?.(volunteer)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-600 text-emerald-700 hover:text-white border border-emerald-200 text-[11px] font-bold transition cursor-pointer disabled:opacity-60"
            >
              <LockOpen className="w-3.5 h-3.5" />
              <span>{AR.volunteers.liftSuspensionBtn}</span>
            </button>
          )}

          {volunteer.eligible ? (
            <Link
              to={`/certificate/${encodeURIComponent(volunteer.volunteerId)}`}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-[11px] font-bold transition shadow-sm"
            >
              <Award className="w-3.5 h-3.5" />
              <span>{AR.volunteers.issueCertificate}</span>
            </Link>
          ) : (
            <button
              type="button"
              disabled
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-100 text-slate-400 text-[11px] font-bold cursor-not-allowed"
            >
              <Lock className="w-3.5 h-3.5" />
              <span>{AR.volunteers.certificateLocked}</span>
            </button>
          )}

          {volunteer.linkedUserId && onResetPassword && (
            <button
              type="button"
              aria-label={`${AR.volunteers.resetPassword} ${volunteer.fullName}`}
              title={AR.volunteers.resetPassword}
              onClick={() => onResetPassword(volunteer)}
              className="p-2 rounded-xl bg-amber-50 hover:bg-amber-500 hover:text-white text-amber-700 transition cursor-pointer"
            >
              <KeyRound className="w-3.5 h-3.5" />
            </button>
          )}

          <ModerateRemovePhotoButton
            userId={volunteer.linkedUserId}
            fullName={volunteer.fullName}
            hasPhoto={hasPhoto}
            photoVersion={volunteer.photoVersion ?? 0}
            onRemoved={() => onPhotoRemoved(volunteer)}
            onConflict={() => onPhotoConflict(volunteer)}
          />

          <button
            type="button"
            aria-label={`${AR.common.edit} ${volunteer.fullName}`}
            onClick={() => onEdit(volunteer)}
            className="p-2 rounded-xl bg-slate-100 hover:bg-mnu-500 hover:text-white text-slate-600 transition cursor-pointer"
          >
            <Pencil className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            aria-label={`${AR.common.delete} ${volunteer.fullName}`}
            onClick={() => onDelete(volunteer)}
            className="p-2 rounded-xl bg-rose-50 hover:bg-rose-600 hover:text-white text-rose-600 transition cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </td>
    </tr>
  );
}

interface VolunteersTableProps {
  volunteers: Volunteer[];
  loading: boolean;
  total: number;
  page: number;
  pages: number;
  onPageChange: (page: number) => void;
  onEdit: (volunteer: Volunteer) => void;
  onDelete: (volunteer: Volunteer) => void;
  onResetPassword?: (volunteer: Volunteer) => void;
  /** Admins only: renders the «فك الإيقاف» action on suspended rows. */
  canLiftSuspension?: boolean;
  onLiftSuspension?: (volunteer: Volunteer) => Promise<void> | void;
  /** Notified after a moderation removal/conflict so the parent can refetch. */
  onPhotoModerated?: () => void;
}

/**
 * Displays volunteers data table with loading skeleton, empty state, and pagination.
 */
export function VolunteersTable({
  volunteers,
  loading,
  total,
  page,
  pages,
  onPageChange,
  onEdit,
  onDelete,
  onResetPassword,
  canLiftSuspension = false,
  onLiftSuspension,
  onPhotoModerated,
}: VolunteersTableProps) {
  // volunteerId → the photoVersion that was removed. The override applies
  // only while the row still carries that version; a refetched row (removal
  // bumped the version, or the user uploaded again) renders from its DTO.
  const [removedPhotoVersions, setRemovedPhotoVersions] = useState<Record<string, number>>({});
  const [liftingId, setLiftingId] = useState<string | null>(null);

  async function handleLiftSuspension(volunteer: Volunteer) {
    if (!onLiftSuspension) {
      return;
    }
    setLiftingId(volunteer.volunteerId);
    try {
      await onLiftSuspension(volunteer);
    } finally {
      setLiftingId(null);
    }
  }

  return (
    <div className="space-y-4">
      <div className="overflow-x-auto rounded-2xl border border-slate-100 bg-white/50">
        <table className="w-full text-right border-collapse">
          <thead>
            <tr className="bg-mnu-500 text-white text-xs font-bold">
              <th className="p-4 whitespace-nowrap">{AR.volunteers.columns.id}</th>
              <th className="p-4 whitespace-nowrap">{AR.volunteers.columns.name}</th>
              <th className="p-4 whitespace-nowrap">{AR.volunteers.columns.category}</th>
              <th className="p-4 whitespace-nowrap">{AR.volunteers.columns.faculty}</th>
              <th className="p-4 text-center whitespace-nowrap">
                {AR.volunteers.columns.activities}
              </th>
              <th className="p-4 text-center whitespace-nowrap">{AR.volunteers.columns.hours}</th>
              <th className="p-4 text-center whitespace-nowrap">
                {AR.volunteers.columns.eligibility}
              </th>
              <th className="p-4 text-center whitespace-nowrap">{AR.volunteers.columns.actions}</th>
            </tr>
          </thead>

          {loading ? (
            <TableSkeletonRows />
          ) : volunteers.length === 0 ? (
            <tbody>
              <tr>
                <td colSpan={8} className="text-center py-10 text-slate-400 text-xs font-bold">
                  <FolderOpen className="w-8 h-8 mx-auto mb-2 text-slate-300" />
                  <span>{AR.volunteers.empty}</span>
                </td>
              </tr>
            </tbody>
          ) : (
            <tbody className="divide-y divide-slate-100 text-xs font-semibold text-slate-700">
              {volunteers.map((volunteer) => (
                <VolunteerRow
                  key={volunteer.volunteerId}
                  volunteer={volunteer}
                  photoRemoved={
                    removedPhotoVersions[volunteer.volunteerId] === (volunteer.photoVersion ?? 0)
                  }
                  canLiftSuspension={canLiftSuspension}
                  liftingSuspension={liftingId === volunteer.volunteerId}
                  onEdit={onEdit}
                  onDelete={onDelete}
                  onResetPassword={onResetPassword}
                  onLiftSuspension={handleLiftSuspension}
                  onPhotoRemoved={(removed) => {
                    setRemovedPhotoVersions((previous) => ({
                      ...previous,
                      [removed.volunteerId]: removed.photoVersion ?? 0,
                    }));
                    onPhotoModerated?.();
                  }}
                  onPhotoConflict={() => onPhotoModerated?.()}
                />
              ))}
            </tbody>
          )}
        </table>
      </div>

      <div className="flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-500 pt-1">
        <div>
          {AR.volunteers.shownPrefix}{' '}
          <span className="font-bold text-slate-800">{formatNumber(volunteers.length)}</span>{' '}
          {AR.common.ofLabel}{' '}
          <span className="font-bold text-slate-800">{formatNumber(total)}</span>{' '}
          {AR.volunteers.totalSuffix}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={page <= 1 || loading}
            onClick={() => onPageChange(page - 1)}
            className="px-3.5 py-1.5 rounded-xl bg-white border border-slate-200 hover:bg-slate-100 disabled:opacity-50 font-bold text-slate-700 transition cursor-pointer"
          >
            {AR.common.previousPage}
          </button>
          <span className="font-bold text-slate-700 px-2">
            {AR.common.pageLabel} {formatNumber(page)} {AR.common.ofLabel} {formatNumber(pages)}
          </span>
          <button
            type="button"
            disabled={page >= pages || loading}
            onClick={() => onPageChange(page + 1)}
            className="px-3.5 py-1.5 rounded-xl bg-white border border-slate-200 hover:bg-slate-100 disabled:opacity-50 font-bold text-slate-700 transition cursor-pointer"
          >
            {AR.common.nextPage}
          </button>
        </div>
      </div>
    </div>
  );
}
