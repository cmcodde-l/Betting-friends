import { lazy, Suspense, useEffect, type ReactNode } from "react";
import { BrowserRouter, Navigate, Route, Routes, useLocation, useNavigate, useParams } from "react-router-dom";
import { AuthProvider, useAuth } from "./lib/auth";
import { pendingInvite } from "./lib/data";
import { supabase } from "./lib/supabase";
import { Loading, ToastProvider } from "./components/ui";
import Login from "./pages/Login";
import Groups from "./pages/Groups";
import GroupLayout from "./pages/GroupLayout";
import GroupHome from "./pages/GroupHome";
import Leaderboard from "./pages/Leaderboard";
import GroupChat from "./pages/GroupChat";

const TicketPage = lazy(() => import("./pages/TicketPage"));
const Settings = lazy(() => import("./pages/Settings"));
const Pronos = lazy(() => import("./pages/Pronos"));
const ResetPassword = lazy(() => import("./pages/ResetPassword"));

function RequireAuth({ children }: { children: ReactNode }) {
  const { session, loading, recovery } = useAuth();
  const loc = useLocation();
  if (loading) return <Loading />;
  if (session && recovery) return <Navigate to="/reinitialiser" replace />;
  if (!session) return <Navigate to={`/connexion?next=${encodeURIComponent(loc.pathname)}`} replace />;
  return <>{children}</>;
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
              <Route path="/" element={<RequireAuth><Groups /></RequireAuth>} />
              <Route path="/groupes" element={<RequireAuth><Groups /></RequireAuth>} />
              <Route path="/pronos" element={<RequireAuth><Pronos /></RequireAuth>} />
              <Route path="/reglages" element={<RequireAuth><Settings /></RequireAuth>} />
              <Route path="/profil" element={<Navigate to="/reglages" replace />} />
              <Route path="/g/:gid" element={<RequireAuth><GroupLayout /></RequireAuth>}>
                <Route index element={<GroupHome />} />
                <Route path="classement" element={<Leaderboard />} />
                <Route path="chat" element={<GroupChat />} />
                <Route path="t/:tid" element={<TicketPage />} />
              </Route>
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </Suspense>
        </BrowserRouter>
      </ToastProvider>
    </AuthProvider>
  );
}
