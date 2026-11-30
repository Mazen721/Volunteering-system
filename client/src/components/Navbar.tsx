import { Link, NavLink, useNavigate } from 'react-router-dom';
import { LogOut } from 'lucide-react';
import dorakLockup from '../assets/dorak-lockup.png';
import { AR } from '../constants/ar';
import { useAuth } from '../context/authContext';
import { Avatar } from './Avatar';
import { getNavLinks } from './navLinks';
import { MobileBottomNav } from './MobileBottomNav';
import { NotificationsBell } from './NotificationsBell';

/**
 * Sticky top navigation bar (Direction A — «نظيف مينيمال»). The Dorak lockup
 * sits in a brand zone built into the bar itself (flush with the bar's top,
 * bottom and start edges, split from the navy by a thin gold rule); the zone
 * hugs the lockup (~14px a side) and is filled with the page background
 * colour (#f4f7fa, the body gradient's top stop) so it reads as a soft panel
 * continuous with the page rather than a stark white slab. The nav itself is
 * deliberately quiet: text-only
 * links with generous spacing, the active one in bold white over a short gold
 * underline, the user block (avatar + name, linking to the profile page)
 * where the role label used to sit, and the
 * bell as a borderless ghost circle. Logout is kept apart at the far end of
 * the bar — icon plus its text label, behind a larger gap and a hairline
 * divider — so it reads as a deliberate action, never as another nav item.
 */
export function Navbar() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const navLinks = getNavLinks(user?.role);
  const profileLinkLabel = user
    ? AR.profilePhoto.profileLinkLabel.replace('{name}', user.fullName)
    : '';

  function handleLogout() {
    logout();
    navigate('/login', { replace: true });
  }

  return (
    <>
    <header className="sticky top-0 z-40 glass-nav text-white shadow-xl print:hidden">
      <div className="flex items-stretch">
        <div className="flex shrink-0 items-center bg-[#f4f7fa] px-[14px] py-2">
          <img
            src={dorakLockup}
            alt={AR.brand.lockupAlt}
            className="h-11 w-auto lg:h-16"
          />
        </div>
        <div aria-hidden="true" className="w-[3px] shrink-0 bg-mnu-gold" />

        <div className="flex min-w-0 flex-1 items-center py-2 pe-4 ps-4 sm:pe-6 sm:ps-5 lg:pe-[max(2rem,calc((100vw-80rem)/2+2rem))]">
          <NotificationsBell />

          {/* Mobile user block (003 Decision 1): avatar-only, after the bell
              and before the labelled logout; a gold dot marks a pending
              moderation-removal notice (M20). */}
          {user && (
            <Link
              to="/me/profile"
              title={user.fullName}
              aria-label={profileLinkLabel}
              className="relative ms-2 inline-flex shrink-0 items-center rounded-full transition hover:bg-white/10 lg:hidden"
            >
              <span className="relative inline-flex">
                <Avatar name={user.fullName} photoUrl={user.photoUrl} size={32} />
                {user.photoRemovedNoticeAt && (
                  <span
                    aria-hidden="true"
                    className="absolute -top-0.5 -end-0.5 h-2.5 w-2.5 rounded-full bg-mnu-gold ring-2 ring-[#1f4e79]"
                  />
                )}
              </span>
              {user.photoRemovedNoticeAt && (
                <span className="sr-only">{AR.profilePhoto.headerNoticeLabel}</span>
              )}
            </Link>
          )}

          {/* Mobile keeps logout one tap away at the far end of the bar, well
              clear of the bell, and labelled — an unlabelled exit glyph did
              not read as sign-out. The links themselves live in the bottom dock. */}
          <button
            type="button"
            onClick={handleLogout}
            aria-label={AR.nav.logout}
            className="ms-auto flex h-10 items-center justify-center gap-1.5 whitespace-nowrap rounded-full px-3 text-white/85 transition hover:bg-white/10 hover:text-white active:scale-95 cursor-pointer lg:hidden"
          >
            <LogOut className="h-[18px] w-[18px] shrink-0" />
            <span className="text-xs font-bold">{AR.nav.logout}</span>
          </button>

          <nav className="ms-auto hidden flex-nowrap items-center justify-end lg:flex">
            {/* 8 links since «الأخبار» joined (002-news-section, T044): the row
                must stay on ONE line at 1280px, so the link group never wraps
                and its gaps tighten at lg, opening up again on wider screens. */}
            <div className="flex flex-nowrap items-center justify-end gap-x-3 xl:gap-x-5 2xl:gap-x-6">
              {navLinks.map(({ to, label, end }) => (
                <NavLink
                  key={to}
                  to={to}
                  end={end}
                  className={({ isActive }) =>
                    `relative whitespace-nowrap py-2 text-sm transition after:absolute after:inset-x-0 after:bottom-0 after:h-[3px] after:rounded-full after:bg-mnu-gold ${
                      isActive
                        ? 'font-extrabold text-white after:opacity-100'
                        : 'font-semibold text-blue-100/70 after:opacity-0 hover:text-white'
                    }`
                  }
                >
                  {label}
                </NavLink>
              ))}
            </div>

            {/* User block (003 Decision 1, owner decision A): replaces the
                role span in its slot. Avatar + name at ≥1280 (name hard-capped
                per breakpoint), avatar-only at 1024–1279; the gold dot marks
                a pending moderation-removal notice (M20). */}
            {user && (
              <Link
                to="/me/profile"
                title={user.fullName}
                aria-label={profileLinkLabel}
                className="ms-4 hidden shrink-0 items-center gap-2 rounded-full transition hover:bg-white/10 lg:inline-flex xl:ms-3 min-[1440px]:ms-6"
              >
                <span className="relative inline-flex">
                  <Avatar name={user.fullName} photoUrl={user.photoUrl} size={32} />
                  {user.photoRemovedNoticeAt && (
                    <span
                      aria-hidden="true"
                      className="absolute -top-0.5 -end-0.5 h-2.5 w-2.5 rounded-full bg-mnu-gold ring-2 ring-[#1f4e79]"
                    />
                  )}
                </span>
                {user.photoRemovedNoticeAt && (
                  <span className="sr-only">{AR.profilePhoto.headerNoticeLabel}</span>
                )}
                <span className="hidden truncate text-sm font-bold text-white xl:block xl:max-w-[112px] min-[1440px]:max-w-[180px] 2xl:max-w-[200px]">
                  {user.fullName}
                </span>
              </Link>
            )}

            {/* Logout stands apart from the nav group: a wider gap, a hairline
                divider, and an explicit text label next to the icon. */}
            <span aria-hidden="true" className="ms-4 h-6 w-px shrink-0 bg-white/15 xl:ms-6" />
            <button
              type="button"
              onClick={handleLogout}
              className="ms-4 flex items-center gap-2 whitespace-nowrap rounded-full px-3 py-2 text-sm font-bold text-white/85 transition hover:bg-white/10 hover:text-white active:scale-95 cursor-pointer xl:ms-5"
            >
              <LogOut className="h-[18px] w-[18px]" />
              <span>{AR.nav.logout}</span>
            </button>
          </nav>
        </div>
      </div>
    </header>
    <MobileBottomNav />
    </>
  );
}
