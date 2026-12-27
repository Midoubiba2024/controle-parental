# LOT 25 — Effacer tout ou partie des historiques

> Demande du parent (10/12/2026) : « Je veux qu'on puisse supprimer ce qu'on veut des
> historiques, soit la totalité, soit une partie. »

## 1. Ce que voit le parent

Sur chaque historique de la console, une même barre :

- une **case par ligne**, et « **Tout sélectionner (sur ce filtre)** » — seulement les lignes
  du filtre en cours (type d'alerte, enfant, recherche du journal…) ;
- « **Supprimer la sélection** » ;
- une période — *tout* (choix de départ), *plus ancien que 7 jours*, *plus ancien que
  30 jours* — et un bouton dont **le nom suit ce choix** : « **Tout effacer…** »,
  « Effacer les plus de 7 jours… », « Effacer les plus de 30 jours… ». Il porte sur tout
  l'historique de l'enfant choisi : si un filtre de la page cache des lignes, la
  confirmation prévient qu'elles partiront aussi ;
- une phrase qui dit **ce qui ne s'efface pas** (et ce qui part avec).

| Page | Historique | Une ligne = |
|---|---|---|
| Alertes | alertes (`parent_alerts`) | une alerte |
| Sécurité / SOS | historique SOS (`sos_events`) | un épisode, avec ses messages, photos, positions SOS, relais et alertes |
| Sécurité / SOS | alertes de batterie (`safety_alerts`) | une alerte |
| Localisation | positions (`location_fixes`) | **un jour** (toutes ses positions) ; les jours listés viennent de `location_days` (0109, 92 jours) et non plus des seules 1 000 dernières positions — sans cette fonction, la liste d'avant |
| Localisation | entrées et sorties de zones (`geofence_events`) | un passage |
| Filtrage | journal des sites (`domain_events`) | un site un jour donné |
| Demandes | demandes traitées (`requests`) | une demande |
| Messages | messagerie interne (`messages`) | un message |
| Appels | journal des appels, métadonnées (`comm_events`) | un appel |
| Bien-être | signaux (`safety_signals`) | un signal |
| Règles | historique des commandes (`commands`), partie repliée en bas de la page | une commande |

**Confirmation explicite** avant toute suppression : le serveur calcule d'abord ce qui
partirait (aperçu, rien n'est effacé) ; la confirmation donne le nombre d'éléments, dit
que c'est **définitif** (pas d'annulation après coup), liste ce qui part avec (« 6
positions du SOS, 1 photo, 4 messages de l'enfant, 2 alertes »), le nombre d'éléments
protégés conservés, et rappelle que l'enfant le verra dans « Mon journal ».
**Exporter avant d'effacer** : l'export lisible des données de l'enfant (page
Confidentialité, LOT 8b / 15) couvre tous ces historiques ; il est proposé dans la
confirmation dès qu'un enfant est désigné. Aucun nouvel export n'a été inventé.

Le bouton ne montre un nombre que quand le serveur l'a donné, jamais « 0 élément »
(LOT 33) :

| Moment | Ce que dit la confirmation | Boutons (en plus d'« Annuler ») |
|---|---|---|
| calcul en cours | « Calcul de ce qui sera effacé… » | « Effacer définitivement », désactivé |
| aperçu reçu | le nombre, ce qui part avec, ce qui est conservé | « Effacer définitivement 3 éléments » |
| rien à effacer | « Rien à effacer pour ce choix. » (et ce qui est conservé) | aucun |
| rien d'assez ancien | « Rien n'a plus de 30 jours. Pour effacer le reste, choisissez « Tout ». » | aucun |
| refus (SOS en cours…) | la raison du refus | « Effacer définitivement », désactivé |
| aperçu en échec | la raison : réseau coupé, serveur en panne, serveur pas encore à jour | « Réessayer » |
| effacement en échec | la raison, sous le même aperçu | « Effacer définitivement 3 éléments » |

- Une réponse qui arrive après « Annuler » ou « Réessayer » est ignorée.
- L'effacement porte sur l'enfant choisi au moment du calcul : changer le filtre de la
  page pendant la confirmation n'y ajoute rien.

## 2. Ce qui ne s'efface pas

| Quoi | Pourquoi |
|---|---|
| Un SOS **en cours** (actif ou « Aide en route »), ses positions et ses alertes | il faut d'abord le clôturer. Désigné dans une sélection : refus de toute l'opération ; avec « Tout effacer » : conservé et compté |
| Une demande **en attente** | elle attend la décision du parent |
| La validation d'une **nouvelle appli** encore en vigueur | le téléphone la relit dans `requests` : l'effacer rebloquerait l'appli en silence (invariant a) |
| Une commande **pas encore exécutée** | le téléphone ne l'a pas encore traitée |
| Les preuves d'accord (`consents`) | preuves légales |
| Le journal (`audit_log`, « Mon journal » de l'enfant) | transparence : on y **ajoute** une ligne à chaque effacement |

Les durées de conservation automatiques (docs/12) restent en place ; l'effacement manuel
s'y ajoute.

## 3. Côté serveur (migration 0086)

`public.history_erase(p_kind, p_child_id, p_family_id, p_ids | p_periods |
p_older_than_days | p_all, p_dry_run)` — **seule porte** d'effacement :

- `security definer`, adulte de la famille uniquement (`app.assert_adult` : jamais un
  appareil ni une session anonyme ; double authentification exigée si activée ;
  `app.is_parent_of`) ; aucune clé de service ;
- l'enfant (ou la famille, pour les alertes et les demandes) d'une autre famille :
  `forbidden` ; des identifiants d'une autre famille glissés dans une sélection : ignorés ;
- cascade complète, sans ligne orpheline : un SOS emporte `sos_notes`, `sos_photos` **et
  l'image** (`app.sos_photo_blobs` — les photos sont gardées en base, pas dans Supabase
  Storage), `app.sos_relay_outbox`, ses positions SOS et ses alertes ; toute ligne
  effacée emporte les alertes qui la désignent (avec leurs marques de lecture et leur file
  d'envoi) ; une commande emporte son accusé ;
- une ligne `history.erased` au journal, **par enfant concerné**, sans contenu :
  `{ kind, count, scope, days?, linked? }` ;
- les suppressions directes (silencieuses) qui restaient possibles — commandes, journal
  des sites, signaux de bien-être — sont retirées ; plus aucun `DELETE` direct sur les
  historiques.

## 4. Rien ne revient par le téléphone

Relevé des envois du téléphone (LOT 25) : deux chemins peuvent renvoyer une ligne déjà
reçue — la position de **repli** répétée pendant un SOS (même instant, toutes les 12 s) et
le **journal d'appels** quand la réponse d'un envoi réussi est perdue (le filigrane
n'avance pas, la fenêtre est renvoyée). D'autres renvois sont possibles sur réponse perdue
(SOS, messages et photos d'un SOS en file 24 h).

Garde-fou côté serveur, déclencheur `aa_erase_guard` (avant insertion) :

- **pierre tombale** (`app.erased_keys`) pour chaque ligne effacée dont la clé est choisie
  par le téléphone — positions (appareil + instant), appels (clé naturelle), SOS et
  demandes (identifiant) : un renvoi identique est ignoré sans erreur ;
- **plancher** (`app.erase_floors`) posé par « Tout » ou « plus ancien que N jours » : une
  ligne datée d'avant, arrivée après coup (file hors ligne), est ignorée ;
- jamais pour un SOS que l'enfant déclenche (seul un identifiant effacé est ignoré) ni
  pour une position SOS (pas de plancher) : **le SOS passe toujours** ;
- un message ou une photo en file pour un SOS effacé est refusé (`not_allowed`) : le
  SOS n'existe plus.

Une position prise juste AVANT l'effacement et encore en route (téléphone hors ligne, suivi
d'un SOS qui vient d'être clos) peut arriver juste après : c'est une donnée nouvelle, pas une
donnée effacée qui revient. Avec « Tout » ou « plus ancien que », le plancher l'écarte, sauf
une position SOS, qui n'est jamais écartée.

Pierres tombales gardées 400 jours (registre de conservation, `erased_keys`).

Ce qui reste sur le téléphone : une notification de message déjà affichée reste dans le
volet jusqu'à ce que l'enfant la ferme ; les messages et photos d'un SOS restent dans la
carte du SOS en cours (24 h au plus) — or un SOS en cours ne s'efface pas.

## 5. Tests

- Banc SQL `supabase/tests/25_effacer_historique_test.sql` : droits (adulte oui ; autre
  famille, enfant, anonyme non), aperçu, SOS actif refusé, cascade et image de la photo,
  aucune ligne orpheline, consents et journal intacts avec la ligne ajoutée et lue par
  l'enfant (pas par son frère), renvois de l'appareil ignorés, nouveau SOS toujours reçu,
  « plus ancien que », périodes, demandes et commandes protégées, plus de `DELETE` direct.
- Console : `npm run e2e:effacer` (Playwright, famille DURAND, Léa) — sélection partielle,
  tout effacer, refus pour un SOS en cours, filtre des alertes.
- Téléphone virtuel : S29 (A14 et A15).
- Appli enfant : `JournalLabelsTest.effacementDHistoriqueVisibleParLEnfant`.
