# sfdx-HXLDemo — HXL Widget rendering demo

Démonstration du rendu d'un widget **HXL** (Hypertext Lightning) dans deux surfaces :

| Surface | Invocateur | Chemin de rendu |
|---|---|---|
| **Conversation Agentforce** | Employee Agent (Reasoning Engine) | Lightning Type `AccountSummary` → renderer → widget |
| **Agent externe (Claude Desktop)** | Serveur MCP `CVERMCPServer` | Lightning Type `AccountSummaryResult` → renderer → widget |

Dans les deux cas, le résultat final est une **carte bordée** affichant le nom du compte en gras et le résumé généré par IA dans le corps.

---

## Ce que fait le projet

### Fonctionnalité principale

L'action `AccountSummaryAction` génère un résumé en langage naturel d'un compte Salesforce :

1. Reçoit un `accountId` en entrée
2. Interroge le nom du compte (`SELECT Id, Name FROM Account WITH USER_MODE`)
3. Invoque le **Prompt Template** `Account_Record_Summary_Prompt_Templace` via `ConnectApi.EinsteinLLM`
4. Retourne un payload `AccountSummary { accountName, summary }`

Ce payload est rendu sous forme de carte HXL dans la conversation — et non comme narration texte — grâce aux Custom Lightning Types et au widget HXL.

---

## Architecture

### Artefacts clés

```
classes/
  AccountSummary.cls                    DTO Apex (@AuraEnabled : accountName, summary)
  AccountSummaryAction.cls              Action invocable (@InvocableMethod) + outil MCP global

lightningTypes/
  AccountSummary/                       Lightning Type pour le chemin Agentforce natif
    schema.json                           lightning:type = @apexClassType/c__AccountSummary
    renderer.json                         → @widget/c/accountSummaryWidget (attrs directs)

  AccountSummaryResult/                 Lightning Type pour le chemin agent externe (MCP)
    schema.json                           enveloppe top-level { actionName, isSuccess, outputValues }
    renderer.json                         → @widget/c/accountSummaryWidget (via outputValues.accountSummary.*)

  AccountSummaryOutputValues/           Type intermédiaire : forme du champ outputValues
    schema.json                           { accountSummary: @apexClassType/c__AccountSummary }

uiWidgets/
  accountSummaryWidget/
    accountSummaryWidget.json           Markup HXL : tile/container + tile/text (h2 bold) + tile/separator + tile/text (body)
    schema.json                         Déclaration des attributs accountName et summary

mcpServerDefinitions/
  CVERMCPServer.mcpServerDefinition-meta.xml
                                        Serveur MCP custom exposant AccountSummaryAction,
                                        un Flow de classification de sentiments,
                                        et un Prompt Template de documentation.
                                        Lie l'outil AccountSummaryAction à la ressource UI
                                        ui://widget/lightningType/c__AccountSummaryResult
```

### Les deux chemins de rendu

**Chemin Agentforce natif**
- L'action est configurée dans l'agent avec `Output Rendering = AccountSummary` (le Lightning Type bundle)
- Le renderer lit les attributs directement : `{!$attrs.accountName}`, `{!$attrs.summary}`

**Chemin agent externe (Claude Desktop / MCP)**
- L'action est exposée comme outil MCP via `CVERMCPServer`
- Le serveur MCP enveloppe la réponse Apex dans `{ actionName, isSuccess, outputValues: { accountSummary: {...} } }`
- La balise `<uiResource>accountSummary</uiResource>` dans la définition de l'outil + le bloc `<resources>` pointant vers `ui://widget/lightningType/c__AccountSummaryResult` déclenchent le rendu HXL
- Le renderer lit les attributs via le chemin d'enveloppe : `{!$attrs.outputValues.accountSummary.accountName}`

> Documentation détaillée dans [`docs/`](docs/).

---

## Org cible

Définie dans `.env` (voir `.env.example`).

| Variable | Description |
|---|---|
| `SF_ORG_ALIAS` | Username ou alias SF CLI de l'org |
| `SF_INSTANCE_URL` | URL d'instance (`https://<org>.my.salesforce.com`) |

---

## Déploiement

```bash
# Déployer tous les métadonnées sur l'org (remplacer par la valeur de SF_ORG_ALIAS dans .env)
sf project deploy start --target-org <SF_ORG_ALIAS>

# Vérifier le statut
sf project deploy report
```

Après déploiement, activer `CVERMCPServer` dans **Setup → Hosted MCP Servers** si ce n'est pas déjà fait.

---

## Claude Desktop — Configuration initiale

Copier `.env.example` en `.env` à la racine du projet et renseigner les valeurs :

```bash
cp .env.example .env
# éditer .env : SF_CLIENT_ID, SF_INSTANCE_URL
```

| Variable | Description |
|---|---|
| `SF_CLIENT_ID` | Consumer Key de l'External Client App sur l'org |
| `SF_INSTANCE_URL` | URL d'instance de l'org (`https://<org>.my.salesforce.com`) |
| `SF_MCP_SERVER_KEY` | Nom du serveur dans `claude_desktop_config.json` (défaut : `salesforce-hxl-cvermcp`) |

> Le fichier `.env` n'est pas commité (listé dans `.gitignore`).

### External Client App — prérequis OAuth

| Champ | Valeur |
|---|---|
| Callback URL | `http://localhost:8085/callback` |
| Scopes | `mcp_api refresh_token` |
| Méthode | PKCE obligatoire (`code_challenge_method=S256`) |

## Claude Desktop — Rafraîchir le token MCP

Le token Bearer expire après ~12h. Pour le renouveler sans copier-coller manuel :

```bash
python3 scripts/sf-mcp-auth.py
```

Le script :
1. Lit `SF_CLIENT_ID` et `SF_INSTANCE_URL` depuis `.env`
2. Ouvre le navigateur sur le flux OAuth PKCE
3. Attend le callback sur `localhost:8085`
4. Met à jour directement `~/Library/Application Support/Claude/claude_desktop_config.json`
5. Crée un backup `.json.bak` avant toute modification

**Après le script : relancer Claude Desktop** pour que le nouveau token soit pris en compte.

---

## Plugin Claude Desktop — Installation via upload

Le plugin `cvermcpserver-plugin` permet d'appeler CVERMCPServer directement depuis Claude Desktop, sans configuration manuelle de token. Il gère l'authentification OAuth PKCE automatiquement.

### Prérequis

- Claude Desktop installé
- External Client App configurée sur l'org Salesforce (voir section [External Client App](#claude-desktop--configuration-initiale))
- Node.js installé (`node --version` pour vérifier)

### Installation

1. **Mettre à jour le `.env` du plugin** avant de créer le zip :

   ```
   plugin/cvermcp-1.0.0.claude-plugin/.env
   ```

   | Variable | Valeur |
   |---|---|
   | `SF_CLIENT_ID` | Consumer Key de l'External Client App de votre org |
   | `SF_INSTANCE_URL` | URL d'instance de votre org (`https://<org>.my.salesforce.com`) |

2. **Recréer le zip** depuis l'intérieur du dossier plugin :

   ```bash
   cd plugin/cvermcp-1.0.0.claude-plugin
   zip -r ../cvermcp-1.0.0.claude-plugin.zip . --exclude "*.DS_Store"
   ```

3. **Uploader dans Claude Desktop** : Settings → Plugins → Upload a plugin → sélectionner `plugin/cvermcp-1.0.0.claude-plugin.zip`

### Utilisation

Au premier appel d'un outil, le navigateur s'ouvre automatiquement pour l'authentification Salesforce (OAuth PKCE). Après validation, le token est sauvegardé dans `~/.config/cvermcp/tokens.json` et renouvelé silencieusement — aucune action manuelle requise.

### Outils exposés

| Outil | Description | Paramètre |
|---|---|---|
| `AccountSummaryActionapex_AccountSummaryAction` | Résumé IA d'un compte (avec rendu widget HXL) | `inputs: [{ accountId: "..." }]` |
| `GetRelatedCasesOfAccountQueryAPI` | Cases liés à un compte | `accountid: "..."` |
| `Retrieve_Sharepoint_Documentation_Multilingual_Prompt_Template` | Documentation multilingue Sharepoint | `inputs: [{ Documentation_search_terms: "..." }]` |

### Mise à jour après ajout d'un outil sur CVERMCPServer

Si un nouvel outil est ajouté au serveur, mettre à jour `FALLBACK_TOOLS` dans `plugin/cvermcp-1.0.0.claude-plugin/mcp/server.mjs` avec le schéma exact de l'upstream (récupérable via `tools/list`), puis recréer le zip.

---

## Claude Desktop — Connexion via le Headless Toolkit App (HTA)

Alternative aux sections précédentes (External Client App créée à la main + token Bearer) : l'agent
externe est **enregistré dans le Headless Toolkit App** (*Secure → Agent Identity*). Salesforce lui
donne une identité propre, génère l'External Client App et permet de limiter son périmètre par
**scope**. HXL est un sous-ensemble de HTA. Détails et diagramme dans
[`docs/HTA-agent-identity-claude-desktop.md`](docs/HTA-agent-identity-claude-desktop.md).

> Les deux méthodes **coexistent** dans `claude_desktop_config.json` : l'entrée
> `salesforce-hxl-cvermcp` (ancienne) n'est pas modifiée, `salesforce-hta-cvermcp` (nouvelle) s'y ajoute.
>
> Une seconde voie, le **connecteur custom claude.ai** (identité « On a provider's server » avec secret, ajouté
> dans *Organization settings → Connectors*, rôle EIP *Connector Managers* requis), est validée aussi : voir la
> doc détaillée.

### Prérequis Salesforce

- Serveur MCP `CVERMCPServer` activé (Setup → MCP Servers).
- Permission set **Manage Headless Toolkit** pour l'administrateur qui enregistre l'agent.
- Un **scope** couvrant les objets utilisés par les outils (`Account`, `Case`…). Sans `Case`,
  l'outil des requêtes liées échoue avec `sObject type 'Case' is not supported`.

### Enregistrement de l'agent

Headless Toolkit → *Secure → Agent Identity → Register an Agent* :

| Champ | Valeur |
|---|---|
| Nom | `Claude_Desktop_HTA` |
| Où tourne l'agent | **On a user's local machine** (client public, pas de secret) |
| Authentification | With Salesforce (OAuth) |
| Redirect URL | `http://localhost:8086/oauth/callback` (une seule URL par identité) |
| Scope | `Claude Desktop Scope` (avec `Case`) |

Copier l'**Agent ID** (consumer key).

### Entrée Claude Desktop

À ajouter dans `~/Library/Application Support/Claude/claude_desktop_config.json` (sauvegarde préalable) :

```json
"salesforce-hta-cvermcp": {
  "command": "npx",
  "args": [
    "-y", "mcp-remote",
    "https://api.salesforce.com/platform/mcp/v1/d/<ID_ORG>/custom/CVERMCPServer",
    "8086",
    "--static-oauth-client-info", "{\"client_id\":\"<AGENT_ID>\"}"
  ]
}
```

`<ID_ORG>` = préfixe de l'instance URL (`d7q00000cjailua1` pour `cverhaest@datacloud.demo`). Le port `8086`
doit correspondre à la redirect URL. Quitter Claude Desktop (`Cmd+Q`), le relancer : l'autorisation OAuth se
fait au premier démarrage (parfois sans écran visible si la session Salesforce est ouverte). Les jetons sont
gérés par `mcp-remote` (`~/.mcp-auth/`) : `scripts/sf-mcp-auth.py` n'est pas nécessaire pour cette entrée.
Journal de l'entrée : `~/Library/Logs/Claude/mcp-server-salesforce-hta-cvermcp.log` (autorisations, renouvellements
du jeton, appels d'outils ; horodatages en UTC).

> L'URL du serveur est au format org-spécifique `.../mcp/v1/d/<ID_ORG>/custom/CVERMCPServer`
> (l'ancienne forme sans `/d/<ID_ORG>/` répond encore mais n'est plus utilisée).

### Retour à l'ancien mécanisme

Supprimer l'entrée `salesforce-hta-cvermcp` du fichier (ou restaurer la sauvegarde) : l'entrée
`salesforce-hxl-cvermcp` et le script `sf-mcp-auth.py` fonctionnent comme avant.

---

## Documentation

| Fichier | Contenu |
|---|---|
| [`docs/HXL-widget-rendering-agentforce-action.md`](docs/HXL-widget-rendering-agentforce-action.md) | Diagramme de séquence — chemin Agentforce natif |
| [`docs/HXL-widget-rendering-external-agent.md`](docs/HXL-widget-rendering-external-agent.md) | Diagramme de séquence — chemin agent externe (Claude Desktop / MCP) |
| [`docs/HTA-agent-identity-claude-desktop.md`](docs/HTA-agent-identity-claude-desktop.md) | Headless Toolkit App : Agent Identity, scope, connexion de Claude Desktop (mise en place, flux OAuth, pièges) |
