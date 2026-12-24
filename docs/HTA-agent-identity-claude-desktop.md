# Connecter Claude Desktop via le Headless Toolkit App (HTA) et Agent Identity

Ce document explique comment un **agent tiers** (ici Claude Desktop) se connecte à
Salesforce avec le **Headless Toolkit App (HTA)**, ce que nous avons mis en place dans ce
projet, et comment cela se compare à l'ancien mécanisme (External Client App créée à la
main).

Pour aller plus loin, la référence officielle Salesforce :
- Aide en ligne : [Manage Third-Party Agents with the Headless Toolkit App](https://help.salesforce.com/s/articleView?id=platform.headless_toolkit_app.htm&type=5)
- Trailhead : [Headless Toolkit App: Quick Look](https://trailhead.salesforce.com/fr/content/learn/modules/headless-toolkit-app-quick-look)

> État : deux voies de connexion sont validées sur l'org `cverhaest@datacloud.demo`, avec rendu du
> widget HXL (`AccountSummaryAction`) :
> - **fichier de config + `mcp-remote`** (client local, sans secret) : validé le 2026-12-18 ;
> - **connecteur custom claude.ai** (identité « provider's server », avec secret) : validé le 2026-12-24,
>   voir [Connecteur custom claude.ai](#voie-b-connecteur-custom-claudeai).
>
> Les éléments non vérifiés sont listés en [fin de document](#ce-qui-na-pas-été-vérifié).

## Vocabulaire

| Terme | Signification |
|---|---|
| **HTA** — Headless Toolkit App | Application Salesforce (App Launcher) pour enregistrer, borner et observer les agents tiers. |
| **Agent Identity** | Menu *Secure → Agent Identity* du HTA : donne à chaque agent tiers sa propre identité Salesforce. |
| **Agent Access / Scope** | Ce que l'agent peut atteindre : un *scope* limite l'agent **dans les droits de l'utilisateur** qui l'autorise. |
| **Agent Tracing (bêta)** | Suivi de l'activité de l'agent (appels d'outils), stocké dans Data 360. D'après la documentation Salesforce ; **ce que cela apporte de plus que les traces standard n'a pas encore été testé** (voir [Ce qui n'a pas été vérifié](#ce-qui-na-pas-été-vérifié)). |
| **HXL** — Headless Experience Layer | Plateforme de widgets (cartes, tableaux…) que les agents peuvent renvoyer à la place de texte. **HXL est un sous-ensemble de HTA** : la capacité de rendu est incluse avec l'enregistrement de l'agent (rien à activer côté plateforme), mais **les widgets eux-mêmes restent à construire** pour chaque cas d'usage (Lightning Types, renderer, widget `uiWidgets`, ressource `ui://` déclarée sur le serveur MCP) : voir [`HXL-widget-rendering-external-agent.md`](HXL-widget-rendering-external-agent.md). |
| **Agent confidentiel / public** | Termes OAuth 2.0 : un agent **confidentiel** tourne sur un serveur du fournisseur (ex. claude.ai) et peut garder un secret, donc reçoit un *consumer secret* ; un agent **public** tourne sur la machine de l'utilisateur (ex. Claude Code, `mcp-remote`), ne peut pas protéger un secret, donc n'en a pas et s'appuie sur PKCE. |
| **Agent tiers** | Agent construit hors Salesforce : Claude Desktop, Claude Code, ChatGPT, etc. Les agents Agentforce de premier niveau ne s'enregistrent pas dans le HTA. |

## Ce que change Agent Identity par rapport à l'ECA

Le mécanisme qui remplace l'ECA créée à la main est **Agent Identity** : l'enregistrement de l'agent
dans le menu *Secure → Agent Identity* du Headless Toolkit App (HTA). Le HTA est l'application qui
héberge cette fonction, avec Agent Access, Agent Tracing et les autres capacités.

| | External Client App (ancien mécanisme) | Enregistrement via Agent Identity (HTA) |
|---|---|---|
| Création de l'ECA | Manuelle | **Automatique** (le HTA crée et configure l'ECA) |
| Identité de l'agent | Non (requêtes indiscernables d'une intégration système) | **Oui** : Salesforce distingue l'agent d'une personne ou d'une intégration |
| Limitation d'accès | Droits de l'utilisateur, sans autre restriction | Droits de l'utilisateur **toujours appliqués**, qu'un **scope** par agent peut **restreindre** (jamais élargir). Un permission set optionnel choisit *quels utilisateurs* peuvent utiliser l'agent. |
| Traçabilité | Traces Salesforce standard seulement (voir ci-dessous), sans lien avec un agent | Mêmes traces, **rattachées à l'identité de l'agent**, + Agent Tracing (bêta, non testé ici) |
| Serveurs MCP hébergés | Ne suffit plus pour les nouveaux serveurs | **Requis** par les serveurs MCP récents |
| Autres capacités | Serveur Headless 360 MCP (bêta) | Salesforce MCP Server, Metadata Grounding, UI sémantique, HXL |
| Usage conseillé | Intégrations système, applications sur mesure | **Agents tiers** |

Calendrier indiqué par la documentation Salesforce :
- les connexions ECA existantes vers le serveur Headless 360 MCP (bêta) continuent de
  fonctionner **un an** après la sortie du HTA ; il n'est plus possible d'en créer de nouvelles
  vers les serveurs MCP Salesforce ;
- les clients dont l'abonnement est acheté ou renouvelé à partir du **8 décembre 2026**
  doivent enregistrer leurs agents personnels utilisant les API avant le **8 mars 2027** ;
- les serveurs MCP disponibles avant décembre 2026 seront retirés en **décembre 2027**.

## Comment fonctionne Agent Identity

Quand on enregistre un agent, Salesforce :
1. crée une **identité d'agent** (un utilisateur de type agent, rattaché à un utilisateur
   « Managed By » responsable) ;
2. génère l'**External Client App** correspondante et sa **consumer key** (affichée comme
   *Agent ID*) ;
3. associe optionnellement un **permission set** (qui peut utiliser l'agent) et un **scope**
   (ce que l'agent peut faire) ;
4. enregistre chaque action sous la forme « cet agent agit pour cet utilisateur ».

Résultat : l'agent agit avec **l'intersection** des droits de l'utilisateur et du scope.

![Onglet Scopes de l'agent Claude_Desktop_HTA : accès de base bloqué, trois objets en lecture](images/hta-agent-scope.png)

Exemple de scope (onglet *Scopes*, `Claude Desktop Scope`) :
- **Accès de base** : *Objects not listed are blocked* — tout objet non listé est **bloqué** en création, lecture,
  modification et suppression (316 objets ici), champs compris.
- **Exceptions** (3 objets) : `Account`, `Contact` et `Case` sont en **lecture seule** (*Read: Allowed*, création,
  modification et suppression bloquées), avec tous leurs champs.
- Salesforce rappelle que **un scope ne peut que réduire l'accès, jamais l'augmenter** : l'agent n'obtient pas
  plus que son utilisateur, même si une exception l'autorise. Certaines limites de Salesforce (création, modification,
  suppression sur certains objets et champs) l'emportent aussi sur le scope.

Ce fonctionnement « tout bloqué sauf exceptions » explique l'erreur `INVALID_TYPE` sur `Case` avant son ajout au
scope (voir [Pièges rencontrés](#pièges-rencontrés)). Il explique aussi qu'un outil qui écrit des données (CRUD,
`sobject-all`…) échouerait avec ce scope en lecture seule.

Deux dimensions à choisir à l'enregistrement :

| Choix | Options | Conséquence |
|---|---|---|
| **Où tourne l'agent ?** | *On a provider's server* (agent confidentiel, ex. claude.ai) / *On a user's local machine* (client public, ex. Claude Code) | Le premier reçoit un **consumer secret**, le second **non** (clé seule). |
| **Authentification** | *With Salesforce (OAuth)* / *With third-party identity provider (EMA, ID-JAG)* | OAuth : l'utilisateur se connecte à Salesforce au premier usage. EMA : le fournisseur d'identité (Okta…) atteste l'agent, plus de configuration hors Salesforce. |

Contraintes constatées :
- **Une seule redirect URL par identité d'agent.** Une identité enregistrée pour claude.ai
  (`https://claude.ai/api/mcp/auth_callback`) ne peut pas servir à un client local, et inversement : d'où deux identités (`Claude_Desktop_HTA` en local, `Claude_Desktop_Connector_HTA` pour le connecteur).
- Sans permission set, en OAuth, **tout utilisateur de l'org** peut autoriser l'agent.
- Sans scope, l'agent a les mêmes droits que l'utilisateur.

## Les deux voies de connexion

Deux voies permettent à Claude Desktop d'atteindre `CVERMCPServer` avec une identité d'agent HTA. Elles ont été mises
en place l'une après l'autre : la voie A d'abord (2026-12-18), faute de pouvoir créer un connecteur ; la voie B ensuite
(2026-12-24), une fois le rôle *Connector Managers* obtenu dans l'org Claude.

**Deux notions d'« org » à ne pas confondre dans ce document**
- **Org Salesforce** : l'org qui héberge `CVERMCPServer` et l'identité d'agent (ici `cverhaest@datacloud.demo`).
- **Org Claude** : l'organisation Claude Enterprise de Salesforce dans laquelle on utilise Claude (« Dev Sandbox »,
  interne, ou « Demo Org », pour les démos clients). Une org Claude n'a aucun rapport avec une sandbox Salesforce.

| | **Voie A** : client local (`mcp-remote`) | **Voie B** : connecteur custom claude.ai |
|---|---|---|
| Identité HTA (org Salesforce) | `Claude_Desktop_HTA` | `Claude_Desktop_Connector_HTA` |
| Où tourne l'agent | *On a user's local machine* | *On a provider's server* |
| Redirect URL | `http://localhost:8086/oauth/callback` | `https://claude.ai/api/mcp/auth_callback` |
| Secret | **Non** (client public, PKCE) | **Oui** (consumer secret, stocké par le fournisseur) |
| Qui mène l'OAuth et garde les jetons | `mcp-remote`, sur la machine (`~/.mcp-auth/`) | Le fournisseur (claude.ai) |
| Origine des appels vers Salesforce | La machine de l'utilisateur | Serveurs du fournisseur |
| Où se configure | Entrée dans `claude_desktop_config.json` | *Organization settings → Connectors* de l'org Claude |
| Prérequis côté Claude | Aucun | Rôle EIP *Connector Managers* de l'org Claude |
| Visibilité | Poste de l'utilisateur uniquement | Connecteur d'organisation (accès « Everyone » par défaut, à restreindre) |
| Côté utilisateur | Rien (autorisation silencieuse après la 1re) | **Connect** dans *Settings → Plugins → Connectors* |
| Statut | **Testée et validée** (2026-12-18, 2026-12-21) | **Testée et validée** (3 outils, 2026-12-24) |

Une identité n'accepte qu'une seule redirect URL : c'est pourquoi chaque voie a sa propre identité. Les deux
coexistent sans se gêner ; nommer le serveur ou le connecteur dans le prompt pour savoir lequel répond.

- [Voie A, détails](#voie-a-client-local-mcp-remote)
- [Voie B, détails](#voie-b-connecteur-custom-claudeai)

## Voie A, client local (`mcp-remote`)

La voie A est celle du fichier `claude_desktop_config.json` : Claude Desktop lance `mcp-remote` en local, qui mène
l'OAuth avec Salesforce sur la machine de l'utilisateur. Identité HTA : `Claude_Desktop_HTA` (*On a user's local
machine*, sans secret). Validée le 2026-12-18.

### Configuration réalisée

```
Claude Desktop
  └─ claude_desktop_config.json
       ├─ salesforce-hxl-cvermcp   (ancien : jeton Bearer via sf-mcp-auth.py — conservé comme repli)
       └─ salesforce-hta-cvermcp   (nouveau : identité d'agent via HTA)
            └─ npx -y mcp-remote <URL CVERMCPServer> 8086
                 --static-oauth-client-info '{"client_id":"<Agent ID>"}'
```

| Élément | Valeur |
|---|---|
| Org | `cverhaest@datacloud.demo` |
| Identité d'agent | `Claude_Desktop_HTA` (Secure → Agent Identity) |
| Où tourne l'agent | **On a user's local machine** (client public, **pas de secret**) |
| Authentification | With Salesforce (OAuth) |
| Redirect URL | `http://localhost:8086/oauth/callback` |
| Scope | `Claude Desktop Scope` — doit contenir **`Case`** (et les objets utilisés par les outils) |
| Serveur MCP | `https://api.salesforce.com/platform/mcp/v1/d/d7q00000cjailua1/custom/CVERMCPServer` |
| Client MCP | `mcp-remote` 0.18.x (jetons dans `~/.mcp-auth/mcp-remote-v1/`) |

![Page de l'Agent Identity Claude_Desktop_HTA dans le Headless Toolkit App](images/hta-agent-identity-overview.png)

Page de l'agent dans le Headless Toolkit App (*Secure → Agent Identity*) : type d'agent *User*, authentification
OAuth, accès limité par le scope `Claude Desktop Scope`, 1 utilisateur affecté, statut *Active* et redirect URL
`http://localhost:8086/oauth/callback`. L'**Agent ID** affiché (en haut et dans la section *Authentication*) est la
consumer key de l'ECA générée, utilisée comme `client_id` dans la configuration de `mcp-remote`. Les onglets
*Assigned Users* et *Scopes* permettent d'ajuster qui utilise l'agent et ce qu'il peut atteindre.

![Onglet Assigned Users de l'agent Claude_Desktop_HTA](images/hta-agent-assigned-users.png)

Onglet *Assigned Users* : la liste des personnes qui peuvent utiliser l'agent (ici un seul utilisateur, avec son
rôle et son statut). Comme le dit l'écran, *l'agent agit pour chaque utilisateur affecté et n'obtient jamais plus que
l'accès de cet utilisateur*. Cette liste est liée au permission set de l'agent (visible dans l'onglet *Overview*).

Le port **8086** évite le conflit avec `sf-mcp-auth.py` (8085). Il doit être identique dans la
redirect URL de l'identité et dans l'argument de `mcp-remote`.

#### Déroulé de la connexion (d'après le journal de Claude Desktop)

```mermaid
sequenceDiagram
    autonumber
    actor User as Utilisateur
    participant CD as Claude Desktop
    participant MR as mcp-remote<br/>(salesforce-hta-cvermcp)
    participant B as Navigateur
    participant SF as Salesforce<br/>(autorisation OAuth)
    participant MCP as CVERMCPServer<br/>(serveur MCP hébergé)

    User->>CD: Lance Claude Desktop
    CD->>MR: Démarre le serveur MCP (npx mcp-remote)
    MR->>MR: Client OAuth statique = Agent ID, callback http://127.0.0.1:8086
    MR->>SF: Découvre le serveur d'autorisation
    MR->>B: Ouvre /authorize (PKCE, scope mcp_api refresh_token offline_access)
    B->>SF: Requête /authorize
    SF->>SF: Vérifie l'identité d'agent, le permission set, le scope
    alt Aucune session Salesforce dans le navigateur
        SF-->>B: Page de connexion Salesforce
        User->>B: Saisit ses identifiants (MFA, SSO…)
        B->>SF: Authentification de l'utilisateur
    end
    alt Agent pas encore autorisé (1re connexion ou accès révoqué)
        SF-->>B: Écran « Allow Access »
        User->>B: Clique sur Allow
        B->>SF: Autorisation accordée
    end
    SF-->>B: Redirection vers http://localhost:8086/oauth/callback?code=…
    B->>MR: Code d'autorisation (serveur local de mcp-remote)
    MR->>SF: Échange du code + code_verifier contre un jeton (12 h + refresh token)
    MR->>MCP: initialize, tools/list, prompts/list, resources/list
    User->>CD: « Résumé du compte … »
    CD->>MR: tools/call
    MR->>MCP: Appel de l'outil avec le jeton de l'agent
    MCP-->>CD: Résultat + ressource ui:// (widget HXL)
```

Selon l'état, trois cas se présentent (les deux blocs `alt` du schéma sont facultatifs) :
- **Session Salesforce ouverte et agent déjà autorisé** : aucun écran, le navigateur s'ouvre et se referme.
- **Session fermée** : page de connexion Salesforce (observé le 2026-12-21 après révocation et vidage du cache).
- **Agent pas encore autorisé ou accès révoqué** : écran « Allow Access ».

Aux démarrages suivants, tant que le refresh token est valable, `mcp-remote` renouvelle le jeton **sans navigateur**
(voir [Forcer une nouvelle connexion](#forcer-une-nouvelle-connexion-test-dépannage-changement-dutilisateur)).

### Pourquoi « On a user's local machine » pour `Claude_Desktop_HTA`

L'identité `Claude_Desktop_HTA` a d'abord été enregistrée en **« On a provider's server »**, avec la redirect URL de
claude.ai (`https://claude.ai/api/mcp/auth_callback`) et un consumer secret. Elle a ensuite été **modifiée en
« On a user's local machine »**, avec la redirect URL `http://localhost:8086/oauth/callback`, pour deux raisons :

1. **Pas de bouton pour créer un connecteur à ce moment-là.** Le compte n'avait pas encore le rôle
   *Connector Managers* de l'org Claude (voir [Les orgs Claude Salesforce et les rôles à demander](#prérequis-côté-claude-les-orgs-claude-et-les-rôles-eip)) :
   aucune option « Add custom connector » dans *Settings → Plugins*, donc la configuration claude.ai était inaccessible.
2. **Une identité n'accepte qu'une seule redirect URL.** Pour passer par le fichier `claude_desktop_config.json`, c'est
   `mcp-remote` qui joue le rôle de client OAuth sur la machine : il attend le retour d'autorisation sur un port local
   (`http://localhost:8086/oauth/callback`), pas sur claude.ai.

Conséquence : l'agent devient un **client public**. Salesforce considère qu'un agent qui tourne sur la machine de
l'utilisateur ne peut pas stocker un secret en sécurité (son exemple est Claude Code). Il n'y a donc **plus de
consumer secret** ; la sécurité repose sur **PKCE**, sur la redirect URL enregistrée et sur la connexion de
l'utilisateur à Salesforce.

### Comparatif des deux entrées de Claude Desktop

Le fichier `claude_desktop_config.json` contient volontairement **les deux méthodes**, vers le même
serveur `CVERMCPServer` et avec les mêmes outils. Cela permet de montrer ce qui ne sera plus possible
à terme et ce qui est requis avec le HTA. (Le connecteur claude.ai, la
[voie B](#voie-b-connecteur-custom-claudeai), ne passe pas par ce fichier.)

| | Ancienne entrée `salesforce-hxl-cvermcp` | Nouvelle entrée `salesforce-hta-cvermcp` |
|---|---|---|
| **Principe** | External Client App créée à la main | Agent enregistré dans le HTA (ECA générée automatiquement) |
| **Qui exécute l'OAuth** | Le script `scripts/sf-mcp-auth.py` | `mcp-remote`, à chaque démarrage |
| **Ce que contient la config** | Un jeton Bearer en clair (`--header Authorization:Bearer …`) | Le client ID (Agent ID) et le port local, **aucun jeton** |
| **Obtention du jeton** | En amont, en lançant le script | À l'exécution, par un flux OAuth PKCE dans le navigateur |
| **Validité** | ~12 h, puis erreur 401 jusqu'à la relance du script et au redémarrage de Claude Desktop | Jeton d'accès ~12 h + refresh token (30 jours d'inactivité) ; renouvellement automatique par `mcp-remote`, vérifié le 2026-12-21 |
| **Identité de l'agent** | Aucune : les requêtes ressemblent à celles de l'utilisateur ou d'une intégration | `Claude_Desktop_HTA` : Salesforce sait quel agent agit pour quel utilisateur |
| **Périmètre** | Tous les droits de l'utilisateur | Droits de l'utilisateur **limités par le scope** de l'agent |
| **Traçabilité** | Traces Salesforce habituelles selon les outils appelés (sur les objets touchés, appels API, exécutions Apex…), **non rattachées à un agent** : elles ressemblent à celles de l'utilisateur | Mêmes traces, mais **attribuées à `Claude_Desktop_HTA` agissant pour l'utilisateur** ; en plus, Agent Tracing (bêta, **non testé ici**) |
| **Secret client** | Non (PKCE) | Non (client public, PKCE) |
| **Statut côté Salesforce** | Mécanisme ECA : fonctionne encore aujourd'hui sur ce serveur, mais l'ECA seule ne suffit plus pour les serveurs MCP hébergés récents | Mécanisme **requis** pour ces serveurs |

À retenir pour une démonstration :
- Le jeton de l'ancienne entrée expire : avant de la montrer, relancer `python3 scripts/sf-mcp-auth.py` puis
  redémarrer Claude Desktop. L'entrée HTA n'a pas besoin du script.
- Les deux entrées exposent les mêmes outils : nommer le serveur dans la question (par exemple
  « …using the available Salesforce tools "salesforce-hta-cvermcp" ») et vérifier le panneau *Context*
  de Claude Desktop pour voir laquelle a répondu.
- Avec le HTA, un objet absent du scope est refusé (`INVALID_TYPE`, voir [Pièges rencontrés](#pièges-rencontrés)) ;
  l'ancienne entrée n'a pas cette limite, d'où l'intérêt du scope.

#### Pourquoi « Require PKCE » ne bloque pas `mcp-remote`

L'ECA générée par le HTA exige l'extension **PKCE** pour les flux d'autorisation. `mcp-remote` la respecte :
à chaque connexion, il génère un `code_verifier` aléatoire, envoie son empreinte (`code_challenge`, S256)
dans la demande d'autorisation, puis présente le `code_verifier` lors de l'échange du code contre le jeton.
C'est aussi ce qui permet de se passer de secret pour un client public : un code intercepté sur
`localhost:8086` serait inutilisable sans le `code_verifier`, qui ne quitte jamais la machine. L'ancien
script utilisait lui aussi PKCE ; la différence tient à *qui* exécute le flux, pas au protocole.

### Procédure de mise en place

#### 1. Préparer l'org (une fois)
- Setup → **MCP Servers** : activer les serveurs voulus (`CVERMCPServer` ici).
- Affecter le permission set **Manage Headless Toolkit** aux administrateurs qui enregistrent
  les agents (droits *Access Headless Toolkit*, *Manage Agent Identity*, *View Agent Observability*).
- Data 360 doit être activé. Flex Credits et Digital Wallet : requis en production, pas en
  Developer Edition ni en sandbox.
- Optionnel : créer un **permission set** pour limiter les utilisateurs de l'agent, et un
  **scope** (peut aussi être créé pendant l'enregistrement).
- Optionnel : *Agent Observability (Beta)* pour Agent Tracing.

#### 2. Enregistrer l'agent
App Launcher → **Headless Toolkit** → *Secure → Agent Identity → Register an Agent* :
1. Nom (lettre en premier, 32 caractères maximum), *Managed By*.
2. *Where does the agent run?* → **On a user's local machine** (pour `mcp-remote`).
3. *How does this agent authenticate?* → **With Salesforce (OAuth)**, redirect URL
   `http://localhost:8086/oauth/callback`.
4. Permission set (optionnel) et **scope**.
5. Copier l'**Agent ID** (= consumer key, non secrète pour un client public).

#### 3. Déclarer le serveur dans Claude Desktop
Ajouter dans `~/Library/Application Support/Claude/claude_desktop_config.json` (après une
sauvegarde du fichier), sans toucher aux entrées existantes :

```json
"salesforce-hta-cvermcp": {
  "command": "npx",
  "args": [
    "-y", "mcp-remote",
    "https://api.salesforce.com/platform/mcp/v1/d/d7q00000cjailua1/custom/CVERMCPServer",
    "8086",
    "--static-oauth-client-info", "{\"client_id\":\"<AGENT_ID>\"}"
  ]
}
```

Quitter Claude Desktop complètement (`Cmd+Q`), le relancer, puis autoriser l'agent si le
navigateur le demande.

#### 4. Tester
Dans une nouvelle conversation, demander un résumé de compte. Le panneau *Context* doit
afficher `salesforce-hta-cvermcp`, et le widget HXL doit s'afficher.

#### Retour à l'ancien mécanisme
Supprimer l'entrée `salesforce-hta-cvermcp` (ou restaurer la sauvegarde du fichier) ;
l'entrée `salesforce-hxl-cvermcp` et `scripts/sf-mcp-auth.py` fonctionnent comme avant.

### Où trouver les traces (journaux et jetons)

**Côté Claude Desktop** : dossier `~/Library/Logs/Claude/`

| Fichier | Contenu |
|---|---|
| `mcp-server-salesforce-hta-cvermcp.log` | Tout l'historique de l'entrée HTA : démarrage de `mcp-remote`, découverte du serveur d'autorisation, URL `/authorize` (avec `code_challenge`), port de callback, renouvellement du jeton, requêtes `initialize`, `tools/list`, `tools/call` et erreurs renvoyées par le serveur |
| `mcp-server-salesforce-hxl-cvermcp.log` | Même chose pour l'ancienne entrée (jeton Bearer) |
| `mcp.log` | Journal général des serveurs MCP de Claude Desktop |

Mots-clés utiles dans le journal HTA :

| Recherche | Signification |
|---|---|
| `Please authorize this client` / `authentication-needed` | Nouvelle autorisation demandée (première connexion, jeton perdu ou refusé) |
| `Refreshed the access token before it expired` | Renouvellement silencieux par le refresh token |
| `Using static OAuth client information` | Le client ID fourni dans la config est utilisé |
| `error(code=-32602)` suivi d'un `tools/call` | Erreur renvoyée par le serveur pour un outil (le détail apparaît dans la conversation Claude) |

```bash
tail -n 50 ~/Library/Logs/Claude/mcp-server-salesforce-hta-cvermcp.log
grep -n -E "authorize this client|Refreshed the access token" ~/Library/Logs/Claude/mcp-server-salesforce-hta-cvermcp.log
```

Les horodatages `2026-…Z` sont en **UTC** (une heure de moins que l'heure de Paris en hiver). Les valeurs des jetons
n'apparaissent pas en clair dans ce que nous avons relu, mais relire un journal avant de le partager.

**Côté `mcp-remote`** : `~/.mcp-auth/mcp-remote-v1/<hash>_tokens.json` contient le jeton d'accès, le refresh
token, `expires_in` (43200 s = 12 h) et `expires_at` (date d'expiration en millisecondes). Ce fichier est sensible : ne
jamais le partager ni le commiter.

**Côté Salesforce**
- *Setup → External Client Apps → OAuth Usage* (page « OAuth Usage by User for Claude_Desktop_HTA ») : utilisateur,
  date de **première connexion**, **dernière utilisation** (mise à jour à chaque renouvellement), nombre
  d'utilisations, bouton **Revoke**.
- *Headless Toolkit App → Observe* : Agent Tracing (bêta), appels d'outils de l'agent (nécessite *Agent
  Observability* activé ; consomme du stockage Data 360 et des Flex Credits).

### Forcer une nouvelle connexion (test, dépannage, changement d'utilisateur)

Vérifié le 2026-12-21 : après une **révocation** côté Salesforce, la page de connexion ne réapparaît pas toute seule.

1. **Révoquer** l'accès (optionnel) : Setup → *External Client Apps → OAuth Usage* → ligne de l'utilisateur
   pour `Claude_Desktop_HTA` → **Revoke**. Les appels d'outils échouent alors avec
   `INVALID_JWT_FORMAT` / `INVALID_AUTH_HEADER`.
2. **Vider le cache de `mcp-remote`** : `mcp-remote` ne contrôle pas la validité du jeton, il se fie à la
   date d'expiration de son fichier ; une révocation n'est donc pas détectée avant cette date. Quitter
   Claude Desktop (`Cmd+Q`), puis déplacer le fichier de jetons de l'entrée :
   ```bash
   mv ~/.mcp-auth/mcp-remote-v1/<hash>_tokens.json ~/.mcp-auth/mcp-remote-v1/tokens.json.bak
   ```
   (ne pas supprimer tout `~/.mcp-auth` : il sert à tous les serveurs gérés par `mcp-remote`).
3. **Relancer** Claude Desktop et appeler un outil : le navigateur s'ouvre sur l'écran *Allow Access* (accès
   révoqué) ou sur la page de connexion Salesforce (si la session du navigateur est fermée).

Sans révocation ni suppression du cache, un jeton expiré (12 h) est renouvelé silencieusement par le
refresh token, sans écran.

## Voie B, connecteur custom claude.ai

Dans la voie B, c'est **Claude (côté fournisseur)** qui mène l'OAuth avec Salesforce, sans `mcp-remote` ni fichier
de config. Elle demande une identité HTA dédiée (*On a provider's server*, avec secret) et un rôle dans l'org Claude.
Validée le 2026-12-24 : les trois outils de `CVERMCPServer` fonctionnent.

### Principe et flux

1. **Org Salesforce** : enregistrer l'agent avec *On a provider's server*, authentification *With Salesforce (OAuth)*,
   redirect URL `https://claude.ai/api/mcp/auth_callback`, puis copier la **consumer key et le consumer secret**
   (*Agent Identity → agent → Consumer Key and Secret → View in Setup*, réauthentification demandée).
2. **Org Claude** (*Organization settings → Connectors → Add custom connector*, réservé au rôle *Connector Managers*) :
   nom, **URL du serveur MCP**, puis l'**OAuth Client ID** (consumer key) et l'**OAuth Client Secret**.
3. **Chaque utilisateur** : *Settings → Plugins → Connectors →* **Connect**, puis connexion à Salesforce.

```mermaid
sequenceDiagram
    autonumber
    actor User as Utilisateur
    participant Claude as Claude (claude.ai / Desktop)<br/>serveur du fournisseur
    participant SF as Salesforce<br/>(autorisation OAuth)
    participant MCP as CVERMCPServer<br/>(serveur MCP hébergé)

    User->>Claude: Clique sur Connect (« CVER MCP Server Connector »)
    Claude->>SF: /authorize (client ID = consumer key)
    SF-->>User: Page de connexion / « Allow Access »
    User->>SF: Se connecte et autorise l'agent
    SF-->>Claude: Code → https://claude.ai/api/mcp/auth_callback
    Claude->>SF: Échange du code + consumer secret
    SF-->>Claude: Jeton d'accès + refresh token
    Claude->>MCP: Appels d'outils au nom de l'utilisateur
```

Ce schéma décrit le flux attendu d'après la documentation Salesforce ; seuls la connexion et les appels d'outils ont
été observés (côté interface), pas les échanges OAuth eux-mêmes.

### Prérequis côté Claude : les orgs Claude et les rôles EIP

Salesforce met à disposition deux **orgs Claude** non production, séparées de « Salesforce Production Claude »
(usage quotidien). Choisir selon **qui verra le travail** :

| Org Claude | Usage | Rôle de base | Rôle gestionnaire de connecteurs |
|---|---|---|---|
| **Dev Sandbox** (non production, **interne uniquement**) | Développement et test de skills et connecteurs, test de la plateforme. **Pas pour des démos clients ni toute personne externe à Salesforce.** | `Claude_Salesforce_Developer_Users` | `Claude_Salesforce_Developer_Connector_Managers` |
| **Demo Org** (non production, **orientée clients**) | Démonstrations de Claude à des clients externes. **Données obfusquées uniquement, jamais de données de production ni de clients réels.** | `Claude_Salesforce_Demo_Users` | `Claude_Salesforce_Demo_Connector_Managers` |

- Le rôle de base suffit à la plupart des personnes : il donne les fonctions du produit (Chat, Code, Skills…)
  et l'**utilisation** de tous les connecteurs mis à disposition par l'org Claude.
- Le rôle *Connector Managers* ajoute en plus **installer et gérer** connecteurs, plugins et skills.
  À ne demander que pour configurer des connecteurs. **Règle de propriété** : ne gérer que les connecteurs
  qu'on possède ou qu'on a installés soi-même, jamais ceux d'un autre utilisateur ou d'une autre équipe.
- Sans le rôle *Connector Managers*, il n'y a **pas de bouton d'ajout** : c'est la raison pour laquelle le
  bouton « Add custom connector » n'apparaissait pas dans *Settings → Plugins* et n'existait que dans
  *Organization settings → Connectors* une fois le rôle obtenu.

**Procédure de demande d'accès (identique pour les deux orgs Claude)**
1. Décider du rôle (de base, ou *Connector Managers* seulement pour gérer des connecteurs).
2. Ouvrir **EIP** (Enterprise IGA Platform, gestion des droits d'accès).
3. Chercher le rôle par son **nom exact** (ex. `Claude_Salesforce_Developer_Connector_Managers`) et soumettre la demande.
4. Le **manager approuve** la demande dans EIP : sans approbation, pas d'accès.
5. Après approbation et provisioning (les changements de rôle peuvent prendre **quelques heures**), se connecter
   à l'org Claude. Pour la Demo Org : se déconnecter puis se reconnecter de Claude Desktop, l'org apparaît
   alors dans le sélecteur d'espace de travail.

**État au 2026-12-24**
- Org Claude **Dev Sandbox** : rôle *Connector Managers* obtenu ; connecteur configuré et validé ci-dessous.
- Org Claude **Demo Org** : rôle `Claude_Salesforce_Demo_Connector_Managers` demandé, **accès pas encore obtenu** ;
  le connecteur n'y est pas testé. À prévoir : des données de démo obfusquées dans l'org Salesforce source.

### Configuration réalisée

Le connecteur a été configuré dans l'org Claude **Dev Sandbox**, vers l'org Salesforce `cverhaest@datacloud.demo`.

#### 1. Dans l'org Salesforce : l'identité d'agent

Identité HTA `Claude_Desktop_Connector_HTA` : type **« On a provider's server »**, OAuth, redirect
`https://claude.ai/api/mcp/auth_callback`, scope « Claude Desktop Scope ». Distincte de `Claude_Desktop_HTA`
(localhost), car une identité n'accepte qu'une seule redirect URL. L'Agent ID est le Client ID ; le secret
s'obtient via *View in Setup* (réauthentification), à ne jamais coller en conversation.

![Page de l'Agent Identity Claude_Desktop_Connector_HTA dans le Headless Toolkit App](images/hta-connector-identity-overview.png)

L'identité enregistrée : type *User*, authentification OAuth, accès limité par `Claude Desktop Scope`, 1 utilisateur
affecté, statut *Active*. L'**Agent ID** affiché en haut est la consumer key à saisir comme *Client ID* dans le
connecteur.

#### 2. Dans l'org Claude : le connecteur

Dans *Organization settings → Connectors → Add connector → Add custom connector* :
- Server URL : `https://api.salesforce.com/platform/mcp/v1/d/d7q00000cjailua1/custom/CVERMCPServer`
- Name : « CVER MCP Server Connector »
- Sign-in method : OAuth (détecté) ; OAuth client : **Your own OAuth client** ; Client ID = Agent ID ;
  Client secret = secret de l'identité.

![Boîte « Add custom connector » dans Organization settings, avec le Client ID et le secret masqué](images/hta-connector-add-custom-connector.png)

Boîte de dialogue d'ajout. Claude détecte OAuth à partir de l'URL du serveur ; l'option *Your own OAuth client*
permet de saisir l'Agent ID et le secret de l'identité HTA (le secret est masqué).

#### 3. Accès et autorisation par utilisateur

Par défaut « Everyone » (Owner, Admin et User de l'org Claude peuvent le trouver et s'y connecter). Chaque membre
s'authentifie avec **son propre compte Salesforce** (Browser sign-in) ; le scope borne l'agent. Restreindre la ligne
*Access* si le connecteur doit rester personnel.

![Page du connecteur CVER MCP Server Connector dans Organization settings : accès, autorisation, plugins](images/hta-connector-org-settings.png)

Page du connecteur après création : *Access* « Everyone » (rôles Owner, Admin et User), *Browser sign-in* activé
(chaque membre se connecte avec son navigateur), *Auto-connect* non configuré. La rubrique *Plugins that need it*
liste des plugins qui utilisent le même hôte `api.salesforce.com` ; la note en bas précise que certains peuvent
avoir besoin d'un autre connecteur.

#### 4. Connexion

Chaque utilisateur clique sur **Connect** dans *Settings → Plugins → Connectors* (rubrique *Not active*), puis
« Allow Access » côté Salesforce.

#### 5. Test

Nommer le connecteur dans le prompt (sinon `salesforce-hta-cvermcp`, de la voie A, peut répondre).

### Résultats des tests (2026-12-24)

- `AccountSummaryAction` (Alexis Dupont) : OK, widget affiché. Le contenu s'affiche en texte brut
  (`**…**` non interprété) : même symptôme que le sujet du card HXL `c__AccountSummary`, sans lien avec le
  connecteur.

  ![Résumé du compte Alexis Dupont dans Claude Desktop via le CVER MCP Server Connector](images/hta-connector-test-account-summary.png)

  Le prompt nomme le connecteur (« using the "CVER MCP Server Connector" connector ») ; l'appel d'outil affiché est
  `CVER MCP Server Connector · AccountSummaryActionapex_AccountSummaryAction`, ce qui confirme que la réponse vient
  du connecteur et non de `salesforce-hta-cvermcp`.
- Cases liés : OK (`Case` au scope, 1 case « Bill issue »).
- Prompt Template Sharepoint : OK (recherche « history of the Bowler hat »).

  ![Cases liés et recherche Sharepoint dans Claude Desktop via le connecteur](images/hta-connector-test-cases-sharepoint.png)

  Les deux autres outils dans la même conversation : liste des cases du compte (`Used CVER MCP Server Connector
  integration`) et recherche documentaire (`Retrieve Sharepoint Documentation Multilingual Prompt Template Flow`).
- Les trois outils de `CVERMCPServer` sont donc validés avec le connecteur claude.ai.

## Pièges rencontrés

| Symptôme | Cause | Correction |
|---|---|---|
| `sObject type 'Case' is not supported` (`INVALID_TYPE`) alors que `Case` existe et est interrogeable dans l'org | L'objet n'est pas dans le **scope** de l'agent | Ajouter l'objet au scope (confirmé : l'erreur disparaît). |
| Aucun bouton « Add custom connector » dans Claude Desktop (section *Plugins*) | Rôle *Connector Managers* absent de l'org Claude : le bouton n'existe que dans *Organization settings → Connectors* | Demander le rôle via EIP (voir [rôles à demander](#prérequis-côté-claude-les-orgs-claude-et-les-rôles-eip)), ou passer par `claude_desktop_config.json` avec `mcp-remote`. |
| Erreur de redirect | Une identité n'accepte qu'une redirect URL ; port différent de celui de `mcp-remote` | Aligner le port et le chemin `/oauth/callback`. |
| Secret demandé | Identité enregistrée « On a provider's server » | Normal pour un connecteur claude.ai (copier le secret via *View in Setup*). Pour un client local, utiliser « On a user's local machine » (pas de secret). |
| 401 sur un serveur MCP | Jeton Bearer expiré (~12 h) pour les entrées en `--header` | Relancer `scripts/sf-mcp-auth.py` ; l'entrée HTA utilise un refresh token via `mcp-remote`. |
| 403 `Agentic identity is required to connect to this server` (exemple : « Salesforce MCP Server ») | Salesforce peut exiger qu'un client OAuth soit **enregistré comme agent** (HTA / Agent Identity) pour accéder à certains serveurs MCP. Un jeton d'ECA ordinaire est valide (pas de 401, PKCE réussi, scopes `mcp_api` et `refresh_token`) mais insuffisant. | Enregistrer le client dans HTA (*Secure → Agent Identity*) et utiliser cet Agent ID. Voir ci-dessous. |

### Illustration : objet absent du scope de l'agent

![Erreur INVALID_TYPE dans Claude Desktop : l'objet Case n'est pas dans le scope de l'agent](images/hta-scope-case-error.png)

Dans Claude Desktop, l'appel de l'outil via `salesforce-hta-cvermcp` (visible dans le panneau *Context*) échoue :
la requête `SELECT Status, Description, AccountId FROM Case WHERE AccountId = :accountId` renvoie
`sObject type 'Case' is not supported` (`INVALID_TYPE`). L'objet `Case` existe et l'utilisateur y a accès, mais il
n'est pas dans le **scope** de l'agent `Claude_Desktop_HTA` : l'agent ne peut pas dépasser son scope, même si
l'utilisateur en a le droit. Après l'ajout de `Case` au scope, la même question aboutit sans erreur.

### Agent Identity exigée pour certains serveurs MCP (observé le 2026-12-22)

Salesforce peut obliger à configurer une Agent Identity pour accéder à certains serveurs MCP. La vérification est faite
**serveur par serveur** : sur la même org (datacloud.demo), la même ECA est acceptée par `sobject-all`,
`data-cloud-queries`, `data360` et `metadata-experts`, mais refusée par d'autres serveurs, plus récents. Exemple
observé avec le « Salesforce MCP Server » : le jeton ECA est valide, mais le serveur répond 403 `Agentic identity is
required to connect to this server`.

Cela rejoint le calendrier Salesforce : plus de nouvelle connexion ECA vers les serveurs MCP hébergés récents. Les
serveurs qui acceptent aujourd'hui l'ECA ne le feront pas forcément dans la durée.

Non vérifié : si une identité HTA (par exemple `Claude_Desktop_HTA`) suffit pour un serveur de ce type, et si son scope
doit couvrir des objets particuliers.

## Ce qui a été vérifié

- **Le renouvellement automatique du jeton après 12 h** (vérifié le 2026-12-21). Après le
  jeton émis le 2026-12-18 à 15:22 (expiré le 2026-12-19 à 03:22), `mcp-remote` a renouvelé le jeton
  tout seul au démarrage suivant, sans nouvelle autorisation dans le navigateur (journal :
  `Refreshed the access token before it expired`, nouveau jeton valable 12 h). Le refresh token
  fonctionne donc au moins après quelques jours. Réglages de l'ECA générée par Agent Identity
  (*App Authorization*) : refresh token **expiré après 30 jours d'inactivité** (« Expire refresh token if
  not used for specific time », 30 jours), jeton d'accès Named User JWT de **12 heures**, IP Relaxation
  « Enforce IP restrictions », Single Logout et High Assurance Session désactivés. Un usage au moins tous
  les 30 jours suffit donc, a priori, à garder la connexion sans repasser par le navigateur.
- **Les autres outils du serveur** (vérifiés le 2026-12-21). `GetRelatedCasesOfAccountQueryAPI`
  (avec `Case` ajouté au scope) et le Prompt Template Sharepoint fonctionnent via l'entrée HTA.
- **Le connecteur custom claude.ai** (vérifié le 2026-12-24) : les trois outils de `CVERMCPServer` fonctionnent
  via `Claude_Desktop_Connector_HTA` (voir [Connecteur custom claude.ai](#voie-b-connecteur-custom-claudeai)).

## Attribution des écritures (test du 2026-12-23, org datacloud, identité Claude Code)

Test : création d'un Account via `salesforce-datacloud-sobject-all-hta` (identité `Claude_Code_HTA`,
utilisateur technique `005J6000002wr6n`, type `AiAgentUser`).

- `CreatedBy`, `LastModifiedBy` et `Owner` = **l'utilisateur final** (`cverhaest@datacloud.demo`).
  L'utilisateur technique de l'agent n'apparaît dans aucun champ d'audit : l'agent agit en délégation
  avec les droits de l'utilisateur.
- *Setup → External Client Apps → OAuth Usage* de l'ECA `Claude_Code_HTA` (créée automatiquement avec
  l'identité d'agent) montre l'**utilisateur final** qui a utilisé cette ECA. C'est la trace de son
  autorisation, pas celle de l'utilisateur technique de l'agent.
- Le **scope borne l'agent en plus des droits de l'utilisateur** : la création d'Account a réussi, mais
  `deleteSobjectRecord` a renvoyé `INSUFFICIENT_ACCESS_OR_READONLY` (suppression absente du scope).
- Non vérifié : si Agent Tracing (bêta) enregistre l'action sous l'utilisateur technique.

## Ce qui n'a pas été vérifié

- Agent Tracing (bêta) et les autres orgs Salesforce (`cverhaestDemo`, `cverhaestIdentity`).
- Le connecteur dans la **Demo Org** Claude : rôle `Claude_Salesforce_Demo_Connector_Managers` pas encore obtenu.
- Le renouvellement dans la durée du jeton du connecteur claude.ai (refresh token). Le réglage *IP Relaxation =
  Enforce IP restrictions* de l'ECA générée n'a posé aucun problème, alors que les appels ne viennent plus de la
  machine de l'utilisateur.

## Sources

Documentation Salesforce Help (Headless Toolkit App) :
- *Why Register Your Third-Party Agent in the Headless Toolkit App*
- *Move Existing Agents to the Headless Toolkit App*
- *Prepare Your Org for the Headless Toolkit App*
- *Register a Third-Party Agent* / *Register an Agent with OAuth 2.0 Web Server Flow*
- Page d'entrée (*Manage Third-Party Agents with the Headless Toolkit App*) : https://help.salesforce.com/s/articleView?id=platform.headless_toolkit_app.htm&type=5
- *How Third-Party Agents Are Metered* (mesure des Agent Actions, Flex Credits) : https://help.salesforce.com/s/articleView?id=platform.headless_toolkit_app_meter_third_party_agents.htm&type=5

Ces pages se chargent en JavaScript : le contenu a été relu à partir du texte copié depuis
l'aide en ligne, pas récupéré automatiquement.
