import { useEffect, useState } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import { lastGroup } from "../lib/data";
import { Loading } from "../components/ui";

// Réception d'une capture partagée depuis Android (« Partager » → App-pari)
export default function SharedCapture() {
  const nav = useNavigate();
  const [fail, setFail] = useState(false);
  const group = lastGroup();

  useEffect(() => {
    (async () => {
      try {
        const cache = await caches.open("partage");
        const res = await cache.match("/capture-partagee");
        if (!res || !group) return setFail(true);
        const blob = await res.blob();
        await cache.delete("/capture-partagee");
        const file = new File([blob], "ticket.jpg", { type: blob.type || "image/jpeg" });
        nav(`/g/${group}/nouveau`, { replace: true, state: { file } });
      } catch {
        setFail(true);
      }
    })();
  }, [group, nav]);

  if (fail) return <Navigate to={group ? `/g/${group}/nouveau` : "/groupes"} replace />;
  return <Loading />;
}
