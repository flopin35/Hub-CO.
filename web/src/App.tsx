import { ErrorBoundary } from "./components/ErrorBoundary";
import { lazy, Suspense, useEffect, type ReactNode } from "react";
import {
  BrowserRouter,
  Navigate,
  Route,
  Routes,
  useLocation,
} from "react-router-dom";
import { SessionProvider, useSession } from "./state/session";
import { ToastProvider } from "./components/Toast";
import { Boot } from "./components/Boot";
import { isPlayBuild } from "./lib/platform";
import { SignIn, SignUp, ResetPassword } from "./pages/Auth";
import { Unlock } from "./pages/Unlock";

const Landing = lazy(() => import("./pages/Landing"));
const Legal = lazy(() => import("./pages/Legal"));
const Download = lazy(() => import("./pages/Download"));
const AppHome = lazy(() => import("./pages/AppHome"));
const CreateCompany = lazy(() => import("./pages/CreateCompany"));
const AcceptInvite = lazy(() => import("./pages/AcceptInvite"));
const BillingReturn = lazy(() => import("./pages/BillingReturn"));
const WorkspaceRoutes = lazy(() => import("./pages/WorkspaceRoutes"));
const NotFound = lazy(() => import("./pages/NotFound"));

function RequireAuth({ children }: { children: ReactNode }) {
  const { status } = useSession();
  const loc = useLocation();
  if (status === "loading") return <Boot />;
  if (status === "signedOut")
    return (
      <Navigate
        to={`/signin?next=${encodeURIComponent(loc.pathname + loc.search)}`}
        replace
      />
    );
  if (status === "needsUnlock") return <Unlock />;
  return <>{children}</>;
}

function GuestOnly({ children }: { children: ReactNode }) {
  const { status } = useSession();
  const loc = useLocation();
  if (status === "loading") return <Boot />;
  if (status !== "signedOut") {
    const next = new URLSearchParams(loc.search).get("next");
    return (
      <Navigate
        to={
          next && next.startsWith("/") && !next.startsWith("//") ? next : "/app"
        }
        replace
      />
    );
  }
  return <>{children}</>;
}

function Home() {
  const { status } = useSession();
  // The installed app opens straight into chats.
  const installed =
    isPlayBuild() || matchMedia("(display-mode: standalone)").matches;
  if (installed)
    return status === "signedOut" ? (
      <Navigate to="/signin" replace />
    ) : (
      <Navigate to="/app" replace />
    );
  return <Landing />;
}

function TitleReset() {
  const loc = useLocation();
  useEffect(() => {
    if (!loc.pathname.startsWith("/app/"))
      document.title = "Hub CO · Private team chat";
  }, [loc.pathname]);
  return null;
}

export default function App() {
  return (
    <ErrorBoundary>
      <BrowserRouter>
        <ToastProvider>
          <SessionProvider>
            <a className="skip-link" href="#main">
              Skip to content
            </a>
            <TitleReset />
            <Suspense fallback={<Boot />}>
              <Routes>
                <Route path="/" element={<Home />} />
                <Route path="/download" element={<Download />} />
                <Route path="/privacy" element={<Legal page="privacy" />} />
                <Route path="/terms" element={<Legal page="terms" />} />
                <Route
                  path="/delete-account"
                  element={<Legal page="delete" />}
                />
                <Route
                  path="/signin"
                  element={
                    <GuestOnly>
                      <SignIn />
                    </GuestOnly>
                  }
                />
                <Route
                  path="/signup"
                  element={
                    <GuestOnly>
                      <SignUp />
                    </GuestOnly>
                  }
                />
                <Route path="/reset" element={<ResetPassword />} />
                <Route path="/invite/:code" element={<AcceptInvite />} />
                <Route
                  path="/app"
                  element={
                    <RequireAuth>
                      <AppHome />
                    </RequireAuth>
                  }
                />
                <Route
                  path="/app/new"
                  element={
                    <RequireAuth>
                      <CreateCompany />
                    </RequireAuth>
                  }
                />
                <Route
                  path="/app/billing/return"
                  element={
                    <RequireAuth>
                      <BillingReturn />
                    </RequireAuth>
                  }
                />
                <Route
                  path="/app/:companyId/*"
                  element={
                    <RequireAuth>
                      <WorkspaceRoutes />
                    </RequireAuth>
                  }
                />
                <Route path="*" element={<NotFound />} />
              </Routes>
            </Suspense>
          </SessionProvider>
        </ToastProvider>
      </BrowserRouter>
    </ErrorBoundary>
  );
}
