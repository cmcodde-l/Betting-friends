# Coteo — les tickets de foot entre potes

Web app installable (PWA) pour construire des tickets de foot **à plusieurs** dans un groupe d'amis :
chacun ajoute des matchs (victoire, nul ou défaite), les modifie, les remplace, choisit sa propre
mise et voit son gain avec les cotes de **son** bookmaker (Winamax, Betclic ou Unibet). Un chat et
des réactions par ticket.

## Fonctionnalités

- **Groupes privés** sur invitation (lien `/rejoindre/CODE` ou code à 8 caractères).
- **Tickets collectifs** : tous les membres du groupe ajoutent, changent (touche 1, N ou 2) ou
  retirent des matchs ; on glisse un match vers la gauche pour le **remplacer** ou le **retirer**.
- **Tous les matchs de foot** proposés par Winamax, Betclic et Unibet, avec la cote 1N2
  (recherche par équipe, championnat ou pays, et filtre par jour).
- **Mon bookmaker** (réglages) : chacun voit les cotes et le gain de son bookmaker.
- **Ma mise** par ticket (mise par défaut dans les réglages) et **gain potentiel** calculé ;
  les mises des potes sont visibles sur le ticket.
- **Chat** et **notifications push** (nouveau ticket, messages).
- **Installable** sur iPhone et Android (bouton « Installer » dans l'app et dans les réglages).
- **👍 / 👎 sur chaque match**, auteur et dernière modification affichés, **journal d'activité**
  (« Paul a ajouté… », « Thom a changé… », « Thom a retiré… »).
- **Verrouillage** automatique 5 min avant le premier coup d'envoi (vérifié aussi côté serveur).
- **Qui a joué** : chacun indique s'il a joué le ticket ; gain de chacun avec la cote de son bookmaker.
- **Fiche match** (touche un match) : l'avis de Claude, sans les cotes (les deux équipes, le match,
  une recommandation 1/N/2 avec son niveau de confiance et le point de vigilance), puis la forme
  (5 derniers matchs), le classement, les derniers résultats et les prochains matchs des deux équipes.
- **Direct et résultats automatiques** : score en direct et règlement à 90 minutes à partir de la page
  foot de Winamax (relue toutes les 5 min) ; règlement manuel possible (glisser vers la gauche) pour
  un match absent chez Winamax.
- **Filtres** des tickets du groupe : ouverts, en cours, gagnés, perdus.

## Architecture

| Partie | Techno | Où |
|---|---|---|
| Interface | React + Vite + TypeScript, PWA (service worker, push) | `src/` |
| Base de données | Supabase Postgres + RLS + Realtime | `supabase/migrations/` |
| Fonctions serveur | Supabase Edge Functions (Deno) | `supabase/functions/` |
| Lecture des cotes | `pg_cron` appelle `odds-sync` chaque minute | migration `…07_simple_collective.sql` |

Tables principales : `shared_tickets`, `shared_picks` (match + choix + cotes des 3 bookmakers),
`shared_stakes` (mise de chacun et « joué »), `shared_pick_votes`, `shared_activity` (journal, écrit
par un déclencheur), `shared_reactions`, `messages` (chat), `odds_events` (catalogue des matchs, forme,
classement, scores), `odds_sources` (pages à lire chez les bookmakers).

Fonctions serveur utilisées :

- `signup` — création de compte (sans e-mail de confirmation).
- `odds-sync` — lit les cotes 1N2 de tous les matchs de foot, sur les pages publiques des sites
  (aucun service payant) : Winamax en une page (toutes les 10 min), Betclic et Unibet compétition
  par compétition (toutes les 30 min, 5 pages par minute). Les matchs des trois sites sont fusionnés
  (identifiant Sportradar, sinon équipes + heure). Les cotes des tickets sont tenues à jour jusqu'au
  coup d'envoi. **Fragile** : si un site change ses pages, il faut adapter `_shared/bookies.ts`
  (tests : `npm run test:functions`, extraits réels dans `scripts/fixtures/`). La lecture
  automatique de ces sites va probablement contre leurs conditions d'utilisation.
- `notify` — notifications (nouveau ticket, message du chat).
- `match-brief` — fiche d'un match rédigée par Claude (modèle `claude-haiku-5-5` par défaut, ou
  `CLAUDE_BRIEF_MODEL`), mise en cache par match pour tout le monde. Nécessite le secret
  `ANTHROPIC_API_KEY` (clé à créer sur console.anthropic.com) ; sans clé, la fiche affiche seulement
  les données.
- `vapid` — clé publique des notifications push (les clés sont générées et stockées côté serveur).

Les autres fonctions du dossier (`extract-ticket`, `fixtures`, `match-insights`, `live-sync`)
servaient à la première version (tickets perso, direct, analyses) et ne sont plus appelées.

## Développement

```bash
npm install
npm run dev              # http://localhost:5173
npm run build            # build de production dans dist/
npm run test:functions   # tests de la lecture des cotes et de la fusion des bookmakers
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

### Mot de passe oublié

Le lien de l'e-mail passe par Supabase, qui ne redirige que vers des adresses autorisées.
Dans Supabase → *Authentication* → *URL Configuration* :

- **Site URL** : `https://cmcodde-l.github.io/Betting-friends/`
- **Redirect URLs** : `https://cmcodde-l.github.io/Betting-friends/**`

Sans ce réglage, le lien renvoie vers `http://localhost:3000` (page introuvable). L'envoi d'e-mails
par défaut de Supabase est limité (quelques e-mails par heure) ; pour un vrai usage, brancher un SMTP
(*Authentication* → *Emails* → *SMTP Settings*).

## Jeu responsable

Réservé aux majeurs. Jouer comporte des risques : endettement, isolement, dépendance.
Pour être aidé : 09 74 75 13 13 (Joueurs Info Service, appel non surtaxé).
