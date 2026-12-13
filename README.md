# App-pari — les paris entre potes

Web app installable (PWA) pour partager ses paris sportifs avec un groupe d'amis :
on poste son ticket (capture d'écran lue automatiquement ou saisie à la main), le groupe
réagit et chambre dans un chat par pari, les matchs sont suivis en direct avec des
notifications, et les stats désignent le meilleur parieur… et le roi du « presque ».

## Fonctionnalités

- **Groupes privés** sur invitation (lien `/rejoindre/CODE` ou code à 8 caractères).
- **Tickets** : import d'une capture (Winamax, Betclic, Unibet…) lue par Claude, ou saisie manuelle.
  Les sélections foot sont rapprochées automatiquement des matchs API-Football.
- **Chat par pari** avec les événements du match postés par un bot (coup d'envoi, buts, rouges,
  sélections validées/perdues, résultat) et des **sondages** (« cash out ou je laisse courir ? »).
- **Réactions**, « 👍 je suis / 👎 contre », et **« Je le joue aussi »** (copie du ticket avec sa propre mise).
- **Tickets collectifs** : propositions avant une heure limite, votes (ou « une chacun »),
  verrouillage automatique, ticket commun, « coupable » désigné si ça tombe à une sélection.
- **Notifications push en direct** (4 niveaux : tout / l'essentiel / résultats / aucune).
- **Stats** : classement du groupe (ROI, réussite, meilleur conseiller), badges, stats perso
  par type de pari, tranche de cote, sport et bookmaker, mur du « presque ».
- **Analyses de match** : probabilités et « cote juste », forme, absents, calendrier (rotation),
  compos officielles, confrontations, idées de paris expliquées et mot de l'analyste (Claude).
- **Mises privées par défaut** : les potes voient les cotes et le ROI, pas les montants.

## Architecture

| Partie | Techno | Où |
|---|---|---|
| Interface | React + Vite + TypeScript, PWA (service worker, push, partage Android) | `src/` |
| Base de données | Supabase Postgres + RLS + Realtime | `supabase/migrations/` |
| Fonctions serveur | Supabase Edge Functions (Deno) | `supabase/functions/` |
| Suivi en direct | `pg_cron` appelle `live-sync` chaque minute | migration `…03_cron_and_grants.sql` |

Fonctions serveur :

- `signup` — création de compte (sans e-mail de confirmation).
- `extract-ticket` — lecture d'une capture de ticket (Claude) + rapprochement des matchs.
- `fixtures` — matchs d'une journée (cache dans `public.fixtures`).
- `match-insights` — fiche de match et suggestions (cache 6 h).
- `live-sync` — verrouillage des collectifs, scores en direct, règlement des paris, chat, push.
- `notify` — notifications déclenchées par l'app (nouveau ticket, collectif, sondage, chat).
- `odds` — prochains matchs et cotes Winamax / Betclic (The Odds API, cache 3 h).
- `vapid` — clé publique des notifications push (les clés sont générées et stockées côté serveur).

## Clés à ajouter (secrets des Edge Functions)

Dans Supabase → *Edge Functions* → *Secrets* :

| Secret | À quoi ça sert | Sans la clé |
|---|---|---|
| `API_FOOTBALL_KEY` | matchs, scores en direct, absents, prédictions ([api-football.com](https://www.api-football.com)) | saisie et clôture des paris à la main |
| `ANTHROPIC_API_KEY` | lecture des captures + mot de l'analyste ([console.anthropic.com](https://console.anthropic.com)) | saisie manuelle des tickets |
| `THE_ODDS_API_KEY` | prochains matchs + cotes Winamax / Betclic dans les collectifs ([the-odds-api.com](https://the-odds-api.com)) | saisie libre des sélections |
| `ODDS_TTL_MINUTES` *(facultatif)* | fréquence de rafraîchissement des cotes (par défaut 180 min, 2 crédits par championnat) | — |
| `CLAUDE_MODEL` *(facultatif)* | modèle utilisé (par défaut `claude-haiku-5-5`) | — |

> ⚠️ L'offre gratuite d'API-Football (100 requêtes/jour) ne couvre pas la saison en cours :
> pour le direct, il faut l'offre Pro (7 500 requêtes/jour).

## Développement

```bash
npm install
npm run dev              # http://localhost:5173
npm run build            # build de production dans dist/
npm run test:functions   # tests du règlement des paris et du rapprochement des équipes
```

Déploiement des fonctions serveur avec la CLI Supabase :

```bash
supabase link --project-ref xbegpsnpmfpralvphopk
supabase functions deploy --no-verify-jwt
```

### Hébergement de l'interface

- **GitHub Pages (phase de test)** : le workflow `.github/workflows/pages.yml` publie l'app à chaque push
  sur `main`, à l'adresse `https://<compte>.github.io/<dépôt>/`. À activer une fois :
  *Settings → Pages → Source : GitHub Actions*. Gratuit si le dépôt est public (aucun secret dans le code).
- **Netlify / Vercel / Cloudflare Pages (plus tard)** : `netlify.toml` est prêt
  (build `npm run build`, dossier `dist`, redirection SPA). Hors GitHub Pages, ne pas définir `BASE_PATH`.

## Jeu responsable

Réservé aux majeurs. Jouer comporte des risques : endettement, isolement, dépendance.
Pour être aidé : 09 74 75 13 13 (Joueurs Info Service, appel non surtaxé).
