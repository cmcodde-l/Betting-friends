// Clé publique VAPID pour l'abonnement aux notifications push.
import { errorMessage, json, preflight } from "../_shared/http.ts";
import { vapidPublicKey } from "../_shared/push.ts";

Deno.serve(async (req) => {
  const pre = preflight(req);
  if (pre) return pre;
  try {
    return json({ publicKey: await vapidPublicKey() });
  } catch (e) {
    return json({ error: errorMessage(e) }, 500);
  }
});
