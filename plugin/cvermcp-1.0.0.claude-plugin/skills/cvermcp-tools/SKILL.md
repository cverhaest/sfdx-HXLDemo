---
name: cvermcp-tools
description: >
  Outils CVERMCPServer Salesforce : résumé de compte avec widget (AccountSummaryAction),
  récupération des cases d'un compte (GetRelatedCasesOfAccountQueryAPI),
  et génération de documentation multilingue Sharepoint (Retrieve_Sharepoint_Documentation_Multilingual_Prompt_Template).
  Déclencheurs : « résume le compte », « account summary », « cases du compte »,
  « récupère les cases », « génère la documentation », « doc multilingue ».
---

# Outils CVERMCPServer

Trois outils exposés par le serveur Salesforce CVERMCPServer.

---

## 1. AccountSummaryActionapex_AccountSummaryAction — Résumé de compte

Génère un résumé en langage naturel d'un compte Salesforce via le Prompt Template
"Account Record Summary". Le résultat s'affiche sous forme de **widget** dans la conversation.

**Déclencheurs** : « résume le compte », « account summary », « que sait-on sur ce compte »

```
AccountSummaryActionapex_AccountSummaryAction(inputs: [...])
```

- `inputs` : array — paramètres d'entrée de l'action Apex (incluant l'accountId)

---

## 2. GetRelatedCasesOfAccountQueryAPI — Cases d'un compte

Récupère les détails des cases associés à un compte Salesforce à partir de son accountId.

**Déclencheurs** : « cases du compte », « récupère les cases », « montre les incidents »

```
GetRelatedCasesOfAccountQueryAPI(accountid: "<id_du_compte>")
```

- `accountid` : string — Account Id Input Parameter (format `001Xx000000xxxxx`)

---

## 3. Retrieve_Sharepoint_Documentation_Multilingual_Prompt_Template — Documentation multilingue

Génère de la documentation multilingue en invoquant le Prompt Template Sharepoint correspondant.

**Déclencheurs** : « génère la documentation », « doc multilingue », « documentation Sharepoint »

```
Retrieve_Sharepoint_Documentation_Multilingual_Prompt_Template(inputs: [...])
```

- `inputs` : array — paramètres d'entrée du Prompt Template

---

## Authentification

Au premier lancement, le plugin ouvre automatiquement le navigateur pour authentification
Salesforce (OAuth PKCE). Après validation, le token est sauvegardé localement
(`~/.config/cvermcp/tokens.json`) et renouvelé silencieusement — aucune action manuelle requise.

## Prérequis Salesforce

- CVERMCPServer activé dans **Setup → Hosted MCP Servers**
- External Client App avec scopes `mcp_api refresh_token` et PKCE
- Callback URL `http://localhost:8085/callback` configurée dans l'External Client App
