import { Switch, Route } from "wouter";
import { queryClient } from "./lib/queryClient";
import { QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ThemeProvider } from "@/components/theme-provider";
import { useAuth } from "@/hooks/use-auth";
import { ErrorBoundary } from "@/components/error-boundary";
import { Suspense, lazy, useEffect } from "react";
import NotFound from "@/pages/not-found";
import { LandingPage } from "@/pages/landing";
import { AuthPage } from "@/pages/auth-page";
import { ResetPasswordPage } from "@/pages/reset-password";

// Route-level code splitting: the entry bundle used to carry every page (3.4 MB raw /
// ~1 MB gzip), including three.js for the 3D map. Each page now loads on first visit.
const HomePage = lazy(() => import("@/pages/home").then((m) => ({ default: m.HomePage })));
const MapPage = lazy(() => import("@/pages/map").then((m) => ({ default: m.MapPage })));
const SavedPage = lazy(() => import("@/pages/saved").then((m) => ({ default: m.SavedPage })));
const ProfilePage = lazy(() => import("@/pages/profile").then((m) => ({ default: m.ProfilePage })));
const SettingsPage = lazy(() => import("@/pages/settings"));
const PathwaysPage = lazy(() => import("@/pages/pathways"));
const PathwayDetailPage = lazy(() => import("@/pages/pathway-detail"));
const AchievementsPage = lazy(() => import("@/pages/achievements"));
const ExplorePage = lazy(() => import("@/pages/explore"));
const RabbitHolePage = lazy(() => import("@/pages/rabbit-hole").then((m) => ({ default: m.RabbitHolePage })));
const CollectionPage = lazy(() => import("@/pages/collection"));
const PracticeTestPage = lazy(() => import("@/pages/practice-test"));
const PracticeTestResultsPage = lazy(() => import("@/pages/practice-test-results"));
const OpenSciencePage = lazy(() => import("@/pages/open-science").then((m) => ({ default: m.OpenSciencePage })));
const PlaygroundPage = lazy(() => import("@/pages/playground").then((m) => ({ default: m.PlaygroundPage })));
// Eager: this page is rendered outside the <Suspense> boundary for signed-out visitors,
// and a lazy component there throws instead of suspending.
import AgentsPage from "@/pages/agents";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { TTSProvider } from "@/hooks/use-tts";
import { TTSMiniPlayer } from "@/components/tts-mini-player";
import { HelmetProvider, Helmet } from "react-helmet-async";
import { motion, AnimatePresence } from "framer-motion";
import { useLocation } from "wouter";
import { getRouteShellKey, isCoursePath } from "@shared/urls";
import { recordRouteVisit } from "@/lib/navigation-history";

function SessionCheckError({ onRetry, isRetrying }: { onRetry: () => void; isRetrying: boolean }) {
  return (
    <div className="min-h-screen flex items-center justify-center bg-background px-4">
      <div className="max-w-md text-center space-y-4">
        <h1 className="text-xl font-semibold">We couldn't verify your session</h1>
        <p className="text-sm text-muted-foreground">
          The server took too long to answer. Your work is safe — this is a connection problem, not a
          logout.
        </p>
        <div className="flex items-center justify-center gap-3">
          <Button onClick={onRetry} disabled={isRetrying}>
            {isRetrying ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            Try again
          </Button>
          <Button variant="outline" onClick={() => window.location.reload()}>
            Reload page
          </Button>
        </div>
      </div>
    </div>
  );
}

// An authenticated visitor who lands on /signin or /signup belongs on the dashboard.
function RedirectHome() {
  const [, setLocation] = useLocation();
  useEffect(() => {
    setLocation("/", { replace: true });
  }, [setLocation]);
  return null;
}

function AppContent() {
  const [location] = useLocation();
  const { user, isLoading, isAuthenticated, isError, retry, isRetrying } = useAuth();

  useEffect(() => {
    recordRouteVisit(location, typeof window !== "undefined" ? window.location.search : "");
  }, [location]);

  if (isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="flex flex-col items-center gap-4">
          <Loader2 className="h-8 w-8 animate-spin text-primary" />
          <p className="text-muted-foreground">Loading Synapse...</p>
        </div>
      </div>
    );
  }

  // The session probe failed — say so instead of rendering a marketing page as if the
  // learner had been signed out.
  if (isError) {
    return <SessionCheckError onRetry={() => retry()} isRetrying={!!isRetrying} />;
  }

  // Password reset page renders for unauthenticated visitors too (they have no session).
  if (location.startsWith("/reset-password")) {
    return <ResetPasswordPage />;
  }

  if (!isAuthenticated) {
    const nextParam = new URLSearchParams(window.location.search).get("next");

    // Public marketing pages — newcomers read before they are asked to sign in.
    if (location === "/") {
      return <LandingPage />;
    }

    // Agent onboarding must be readable without an account: an integrator needs the
    // MCP endpoint and auth shape before they have any reason to register.
    if (location === "/agents") {
      return <AgentsPage />;
    }

    // Read-only catalogue and lesson view are public: "free to browse and read" is the
    // promise on the landing page, and the content APIs behind them already allow
    // anonymous reads. Progress, quizzes that record, and the map still need an account.
    if (location === "/explore") {
      return (
        <Suspense fallback={<div className="min-h-screen bg-background" />}>
          <ExplorePage />
        </Suspense>
      );
    }
    if (isCoursePath(location)) {
      return (
        <Suspense fallback={<div className="min-h-screen bg-background" />}>
          <Switch>
            <Route path="/course/:courseParam/unit/:unitParam" component={RabbitHolePage} />
            <Route path="/course/:courseParam" component={RabbitHolePage} />
            <Route path="/rabbit-hole" component={RabbitHolePage} />
            <Route component={RabbitHolePage} />
          </Switch>
        </Suspense>
      );
    }
    if (location === "/playground") {
      return (
        <Suspense fallback={<div className="min-h-screen bg-background" />}>
          <PlaygroundPage />
        </Suspense>
      );
    }

    // Explicit auth routes.
    if (location.startsWith("/signin") || location.startsWith("/signup")) {
      return (
        <AuthPage
          nextPath={nextParam}
          initialMode={location.startsWith("/signup") ? "register" : "login"}
        />
      );
    }

    // Any other protected deep link: sign in first, then continue where they were headed.
    const fullNextPath = `${location}${window.location.search || ""}`;
    return <AuthPage nextPath={fullNextPath} />;
  }

  return (
    <>
      <Helmet>
        <title>SynapseJourney</title>
        <meta name="description" content="Discover interconnected knowledge pathways across infinite topics." />
      </Helmet>
      <AnimatePresence mode="wait">
        <motion.div
          key={getRouteShellKey(location)}
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -10 }}
          transition={{ duration: 0.2 }}
          className="min-h-screen"
        >
          <Suspense
            fallback={
              <div className="min-h-[60vh] flex items-center justify-center">
                <Loader2 className="h-6 w-6 animate-spin text-primary" />
              </div>
            }
          >
          <Switch>
            <Route path="/signin" component={RedirectHome} />
            <Route path="/signup" component={RedirectHome} />
            <Route path="/" component={HomePage} />
      <Route path="/map" component={MapPage} />
      <Route path="/saved" component={SavedPage} />
      <Route path="/profile" component={ProfilePage} />
      <Route path="/settings" component={SettingsPage} />
      <Route path="/pathways" component={PathwaysPage} />
      <Route path="/pathway/:id" component={PathwayDetailPage} />
      <Route path="/achievements" component={AchievementsPage} />
      <Route path="/explore" component={ExplorePage} />
      <Route path="/course/:courseParam/unit/:unitParam" component={RabbitHolePage} />
      <Route path="/course/:courseParam" component={RabbitHolePage} />
      <Route path="/rabbit-hole" component={RabbitHolePage} />
      <Route path="/collection" component={CollectionPage} />
      <Route path="/open-science/bottlenecks/:id" component={OpenSciencePage} />
      <Route path="/open-science/bottlenecks" component={OpenSciencePage} />
      <Route path="/open-science/hypotheses" component={OpenSciencePage} />
      <Route path="/open-science/oer" component={OpenSciencePage} />
      <Route path="/open-science" component={OpenSciencePage} />
      <Route path="/playground" component={PlaygroundPage} />
      <Route path="/agents" component={AgentsPage} />
      <Route path="/practice-test/:id" component={PracticeTestPage} />
      <Route path="/practice-test/:testId/results/:attemptId" component={PracticeTestResultsPage} />
            <Route component={NotFound} />
          </Switch>
          </Suspense>
        </motion.div>
      </AnimatePresence>
    </>
  );
}

function App() {
  return (
    <HelmetProvider>
      <QueryClientProvider client={queryClient}>
        <ThemeProvider defaultTheme="dark">
          <TooltipProvider>
            <TTSProvider>
              <Toaster />
              <ErrorBoundary>
                <AppContent />
              </ErrorBoundary>
              <TTSMiniPlayer />
            </TTSProvider>
          </TooltipProvider>
        </ThemeProvider>
      </QueryClientProvider>
    </HelmetProvider>
  );
}

export default App;