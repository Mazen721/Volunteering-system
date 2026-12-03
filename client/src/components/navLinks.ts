import type { ComponentType } from 'react';
import {
  CalendarClock,
  CalendarDays,
  ClipboardList,
  FileSpreadsheet,
  Handshake,
  Home,
  LayoutDashboard,
  Newspaper,
  Shield,
  UserCheck,
  UserRound,
  Users,
} from 'lucide-react';
import { AR } from '../constants/ar';
import type { UserRole } from '../constants/enums';

interface NavIconProps {
  className?: string;
}

export interface NavLinkItem {
  to: string;
  label: string;
  Icon: ComponentType<NavIconProps>;
  end: boolean;
  roles: UserRole[];
}

/** Single source of truth for role-aware navigation, shared by the top navbar and the mobile dock. */
export function getNavLinks(role: UserRole | undefined): NavLinkItem[] {
  const effectiveRole: UserRole = role ?? 'admin';
  const allLinks: NavLinkItem[] = [
    { to: '/home', label: AR.studentPortal.nav.home, Icon: Home, end: true, roles: ['student'] },
    { to: '/me', label: AR.studentPortal.nav.dashboard, Icon: LayoutDashboard, end: true, roles: ['student'] },
    {
      to: '/opportunities',
      label: AR.studentPortal.nav.opportunities,
      Icon: CalendarClock,
      end: true,
      roles: ['student'],
    },
    {
      to: '/me/applications',
      label: AR.studentPortal.nav.applications,
      Icon: ClipboardList,
      end: true,
      roles: ['student'],
    },
    {
      to: '/me/profile',
      label: AR.studentPortal.nav.profile,
      Icon: UserRound,
      end: true,
      roles: ['student'],
    },
    { to: '/', label: AR.nav.dashboard, Icon: LayoutDashboard, end: true, roles: ['admin', 'dean'] },
    { to: '/volunteers', label: AR.nav.volunteers, Icon: Users, end: false, roles: ['admin', 'dean'] },
    { to: '/opportunities/manage', label: AR.nav.opportunities, Icon: CalendarClock, end: true, roles: ['admin', 'dean'] },
    { to: '/approvals', label: AR.nav.approvals, Icon: UserCheck, end: true, roles: ['admin', 'dean'] },
    // Partnership requests («طلبات الشراكة»): admin-only review inbox for the
    // public external form, right after registration approvals; end: false
    // keeps it highlighted on the request detail sub-route. On mobile it
    // lands in the «المزيد» sheet (not a dock primary).
    {
      to: '/partnership-requests',
      label: AR.nav.partnershipRequests,
      Icon: Handshake,
      end: false,
      roles: ['admin'],
    },
    { to: '/deans', label: AR.nav.deans, Icon: Shield, end: true, roles: ['admin'] },
    {
      to: '/import-export',
      label: effectiveRole === 'dean' ? AR.nav.exportOnly : AR.nav.importExport,
      Icon: FileSpreadsheet,
      end: true,
      roles: ['admin', 'dean'],
    },
    // Manual activities / hours approval is legacy since opportunities + live check-in
    // took over, so it sits last for staff on both desktop and mobile.
    { to: '/activities', label: AR.nav.activities, Icon: ClipboardList, end: true, roles: ['admin', 'dean'] },
    // Calendar: one item for ALL roles, sitting just before News so News
    // keeps its last-place rule; on mobile it lands in the «المزيد» sheet
    // (it is not one of the dock's primary paths).
    {
      to: '/calendar',
      label: AR.nav.calendar,
      Icon: CalendarDays,
      end: true,
      roles: ['admin', 'dean', 'student'],
    },
    // News (002-news-section): one item for ALL roles, appended LAST so it is
    // the final link in every role's list; end: false keeps «الأخبار»
    // highlighted on detail/manage/form sub-routes.
    { to: '/news', label: AR.nav.news, Icon: Newspaper, end: false, roles: ['admin', 'dean', 'student'] },
  ];
  return allLinks.filter((item) => item.roles.includes(effectiveRole));
}
