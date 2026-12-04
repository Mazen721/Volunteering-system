import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { Bell } from 'lucide-react';
import { apiClient } from '../api/client';
import { AR } from '../constants/ar';
import { useAuth } from '../context/authContext';
import { useOutsideDismiss } from '../hooks/useOutsideDismiss';
import type { AppNotification, NotificationsResponse } from '../types';
import { formatNumber } from '../utils/format';
import { NotificationsPanel } from './NotificationsPanel';

/**
 * In-app notifications bell (ALL roles): shows the unread count and a panel
 * with the latest notifications. Opening the panel marks everything read.
 * This is the delivery surface for absence-discipline alerts to students
 * and for staff notifications such as new partnership requests to admins —
 * the notifications API already scopes every caller to his own inbox, so
 * the same bell serves students, deans and admins unchanged.
 * Load failures are surfaced honestly (an error state in the panel and no
 * badge) instead of being swallowed — an empty-looking bell must never
 * claim "no notifications" when the fetch actually failed.
 */
export function NotificationsBell() {
  const { user } = useAuth();
  const location = useLocation();
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loadFailed, setLoadFailed] = useState(false);
  const [open, setOpen] = useState(false);
  // Trigger + panel share this wrapper; any pointer press outside it closes
  // the panel (see useOutsideDismiss — the old in-header backdrop button
  // only covered the header strip, because the header's backdrop-filter
  // makes it the containing block for fixed descendants).
  const rootRef = useRef<HTMLDivElement>(null);
  const closePanel = useCallback(() => setOpen(false), []);
  useOutsideDismiss(rootRef, open, closePanel);

  const hasUser = Boolean(user);

  const refresh = useCallback(() => {
    if (!hasUser) {
      return;
    }
    apiClient
      .get<NotificationsResponse>('/notifications')
      .then((response) => {
        setNotifications(response.data.notifications);
        setUnreadCount(response.data.unreadCount);
        setLoadFailed(false);
      })
      .catch((error: unknown) => {
        console.error('Failed to load notifications:', error);
        setLoadFailed(true);
      });
  }, [hasUser]);

  useEffect(() => {
    refresh();
  }, [refresh, location.pathname]);

  if (!hasUser) {
    return null;
  }

  function handleToggle() {
    const next = !open;
    setOpen(next);
    if (next && unreadCount > 0) {
      apiClient
        .post('/notifications/mark-read')
        .then(() => {
          setUnreadCount(0);
          setNotifications((current) => current.map((item) => ({ ...item, read: true })));
        })
        .catch((error: unknown) => {
          // The badge stays as-is (nothing is presented as read that the
          // server did not confirm); the failure is logged, not swallowed.
          console.error('Failed to mark notifications as read:', error);
        });
    }
  }

  return (
    <div className="relative" ref={rootRef}>
      <button
        type="button"
        onClick={handleToggle}
        aria-label={AR.notifications.title}
        className="relative flex h-10 w-10 items-center justify-center rounded-full text-white/85 transition hover:bg-white/10 hover:text-white active:scale-95 cursor-pointer"
      >
        <Bell className="h-[18px] w-[18px]" />
        {!loadFailed && unreadCount > 0 && (
          <span className="absolute -top-1 -end-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-500 px-1 text-[9px] font-black text-white ring-2 ring-mnu-500">
            {formatNumber(unreadCount)}
          </span>
        )}
      </button>

      {open && (
        <NotificationsPanel
          notifications={notifications}
          loadFailed={loadFailed}
          onClose={closePanel}
        />
      )}
    </div>
  );
}
