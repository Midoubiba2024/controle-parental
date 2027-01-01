# Contrôle Parental — Documentation projet

Application de **contrôle parental transparent et légal** pour Android, conçue pour couvrir
deux profils : un **jeune enfant (~6 ans)** et un **adolescent (~12 ans)**, avec un niveau
d'intrusivité adaptatif selon l'âge.

> **Principe fondateur, non négociable : transparence.** L'application est visible, déclarée,
> consentie, et ne capte jamais le contenu privé des correspondances ni n'enregistre à l'insu.
> C'est ce qui sépare un contrôle parental **légal** d'un *stalkerware* (illégal et bannissable).
> Voir [`02-CONFORMITE.md`](02-CONFORMITE.md).

## Sommaire

| Doc | Contenu |
|-----|---------|
| [`00-PLAN-ACTION.md`](00-PLAN-ACTION.md) | Vision, stack technique, phases, séquencement, décisions à trancher |
| [`01-CAHIER-DES-CHARGES.md`](01-CAHIER-DES-CHARGES.md) | Spécification **détaillée fonction par fonction** (description, 6 ans / 12 ans, API Android, garde-fou légal, priorité) |
| [`02-CONFORMITE.md`](02-CONFORMITE.md) | Cadre juridique (RGPD/CNIL, COPPA), ligne rouge, garde-fous obligatoires, fonctions **exclues** |
| [`03-ARCHITECTURE.md`](03-ARCHITECTURE.md) | Composants, modèle de données, Supabase, sécurité (RLS, chiffrement) |
| [`04-LOTS.md`](04-LOTS.md) | Découpage en **lots** (work packages), dépendances, ordre d'attaque |
| [`05-VEILLE-CONCURRENTIELLE.md`](05-VEILLE-CONCURRENTIELLE.md) | **Veille** (features + design) : analyse d'écart vs 15+ concurrents (dont MMGuardian), manques légaux à récupérer par lot, zone sensible → équivalents légaux |
| [`12-RETENTION-RGPD.md`](12-RETENTION-RGPD.md) | **LOT 8b** — politique de **rétention** (purge auto pg_cron), droits RGPD (**export** & **effacement**), et **actions manuelles propriétaire** (SQL 0010, pg_cron, migrations 0021/0022/0023) |
| [`13-I18N.md`](13-I18N.md) | **LOT 9** — **internationalisation** : architecture i18n (console web + app Android), **procédure pour ajouter une langue**, règle « plus jamais de texte en dur », sens d'écriture **RTL** |
| [`17-ALERTES-PARENT.md`](17-ALERTES-PARENT.md) | **LOT 14** — **prévenir le parent** : centre d'alertes, notifications Web Push (VAPID), file d'envoi signée sans `service_role`, état vrai du SOS, **mise en service** |
| [`18-COMPTE-CONFORMITE.md`](18-COMPTE-CONFORMITE.md) | **LOT 15** — **compte parent** (double authentification exigée par le serveur, codes de secours, mot de passe oublié, suppression), **second parent** (invitation), **âge** (tranches, 18 ans), **consentements**, **journal**, contrat des RPC pour l'app enfant ; textes légaux dans [`legal/`](legal/) |
| [`23-MESSAGES-SONNERIE.md`](23-MESSAGES-SONNERIE.md) | **LOT 19** — **message des parents en grand** (niveau Important, « J'ai lu », jamais par-dessus un appel ou le composeur d'urgence) et **« Arrêter la sonnerie »** (grand bouton sans déverrouiller, touches volume, arrêt depuis la console) |
| [`14-APPAIRAGE.md`](14-APPAIRAGE.md) | **LOT 12** — **appairage** de l'appareil enfant : session anonyme Supabase + RPC `pairing_complete`, code de 10 caractères, erreurs, révocation, re-appairage (contrat de l'app Android) |
| [`15-LOT13-FIABILITE.md`](15-LOT13-FIABILITE.md) | **LOT 13d** — tenue du **service de supervision** sous Android 8 à 15 (type `specialUse`, matrice de démarrage, surveillance), **commandes** avec date limite et résultat rapporté, pause avec durée, sonnerie, administrateur de l'appareil |
| [`16-TELEPHONE-VIRTUEL.md`](16-TELEPHONE-VIRTUEL.md) | **LOT 13c** — le **« téléphone virtuel »** : essais de bout en bout sur émulateur (Supabase local + console réelle + famille fictive), lecture du rapport, et liste de contrôle de ce qui reste à vérifier sur le vrai téléphone |
| [`24-CONFORMITE-ENFANT.md`](24-CONFORMITE-ENFANT.md) | **LOT 21** — **conformité côté enfant** : écran d'accord après l'appairage (notices embarquées, file hors ligne), « Mon journal », « Mes demandes » (accès / effacement), notes sur l'âge et fin à 18 ans, demande de position notifiée, inventaire et position par défaut (invariant c) |
| [`19-INTERFACE-ENFANT.md`](19-INTERFACE-ENFANT.md) | **LOT 16** — **interface de l'app enfant** : 4 onglets (Accueil, Mes règles, Mes données, Réglages), SOS et 112 depuis chaque onglet, accueil jeune enfant, thème et logo, captures d'écran de référence |
| [`21-RELEVES.md`](21-RELEVES.md) | **LOT 17** — **relevés** : fréquence réglable par enfant (1 à 240 min), « Actualiser maintenant », envois immédiats sur événement, règles appliquées en moins de 15 s, accusé de l'appareil, registre d'export RGPD (`app.rgpd_export_parts`) |
| [`22-MISES-A-JOUR-AUTO.md`](22-MISES-A-JOUR-AUTO.md) | **LOT 18** — **mises à jour automatiques** : app enfant installée seule dès la validation (Release `app-enfant`, PackageInstaller sans appui, report pendant un SOS / appel), console qui passe seule à la nouvelle version sans perdre une saisie |
| [`28-CORAN.md`](28-CORAN.md) | **Onglet « Coran »** de l'application enfant : étapes, exactitude du texte, sources et droits |
| [`29-LOOK-AMANA.md`](29-LOOK-AMANA.md) | **Nouveau look « أمانة / Amana »** : décisions du parent, lots Za à Zd, limites |
| [`30-AJOUTS-DECIDES.md`](30-AJOUTS-DECIDES.md) | **Fiche mémoire** : tous les ajouts décidés par le parent, leur état et leur ordre |

## État du projet

- **Dépôt** : greenfield (vierge au démarrage — aucun legacy, architecture propre).
- **Cible** : Android (natif Kotlin pour l'app enfant), console parent web + app parent mobile.
- **Backend** : Supabase (Postgres + Auth + Realtime + Edge Functions + Storage).
- **Phase actuelle** : suite en service ; derniers lots (29 à 38) et leur état dans [`04-LOTS.md`](04-LOTS.md).

## Avertissement

Ce dossier décrit des exigences techniques et une analyse de conformité à titre d'ingénierie.
Il **ne constitue pas un avis juridique**. Avant mise en service, faire valider l'AIPD/DPIA et
la politique de confidentialité par un juriste / DPO (contexte CNIL pour la France).
