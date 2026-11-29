import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { NotificationsPanel } from '../components/NotificationsPanel';
import { AR } from '../constants/ar';
import type { AppNotification } from '../types';

function buildNotification(overrides: Partial<AppNotification> = {}): AppNotification {
  return {
    _id: 'notif-1',
    type: 'absence_warning',
    title: 'تنبيه غياب',
    body: 'تم تسجيل غيابك عن نشاط حملة التبرع بالدم.',
    link: null,
    opportunity: null,
    read: false,
    createdAt: '2026-11-29T10:00:00.000Z',
    ...overrides,
  };
}

function renderPanel(notifications: AppNotification[]) {
  return render(
    <MemoryRouter>
      <NotificationsPanel notifications={notifications} loadFailed={false} onClose={vi.fn()} />
    </MemoryRouter>,
  );
}

describe('NotificationsPanel placement (mobile off-screen regression)', () => {
  it('pins the panel to the viewport on mobile and anchors it to the bell start on desktop', () => {
    renderPanel([buildNotification()]);
    const panel = screen.getByTestId('notifications-panel');

    // Mobile: fixed to the viewport with even side margins, below the bar —
    // never anchored to the bell, whose start-side position pushed the old
    // panel past the screen edge.
    expect(panel.classList.contains('fixed')).toBe(true);
    expect(panel.classList.contains('inset-x-3')).toBe(true);
    // Hangs ~8px under the 60px mobile bar (V1 compact header).
    expect(panel.classList.contains('top-[68px]')).toBe(true);

    // Desktop: drops from the bell, anchored at its inline-start so the
    // panel grows toward the centre of the screen.
    expect(panel.classList.contains('lg:absolute')).toBe(true);
    expect(panel.classList.contains('lg:start-0')).toBe(true);

    // The old anchor that grew the panel off the start edge must not return.
    expect(panel.classList.contains('end-0')).toBe(false);
  });

  it('renders the notification content inside the panel', () => {
    renderPanel([buildNotification()]);
    expect(screen.getByText(AR.notifications.title)).toBeTruthy();
    expect(screen.getByText('تنبيه غياب')).toBeTruthy();
    expect(screen.getByText(/تم تسجيل غيابك/)).toBeTruthy();
  });

  it('shows the honest error state when the load failed', () => {
    render(
      <MemoryRouter>
        <NotificationsPanel notifications={[]} loadFailed onClose={vi.fn()} />
      </MemoryRouter>,
    );
    expect(screen.getByText(AR.notifications.loadError)).toBeTruthy();
  });
});
