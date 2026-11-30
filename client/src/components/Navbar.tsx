import { NavLink } from 'react-router-dom';
import dorakLockup from '../assets/dorak-lockup.png';
import { AR } from '../constants/ar';
import { useAuth } from '../context/authContext';
import { getNavLinks } from './navLinks';
import { HeaderUserMenu } from './HeaderUserMenu';
import { MobileBottomNav } from './MobileBottomNav';
import { NotificationsBell } from './NotificationsBell';

/**
 * Sticky top navigation bar (Direction A — «نظيف مينيمال»). The Dorak lockup
 * sits in a brand zone built into the bar itself (flush with the bar's top,
 * bottom and start edges, split from the navy by a thin gold rule); the zone
 * hugs the lockup (~14px a side) and is filled with the page background
 * colour (#f4f7fa, the body gradient's top stop) so it reads as a soft panel
 * continuous with the page rather than a stark white slab. The nav itself is
 * deliberately quiet: text-only links with generous spacing, the active one
 * in bold white over a short gold underline, and the bell as a borderless
 * ghost circle. The user block is a pill chip (HeaderUserMenu) where the
 * role label used to sit; it opens a dropdown with the profile link and
 * logout — there is no standalone logout button in the bar any more.
 */
export function Navbar() {
  const { user } = useAuth();
  const navLinks = getNavLinks(user?.role);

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

          {/* Mobile user block: avatar-only trigger after the bell; it opens
              the same dropdown menu as desktop (profile + logout live inside
              it — the bar carries no standalone logout any more). A gold dot
              on the avatar marks a pending moderation-removal notice (M20). */}
          {user && <HeaderUserMenu variant="mobile" />}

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

            {/* User block: the pill chip + dropdown (HeaderUserMenu) sits in
                the slot the role span and then the 003 user link used to
                occupy — effectively where the old standalone logout stood.
                Name shows at ≥1280 (hard-capped per breakpoint, owner
                decision A); the pill is avatar + chevron at 1024–1279. */}
            {user && <HeaderUserMenu variant="desktop" />}
          </nav>
        </div>
      </div>
    </header>
    <MobileBottomNav />
    </>
  );
}
