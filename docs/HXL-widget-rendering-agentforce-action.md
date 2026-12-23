# Rendu d'un widget HXL dans une conversation Agentforce

Résumé du flux qui permet à l'action `AccountSummaryAction` de rendre son résultat
sous forme de **carte HXL** (nom du compte en gras + séparateur + corps du résumé),
au lieu d'une simple narration texte.

## Illustration

![Rendu du widget HXL dans une conversation Agentforce](images/hxl-agentforce.png)

La carte HXL s'affiche dans le panneau **Architects Employee Agent** (à droite de la
page Data 360) : titre "Alexis Dupont" en gras, séparateur horizontal, puis le corps
du résumé généré par le prompt template.

## Diagramme de séquence

```mermaid
sequenceDiagram
    autonumber
    actor User as Utilisateur
    participant Agent as Employee Agent<br/>(Reasoning Engine)
    participant Action as Agent Action<br/>(AccountSummaryAction)
    participant Apex as Apex @InvocableMethod<br/>summarizeAccounts
    participant Prompt as Prompt Template<br/>Account_Record_Summary_Prompt_Templace
    participant Type as Custom Lightning Type<br/>AccountSummary
    participant Renderer as renderer.json
    participant Widget as uiWidget<br/>@widget/c/accountSummaryWidget

    User->>Agent: Demande un résumé de compte
    Agent->>Action: Invoque l'action (accountId)
    Action->>Apex: summarizeAccounts(requests)
    Apex->>Apex: SELECT Id, Name FROM Account (WITH USER_MODE)
    Apex->>Prompt: generateMessagesForPromptTemplate(accountId)
    Prompt-->>Apex: Texte du résumé (generations[0].text)
    Apex-->>Action: Response.accountSummary : AccountSummary<br/>{ accountName, summary }

    Note over Action,Type: Data Type = @apexClassType/c__AccountSummary<br/>(décrit la FORME de la donnée)

    Action->>Type: Output Rendering = Lightning Type "AccountSummary"<br/>(choisit le RENDU)
    Type->>Renderer: Résout le renderer attaché
    Renderer->>Widget: componentOverrides.$ ->@widget/c/accountSummaryWidget<br/>attrs: accountName, summary
    Widget-->>Agent: Markup UEM (tile/container, tile/text bold, tile/separator)
    Agent-->>User: Carte bordée rendue<br/>(nom en gras + résumé)
```

## Point clé (root cause)

Le rendu ne fonctionnait pas tant que le champ **Output Rendering** de l'agent action
pointait sur le **type Apex brut** `@apexClassType/c__AccountSummary`, qui **n'a aucun
renderer attaché** → le reasoning engine retombait sur la **narration texte** (markdown
`**` littéral, phrases ajoutées type « Let me know… »).

La correction : sélectionner explicitement le **Custom Lightning Type `AccountSummary`**
(le bundle `lightningTypes/AccountSummary/`) dans **Output Rendering**. Ce bundle porte
le `renderer.json` qui redirige vers le widget `@widget/c/accountSummaryWidget`.

| Champ de l'action | Valeur | Rôle |
|---|---|---|
| **Data Type** | `@apexClassType/c__AccountSummary` | Décrit la **forme** de la donnée |
| **Output Rendering** | `AccountSummary` (Lightning Type bundle) | Choisit le **rendu** (porte le renderer) |

> Mnémotechnique : **le Data Type décrit la donnée, l'Output Rendering choisit le rendu.**

## ⚠️ Point de vigilance — nouveau Agent Builder (Agent Script)

Dans les agents créés avec le **nouveau builder** (ex. `Architects_Employee_Agent_New`),
il n'y a plus deux champs distincts : l'action est déclarée dans le script de l'agent
et un seul attribut fait à la fois le typage et le choix du rendu,
`complex_data_type_name` (sous `outputs` de l'action, dans le sous-agent).

| Valeur de `complex_data_type_name` | Résultat |
|---|---|
| `@apexClassType/c__AccountSummary` | ❌ type Apex brut, **pas de renderer** → texte brut |
| `c__AccountSummary` | ✅ Custom Lightning Type → renderer → **Card HXL** |

```
outputs:
    "accountSummary": object
        is_displayable: True
        filter_from_agent: False
        complex_data_type_name: "c__AccountSummary"   # et non "@apexClassType/c__AccountSummary"
```

**Symptôme** : l'action est bien appelée (trace : `Summarize Account Record Apex Action`
puis `show tool results`) et l'Apex renvoie un `AccountSummary` correct, mais la réponse
est du texte (markdown `**` littéral, phrases ajoutées) au lieu de la Card. Les
métadonnées HXL (Lightning Types, widget, Apex) sont alors **intactes** : ne pas les
chercher.

**Pourquoi c'est un piège** : le nouveau builder reprend l'action avec le type
`@apexClassType/...` dans chaque nouvelle version, sans prévenir. Une version créée
sans cette correction (ou une régénération de l'action) fait disparaître la Card, sans
aucune modification de votre part. L'ancien agent classique (`Architects_Employee_Agent`)
et la `GenAiFunction` maître utilisent déjà `c__AccountSummary`.

**Vérification rapide** : onglet *Agent Script* de la version → sous-agent
`Salesforce_CRM_Account_Summary_HEL` → `Summarize_Account_Record_Apex_Action` →
`outputs` → `complex_data_type_name`. Hors de l'org, le même contrôle se fait sur
`genAiPlannerBundles/<agent>/localActions/*/Summarize_Account_Record_Apex_Action_*/output/schema.json`
(clé `lightning:type`, après `sf project retrieve start -m GenAiPlannerBundle:<agent>`).

Constaté le 2026-12-23 : v5 à v11 avaient le type brut ; corrigé en **v12**.
Faux pistes écartées : modèle (`GPT 5.6 Luna`), `streaming: True`, version active de
l'agent, métadonnées du widget.

## Chaîne d'artefacts

```
AccountSummary.cls (DTO @AuraEnabled: accountName, summary)
        ↓  backing type
@apexClassType/c__AccountSummary
        ↓  lightning:type
lightningTypes/AccountSummary/schema.json  +  renderer.json
        ↓  componentOverrides
@widget/c/accountSummaryWidget
        ↓  attributs mappés
uiWidgets/accountSummaryWidget (schema.json + accountSummaryWidget.json)
```

## Notes

- La décision de rendu vit **côté org** (config de l'agent action), pas dans les
  fichiers locaux du projet — c'est pourquoi republier/réactiver une version ne
  changeait rien tant que l'Output Rendering n'était pas corrigé (nouveau builder :
  `complex_data_type_name`, voir le point de vigilance ci-dessus).
- Le corps `summary` est un blob texte issu du prompt template ; le structurer
  (ex. sous-cartes Sales Orders / Invoices) nécessiterait de renvoyer des données
  structurées (liste d'objets) et d'enrichir le widget en conséquence.
- Surface de rendu : la carte HXL s'affiche dans les surfaces Agentforce. Ce chemin
  est **interne au Reasoning Engine** — il ne passe pas par MCP Apps (SEP-1865), qui
  est le standard utilisé par les agents externes (voir
  [`HXL-widget-rendering-external-agent.md`](HXL-widget-rendering-external-agent.md)).
```
