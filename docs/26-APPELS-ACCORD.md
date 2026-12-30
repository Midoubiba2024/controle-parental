# LOT 38 + Lot B2 — Appels : l'accord de l'enfant pour le détail de ses appels

> **Mise à jour du 29/12/2026 (Lot B2 / Lot 39).** Les sections ci-dessous décrivent la
> version initiale du LOT 38, avec seulement 4 chiffres. La règle en vigueur est désormais :
> tout **nouvel** accord sur les textes du 2026-12-29 permet de conserver le **numéro entier,
> chiffré côté serveur** dans `app.call_full_numbers`, accessible uniquement par
> `public.calls_list_with_numbers` aux adultes de la famille. Les appels antérieurs gardent leurs
> 4 derniers chiffres. Le parent peut nommer lui-même les correspondants (`call_contacts`), sans
> lecture du carnet d'adresses. À tout refus, retrait ou arrêt, les numéros complets sont effacés
> immédiatement et la liste des appels devient vide. Les autres garde-fous (urgence et aide
> invisibles, aucun contenu, aucun appel antérieur à l'accord, notification visible, choix de
> l'enfant) restent inchangés. Le Lot 39 est livré : noms, totaux, tendances et appels de nuit.
> La version initiale des textes 2026-12-26 n'est plus acceptée pour un nouvel accord : la version
> minimale est 2026-12-29 (`app.legal_calls_version` et `app.legal_full_calls_version`).

> Demandes du parent : « dans la page Appels, rajoute un bouton sur lequel, quand le parent
> appuie dessus, il envoie une demande d'acceptation à son enfant pour lui permettre de
> collecter toutes les infos possibles et légales de ses appels ; […] il peut accepter ou
> refuser » ; « que ce bouton d'acceptation soit présent aussi par défaut dans l'application
> enfant, dans l'onglet Mes réglages, et que l'enfant puisse l'activer ou le désactiver à
> volonté, même sans la demande de son parent ». Et, le 25/12/2026, un historique avec « les 4
> derniers numéros de l'appelé ou l'appelant, la date, l'heure et la durée ».

**État.** Serveur (migrations 0096 à 0098), application de l'enfant, page Appels de la console
et textes légaux. La fonction est présente dans l'application et **coupée** tant que l'enfant
n'a pas accepté lui-même.

## 1. Ce qui est partagé, ce qui ne l'est jamais

| Partagé, après l'accord de l'enfant | Jamais, même avec son accord |
|---|---|
| type d'appel : reçu, passé, manqué, refusé, bloqué | ce qui se dit pendant un appel, un enregistrement |
| date, heure et durée | le nom d'un contact, le carnet d'adresses |
| les **4 derniers chiffres** du numéro, quand le §3 le permet | le numéro entier : il n'est gardé nulle part (base, journaux, export, console) |
| | un appel d'urgence ou d'aide (§2), ni le fait qu'il y en a eu un |
| | les appels d'avant l'accord, ou passés entre un retrait et un nouvel accord |

Aucune autorisation Android nouvelle : `READ_CALL_LOG` est déjà approuvée. Elle ne suffit
pas : sans l'accord de l'enfant, le journal d'appels n'est pas lu.

## 2. Numéros d'urgence et d'aide : liste fermée

Le téléphone ne les envoie pas. S'ils arrivaient quand même, le serveur les ignore, sans
erreur et sans le dire (une réponse différente révélerait l'appel). Rien ne bloque ni ne
ralentit ces appels : l'application lit le journal du téléphone après coup, elle
n'intervient jamais dans un appel.

| Numéro | Service | Source |
|---|---|---|
| 112 | urgences, toute l'Europe | A, B |
| 15 · 17 · 18 | Samu · police, gendarmerie · pompiers | A, B |
| 114 | urgences, personnes sourdes, malentendantes, sourdaveugles ou aphasiques | A, B |
| 115 | urgence sociale | A, B |
| 119 · 116 111 | enfance en danger | A, B · B |
| 116 000 | enfants disparus | A, B |
| 116 006 | aide aux victimes | C |
| 3018 | harcèlement et cyberharcèlement | B, D |
| 3020 | harcèlement à l'école : ancien numéro, remplacé par le 3018 | D |
| 3114 | prévention du suicide | B |
| 3919 | violences faites aux femmes | B, E |
| 0 800 235 236 | Fil santé jeunes | F |
| **0 800 112 112** | les secours **rappellent** avec ce numéro depuis octobre 2024 | B, G |
| **191 · 196 · 197** | secours aéronautiques · secours en mer · alertes attentat et enlèvement | A, B |
| **116 117** | médecin de garde | A |

Les cinq numéros **en gras** ont été ajoutés à la liste demandée au départ : ils figurent
dans les listes officielles, et sans le 0 800 112 112 le rappel des secours aurait trahi un
appel d'urgence. *À confirmer par le parent.*

La page B cite aussi le 3117 (sécurité dans les transports), le 3133 (maltraitance des
personnes âgées ou handicapées), le 3040 et le 0 809 104 104 (étudiants), le 0 800 06 66 66
(canicule) et le 0 800 121 123 (spéléo secours). Ils ne sont pas dans la liste : le parent
voit un appel vers eux, sans aucun chiffre (« Numéro court ou spécial », §3).

**Cette liste compte plus depuis que 4 chiffres sont montrés.** Une ligne d'aide qui n'y est pas
et qui a un numéro ordinaire (01 à 07, ou 09) peut être reconnue à ses 4 derniers chiffres.

Sources officielles, consultées en décembre 2026 :

- A — [Arcep, liste des numéros d'urgence](https://www.arcep.fr/mes-demarches-et-services/consommateurs/fiches-pratiques/je-cherche-la-liste-des-numeros-durgence.html)
- B — [Service-Public, numéros d'urgence et d'aide](https://www.service-public.gouv.fr/particuliers/vosdroits/F33954)
- C — [Justice.fr, 116 006](https://www.justice.fr/je-suis-victime/116006)
- D — [Service-Public, harcèlement scolaire](https://www.service-public.gouv.fr/particuliers/vosdroits/F31985)
- E — [Service-Public, 3919](https://www.service-public.gouv.fr/particuliers/actualites/A16929)
- F — [Santé.fr, santé mentale des jeunes](https://www.sante.fr/sante-mentale-et-sexuelle-conduites-addictives-trouver-de-laide-quand-est-jeune)
- G — [Ministère de l'Intérieur, 0 800 112 112](https://www.interieur.gouv.fr/actualites/actualites-du-ministere/0-800-112-112-services-durgences-vous-rappellent-desormais-avec-ce-numero)

La liste est écrite deux fois, `app.call_number_protected` (0096) et `ProtectedNumbers.kt` :
l'essai `ProtectedNumbersTest` lit la table du banc SQL et vérifie que les deux répondent
pareil. **Pour ajouter un numéro** : les deux listes, cette table et le banc SQL. Le lot qui
permettra au parent de nommer un correspondant devra refuser ces numéros avec la même
fonction.

## 3. Ce que le serveur garde du numéro

Le numéro part du téléphone dans le **corps** d'une requête chiffrée (HTTPS), jamais dans
son adresse. Le serveur n'enregistre qu'un code et 4 chiffres, puis l'oublie :

1. **Une seule écriture** (`app.call_number_normalize`) : `06 39 98 00 01`, `+33 6 39 98 00 01`
   et `0033639980001` donnent le même texte ; espaces, points, préfixe `#31#` et chiffres
   composés pendant l'appel sont retirés. Règles de la France, outre-mer compris.
2. **Un code** (`app.call_counterparty_code`) : HMAC-SHA256 de la famille et du numéro, avec
   un secret tiré au hasard par la migration, propre à chaque base. Le même numéro donne
   toujours le même code dans une famille, et un autre dans une autre famille. Il sert à
   regrouper et à effacer ; la console ne l'affiche pas, sauf le petit repère ci-dessous.
3. **Les 4 derniers chiffres** (`app.call_number_last4`), dans la colonne `counterparty_last4`.
4. **Une seule porte** : la fonction `public.calls_report`. L'écriture directe dans
   `comm_events` est fermée. Le code a 64 caractères, ou n'existe pas (numéro masqué) ; la fin
   du numéro a 4 chiffres, ou n'existe pas, et jamais sans code.

Ce que montre la page Appels :

| Correspondant | À l'écran |
|---|---|
| numéro de 8 chiffres ou plus, français ou étranger | « •• •• 00 01 » |
| numéro de moins de 8 chiffres, numéro en 08, appel par Internet | « Numéro court ou spécial », sans aucun chiffre |
| numéro caché par l'appelant | « Numéro masqué » |
| urgence ou aide (§2) | rien : l'appel n'est pas enregistré |

4 chiffres d'un numéro court le donneraient presque en entier, et ceux d'un numéro en 08
trahiraient un service connu. Si deux correspondants de la liste s'affichent pareil, un petit
repère les distingue, tiré du début de leur code (« •• •• 00 01 · a91f »).

Avant ce lot, le téléphone calculait lui-même une empreinte avec un secret placé dans
l'application : toute personne ayant l'APK pouvait retrouver le numéro en essayant tous les
numéros possibles. Ce secret a disparu ; `garde-fous-apk.mjs` le vérifie à chaque exécution.

**Ce que cela garantit.** Avec l'application, la console, l'export d'un enfant ou une copie
de la table des appels, personne ne retrouve un numéro entier qu'il n'a pas déjà. Aucun compte
(parent, enfant, clé de service) ne peut lire le secret par l'API. Aucun message d'erreur ne
cite le numéro.

**Ce que cela ne garantit pas.**

- Avec les 4 derniers chiffres, un parent **reconnaît** une personne dont il a déjà le numéro.
  C'est l'effet de cette demande ; l'enfant le lit avant d'accepter.
- La personne qui **administre la base** (le compte du projet Supabase, souvent un parent)
  peut lire le secret, aussi présent dans les sauvegardes. Avec lui, elle peut essayer tous
  les numéros. Contre elle, aucun calcul fait sur le serveur ne protège.
- Le code est stable, c'est son but : dans l'export de l'enfant, où il figure, qui a lui-même
  appelé à une heure connue reconnaît son propre code, donc ses autres appels.
- Le numéro passe un instant dans la mémoire du serveur. Le corps des requêtes n'est pas
  écrit dans les journaux par défaut ; un administrateur qui activerait la journalisation
  complète des requêtes l'y verrait.
- Un numéro étranger écrit au format de son pays peut donner un autre code que le même numéro
  écrit avec son indicatif : la personne apparaît alors deux fois.
- La liste du §2 est française, le 112 excepté. À l'étranger, le téléphone écarte de lui-même
  les numéros d'urgence du pays, qu'Android connaît, mais pas les numéros d'aide : leurs 4
  derniers chiffres sont montrés s'ils ont 8 chiffres ou plus.
- Un rappel des secours en **numéro masqué** ne se distingue pas d'un autre appel masqué : il
  apparaît « Numéro masqué ».

**Si le secret fuit** (sauvegarde perdue, accès d'administration volé) : traiter cela comme
une fuite des numéros eux-mêmes. Effacer les appels et les traces d'effacement qui portent un
code, puis changer le secret (essayé sur le banc SQL) :

```sql
begin;
delete from public.comm_events where counterparty_hash is not null;
delete from app.erased_keys where relation = 'comm_events';
alter table app.call_hash_config disable trigger trg_call_hash_config_guard;
update app.call_hash_config set hmac_secret = encode(extensions.gen_random_bytes(32), 'hex');
alter table app.call_hash_config enable trigger trg_call_hash_config_guard;
commit;
```

En dehors de ce cas, le secret ne change jamais : les appels d'une même personne ne seraient
plus regroupés.

## 4. L'accord

Qui décide quoi :

| | L'enfant, sur son téléphone | Le parent, dans la console |
|---|---|---|
| Activer le partage | oui, avec ou sans demande | **jamais** : il peut seulement demander |
| Refuser une demande | oui, sans limite | — |
| Arrêter le partage | oui, sans limite et tout de suite | oui ; l'enfant peut le réactiver |
| Être informé | « Mon journal » | page Appels et journal |

- **Par téléphone appairé** (`public.call_sharing`) : un nouvel appairage commence coupé.
- **Une seule demande en attente** par enfant (`public.call_consent_requests`). Après un
  refus ou un retrait de l'enfant, une nouvelle demande n'est possible que **7 jours** plus
  tard. Trois demandes par 24 heures au plus. « Reçue » porte la date de la première lecture
  par le téléphone ; une application trop ancienne ne la lit jamais, la console le dit.
- **Chaque accord repart de zéro** : le serveur note son heure et ignore tout appel antérieur.
- **Accord tardif** : si le parent a arrêté le partage pendant que le téléphone était hors
  réseau, un accord donné avant de l'apprendre ne rouvre pas le partage (`stopped_meanwhile`).
- **Limites** : 10 accords par 24 heures. Un refus ou un retrait n'est **jamais** limité.
- **Au retrait**, plus rien n'est envoyé ; l'historique déjà partagé reste visible jusqu'à
  son effacement par le parent (docs/25) ou la fin des 90 jours. *À confirmer par le parent.*

**Âge** (*règle à faire valider par le parent*). Avant 15 ans : l'accord de l'enfant **et**
l'attestation d'un parent sur les textes qui décrivent les appels. À partir de 15 ans : le
consentement du jeune suffit, et il est nécessaire ; un accord donné avant 15 ans cesse de
valoir ce jour-là, le jeune choisit lui-même. Dans tous les cas, un refus ou un retrait
arrête tout : c'est différent de la supervision, où un refus est montré aux parents sans rien
arrêter.

**Textes.** Un accord ne vaut que pour des textes qui décrivent ce partage : la version du
2026-12-26 ou une suivante (`app.legal_calls_version()`). La migration 0098 la met en
vigueur ; un parent la lit et l'accepte dans la carte de la page Appels avant sa première
demande. Les alertes SOS par Telegram et CallMeBot gardent leur propre version : elles
continuent sans nouvelle attestation (docs/02 §2 quinquies).

**Traces.** Chaque décision ajoute une ligne au registre des accords (`consents`, finalité
`call_details`) et au journal : `calls.requested`, `calls.cancelled`, `calls.accepted`,
`calls.refused`, `calls.withdrawn`, `calls.stopped`. Les deux tables sont dans l'export de
l'enfant ; durées de conservation : docs/12.

### Ce que voit l'enfant

- **Une demande** arrive par une notification, en une minute environ ; elle attend la fin d'un
  SOS ou d'un appel. Rien ne s'ouvre par-dessus ce qu'il fait : c'est lui qui ouvre l'écran
  d'accord, depuis la notification ou par « Lire et répondre » dans « Réglages ».
- **L'écran d'accord** dit ce que les parents verront, ce qu'ils ne verront jamais, et que les
  appels aux secours et aux numéros d'aide restent invisibles. En bas, « J'accepte » et « Je
  refuse » ont la même taille. L'onglet « Accueil », où sont le SOS et le
  112, reste à un appui.
- **L'autorisation d'Android** est demandée après son accord, jamais avant. S'il la refuse,
  rien n'est partagé et l'écran le dit.
- **L'interrupteur** de « Réglages » est toujours là, avec une phrase qui dit ce que voient les
  parents. L'activer ouvre l'écran d'accord : on ne dit pas oui sans avoir lu. Le couper agit
  tout de suite, même hors réseau, et la carte se place entière à l'écran : l'enfant voit que
  c'est coupé.
- **« Mes données »** dit la même chose que la page Appels : quels renseignements, et quand aucun
  chiffre n'est montré.

L'interrupteur est accompagné d'une phrase : coupé ; accepté, en attente de réseau ; accepté
sans l'autorisation d'Android ; activé depuis telle date ; arrêté par un parent ; ancien accord
sans valeur parce que l'âge ou les explications ont changé ; un parent doit d'abord accepter les
nouveaux textes ; l'application doit d'abord se mettre à jour ; trop de changements aujourd'hui.

### Ce que voit le parent

Dans la page Appels, une carte par enfant : « Partagé », « En attente » ou « Coupé », la
phrase qui l'explique avec sa date, et un seul geste possible à la fois (demander, annuler la
demande, arrêter le partage). Elle prévient quand l'application de l'enfant est trop ancienne
pour lire une demande. Une tablette sans téléphone n'envoie pas d'appels : elle ne compte pas
comme un refus.

**La liste** : correspondant (§3), type, durée à la seconde, date et heure. **Quand elle est
vide**, la page dit pourquoi : l'enfant n'a pas encore accepté (la carte le dit, avec le bouton
pour demander) ou il partage déjà et aucun appel n'est encore arrivé.

## 5. Ce que le téléphone envoie

À chaque relevé, une ligne du journal d'appels ne part que si **tout** est vrai : la fonction
est présente, l'accord est en cours pour **cet** appairage, l'autorisation Android est
donnée, et la notification de supervision est visible. Ces conditions sont relues avant
chaque paquet de 100 lignes : un retrait arrête la suite aussitôt.

**Point de départ.** Le téléphone retient le numéro d'ordre de la dernière ligne vue, que
donne Android et qui croît toujours, et non une date : l'heure du téléphone peut être
changée. Ce point est gardé **en mémoire seulement**. Un nouvel accord, un nouvel appairage
ou un arrêt de l'application en crée un nouveau : rien d'antérieur n'est relu. Il avance
après un envoi accepté. Le numéro d'ordre ne part jamais : un trou dans la suite trahirait un
appel d'aide écarté.

**La date reste une borne en plus.** Une restauration (changement de téléphone, sauvegarde)
ajoute d'anciens appels avec des numéros d'ordre neufs : un appel daté d'avant le point de
départ, ou d'une coupure observée, ne part pas, et le serveur écarte tout appel daté d'avant
l'accord en cours, à son heure à lui.

**Une erreur sur les appels n'empêche plus** la batterie et l'état des protections de partir ;
les appels non envoyés repartent au relevé suivant.

Prix connus, tous du côté de « moins d'appels montrés » :

- les appels passés avant le premier relevé qui suit l'accord et l'autorisation ne partent pas ;
- les appels passés juste avant un arrêt ou une mise à jour de l'application, et pas encore
  envoyés, sont perdus ; de même un appel effacé du téléphone avant le relevé ;
- pendant une coupure de la supervision, rien n'est collecté (invariant b) ;
- si l'horloge du téléphone avance de plus de 10 minutes, les appels datés du futur sont
  ignorés ; si elle retarde, ce sont les premiers appels après l'accord ;
- 1000 appels au plus par téléphone et par 24 heures.

## 6. Fonctions du serveur

| Fonction | Pour | Réponse |
|---|---|---|
| `calls_consent_view(p_child_id)` | parent | âge, textes, état de chaque téléphone, dernière demande, date de la prochaine demande possible |
| `calls_consent_request(p_child_id)` | parent | le même état, ou une erreur : `supervision_ended`, `calls_terms_required`, `calls_no_phone`, `calls_already_shared`, `calls_request_pending`, `calls_request_too_soon`, `too_many_requests` |
| `calls_consent_stop(p_child_id)` | parent | le même état ; arrête le partage ou annule la demande |
| `calls_consent_sync(p_device_id, p_can_read)` | téléphone | état du partage et demande en attente ; note qu'elle est reçue |
| `calls_consent_answer(p_device_id, p_accept, p_request_id, p_stops, p_version, p_text_hash)` | téléphone | le même état et `result` : `ok`, `terms_required`, `update_required`, `stopped_meanwhile`, `rate_limited` |
| `calls_report(p_device_id, p_calls)` | téléphone | `ok`, `not_shared` ou `rate_limited`, jamais un nombre d'appels |

Un téléphone ne répond que pour lui-même ; un parent ne voit que les enfants de sa famille.

## 7. Variante sans la fonction

`-PfeatureCallLog=false` construit une application où la fonction n'existe pas. Google Play
réserve `READ_CALL_LOG` à quelques usages et exige une déclaration : une version publiée là
devrait sans doute être construite ainsi, et l'autorisation retirée aussi du manifeste, où
elle reste déclarée aujourd'hui. *À trancher plus tard avec le parent.*

## 8. Reporté au lot 39

Noms donnés par le parent à des numéros qu'il connaît, totaux et tendances.

## 9. Essais

| Où | Quoi |
|---|---|
| `supabase/tests/38_appels_accord_test.sql` | écritures d'un numéro, 4 derniers chiffres (français, étranger, court, 08, Internet, masqué) et dans une seule colonne, liste fermée, secret illisible, écriture directe refusée, demande, accord, refus, retrait, âge, textes, délais, droits entre familles, envoi, export, conservation |
| `supabase/tests/25_effacer_historique_test.sql` | l'effacement manuel, avec les appels envoyés par la nouvelle porte |
| `supabase/tests/28_telegram_test.sql` | les alertes SOS par Telegram et CallMeBot continuent avec les nouveaux textes |
| `ProtectedNumbersTest`, `CounterpartyNumberTest`, `CallLogEntryTest` | ce qui part d'une ligne du journal |
| `CallReporterTest`, `CallLogCollectorTest` | conditions, point de départ, retrait, coupures, heure changée |
| `CallConsentTest`, `CallConsentSyncTest` | réponses gardées hors réseau, demande annulée, arrêt par un parent, échange avec un serveur ancien |
| `CallConsentUiTest`, `CallConsentPageTest` | phrase de chaque état, SOS et 112 à un appui, réponses de même taille, grands textes et petits écrans |
| `AppelsDansLeReleveTest` | batterie et protections partent quelle que soit la réponse du serveur sur les appels |
| `garde-fous-apk.mjs` | aucun secret dans l'application livrée |
| `scripts/test-logic-appels-accord.mjs` | phrases et boutons de la carte du parent ; affichage d'un correspondant ; « 4 derniers chiffres » annoncés partout, des deux côtés ; chaque numéro promis dans les textes est vraiment protégé par le serveur |
| `e2e/appels-accord.mjs` (console) | la carte dans un navigateur : demande, refus, arrêt, réponses qui se croisent, changement d'enfant, petits écrans ; la liste, le petit repère et les pages vides |
| S33 (téléphone virtuel) | les vrais boutons des deux côtés, appels simulés, numéro entier cherché partout sans être trouvé, ses 4 derniers chiffres dans une seule colonne |
