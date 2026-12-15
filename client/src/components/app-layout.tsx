import { BottomNav, SideNav } from "@/components/navigation";
import { ThemeToggle } from "@/components/theme-toggle";
import { UserProfileMenu } from "@/components/user-profile-menu";

interface AppLayoutProps {
  children: React.ReactNode;
  showMobileHeader?: boolean;
  mobileTitle?: string;
}

export function AppLayout({ children, showMobileHeader = true, mobileTitle = "Synapse" }: AppLayoutProps) {
  return (
    <div className="min-h-dvh bg-background">
      <SideNav />

      <div className="md:pl-16 min-h-dvh flex flex-col">
        {showMobileHeader && (
          <header className="sticky top-0 z-40 h-14 shrink-0 px-4 md:hidden flex items-center justify-between gap-3 w-full border-b border-border bg-background/85 backdrop-blur-md">
            <div className="flex items-center gap-2 min-w-0">
              <span className="font-semibold truncate">{mobileTitle}</span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <ThemeToggle />
              <UserProfileMenu />
            </div>
          </header>
        )}

        {!showMobileHeader && (
          <div className="fixed top-4 right-4 z-40 flex items-center gap-2 md:hidden">
            <ThemeToggle />
            <UserProfileMenu />
          </div>
        )}

        <div className="hidden md:flex fixed top-4 right-4 z-40 items-center gap-2">
          <ThemeToggle />
          <UserProfileMenu />
        </div>

        <main className="flex-1 flex flex-col min-w-0 overflow-x-clip pb-20 md:pb-0">
          {children}
        </main>

        <BottomNav />
      </div>
    </div>
  );
}
