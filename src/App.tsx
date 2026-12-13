import { lazy, Suspense, useEffect, type ReactNode } from "react";
import { BrowserRouter, Navigate, Route, Routes, useLocation, useNavigate, useParams } from "react-router-dom";
import { AuthProvider, useAuth } from "./lib/auth";
import { lastGroup, pendingInvite } from "./lib/data";
import { supabase } from "./lib/supabase";
import { Loading, ToastProvider } from "./components/ui";
import Login from "./pages/Login";
import Groups from "./pages/Groups";
import GroupLayout from "./pages/GroupLayout";
import Feed from "./pages/Feed";

const NewTicket = lazy(() => import("./pages/NewTicket"));
const TicketPage = lazy(() => import("./pages/TicketPage"));
const Collectives = lazy(() => import("./pages/Collectives"));
const CollectivePage = lazy(() => import("./pages/CollectivePage"));
const Stats = lazy(() => import("./pages/Stats"));
const Analyses = lazy(() => import("./pages/Analyses"));
const MatchPage = lazy(() => import("./pages/MatchPage"));
const ProfilePage = lazy(() => import("./pages/ProfilePage"));
const SharedCapture = lazy(() => import("./pages/SharedCapture"));
const ResetPassword = lazy(() => import("./pages/ResetPassword"));

function RequireAuth({ children }: { children: ReactNode }) {
  const { session, loading, recovery } = useAuth();
  const loc = useLocation();
  if (loading) return <Loading />;
  if (session && recovery) return <Navigate to="/reinitialiser" replace />;
  if (!session) return <Navigate to={`/connexion?next=${encodeURIComponent(loc.pathname)}`} replace />;
  return <>{children}</>;
}

function Home() {
  const g = lastGroup();
  return <Navigate to={g ? `/g/${g}` : "/groupes"} replace />;
}

// Lien d'invitation : /rejoindre/CODE
function Join() {
  const { code } = useParams();
  const { session, loading } = useAuth();
  const nav = useNavigate();
  useEffect(() => {
    if (loading) return;
    if (!session) {
      pendingInvite(code ?? null);
      nav("/connexion", { replace: true });
      return;
    }
    supabase.rpc("join_group", { p_code: code }).then(({ data, error }) => {
      pendingInvite(null);
      nav(error ? "/groupes?erreur=invitation" : `/g/${data}`, { replace: true });
    });
  }, [code, session, loading, nav]);
  return <Loading />;
}

export default function App() {
  return (
    <AuthProvider>
      <ToastProvider>
        <BrowserRouter basename={import.meta.env.BASE_URL.replace(/\/$/, "") || "/"}>
          <Suspense fallback={<Loading />}>
            <Routes>
              <Route path="/connexion" element={<Login />} />
              <Route path="/reinitialiser" element={<ResetPassword />} />
              <Route path="/rejoindre/:code" element={<Join />} />
              <Route path="/" element={<RequireAuth><Home /></RequireAuth>} />
              <Route path="/groupes" element={<RequireAuth><Groups /></RequireAuth>} />
              <Route path="/profil" element={<RequireAuth><ProfilePage /></RequireAuth>} />
              <Route path="/partage" element={<RequireAuth><SharedCapture /></RequireAuth>} />
              <Route path="/g/:gid" element={<RequireAuth><GroupLayout /></RequireAuth>}>
                <Route index element={<Feed />} />
                <Route path="nouveau" element={<NewTicket />} />
                <Route path="t/:tid" element={<TicketPage />} />
                <Route path="collectif" element={<Collectives />} />
                <Route path="c/:cid" element={<CollectivePage />} />
                <Route path="stats" element={<Stats />} />
                <Route path="analyses" element={<Analyses />} />
                <Route path="m/:fid" element={<MatchPage />} />
              </Route>
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </Suspense>
        </BrowserRouter>
      </ToastProvider>
    </AuthProvider>
  );
}
