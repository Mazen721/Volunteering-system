import { Link } from 'react-router-dom';
import { AR } from '../constants/ar';
import type { AppNotification } from '../types';
import { formatDateTimeAr } from '../utils/format';

interface NotificationsPanelProps {
  notifications: AppNotification[];
  loadFailed: boolean;
  onClose: () => void;
}

/**
 * The notifications dropdown: latest items, an honest error state when the
 * load failed (instead of pretending the list is empty), and an empty state.
 *
 * Placement: on mobile the panel is fixed to the viewport with even side
 * margins, hanging just below the bar — anchoring it to the bell instead
 * pushed it off-screen, because the bell sits near the screen's start edge
 * and a start-anchored panel grows past the opposite edge (and the old
 * `end-0` anchor grew it past the start edge). On desktop it drops from the
 * bell, anchored at the bell's inline-start so it grows toward the centre
 * of the screen, never outward.
 *
 * Dismissal on outside interaction is the bell's job (useOutsideDismiss):
 * this panel used to render its own `fixed inset-0` backdrop button, but
 * the header's backdrop-filter makes the header the containing block for
 * fixed descendants, so that backdrop only covered the header strip and
 * clicks on the page below never closed the panel.
 */
export function NotificationsPanel({ notifications, loadFailed, onClose }: NotificationsPanelProps) {
  return (
    <div
      data-testid="notifications-panel"
      className="fixed inset-x-3 top-[68px] z-50 overflow-hidden rounded-2xl border border-slate-100 bg-white text-slate-800 shadow-2xl lg:absolute lg:inset-x-auto lg:start-0 lg:top-full lg:mt-2 lg:w-80"
    >
      <p className="px-4 py-3 text-xs font-black border-b border-slate-100">
        {AR.notifications.title}
      </p>
      {loadFailed ? (
        <p className="px-4 py-6 text-center text-[11px] font-bold text-rose-500">
          {AR.notifications.loadError}
        </p>
      ) : notifications.length === 0 ? (
        <p className="px-4 py-6 text-center text-[11px] font-bold text-slate-500">
          {AR.notifications.empty}
        </p>
      ) : (
        <ul className="max-h-96 overflow-y-auto divide-y divide-slate-100">
          {notifications.map((notification) => (
            <li key={notification._id}>
              {notification.link ? (
                <Link
                  to={notification.link}
                  onClick={onClose}
                  className="block px-4 py-3 hover:bg-slate-50 transition"
                >
                  <NotificationBody notification={notification} />
                </Link>
              ) : (
                <div className="px-4 py-3">
                  <NotificationBody notification={notification} />
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function NotificationBody({ notification }: { notification: AppNotification }) {
  return (
    <>
      <span className="flex items-center gap-2">
        {!notification.read && <span className="w-2 h-2 rounded-full bg-rose-500 shrink-0" />}
        <span className="text-xs font-black text-slate-800">{notification.title}</span>
      </span>
      <span className="block text-[11px] font-semibold text-slate-600 leading-relaxed mt-1">
        {notification.body}
      </span>
      <span className="block text-[10px] font-bold text-slate-400 mt-1">
        {formatDateTimeAr(notification.createdAt)}
      </span>
    </>
  );
}
