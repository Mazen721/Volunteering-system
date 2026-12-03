import { AR } from '../../constants/ar';
import type { PartnershipRequestStatus } from '../../constants/enums';

const STATUS_CHIP_CLASSES: Record<PartnershipRequestStatus, string> = {
  new: 'bg-amber-50 text-amber-700 border-amber-200',
  contacted: 'bg-sky-50 text-sky-700 border-sky-200',
  accepted: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  rejected: 'bg-rose-50 text-rose-700 border-rose-200',
};

/** Small pill showing a partnership request's review status. */
export function PartnershipStatusChip({ status }: { status: PartnershipRequestStatus }) {
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-extrabold ${STATUS_CHIP_CLASSES[status]}`}
    >
      {AR.partnership.statusLabels[status]}
    </span>
  );
}
