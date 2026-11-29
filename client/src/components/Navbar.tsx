import { NavLink, useNavigate } from 'react-router-dom';
import { LogOut, ShieldCheck } from 'lucide-react';
import dorakLockup from '../assets/dorak-lockup.png';
import { AR } from '../constants/ar';
import { useAuth } from '../context/authContext';
import { getNavLinks } from './navLinks';
import { MobileBottomNav } from './MobileBottomNav';
import { NotificationsBell } from './NotificationsBell';

/**
 * Sticky top navigation bar. The Dorak lockup sits in a white brand zone built
 * into the bar itself (flush with the bar's top, bottom and start edges, split
 * from the navy by a thin gold rule); the zone's inner padding mirrors the
 * page container so the lockup aligns with the content column below. Every
 * control in the bar shares one 40px height rhythm (links, role chip, logout,
 * bell) so the bar reads as a single designed unit.
 */
export function Navbar() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const roleLabel = user ? AR.roles[user.role] : AR.nav.adminRole;
  const navLinks = getNavLinks(user?.role);

  function handleLogout() {
    logout();
    navigate('/login', { replace: true });
  }

  return (
    <>
    <header className="sticky top-0 z-40 glass-nav text-white shadow-xl print:hidden">
      <div className="flex items-stretch">
        <div className="flex shrink-0 items-center bg-white py-2 pe-3 ps-4 sm:pe-4 sm:ps-6 lg:ps-[max(2rem,calc((100vw-80rem)/2+2rem))]">
          <img
            src={dorakLockup}
            alt={AR.brand.lockupAlt}
            className="h-16 w-auto sm:h-[76px] lg:h-28"
          />
        </div>
        <div aria-hidden="true" className="w-[3px] shrink-0 bg-mnu-gold" />

        <div className="flex min-w-0 flex-1 items-center justify-between gap-3 py-3 pe-4 ps-3 sm:pe-6 sm:ps-5 lg:pe-[max(2rem,calc((100vw-80rem)/2+2rem))]">
          {/* Mobile keeps logout one tap away; the links move to the bottom dock. */}
          <div className="flex flex-1 items-center justify-between lg:flex-none lg:justify-start">
            <NotificationsBell />
            <button
              type="button"
              onClick={handleLogout}
              aria-label={AR.nav.logout}
              className="flex h-10 w-10 items-center justify-center rounded-xl border border-white/20 bg-white/10 text-white transition hover:bg-rose-500/80 active:scale-95 cursor-pointer lg:hidden"
            >
              <LogOut className="h-[18px] w-[18px]" />
            </button>
          </div>

          <nav className="hidden lg:flex flex-wrap items-center gap-2">
            {navLinks.map(({ to, label, Icon, end }) => (
              <NavLink
                key={to}
                to={to}
                end={end}
                className={({ isActive }) =>
                  `flex h-10 items-center gap-1.5 rounded-xl border px-3 text-xs font-bold transition ${
                    isActive
                      ? 'border-white/25 bg-white/20 text-white'
                      : 'border-transparent text-blue-100 hover:bg-white/10'
                  }`
                }
              >
                <Icon className="w-4 h-4 text-mnu-gold shrink-0" />
                <span>{label}</span>
              </NavLink>
            ))}

            <span className="hidden lg:inline-flex h-10 items-center gap-1.5 rounded-full border border-emerald-400/30 bg-emerald-500/15 px-3.5 text-xs font-semibold text-emerald-200">
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>{roleLabel}</span>
              {user?.role === 'dean' && user.faculty && (
                <span className="text-emerald-100/90">— {user.faculty}</span>
              )}
            </span>

            <button
              type="button"
              onClick={handleLogout}
              className="flex h-10 items-center gap-1.5 rounded-xl border border-white/20 bg-white/10 px-3 text-xs font-bold text-white transition hover:bg-rose-500/80 active:scale-95 cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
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
