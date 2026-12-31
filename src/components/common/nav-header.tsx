"use client";

// ==========================================
// เพลงไรวะ (Pleng-Rai-Wa) - Navigation Header
// Shared Navbar with Logo, Navigation Links, Theme Toggle, Auth State & Modals
// Styled with Vinyl Cafe & Warm Lo-Fi Aesthetic
// ==========================================

import React, { useState, useRef, useEffect } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  LogIn,
  User,
  LogOut,
  ChevronDown,
  Menu,
  X,
  Disc3,
  ListMusic,
  Calendar,
} from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { AuthModal } from "@/components/auth/auth-modal";
import { ProfileModal } from "@/components/auth/profile-modal";
import { SettingsMenu } from "@/components/common/settings-menu";
import styles from "./nav-header.module.css";
import { soundEffects } from "@/lib/sound-effects";

export interface NavHeaderProps {
  className?: string;
  showNavigationLinks?: boolean;
}

export interface NavLinkItem {
  label: string;
  href: string;
  icon?: React.ElementType;
}

export const NAV_LINKS: NavLinkItem[] = [
  { label: "หน้าแรก", href: "/" },
  { label: "เพลงรายวัน", href: "/daily", icon: Calendar },
  { label: "เพลย์ลิสต์", href: "/playlists", icon: ListMusic },
];

export const USER_MENU_ITEMS = {
  myPlaylists: {
    label: "🎶 เพลย์ลิสต์ของฉัน",
    href: "/playlists?tab=my",
  },
  manageProfile: {
    label: "จัดการโปรไฟล์",
  },
  signOut: {
    label: "ออกจากระบบ",
  },
};

export function NavHeader({
  className = "",
  showNavigationLinks = true,
}: NavHeaderProps): React.JSX.Element {
  const pathname = usePathname();
  const { user, profile, isLoading, signOut } = useAuth();

  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [authModalTab, setAuthModalTab] = useState<"signin" | "signup">("signin");
  const [isProfileModalOpen, setIsProfileModalOpen] = useState(false);
  const [isUserMenuOpen, setIsUserMenuOpen] = useState(false);
  const [isMobileNavOpen, setIsMobileNavOpen] = useState(false);

  const menuRef = useRef<HTMLDivElement>(null);

  // Close user dropdown when clicking outside
  useEffect(() => {
    if (!isUserMenuOpen) return;
    const handleClickOutside = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setIsUserMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [isUserMenuOpen]);

  const navLinks = NAV_LINKS;

  const handleOpenAuth = (tab: "signin" | "signup" = "signin") => {
    try {
      soundEffects.click();
    } catch {}
    setAuthModalTab(tab);
    setIsAuthModalOpen(true);
    setIsMobileNavOpen(false);
  };

  const handleOpenProfile = () => {
    try {
      soundEffects.click();
    } catch {}
    setIsUserMenuOpen(false);
    setIsProfileModalOpen(true);
    setIsMobileNavOpen(false);
  };

  const handleSignOut = async () => {
    try {
      soundEffects.click();
    } catch {}
    setIsUserMenuOpen(false);
    setIsMobileNavOpen(false);
    await signOut();
  };

  return (
    <>
      <header
        className={`w-full min-w-0 flex items-center justify-between gap-1 z-20 transition-colors duration-200 py-2.5 sm:py-3.5 lg:py-5 lg:px-2 ${className}`}
      >
        {/* Brand Logo */}
        <Link
          href="/"
          className="flex items-center gap-2 sm:gap-3 group cursor-pointer min-w-0"
          title="เพลงไรวะ? (หน้าแรก)"
          aria-label="เพลงไรวะ? (หน้าแรก)"
          onClick={() => {
            try {
              soundEffects.click();
            } catch {}
          }}
        >
          <div className="w-10 h-10 sm:w-12 sm:h-12 lg:w-14 lg:h-14 rounded-2xl bg-gradient-to-tr from-amber-600 via-amber-500 to-orange-500 flex items-center justify-center shadow-md shadow-amber-500/20 group-hover:scale-105 transition-transform shrink-0">
            <Disc3 className="w-5.5 h-5.5 sm:w-6 sm:h-6 lg:w-7.5 lg:h-7.5 text-stone-950 animate-[spin_8s_linear_infinite]" />
          </div>
          {/* Brand Text: Hidden on mobile (< sm) so only the icon displays, avoiding any crowding */}
          <div className="hidden sm:block min-w-0 overflow-hidden">
            <div className="flex items-center gap-1.5">
              <span className="text-lg sm:text-2xl lg:text-3xl font-black tracking-tight text-stone-900 dark:text-stone-100 font-sans whitespace-nowrap group-hover:text-amber-600 dark:group-hover:text-amber-400 transition-colors">
                เพลงไรวะ?
              </span>
            </div>
            <p className="text-[11px] sm:text-xs lg:text-sm text-stone-500 dark:text-stone-400 font-sans tracking-wide">
              Vinyl & Music Quiz
            </p>
          </div>
        </Link>

        {/* Center Navigation Links (Desktop) */}
        {showNavigationLinks && (
          <nav className={`${styles.links} shrink-0 items-center gap-1 xl:gap-2 bg-stone-100/90 dark:bg-stone-900/80 border border-stone-200 dark:border-stone-800/80 px-2 py-1.5 xl:px-5 xl:py-2 rounded-full backdrop-blur-md shadow-sm`}>
            {navLinks.map((link) => {
              const isActive =
                pathname === link.href ||
                (link.href !== "/" && pathname?.startsWith(link.href));
              const Icon = link.icon;
              return (
                <Link
                  key={link.href}
                  href={link.href}
                  className={`flex items-center whitespace-nowrap gap-1.5 xl:gap-2 text-sm xl:text-base font-semibold px-2.5 py-2 xl:px-5 xl:py-2.5 rounded-full transition-all cursor-pointer ${
                    isActive
                      ? "bg-amber-500/15 text-amber-700 dark:text-amber-400 border border-amber-500/30 font-bold"
                      : "text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-200 hover:bg-stone-200/50 dark:hover:bg-stone-800/50"
                  }`}
                  onClick={() => {
                    try {
                      soundEffects.click();
                    } catch {}
                  }}
                >
                  {Icon && <Icon className="w-4 h-4 lg:w-4.5 lg:h-4.5" />}
                  <span>{link.label}</span>
                </Link>
              );
            })}
          </nav>
        )}

        {/* Right Auth Area & Settings Menu */}
        <div className="flex items-center gap-1 sm:gap-2.5 xl:gap-3.5 shrink-0">
          {/* Settings Menu (Theme & Master Volume) */}
          <SettingsMenu />

          {isLoading ? (
            // Loading Skeleton
            <div className="h-9 sm:h-10 lg:h-12 w-9 sm:w-28 lg:w-44 bg-stone-200 dark:bg-stone-800/60 border border-stone-300 dark:border-stone-700/40 rounded-full animate-pulse shrink-0" />
          ) : user && profile ? (
            // Authenticated User Pill
            <div className="relative shrink-0" ref={menuRef}>
              <button
                type="button"
                onClick={() => {
                  try {
                    soundEffects.click();
                  } catch {}
                  setIsUserMenuOpen((prev) => !prev);
                }}
                className="flex items-center sm:gap-2.5 p-1 sm:py-2 sm:px-3.5 lg:py-2.5 lg:px-5 min-h-[44px] min-w-[44px] justify-center rounded-full bg-stone-100 dark:bg-stone-900/80 hover:bg-stone-200 dark:hover:bg-stone-800 border border-stone-200 dark:border-stone-800 transition-all cursor-pointer shadow-sm active:scale-[0.98]"
                aria-expanded={isUserMenuOpen}
                title={profile.displayName || "โปรไฟล์ผู้ใช้"}
              >
                <span className="w-7 h-7 sm:w-8 sm:h-8 lg:w-9.5 lg:h-9.5 rounded-full bg-amber-500/20 border border-amber-500/30 flex items-center justify-center text-sm sm:text-base lg:text-lg shrink-0">
                  {profile.avatar || "🦊"}
                </span>
                <span className="hidden sm:inline font-semibold text-stone-800 dark:text-stone-200 max-w-[112px] xl:max-w-[176px] truncate">
                  {profile.displayName || "นักฟังเพลง"}
                </span>
                <ChevronDown
                  className={`hidden sm:inline w-4 h-4 lg:w-5 lg:h-5 text-stone-500 dark:text-stone-400 transition-transform ${
                    isUserMenuOpen ? "rotate-180" : ""
                  }`}
                />
              </button>

              {/* User Dropdown Menu */}
              {isUserMenuOpen && (
                <div className="absolute right-0 mt-2 w-56 max-w-[calc(100vw-5rem)] sm:w-64 bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-2xl p-2 shadow-xl backdrop-blur-xl z-30 animate-in fade-in slide-in-from-top-2 duration-150">
                  <div className="px-3 py-2 border-b border-stone-200 dark:border-stone-800/80">
                    <p className="text-xs sm:text-sm font-semibold text-stone-900 dark:text-white truncate flex items-center gap-1.5">
                      <span>{profile.avatar}</span>
                      <span>{profile.displayName}</span>
                    </p>
                    <p className="text-[11px] sm:text-xs text-stone-500 dark:text-stone-400 truncate mt-0.5">
                      {user.email}
                    </p>
                  </div>

                  <div className="py-1">
                    <Link
                      href={USER_MENU_ITEMS.myPlaylists.href}
                      onClick={() => {
                        try {
                          soundEffects.click();
                        } catch {}
                        setIsUserMenuOpen(false);
                      }}
                      className="w-full flex items-center gap-2.5 px-3 py-2.5 text-xs sm:text-sm text-stone-700 dark:text-stone-300 hover:text-stone-900 dark:hover:text-white hover:bg-stone-100 dark:hover:bg-stone-800/70 rounded-xl transition-colors cursor-pointer text-left"
                    >
                      <ListMusic className="w-4 h-4 text-amber-500" />
                      <span>{USER_MENU_ITEMS.myPlaylists.label}</span>
                    </Link>

                    <button
                      type="button"
                      onClick={handleOpenProfile}
                      className="w-full flex items-center gap-2.5 px-3 py-2.5 text-xs sm:text-sm text-stone-700 dark:text-stone-300 hover:text-stone-900 dark:hover:text-white hover:bg-stone-100 dark:hover:bg-stone-800/70 rounded-xl transition-colors cursor-pointer text-left"
                    >
                      <User className="w-4 h-4 text-amber-500" />
                      <span>{USER_MENU_ITEMS.manageProfile.label}</span>
                    </button>
                  </div>

                  <div className="pt-1 border-t border-stone-200 dark:border-stone-800/80">
                    <button
                      type="button"
                      onClick={handleSignOut}
                      className="w-full flex items-center gap-2.5 px-3 py-2.5 text-xs sm:text-sm text-rose-500 hover:text-rose-600 hover:bg-rose-500/10 rounded-xl transition-colors cursor-pointer text-left"
                    >
                      <LogOut className="w-4 h-4" />
                      <span>{USER_MENU_ITEMS.signOut.label}</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          ) : (
            // Guest User: Sign In / Sign Up Button
            <button
              type="button"
              onClick={() => handleOpenAuth("signin")}
              className="flex items-center justify-center whitespace-nowrap gap-1 sm:gap-2 min-w-[44px] px-2 sm:px-4 py-1.5 sm:py-2.5 xl:px-6 xl:py-3.5 text-xs sm:text-sm xl:text-base font-bold rounded-full bg-white dark:bg-stone-900/90 hover:bg-stone-100 dark:hover:bg-stone-800 border border-stone-200 dark:border-stone-800 text-stone-800 dark:text-stone-200 hover:text-amber-600 dark:hover:text-amber-400 transition-all shadow-sm cursor-pointer active:scale-95 min-h-[44px] lg:min-h-[52px] shrink-0"
            >
              <LogIn className="w-4 h-4 lg:w-5 lg:h-5 text-amber-500 shrink-0" />
              <span className="hidden sm:inline">เข้าสู่ระบบ / สมัครสมาชิก</span>
              <span className="max-[339px]:sr-only sm:hidden">เข้าสู่ระบบ</span>
            </button>
          )}

          {/* Mobile Menu Toggle Button */}
          {showNavigationLinks && (
            <button
              type="button"
              onClick={() => setIsMobileNavOpen((prev) => !prev)}
              aria-expanded={isMobileNavOpen}
              aria-controls="mobile-navigation"
              className={`${styles.mobile} p-2 rounded-xl bg-stone-100 dark:bg-stone-900 border border-stone-200 dark:border-stone-800 text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-white cursor-pointer min-h-[44px] min-w-[44px] flex items-center justify-center shrink-0`}
              title="เมนู"
            >
              {isMobileNavOpen ? (
                <X className="w-4 h-4" />
              ) : (
                <Menu className="w-4 h-4" />
              )}
            </button>
          )}
        </div>
      </header>

      {/* Mobile Navigation Drawer */}
      {showNavigationLinks && isMobileNavOpen && (
        <div className={`${styles.mobile} w-full bg-white/95 dark:bg-stone-900/95 border border-stone-200 dark:border-stone-800 rounded-2xl p-3 my-2 z-20 backdrop-blur-xl shadow-lg animate-in fade-in slide-in-from-top-1`}>
          <nav id="mobile-navigation" className="flex flex-col gap-1">
            {navLinks.map((link) => {
              const isActive =
                pathname === link.href ||
                (link.href !== "/" && pathname?.startsWith(link.href));
              const Icon = link.icon;
              return (
                <Link
                  key={link.href}
                  href={link.href}
                  onClick={() => {
                    try {
                      soundEffects.click();
                    } catch {}
                    setIsMobileNavOpen(false);
                  }}
                  className={`flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium transition-colors ${
                    isActive
                      ? "bg-amber-500/15 text-amber-700 dark:text-amber-400 font-semibold"
                      : "text-stone-700 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800 hover:text-stone-900 dark:hover:text-white"
                  }`}
                >
                  {Icon && <Icon className="w-4 h-4" />}
                  <span>{link.label}</span>
                </Link>
              );
            })}
          </nav>
        </div>
      )}

      {/* Render Authentication & Profile Modals */}
      <AuthModal
        isOpen={isAuthModalOpen}
        onClose={() => setIsAuthModalOpen(false)}
        initialTab={authModalTab}
        onSuccess={() => {
          setIsAuthModalOpen(false);
        }}
      />

      <ProfileModal
        isOpen={isProfileModalOpen}
        onClose={() => setIsProfileModalOpen(false)}
      />
    </>
  );
}
