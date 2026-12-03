import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ChevronDown, LogOut, UserRound } from 'lucide-react';
import { AR } from '../constants/ar';
import { useAuth } from '../context/authContext';
import { useOutsideDismiss } from '../hooks/useOutsideDismiss';
import { Avatar } from './Avatar';

interface HeaderUserMenuProps {
  variant: 'desktop' | 'mobile';
}

/**
 * Header user block (003 follow-up — owner-approved pill + dropdown mix,
 * concept-proven in dorak-concepts/header-v2/mix-*.png): the trigger is a
 * pill chip (avatar + name + chevron) on desktop and the avatar alone on
 * mobile, and it opens a menu card with the big avatar, the full name, the
 * role line (a dean's faculty rides along, as on the profile page), the
 * profile link and logout. There is NO standalone logout button in the bar
 * any more — logout lives only inside this menu, on every form factor.
 * This supersedes the 003 behaviour where clicking the header avatar
 * navigated straight to the profile page.
 *
 * Placement mirrors the notifications panel's hard-won lesson: on mobile
 * the card is fixed to the viewport with even side margins (anchoring it
 * to the trigger pushed it off-screen), and on desktop it drops from the
 * trigger anchored at its inline-end so it grows toward the centre of the
 * screen, never outward.
 *
 * Outside dismissal runs through useOutsideDismiss (a document-level
 * pointerdown listener scoped to this component's wrapper): the menu's
 * first build reused the notifications panel's transparent backdrop
 * button, which inherits that panel's old bug — inside the header, whose
 * backdrop-filter makes it the containing block for fixed descendants,
 * the "full-screen" backdrop only covered the header strip, so clicks on
 * the page below never closed the menu.
 */
export function HeaderUserMenu({ variant }: HeaderUserMenuProps) {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  // The menu never survives navigation: openness is recorded against the
  // path it was opened on, so a route change closes it by derivation.
  const [openAtPath, setOpenAtPath] = useState<string | null>(null);
  const open = openAtPath === location.pathname;
  const setOpen = (next: boolean | ((current: boolean) => boolean)) => {
    const value = typeof next === 'function' ? next(open) : next;
    setOpenAtPath(value ? location.pathname : null);
  };

  // Trigger + menu share this wrapper; any pointer press outside it closes
  // the menu, presses inside (including on the trigger, whose click
  // toggles) are left alone.
  const rootRef = useRef<HTMLDivElement>(null);
  const closeMenu = useCallback(() => setOpenAtPath(null), []);
  useOutsideDismiss(rootRef, open, closeMenu);

  useEffect(() => {
    if (!open) return;
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') setOpenAtPath(null);
    }
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [open ]);

  if (!user) return null;

  const profileLinkLabel = AR.profilePhoto.profileLinkLabel.replace('{name}', user.fullName);
  const roleLine =
    user.role === 'dean' && user.faculty
      ? `${AR.roles.dean} · ${user.faculty}`
      : AR.roles[user.role];

  function handleLogout() {
    setOpen(false);
    logout();
    navigate('/login', { replace: true });
  }

  const noticeDot = user.photoRemovedNoticeAt ? (
    <>
      <span
        aria-hidden="true"
        className="absolute -top-0.5 -end-0.5 h-2.5 w-2.5 rounded-full bg-mnu-gold ring-2 ring-[#082773]"
      />
      <span className="sr-only">{AR.profilePhoto.headerNoticeLabel}</span>
    </>
  ) : null;

  return (
    <div
      ref={rootRef}
      className={variant === 'desktop' ? 'relative ms-4 xl:ms-3 min-[1440px]:ms-6' : 'relative ms-2 lg:hidden'}
    >
      {variant === 'desktop' ? (
        <button
          type="button"
          onClick={() => setOpen((current) => !current)}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label={profileLinkLabel}
          title={user.fullName}
          className="flex shrink-0 cursor-pointer items-center gap-2 rounded-full border border-white/20 bg-white/10 py-1 pe-3 ps-1 transition hover:bg-white/[0.18] active:scale-95"
        >
          <span className="relative inline-flex">
            <Avatar name={user.fullName} src={user.avatarThumbSrc} size={32} />
            {noticeDot}
          </span>
          <span className="hidden truncate text-sm font-bold text-white xl:block xl:max-w-[112px] min-[1440px]:max-w-[180px] 2xl:max-w-[200px]">
            {user.fullName}
          </span>
          <ChevronDown
            aria-hidden="true"
            className={`h-4 w-4 shrink-0 text-white/70 transition-transform duration-200 ${open ? 'rotate-180' : ''}`}
          />
        </button>
      ) : (
        <button
          type="button"
          onClick={() => setOpen((current) => !current)}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label={profileLinkLabel}
          title={user.fullName}
          className="relative inline-flex shrink-0 cursor-pointer items-center rounded-full transition hover:bg-white/10 active:scale-95"
        >
          <span className="relative inline-flex">
            <Avatar name={user.fullName} src={user.avatarThumbSrc} size={32} />
            {noticeDot}
          </span>
        </button>
      )}

      {open && (
        <div
          role="menu"
          data-testid="user-menu"
          className="fixed inset-x-3 top-[68px] z-50 overflow-hidden rounded-2xl border border-slate-100 bg-white text-slate-800 shadow-2xl lg:absolute lg:inset-x-auto lg:end-0 lg:top-full lg:mt-2 lg:w-64"
        >
          <div className="flex flex-col items-center px-4 pb-4 pt-5 text-center">
            <Avatar name={user.fullName} src={user.avatarThumbSrc} size={56} />
            <p className="mt-3 text-sm font-black text-slate-800">{user.fullName}</p>
            <p className="mt-1 text-[11px] font-bold text-slate-500">{roleLine}</p>
          </div>
          <div className="border-t border-slate-100 py-2">
            <Link
              role="menuitem"
              to="/me/profile"
              onClick={() => setOpen(false)}
              className="flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-bold text-slate-700 transition hover:bg-slate-50"
            >
              <span>{AR.studentPortal.nav.profile}</span>
              <UserRound aria-hidden="true" className="h-[18px] w-[18px] text-slate-400" />
            </Link>
            <button
              type="button"
              role="menuitem"
              onClick={handleLogout}
              className="flex w-full cursor-pointer items-center justify-center gap-2 px-4 py-2.5 text-sm font-bold text-rose-600 transition hover:bg-rose-50"
            >
              <span>{AR.nav.logout}</span>
              <LogOut aria-hidden="true" className="h-[18px] w-[18px]" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
