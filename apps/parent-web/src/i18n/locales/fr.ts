/* =============================================================================
   Catalogue SOURCE (français) de la console parent.

   - Toute chaîne visible de l'interface vit ici (jamais en dur dans le JSX).
   - Paramètres : `{nom}` ; pluriels : `{ one: "…", other: "…" }` + `count`.
   - Texte riche : balises simples `<b>…</b>` rendues via <Trans>.
   - Les autres langues copient CE fichier (mêmes clés) et finissent par
     `satisfies Messages` : voir docs/13-I18N.md.
   ============================================================================= */

const fr = {
  app: {
    documentTitle: "Console parent — Contrôle parental",
    loading: "Chargement…",
  },

  common: {
    none: "—",
    busy: "…",
    language: "Langue",
    unexpectedError: "Un problème inattendu a interrompu l’affichage.",
    reload: "Recharger",
    retry: "Réessayer",
    // Liste tronquée : bouton pour afficher le reste.
    showMore: { one: "Afficher l’autre élément", other: "Afficher les {count} autres" },
    showLess: "Afficher moins",
    // Préfixe d'une cellule de tableau en vue mobile (« Durée : 4 min »).
    cellLabel: "{label} :",
  },

  nav: {
    overview: "Vue d’ensemble",
    screen: "Temps d’écran",
    apps: "Applications",
    calls: "Appels",
    rules: "Règles d’accès",
    filter: "Filtrage",
    location: "Localisation",
    security: "Sécurité / SOS",
    wellbeing: "Sécurité ado",
    alerts: "Alertes",
    requests: "Demandes",
    messages: "Messages",
    family: "Famille",
    privacy: "Confidentialité",
    settings: "Réglages",
  },

  dashboard: {
    brand: "Supervision",
    brandSub: "Console parent",
    footerTagline: "Contrôle parental transparent.",
    footerPrivacy: "Jamais le contenu de ses messages, appels ou pages web — seulement ce qui est listé dans « Mes données ».",
    // Pied de barre latérale et de l'écran de connexion (phrase de transparence).
    footerNote: "Contrôle parental transparent. Jamais le contenu de ses messages, appels ou pages web — seulement ce qui est listé dans « Mes données ».",
    viewTitle: {
      overview: "Vue d’ensemble",
      screen: "Temps d’écran",
      apps: "Applications",
      calls: "Appels",
      rules: "Règles d’accès",
      filter: "Filtrage web & contenu",
      location: "Localisation",
      security: "Sécurité & SOS",
      wellbeing: "Sécurité ado — bien-être",
      alerts: "Alertes",
      requests: "Demandes",
      messages: "Messages",
      family: "Famille & appareils",
      privacy: "Confidentialité & RGPD",
      settings: "Réglages",
    },
    loadFailed: "Chargement impossible",
    retry: "Réessayer",
    loadingData: "Chargement des données…",
    familyBadgeTitle: "Famille",
    // Pastille d'état : {name} = prénom, {ago} = temps relatif (« il y a 5 min »).
    deviceFreshness: "Appareil de {name} · relevé {ago}",
    // Seule une ligne d'état RÉDUITE existe (aucun relevé complet) : jamais présentée
    // comme un relevé, jamais en vert.
    deviceSignalOnly: "Appareil de {name} · aucun relevé, dernier signal {ago}",
    // Ligne au-dessus des commandes : {date} = date du jour en toutes lettres.
    headerDate: "{date}",
    // Profil de l’enfant à la suite de la date (masqué sur petit écran ; repris, pour
    // les lecteurs d’écran, dans le nom accessible du sélecteur d’enfant).
    headerProfileInline: "\u00A0· Profil « {profile} »",
    childLabel: "Enfant",
    familyLabel: "Famille",
    navLabel: "Navigation principale",
    navSections: {
      follow: "Suivi",
      protect: "Protection",
      exchange: "Échanges",
      account: "Compte",
    },
    openMenu: "Ouvrir le menu",
    // Bouton menu (mobile) quand des demandes attendent une réponse.
    openMenuPending: {
      one: "Ouvrir le menu — {count} demande en attente",
      other: "Ouvrir le menu — {count} demandes en attente",
    },
    closeMenu: "Fermer le menu",
    loadingView: "Chargement de la vue…",
    viewError: "Cette page n’a pas pu se charger (connexion interrompue ou nouvelle version publiée).",
    // Badge discret sur l'entrée « Sécurité ado » quand l'enfant sélectionné est jeune.
    teenOnly: "Préado / ado",
    // Compteur des demandes en attente (badge de navigation, lecture d'écran).
    pendingRequests: { one: "{count} demande en attente", other: "{count} demandes en attente" },
    theme: {
      light: "Thème clair",
      dark: "Thème sombre",
      system: "Thème système",
    },
    signOut: "Déconnexion",
    noChild: "Ajoutez un enfant dans l’onglet <b>Famille</b> pour voir ses données.",
    // Cloche d'en-tête (LOT 14) : alertes non lues de la famille affichée.
    bell: {
      label: "Alertes",
      unread: { one: "Alertes : {count} non lue", other: "Alertes : {count} non lues" },
    },
    protection: {
      title: "Une protection est désactivée",
      body: "Sur l’appareil : <b>{labels}</b>. Une autorisation nécessaire a été retirée. Demandez à l’enfant de la réactiver depuis son écran « Mes données » (rien n’est caché — l’app reste visible et transparente).",
      separator: " · ",
    },
    createFamily: {
      title: "Créer une famille",
      namePlaceholder: "Nom du foyer",
      submit: "Créer la famille",
    },
  },

  login: {
    title: "Console parent",
    tagline: "Contrôle parental transparent",
    email: "E-mail",
    password: "Mot de passe",
    signIn: "Se connecter",
    signUp: "Créer un compte",
    switchToSignUp: "Créer un compte parent",
    switchToSignIn: "J’ai déjà un compte",
    accountCreated: "Compte créé. Vérifiez vos e-mails si la confirmation est requise, puis connectez-vous.",
    // Panneau de marque (écran de connexion)
    headline: "Veiller sur eux, en toute transparence.",
    lead: "Un contrôle parental visible et bienveillant : votre enfant voit à tout moment ce qui est partagé avec vous.",
    points: {
      visible: "Toujours visible sur l’appareil de l’enfant, jamais caché.",
      metadata: "Jamais le contenu de ses messages, appels ou pages web.",
      audit: "Chaque action est tracée dans un journal d’audit.",
    },
    // Variante courte des points (petits écrans, < 480 px) : une ligne chacun.
    pointsShort: {
      visible: "Toujours visible sur son appareil",
      metadata: "Jamais le contenu",
      audit: "Chaque action est tracée",
    },
    signInSubtitle: "Connectez-vous à votre espace parent.",
    signUpSubtitle: "Créez votre compte parent.",
    showPassword: "Afficher le mot de passe",
    hidePassword: "Masquer le mot de passe",
  },

  ui: {
    tile: {
      // {pct} = variation déjà formatée avec son signe (« +32 % »).
      deltaVsPrevious: "{pct} par rapport à la période précédente",
    },
  },

  units: {
    duration: {
      seconds: "{s} s",
      minutes: "{m} min",
      hours: "{h} h",
      hoursMinutes: "{h} h {mm}",
    },
    durationShort: {
      minutes: "{m} min",
      hours: "{h} h",
      hoursMinutes: "{h} h {m}",
    },
    bytes: {
      pattern: "{value}\u00A0{unit}",
      b: "o",
      kb: "Ko",
      mb: "Mo",
      gb: "Go",
      tb: "To",
    },
    justNow: "à l’instant",
    // Dates relatives : {time} = heure « 18:12 », {date} = « 2 oct. ».
    // fmt.dateTime (cellules, listes) : « 18:12 », « hier à 18:12 », « 2 oct. à 18:12 ».
    // fmt.at (dans une phrase) : « à 18:12 », « hier à 18:12 », « le 2 oct. à 18:12 ».
    when: {
      today: "à {time}",
      yesterday: "hier à {time}",
      dated: "{date} à {time}",
      datedInSentence: "le {date} à {time}",
    },
    // Initiales des jours pour les axes très étroits (< 400 px), sans ambiguïté.
    weekdayMin: { mon: "L", tue: "Ma", wed: "Me", thu: "J", fri: "V", sat: "S", sun: "D" },
  },

  errors: {
    generic: "Une erreur est survenue.",
    network: "Connexion au serveur impossible. Vérifiez votre accès à Internet.",
    unauthenticated: "Session expirée ou absente : reconnectez-vous.",
    sessionExpired: "Votre session a expiré : reconnectez-vous.",
    forbidden: "Accès refusé : autorité parentale requise sur cette famille.",
    ownerRequired: "Accès refusé : seul le propriétaire de la famille peut tout effacer.",
    invalidName: "Nom invalide.",
    missingParams: "Informations manquantes.",
    childNotInFamily: "Cet enfant n’appartient pas à cette famille.",
    childNotFound: "Enfant introuvable.",
    invalidCode: "Code d’appairage invalide.",
    codeExpired: "Code d’appairage expiré.",
    codeAlreadyUsed: "Code d’appairage déjà utilisé.",
    tooManyActiveCodes: "Trop de codes d’appairage en cours pour cette famille : utilisez-en un ou attendez son expiration (10 min).",
    invalidCredentials: "E-mail ou mot de passe incorrect.",
    emailNotConfirmed: "Adresse e-mail non confirmée : vérifiez vos e-mails.",
    userAlreadyExists: "Un compte existe déjà avec cette adresse e-mail.",
    weakPassword: "Mot de passe trop faible.",
    rateLimited: "Trop de tentatives : réessayez dans quelques minutes.",
    duplicate: "Cet élément existe déjà.",
    notFound: "Élément introuvable (il a peut-être été supprimé).",
    invalidInput: "Valeur invalide ou hors limites : vérifiez la saisie.",
    serviceUnavailable: "Service momentanément indisponible. Réessayez dans quelques instants.",
    samePassword: "Le nouveau mot de passe doit être différent de l’ancien.",
    emailInvalid: "Adresse e-mail invalide.",
    emailNotAuthorized: "L’envoi d’e-mail vers cette adresse est refusé par le service (configuration de l’envoi d’e-mails).",
    signupDisabled: "Les inscriptions sont actuellement fermées.",
    captchaFailed: "Vérification anti-robot échouée : réessayez.",
    userBanned: "Ce compte est bloqué.",
  },

  enums: {
    ageProfile: {
      young_child: "Jeune enfant",
      preteen: "Préado",
      teen: "Ado",
    },
    // Libellés des préréglages par âge (règles d'accès & filtrage).
    ageProfilePreset: {
      young_child: "Jeune enfant (~6 ans)",
      preteen: "Préado (~12\u00A0ans)",
      teen: "Ado (15\u00A0ans et\u00A0+)",
    },
    role: {
      owner: "Propriétaire",
      parent: "Parent",
      guardian: "Tuteur",
      child: "Enfant",
    },
    scheduleKind: {
      downtime: "Coucher (pause du soir)",
      allowed: "Plages autorisées",
      blocked: "Plages interdites",
      school: "Mode École",
    },
    requestKind: {
      extra_time: "Temps supplémentaire",
      unblock_app: "Débloquer une app",
      reward: "Récompense",
      browse: "Accès à un site",
    },
    geofenceType: {
      home: "Maison",
      school: "École",
      custom: "Lieu",
    },
    geofenceTransition: {
      enter: "Arrivée",
      exit: "Départ",
      dwell: "Présence",
    },
    locationMode: {
      off: "Désactivé",
      on_demand: "À la demande",
      periodic: "Périodique",
    },
    youtubeMode: {
      off: "Désactivé",
      moderate: "Modéré",
      strict: "Strict",
    },
    domainAction: {
      blocked: "Bloqué",
      allowed: "Autorisé",
      rewritten: "Réécrit (recherche sécurisée)",
    },
    // Motif d'une ligne du journal des sites (LOT 13b).
    domainReason: {
      allowed: "Autorisé",
      safeSearch: "Recherche sécurisée",
      youtubeRestricted: "YouTube restreint",
      blacklist: "Liste noire",
      notWhitelisted: "Hors liste blanche",
      parentRule: "Bloqué par vos règles",
    },
    severity: {
      low: "Faible",
      medium: "Moyenne",
      high: "Élevée",
    },
    // Catégories d'applications (temps d'écran).
    appCategory: {
      social: "Réseaux sociaux",
      game: "Jeux",
      video: "Vidéo",
      audio: "Audio / musique",
      productivity: "Productivité",
      maps: "Cartes",
      news: "Actualités",
      image: "Photo / image",
      other: "Autres",
    },
    // Catégories de filtrage web (LOT 4).
    filterCategory: {
      blacklist: "Liste noire",
      adult: { label: "Contenu adulte", hint: "Pornographie et contenu explicite." },
      violence: { label: "Violence", hint: "Sites violents ou choquants." },
      gambling: { label: "Jeux d’argent", hint: "Paris, casinos, loteries." },
      drugs: { label: "Drogues", hint: "Vente / promotion de stupéfiants." },
      weapons: { label: "Armes", hint: "Vente d’armes." },
      hate: { label: "Haine", hint: "Discours de haine, extrémisme." },
      dating: { label: "Rencontres", hint: "Sites et applications de rencontre." },
      social: { label: "Réseaux sociaux", hint: "Plateformes sociales (médiation par âge)." },
      piracy: { label: "Piratage", hint: "Téléchargement illégal, torrents." },
      malware: { label: "Sites malveillants", hint: "Hameçonnage, logiciels malveillants." },
      ads_trackers: { label: "Pubs & traceurs", hint: "Publicités et pisteurs." },
    },
    // Catégories de signaux bien-être (LOT 6).
    safetyCategory: {
      other: "Autre",
      harassment: { label: "Harcèlement", hint: "Insultes répétées, menaces, mise à l’écart." },
      grooming: { label: "Contact suspect", hint: "Motif de sollicitation par un contact inconnu (secret, rendez-vous…)." },
      sexual_content: { label: "Contenu sexuel", hint: "Sollicitation de photos / propos à caractère sexuel." },
      self_harm: { label: "Mal-être", hint: "Détresse, auto-agression, idées noires." },
      drugs: { label: "Drogues", hint: "Substances / produits illicites." },
    },
    // Types d'alerte du centre d'alertes (LOT 14).
    alertType: {
      sos: "SOS",
      sos_ended: "Fin du SOS",
      message: "Message de l’enfant",
      zone_enter: "Arrivée dans une zone",
      zone_exit: "Sortie d’une zone",
      request: "Demande de l’enfant",
      low_battery: "Batterie faible",
      protection_off: "Protection désactivée",
      wellbeing: "Bien-être",
      new_app: "Nouvelle application",
      device_silent: "Téléphone silencieux",
      device_removed: "Appareil retiré",
    },
    // Autorisations Android surveillées (bannière de protection, LOT 8b).
    protection: {
      perm_usage_access: "Accès au temps d’écran",
      perm_overlay: "Écran de pause (superposition)",
      perm_notifications: "Notifications",
      perm_location: "Localisation",
      // Signalé seulement quand l'autorisation était ACTIVE puis a été retirée.
      perm_device_admin: "Verrouillage de l’écran à distance (retiré ; Android l’exige avant une désinstallation)",
      supervision_stopped: "Supervision arrêtée : limites de temps et partage suspendus (l’enfant doit rouvrir l’application)",
    },
    // Jours de la semaine, index 0 = dimanche (aligné sur Date.getDay()).
    dowShort: {
      d0: "Dim",
      d1: "Lun",
      d2: "Mar",
      d3: "Mer",
      d4: "Jeu",
      d5: "Ven",
      d6: "Sam",
    },
    dowMask: {
      everyDay: "Tous les jours",
      weekdays: "En semaine",
      weekend: "Week-end",
      separator: ", ",
    },
  },

  views: {
    rules: {
      loading: "Chargement des règles…",

      // Actions possibles d'une règle (catégorie ou application).
      // Type d'une commande envoyée à l'appareil (liste « Dernières commandes »).
      commandType: {
        lock_now: "Verrouillage",
        pause: "Pause",
        resume: "Reprise",
        ring: "Sonnerie",
        message: "Message",
        locate: "Demande de position",
      },
      ruleAction: {
        free: "Libre",
        limit: "Limiter",
        block: "Bloquer",
        allow: "Autoriser",
        alwaysAllow: "Toujours autoriser",
      },

      timeLimits: {
        title: "Temps d’écran",
        today: "Aujourd’hui",
        // {used} = durée déjà formatée (ex. « 1 h 05 »), {limit} = minutes.
        // {used} et {limit} = durées formatées (« 2 h 05 / 2 h 30 »).
        usageOfLimit: "{used} / {limit}",
        bonusToday: "+{minutes} min de bonus aujourd’hui",
        presetsTitle: "Préréglages par âge",
        presetsHint: "Repères d’aide à la décision — ajustables ci-dessous à tout moment.",
        dailyLimitTitle: "Limite quotidienne (tous les jours)",
        dailyLimitPlaceholder: "aucune",
        minutesPerDay: "minutes / jour",
        save: "Enregistrer",
        weekdayTitle: "Par jour de la semaine (remplace la limite quotidienne)",
        // {duration} = durée formatée.
        exemptToday: "+ {duration} sur des applications toujours autorisées ou des fonctions du téléphone (appels, système) — hors limite",
        graceTitle: "Délai de grâce « encore quelques minutes »",
        graceToggle: "Autoriser une courte prolongation quand une limite de temps est atteinte",
        graceHint: "L’enfant reçoit une notification environ 5 minutes puis 1 minute avant d’atteindre une limite de temps, avec le temps qu’il lui reste vraiment, et avant un horaire, avec l’heure de début. Quand une limite est atteinte, il peut appuyer sur « Encore X minutes » pour cette application seulement (durée et nombre de fois par jour réglés ici). Jamais pour un horaire, le coucher, une pause ou une limite fixée à 0.",
        graceDuration: "Durée (min)",
        graceUsesPerDay: "Fois / jour",
      },

      instantControl: {
        title: "Pause & verrouillage",
        intro: "Action <b>visible</b> par l’enfant, réversible. L’appel d’urgence (112) n’est jamais bloqué.",
        noDeviceTitle: "Aucun appareil appairé",
        noDeviceHint: "Appairez un appareil dans l’onglet Famille.",
        pause: "Pause",
        resume: "Reprendre",
        lock: "Verrouiller",
        ring: "Faire sonner",
        messagePlaceholder: "Message à afficher",
        messageHint: "Par exemple : « À table ! » — affiché dans une notification sur le téléphone de l’enfant (pas sur l’écran de pause). Écrit avant « Pause » ou « Verrouiller », il part juste après, dans un message séparé qui a son propre compte rendu.",
        send: "Envoyer",
        pauseDuration: "Durée de la pause",
        pauseUntilResume: "Jusqu’à « Reprendre »",
        pauseMinutes: { one: "{count} minute", other: "{count} minutes" },
        pauseDurationHint: "La pause se termine toute seule à la fin de la durée, même si le téléphone n’a plus de réseau.",
        ringHint: "« Faire sonner » : le téléphone sonne jusqu’à une minute, même en silencieux ou en vibreur. Il ne sonne pas pendant un appel, quand la supervision est arrêtée, ni quand « Ne pas déranger » coupe les alarmes. L’enfant peut arrêter la sonnerie.",
        lockHint: "« Verrouiller » verrouille l’écran comme le bouton marche-arrêt : l’enfant le déverrouille comme d’habitude et aucune pause n’est posée. Pour empêcher l’usage du téléphone, choisissez « Pause ».",
        lockNeedsAdmin: "Sur ce téléphone, « Verrouiller » affichera seulement l’écran de pause : l’autorisation « Verrouillage de l’écran à distance » n’est pas activée dans l’application de l’enfant.",
        lockNothingNow: "Sur ce téléphone, « Verrouiller » ne fera rien pour l’instant : la supervision est arrêtée et l’autorisation « Verrouillage de l’écran à distance » n’est pas activée.",
        supervisionStopped: "La supervision est arrêtée sur ce téléphone, jusqu’à ce que l’enfant rouvre l’application. En attendant, les limites de temps et d’applications ne s’appliquent plus, et ni l’activité ni la position ne sont partagées. Continuent : le filtrage web et les blocages du mode Renforcé. « Verrouiller » (si le verrouillage de l’écran à distance est activé) et les messages passent encore, mais avec du retard : le téléphone ne relève alors ses commandes qu’environ toutes les 15 minutes, parfois moins souvent quand il est en veille. « Verrouiller » n’est valable que 15 minutes : il peut expirer avant d’être relevé. « Faire sonner » ne fonctionne pas, et une pause ne s’affichera qu’à la reprise.",
        deviceSilent: "Dernier signal de ce téléphone : {ago}. Depuis, plus rien. Il est peut-être éteint ou sans réseau, ou l’application a été désinstallée. Les commandes envoyées maintenant risquent d’expirer.",
        lastSignal: "Dernier signal du téléphone : {ago}.",
        recentCommands: "Dernières commandes",
        // Statut d'une commande envoyée à l'appareil.
        commandStatus: {
          pending: "Envoyée",
          delivered: "Reçue par le téléphone",
          acked: "Exécutée",
          failed: "Échec",
          expired: "Expirée",
          cancelled: "Annulée",
          // Date limite passée DEPUIS la dernière lecture : compte rendu pas encore relu.
          awaiting_report: "En attente de confirmation du téléphone",
        },
        awaitingReportHint: "La date limite est passée depuis la dernière lecture : la console relit le compte rendu du téléphone.",
        // Ce qui s'est réellement passé sur le téléphone (commands.result_code).
        result: {
          paused: "Écran de pause affiché.",
          paused_supervision_stopped: "Pause enregistrée, mais la supervision est arrêtée sur le téléphone : elle s’affichera quand l’enfant rouvrira l’application.",
          resumed: "Pause levée.",
          screen_locked: "Écran verrouillé. Aucune pause n’est posée : l’enfant peut le déverrouiller comme d’habitude.",
          paused_no_device_admin: "Écran non verrouillé : simple écran de pause. Pour un vrai verrouillage, activez « Verrouillage de l’écran à distance » dans l’application de l’enfant.",
          overlay_permission_missing: "Rien n’a été affiché : l’autorisation « Affichage de l’écran de pause » est retirée sur le téléphone.",
          ringing: "Le téléphone a sonné.",
          ring_blocked_dnd: "Le téléphone n’a pas sonné : le mode « Ne pas déranger » coupe les alarmes.",
          ring_failed: "Le téléphone n’a pas pu sonner.",
          message_shown: "Message affiché dans une notification.",
          notifications_off: "Message non affiché : les notifications sont coupées sur le téléphone. Utilisez l’onglet Messages : l’enfant y retrouve vos messages dans son écran « Mes données ».",
          position_sent: "Position envoyée.",
          location_sharing_off: "Aucune position : le partage de position est désactivé pour cet enfant (onglet Sécurité / SOS, « Partage de position »).",
          location_permission_denied: "Aucune position : l’autorisation de localisation est refusée sur le téléphone.",
          location_unavailable: "Aucune position : le téléphone n’a pas pu se localiser (localisation éteinte ou pas de signal).",
          position_upload_failed: "Position obtenue mais non envoyée (problème de réseau). Réessayez.",
          supervision_not_visible: "Aucune position : la notification de supervision est coupée sur le téléphone, rien n’est donc partagé.",
          supervision_stopped: "Aucune position : la supervision est arrêtée sur le téléphone.",
          expired_on_device: "Reçue trop tard par le téléphone : non exécutée.",
          expired_before_delivery: "Le téléphone ne l’a pas reçue à temps (éteint, sans réseau ou supervision arrêtée) : non exécutée.",
          expired_before_execution: "Aucun compte rendu du téléphone avant la date limite : exécution non confirmée.",
          unsupported_command: "Cette version de l’application de l’enfant ne connaît pas cette commande : mettez-la à jour.",
          location_needs_app_open: "Aucune position : l’enfant doit ouvrir l’application — la position n’est autorisée que pendant son utilisation.",
          lock_supervision_stopped: "Écran non verrouillé : la supervision est arrêtée sur le téléphone et l’administrateur de l’appareil (« Verrouillage de l’écran à distance ») n’est pas activé ; rien n’a été posé.",
          ring_in_call: "Le téléphone n’a pas sonné : un appel est en cours.",
          ring_supervision_stopped: "Le téléphone n’a pas sonné : la supervision est arrêtée sur le téléphone (l’enfant doit rouvrir l’application).",
          lock_in_call: "Écran non verrouillé : un appel téléphonique était en cours (peut-être le 112) et le téléphone n’a pas pu attendre sa fin — date limite de la commande trop proche, ou supervision arrêtée. Réessayez après l’appel.",
        },
      },

      guards: {
        title: "Mode vacances & verrous",
        vacationTitle: "Mode vacances / pause de planning",
        vacationHint: "Suspend temporairement les plannings (horaires, coucher, école). Reprise automatique à la fin.",
        vacationActive: "actif",
        // Libellés « Du [date] » / « Au [date] ».
        from: "Du",
        until: "Au",
        clear: "Effacer",
        installTitle: "Validation d’installation",
        blockNewApps: "Bloquer toute <b>nouvelle application</b> jusqu’à validation du parent",
        systemLockTitle: "Verrouillage des réglages système",
        systemLockToggle: "Empêcher la modification de l’heure, des comptes et des options développeur",
        systemLockHint: "Effectif seulement en mode <b>Renforcé</b> (appareil dédié).",
        blockNewAppsHint: "L’enfant peut demander votre accord depuis l’écran de pause (onglet Demandes). Une application validée reste soumise aux limites ; « Limiter », « Autoriser » ou « Toujours autoriser » la valident aussi.",
      },

      categoryRules: {
        title: "Règles par catégorie",
        colCategory: "Catégorie",
        colToday: "Aujourd’hui",
        colRule: "Règle",
        colQuota: "Quota par jour",
        quotaUnit: "min",
      },

      appRules: {
        title: "Règles par application",
        searchPlaceholder: "Rechercher une application…",
        newApps: "Nouvelles apps",
        newAppsWithCount: "Nouvelles apps <b>({count})</b>",
        emptyTitle: "Aucune application",
        emptyHint: "L’inventaire remonte depuis l’appareil enfant une fois la supervision active.",
        // {category} = catégorie de l'app, {duration} = durée d'utilisation formatée.
        categoryWithUsage: "{category} · {duration} aujourd’hui",
        validate: "Valider",
        // {app} = nom de l'application.
        validateAria: "Valider la nouvelle application {app}",
        validated: "Validée",
      },

      schedules: {
        title: "Plannings <note>(réutilisables pour tous vos enfants)</note>",
        intro: "Horaires autorisés ou interdits, heure du coucher, mode École. Cochez « Appliqué à cet enfant » pour l’activer ; les créneaux se règlent dans chaque planning.",
        namePlaceholder: "Nom du planning",
        nameHint: "Par exemple : Nuit en semaine.",
        addSchedule: "Ajouter le planning",
        emptyTitle: "Aucun planning",
        emptyHint: "Créez un premier planning (par exemple : coucher du soir), puis appliquez-le.",
        assigned: "Appliqué à cet enfant",
        noWindows: "Aucun créneau.",
        addWindowTitle: "Ajouter un créneau",
        // {days} = jours (ex. « Lun–Ven »), {start}/{end} = heures HH:MM.
        window: "{days}\u00A0· {start}\u202F→\u202F{end}",
        // Libellés visibles des heures d’un créneau (le nom accessible reste startLabel / endLabel).
        fromLabel: "De",
        toLabel: "À",
        removeWindow: "Supprimer ce créneau",
        kindLabel: "Type de planning",
        startLabel: "Début du créneau",
        endLabel: "Fin du créneau",
        addWindow: "Ajouter le créneau",
      },
    },
    requests: {
      pendingTitle: "En attente <count>({count})</count>",
      emptyPendingTitle: "Aucune demande en attente",
      emptyPendingHint: "Les demandes de temps ou de déblocage de l’enfant apparaissent ici.",
      // Commentaire libre de l'enfant, cité.
      childNote: "« {note} »",
      approve: "Approuver",
      deny: "Refuser",
      historyTitle: "Historique",
      // Ligne d'historique : <b>…</b> = prénom ; {kind} = type ; {detail} = résumé.
      historyLine: "<b>{child}</b>\u00A0· {kind}\u00A0· {detail}",
      emptyHistory: "Aucune décision pour l’instant.",
      changedError: "Cette demande a changé entre-temps. Vérifiez-la avant de répondre.",
      // L'accord n'a modifié aucune ligne en la remettant en attente.
      reopenNotApplied: "La demande n’a pas pu être remise en attente.",
      // Accord enregistré, mais l'effet a échoué ET la demande n'a pas pu être
      // remise en attente. {error} = erreur traduite de l'effet (phrase complète).
      approvalStuck: {
        bonus: "La demande est marquée acceptée, mais le bonus n’a pas pu être créé et la demande n’a pas pu être remise en attente : aucune minute n’a été ajoutée. Pour en donner, utilisez « Octroyer un bonus ». Détail : {error}",
        app: "La demande est marquée acceptée, mais l’application n’a pas pu être autorisée et la demande n’a pas pu être remise en attente : la règle « Autoriser » n’a pas été enregistrée. Pour l’autoriser, ajoutez cette règle dans « Règles d’accès ». Détail : {error}",
        site: "La demande est marquée acceptée, mais le site n’a pas pu être autorisé et la demande n’a pas pu être remise en attente : il n’a pas été ajouté à la liste blanche. Pour l’autoriser, ajoutez-le à la liste blanche dans « Filtrage ». Détail : {error}",
      },

      status: {
        pending: "En attente",
        approved: "Approuvée",
        denied: "Refusée",
        cancelled: "Annulée",
      },

      // Résumé d'une demande ({minutes} peut valoir « ? » si inconnu).
      describe: {
        unknownMinutes: "?",
        extraTimeGlobal: "+{minutes} min sur la journée",
        extraTimeApp: "+{minutes} min sur {app}",
        reward: "+{minutes} min de récompense",
        unblockApp: "Débloquer {app}",
        validateNewApp: "Valider la nouvelle application {app} (elle restera soumise aux limites)",
        unblockAnyApp: "Débloquer une app",
        browse: "Accès au site {domain}",
        browseUnknown: "Accès au site demandé",
      },

      grantBonus: {
        title: "Octroyer un bonus",
        hint: "Ajoute des minutes à toutes les limites du jour : temps d’écran, catégories et applications.",
        unit: "min",
        submit: "Offrir",
      },
    },
    filtering: {
      loading: "Chargement du filtrage…",

      // Carte « Filtrage du web » : interrupteur général, état VPN, préréglages
      status: {
        title: "Filtrage du web",
        intro: "Filtrage par <b>nom de site</b>, directement sur l’appareil — aucune lecture des pages, aucun déchiffrement. Visible par l’enfant dans « Mes données ».",
        enableToggle: "<b>Activer le filtrage</b> pour {name}",
        protectionTitle: "État de la protection",
        noDevice: "Aucun appareil en service n’a encore signalé l’état du filtrage. Il apparaîtra ici une fois le filtrage autorisé sur l’appareil enfant (les appareils retirés ne sont pas affichés).",
        // Nom d'un appareil sans libellé ni modèle connus
        device: "Appareil",
        badgePaused: "en pause",
        badgeDisabled: "coupé",
        badgeSuspended: "suspendu (DNS privé)",
        badgeOtherVpn: "autre VPN",
        badgeBypassed: "contourné",
        badgeUncertain: "état incertain",
        badgeActive: "actif",
        // {ago} = temps relatif (« il y a 5 min »), {when} = date/heure dans une phrase
        cutAgo: "coupé {ago}",
        cutLastActive: "coupé — dernier signal actif {when}",
        neverOn: "pas encore activé sur le téléphone",
        pausedDetail: "vous avez désactivé le filtrage : aucun site n’est filtré",
        quietSince: "dernier signal {ago} — téléphone peut-être en veille",
        defaultsNotice: "Vous n’avez encore rien enregistré : les réglages affichés ici sont ceux que le téléphone applique déjà par défaut (contenu adulte bloqué, recherche sécurisée, YouTube modéré).",
        // Tunnel actif MAIS contourné : cas rare où le téléphone ne peut pas suspendre le filtrage.
        bypassPrivateDns: "Le filtrage tourne mais ne voit plus rien : le réglage Android « DNS privé » envoie les demandes de sites à un autre service, et le téléphone ne peut pas suspendre le filtrage parce que « Bloquer les connexions sans VPN » y est activé (cas rare). Aucun site n’est filtré en ce moment. L’enfant en est informé. Pour rétablir le filtrage, sur le téléphone : Réglages > Réseau et Internet > DNS privé, puis « Automatique ».",
        bypassOther: "Le filtrage tourne, mais il est contourné sur le téléphone : aucun site n’est filtré en ce moment. L’enfant en est informé.",
        // Filtrage mis en suspens par le téléphone lui-même (DNS privé strict réglé).
        suspendedPrivateDns: "Filtrage suspendu par le téléphone : le réglage Android « DNS privé » y est réglé sur un fournisseur précis, ce qui rendrait Internet inutilisable avec le filtrage. Tant qu’il reste réglé ainsi, aucun site n’est filtré. L’enfant en est prévenu et doit remettre « Automatique » : Réglages > Réseau et Internet > DNS privé.",
        otherVpn: "Un autre VPN est actif sur le téléphone. Android n’en fait tourner qu’un à la fois : le filtrage ne peut pas fonctionner et aucun site n’est filtré. L’enfant en est prévenu. Pour le rétablir, il faut couper l’autre VPN, puis toucher « Réactiver » sur le téléphone.",
        askReactivation: "Demander la réactivation",
        reactivationSent: "Demande envoyée {ago} — pas encore affichée sur le téléphone. Elle le sera quand il sera allumé et connecté, si les alertes du filtrage peuvent s’y afficher (notifications de l’appli et canal « Filtrage désactivé » non coupés).",
        reactivationShown: "Demande envoyée {ago} — notification « Réactiver » affichée sur le téléphone.",
        reactivationBlocked: "Demande envoyée {ago}, mais les alertes du filtrage ne peuvent pas s’afficher sur le téléphone (notifications de l’appli, ou seulement le canal « Filtrage désactivé », coupées) : la demande ne peut pas y apparaître. Parlez-en avec l’enfant.",
        notificationsBlocked: "Les alertes du filtrage ne peuvent pas s’afficher sur le téléphone (notifications de l’appli, ou seulement le canal « Filtrage désactivé », coupées) : une demande de réactivation ne pourrait pas s’y afficher. Parlez-en avec l’enfant.",
        reactivationHonest: "Android ne permet pas de rallumer un filtrage à distance : l’enfant doit toucher lui-même « Réactiver » sur son téléphone, et parfois donner à nouveau son accord. Après un redémarrage du téléphone, le filtrage repart seul si cet accord existe toujours. Pour éviter les coupures, activez « VPN permanent » sur le téléphone : Réglages > Réseau et Internet > VPN, roue dentée à côté de « Supervision familiale », puis « VPN permanent » (le chemin peut varier selon la marque). Ne cochez pas « Bloquer les connexions sans VPN » : le reste d’Internet serait coupé.",
        silentSince: "aucune nouvelle depuis {ago}",
        lastSeen: "dernier signal {when}",
        antiBypass: "<b>En toute transparence</b> : ce qui s’affiche ici est ce que le téléphone a lui-même signalé. Une coupure, une suspension ou un contournement qu’il détecte sont montrés ici et à l’enfant, jamais en cachette. Un téléphone éteint, en veille ou hors connexion ne peut rien signaler : après 45 minutes sans nouvelles, l’état est dit incertain. Certains contournements ne sont pas détectables (une appli qui interroge elle-même un serveur de noms, par exemple).",
        presetsTitle: "Préréglages par âge",
        presetsHint: "Jeune enfant : seulement les sites autorisés. Préado et ado : catégories bloquées et demandes d’accès. Chaque réglage reste ajustable.",
      },

      // Carte SafeSearch / YouTube / modes
      safeSearch: {
        title: "Recherche sécurisée & modes",
        forceSafeSearch: "Forcer la <b>recherche sécurisée</b> (Google, Bing, DuckDuckGo, Brave, Ecosia, Pixabay)",
        safeSearchHint: "Les autres moteurs (Qwant, Yahoo, Startpage…) ne proposent pas ce réglage : bloquez-les dans la liste noire si besoin.",
        whitelistKeepsSafe: "Mettre Google, Bing ou YouTube dans la liste blanche ne retire pas la recherche sécurisée ni le mode restreint : pour les lever, changez les réglages ci-dessus.",
        whitelistCompanions: "Dans ce mode, Google et YouTube sont bloqués eux aussi tant qu’ils ne sont pas dans la liste blanche. Un site autorisé peut aussi avoir besoin d’adresses annexes (images, vidéos, connexion) : s’il s’affiche mal, ouvrez le journal ci-dessous, repérez les adresses bloquées au même moment et autorisez-les d’un clic.",
        askToBrowseHint: "Quand un site est bloqué, l’enfant reçoit une notification et peut vous envoyer une demande depuis son écran « Filtrage du web ». Case décochée : ni notification, ni demande.",
        youtubeTitle: "YouTube en mode restreint",
        // Aide sous le sélecteur : suit l'option choisie.
        youtubeHint: {
          off: "Aucun filtrage des vidéos YouTube.",
          moderate: "Masque les vidéos signalées comme inappropriées.",
          strict: "Masque davantage de vidéos, y compris certaines tout public.",
        },
        whitelistTitle: "Liste blanche stricte",
        whitelistOnly: "N’autoriser <b>que</b> les sites de la liste blanche (+ services essentiels)",
        whitelistHint: "Recommandé pour le jeune enfant. Les services du téléphone (notifications, Play Store, connexion au compte) et les sites publics de santé et d’urgence restent accessibles, sauf si vous les bloquez vous-même dans la liste noire. Seules quelques adresses indispensables (connexion à Internet, heure, supervision) passent quoi qu’il arrive.",
        askToBrowseTitle: "Demande d’accès à un site",
        askToBrowse: "Permettre à l’enfant de <b>demander l’accès</b> à un site bloqué",
        journalTitle: "Journal des sites",
        logAllowed: "Consigner aussi les sites <b>autorisés</b> (sinon : seulement les blocages et la recherche sécurisée)",
        retentionLabel: "Conservation (jours)",
        retentionHint: "noms de sites seulement — jamais d’adresse complète ni de contenu",
      },

      // Carte catégories bloquées
      categories: {
        title: "Catégories bloquées",
        intro: "Le contenu adulte est bloqué dans tous les préréglages.",
        samplesNotice: "Pour l’instant, chaque catégorie ne couvre que quelques sites très connus : ce n’est pas un blocage complet. Les listes complètes arriveront dans une prochaine version. La liste noire ci-dessous bloque à coup sûr les sites que vous y ajoutez.",
        whitelistOnlyNotice: "Le mode « seulement les sites autorisés » est actif : tout ce qui n’est pas dans la liste blanche est déjà bloqué, quelles que soient les catégories cochées.",
        noListBadge: "liste à venir",
        noListHint: "Aucune liste de sites pour cette catégorie pour l’instant : elle ne bloquerait rien, elle n’est donc pas proposée.",
      },

      // File d'approbation Ask-to-Browse
      askToBrowse: {
        title: "Demandes d’accès",
        count: "({count})",
        emptyTitle: "Aucune demande en attente",
        emptyHint: "Quand l’enfant demande l’accès à un site bloqué, il apparaît ici.",
        unknownDomain: "domaine inconnu",
        badge: "Demande d’accès",
        // Note libre écrite par l'enfant, entre guillemets
        childNote: "« {note} »",
        allowButton: "Autoriser le site",
        denyButton: "Refuser",
        // Demande sur une adresse protégée : pas de bouton « Autoriser » (carte et page « Demandes »).
        protectedRequest: "Adresse protégée : le téléphone en a besoin (notifications, Play Store, connexion au compte Google) ou c’est un site public de santé ou d’urgence. Pas d’autorisation en un clic : elle pourrait ouvrir bien plus que le site demandé. Pour agir quand même, passez par « Listes de sites », dans « Filtrage ».",
      },

      // Listes blanche / noire
      lists: {
        title: "Listes de sites",
        intro: "Une règle s’applique au site <b>entier</b> : « exemple.com » couvre aussi www.exemple.com et m.exemple.com (inutile de saisir « www. »). « Autoriser » passe avant un blocage de catégorie. « Bloquer » passe avant « Autoriser » et avant les services du téléphone : seules quelques adresses indispensables (connexion à Internet, heure, supervision) passent quoi qu’il arrive.",
        wwwStripped: "« www. » retiré : la règle couvre tout le site {domain}.",
        // Confirmation avant de bloquer un domaine qui touche des adresses protégées.
        // {domain} = domaine saisi, {list} = adresses protégées concernées
        confirmBlockProtected: "Bloquer {domain} toucherait des adresses dont le téléphone a besoin : {list}.",
        impactPhone: "Les notifications des applis, le Play Store, les mises à jour et la connexion au compte Google pourraient cesser de fonctionner sur le téléphone.",
        impactPublic: "Des sites publics, de santé ou d’urgence deviendraient inaccessibles.",
        impactVital: "Ces adresses indispensables restent ouvertes quoi qu’il arrive, la règle n’aura aucun effet sur elles : {list}.",
        confirmBlockButton: "Bloquer quand même",
        cancel: "Annuler",
        // {list} = premières adresses citées, {count} = nombre d'adresses non citées
        andMore: { one: "{list} et {count} autre", other: "{list} et {count} autres" },
        domainPlaceholder: "exemple.com",
        actionBlock: "Bloquer (liste noire)",
        actionAllow: "Autoriser (liste blanche)",
        addButton: "Ajouter",
        invalidDomain: "Domaine invalide (ex. exemple.com).",
        allowTitle: "Liste blanche",
        allowEmpty: "Aucun domaine explicitement autorisé.",
        blockTitle: "Liste noire",
        blockEmpty: "Aucun domaine explicitement bloqué.",
        count: "({count})",
        // Règle créée suite à une demande Ask-to-Browse
        requested: "demandé par l’enfant",
        domainLabel: "Domaine",
        actionLabel: "Action (bloquer ou autoriser)",
        // Bouton icône (accessible) de retrait d'un domaine.
        remove: "Retirer {domain}",
      },

      // Conflit : « Autoriser » un site qu'une règle « Bloquer » couvre encore sous une
      // autre forme (sous-domaine, ancien « www. », adresse annexe de youtube.com).
      // {site} = site à autoriser, {rules} = règles de la liste noire concernées
      conflict: {
        body: {
          one: "Votre liste noire bloque encore {site} avec la règle {rules}. Sur le téléphone, la liste noire passe avant la liste blanche : autoriser ce site n’aurait aucun effet tant que cette règle existe.",
          other: "Votre liste noire bloque encore {site} avec les règles {rules}. Sur le téléphone, la liste noire passe avant la liste blanche : autoriser ce site n’aurait aucun effet tant que ces règles existent.",
        },
        question: { one: "Retirer cette règle et autoriser {site} ?", other: "Retirer ces règles et autoriser {site} ?" },
        confirm: { one: "Retirer la règle et autoriser", other: "Retirer les règles et autoriser" },
        cancel: "Annuler",
        inline: {
          one: "Dans votre liste blanche, mais encore bloqué par la règle {rules} de la liste noire.",
          other: "Dans votre liste blanche, mais encore bloqué par les règles {rules} de la liste noire.",
        },
      },

      // Journal des domaines (métadonnées)
      journal: {
        title: "Journal des sites",
        subtitle: "(noms de sites)",
        // {count} = durée de conservation en jours (pluriel)
        intro: {
          one: "Nom du site, motif et heure, regroupés par site et par jour. <b>Jamais</b> d’adresse complète, de mots recherchés ni de contenu. Conservé {count} jour (suppression automatique).",
          other: "Nom du site, motif et heure, regroupés par site et par jour. <b>Jamais</b> d’adresse complète, de mots recherchés ni de contenu. Conservé {count} jours (suppression automatique).",
        },
        emptyTitle: "Aucun événement",
        emptyHint: "Les sites bloqués (et autorisés, si activé) remonteront ici.",
        viewsLabel: "Vue du journal",
        view: { sites: "Sites", search: "Moteurs de recherche", video: "Vidéo" },
        searchLabel: "Rechercher un site",
        searchPlaceholder: "Rechercher un site…",
        filterLabel: "Afficher",
        filter: { all: "Tout", blocked: "Bloqués", allowed: "Autorisés" },
        technicalHint: "Les applications contactent aussi des adresses techniques (mises à jour, images, publicité) : elles apparaissent ici au même titre que les sites ouverts, regroupées sous leur site principal (les adresses annexes de YouTube sous youtube.com).",
        countNote: "« Contacté » et « bloqué » ne comptent pas des visites : une même adresse est notée au plus une fois toutes les 10 minutes, et le navigateur contacte parfois Google tout seul.",
        noMatch: "Aucun site ne correspond.",
        colSite: "Site",
        colReason: "Motif",
        colCount: "Nombre",
        colWhen: "Dernière fois",
        colAction: "Action",
        daySites: { one: "({count} site)", other: "({count} sites)" },
        // {list} = jusqu'à trois adresses du site, {count} = nombre total d'adresses
        addresses: { one: "{count} adresse : {list}", other: "{count} adresses, dont {list}" },
        blockedCount: { one: "bloqué {count} fois", other: "bloqué {count} fois" },
        openedCount: { one: "contacté {count} fois", other: "contacté {count} fois" },
        allowButton: "Autoriser",
        blockButton: "Bloquer",
        allowSite: "Autoriser {site}",
        blockSite: "Bloquer {site}",
        // Site touchant une adresse protégée : pas de bouton en un clic (voir protectedNote).
        protectedShort: "Adresse protégée",
        protectedNote: "« Adresse protégée » : le téléphone en a besoin (notifications, Play Store, connexion au compte Google) ou c’est un site public de santé ou d’urgence. Pas de « Bloquer » ni d’« Autoriser » en un clic : bloquer googleapis.com, par exemple, couperait les notifications et le Play Store. Pour agir quand même, passez par « Listes de sites », qui vous dira ce qui serait touché.",
        loaded: { one: "{count} ligne chargée", other: "{count} lignes chargées" },
        loadMore: "Charger les lignes plus anciennes",
        loadingEvents: "Chargement du journal…",
        // Période réellement couverte par les lignes chargées
        periodRange: "Lignes chargées : du {fromDay} à {fromTime} au {toDay} à {toTime}.",
        periodSameDay: "Lignes chargées : le {day}, de {fromTime} à {toTime}.",
        periodMore: "Il y a des lignes plus anciennes : « Charger les lignes plus anciennes », en bas du journal.",
        periodAll: "Pas de ligne plus ancienne.",
        searchIntro: "Moteurs de recherche dont une adresse a été contactée par le téléphone, y compris en arrière-plan : le navigateur contacte parfois Google tout seul. Cela ne prouve pas une recherche, et les mots recherchés ne sont jamais connus.",
        videoIntro: "Services de vidéo dont une adresse a été contactée par le téléphone, y compris en arrière-plan ou par une vidéo intégrée à un autre site. Cela ne prouve pas qu’une vidéo a été regardée, et les vidéos ne sont jamais connues.",
        searchEmpty: "Aucun moteur de recherche dans le journal chargé",
        videoEmpty: "Aucun service de vidéo dans le journal chargé",
        partialHint: "Seuls les blocages et les passages par la recherche sécurisée sont consignés. Pour voir aussi les services simplement contactés, cochez « Consigner aussi les sites autorisés ».",
        // {count} = nombre de jours distincts, {when} = dernière fois
        serviceSeen: { one: "relevé sur {count} jour — dernière fois {when}", other: "relevé sur {count} jours — dernière fois {when}" },
        safeBadgeSearch: "recherche sécurisée",
        safeBadgeVideo: "mode restreint",
        blockedBadge: "bloqué",
      },
    },
    wellbeing: {
      loading: "Chargement de la sécurité ado…",

      // Affiché à la place de la vue pour un profil « jeune enfant » (fonction désactivée)
      youngChild: {
        title: "Pas encore concerné",
        body: "Réservées aux profils préado et ado. Pour {name} (jeune enfant), elles sont désactivées : rien n’est analysé, aucune permission n’est demandée.",
        protectedBy: "Pour l’instant, la protection passe par :",
      },

      // Réglages « mode ado » (K6), état de l'analyse, pause de confidentialité (K8)
      settings: {
        title: "Analyse de bien-être (sur l’appareil)",
        intro: "Le texte des notifications est analysé <b>sur le téléphone de {name}</b>. Vous ne recevez qu’une <b>alerte de catégorie</b> (ci-dessous) — <b>jamais</b> ses messages, jamais le texte. L’ado le voit dans « Mes données » et peut la désactiver ou la mettre en pause.",
        enableToggle: "<b>Activer l’analyse</b> (nécessite le co-consentement de l’ado)",
        enableHint: "Désactivée par défaut, par respect de la vie privée. L’analyse ne tourne que si l’ado accorde aussi l’accès aux notifications sur son appareil.",
        mutualToggle: "<b>Visibilité mutuelle</b> — l’ado voit exactement ce que vous voyez",
        // {name} = prénom de l'ado ; {ago} = temps relatif (« il y a 5 min »)
        pauseNoticeSince: "<b>Pause de confidentialité active.</b> {name} a suspendu l’analyse (depuis {ago}). Vous voyez qu’une pause est en cours — <b>jamais</b> ce qu’elle masque. C’est à l’ado de la lever.",
        pauseNotice: "<b>Pause de confidentialité active.</b> {name} a suspendu l’analyse. Vous voyez qu’une pause est en cours — <b>jamais</b> ce qu’elle masque. C’est à l’ado de la lever.",
        statusTitle: "État de l’analyse",
        noDevice: "Aucun appareil n’a encore signalé l’état de l’analyse. Il apparaîtra ici une fois l’accès aux notifications accordé sur l’appareil de l’ado.",
        device: "Appareil",
        // Badges au féminin : « l'analyse »
        badgeInactive: "inactive",
        badgeUncertain: "état incertain",
        badgeActive: "active",
        cutAgo: "coupée {ago}",
        silentSince: "silencieuse depuis {ago}",
        lastSeen: "dernier signal {when}",
        transparency: "Transparence : si l’ado retire l’accès (son droit), c’est signalé ici — jamais en cachette.",
      },

      // Tableau agrégé par catégorie (G6)
      categories: {
        title: "Par catégorie",
        subtitle: "(alertes, sans contenu)",
        intro: "Regroupement des signaux détectés sur l’appareil. <b>Aucun contenu</b> — seulement catégorie, gravité et compte.",
        emptyTitle: "Aucun signal",
        emptyHint: "Tant que rien n’est détecté, rien n’apparaît ici. C’est bon signe.",
      },

      // Journal des signaux (métadonnées seulement)
      signals: {
        title: "Signaux récents",
        subtitle: "(sans contenu)",
        intro: "Catégorie + gravité + application source + heure. <b>Jamais</b> le texte, l’extrait ou le message.",
        emptyTitle: "Aucun signal",
        emptyHint: "Les alertes de catégorie remonteront ici.",
        colCategory: "Catégorie",
        colSeverity: "Gravité",
        colApp: "Application",
        // Abréviation de « occurrences » (colonne étroite)
        colOccurrences: "Nombre",
        occurrences: { one: "{count}\u00A0fois", other: "{count}\u00A0fois" },
        colWhen: "Quand",
        seen: "vu",
        markSeen: "Marquer vu",
      },

      // Ressources d'aide (V12)
      resources: {
        title: "Ressources d’aide",
        intro: "En cas de difficulté, ces services d’écoute et de signalement peuvent aider — vous et l’ado.",
        open: "Ouvrir le site",
      },
    },
    security: {
      history: {
        title: "Historique SOS",
        emptyTitle: "Aucun SOS",
        emptyHint: "Le bouton SOS est déclenché par l’enfant depuis son application. Un épisode apparaît ici avec sa position en direct.",
        colStatus: "Statut",
        colPeriod: "Période",
        colDetails: "Détails",
        showDetails: "Messages et SMS",
        hideDetails: "Masquer",
        // {start} = date et heure de début, {end} = heure de fin (ou date si autre jour).
        range: "{start}\u202F→\u202F{end}",
        ongoing: "depuis {start}",
      },
      // Statut d'un épisode SOS
      sosStatus: {
        active: "Actif",
        acked: "Aide en route",
        resolved: "Clos",
      },
      banner: {
        title: "SOS — {status}",
        triggered: "Déclenché {ago} · {date}",
        triggeredWithMessage: "Déclenché {ago} · {date} · « {message} »",
        // Aucun délai promis : le téléphone peut être en veille, hors réseau, ou ne plus suivre ce SOS.
        ackTitle: "Répond « Aide en route » à l’enfant. Cette page indique ensuite s’il est apparu sur l’écran allumé de son téléphone.",
        ackButton: "Aide en route",
        // État RÉEL de la prise en charge (LOT 14). {time} = heure ; {name} = prénom.
        notifiedAt: "Notification envoyée aux parents à {time}.",
        notNotified: "Aucune notification n’est encore partie pour ce SOS.",
        // L'app de l'enfant ne confirme « Aide en route » que s'il est apparu sur l'écran ALLUMÉ.
        ackPending: "« Aide en route » n’est pas encore confirmé sur l’écran allumé de {name}. Si vous le pouvez, appelez aussi {name}.",
        ackShown: "« Aide en route » est apparu sur l’écran allumé du téléphone de {name} à {time}.",
        // {duration} = durée de suivi du SOS par l'app de l'enfant (« 2 h »).
        notFollowed: "Ce SOS date de plus de {duration} : le téléphone de {name} ne le suit plus. Appelez {name}.",
        resolveButton: "Clôturer",
        // Popups de carte
        sosPositionLabel: "Position SOS · {date}",
        lastKnownBeforeSosLabel: "Dernière position connue avant le SOS · {date}",
        liveCaption: "Dernière position SOS {ago} · ±{accuracy} m",
        liveCaptionStreaming: "Dernière position SOS {ago} · ±{accuracy} m · diffusion en direct",
        noSosPositionCaption: "Pas encore de position SOS — dernière position connue {ago} · ±{accuracy} m",
        waitingFirstPosition: "En attente de la première position de l’appareil…",
      },
      // LOT 20 — Fiche du SOS : messages de l'enfant, relais SMS / WhatsApp, « Appeler <prénom> ».
      extras: {
        notesTitle: "Messages de {name}",
        notesEmpty: "{name} n’a pas ajouté de message à ce SOS.",
        // Messages rapides de l'enfant (codes envoyés par l'application).
        quick: {
          lost: "Je suis perdu(e)",
          danger: "Je me sens en danger",
          call_me: "Appelle-moi",
          battery_low: "Ma batterie est faible",
        },
        photosTitle: "Photos jointes par {name}",
        photosEmpty: "{name} n’a pas joint de photo à ce SOS.",
        // {n} rang de la photo, {name} prénom, {time} heure.
        photoAlt: "Photo {n} jointe par {name} à {time}",
        photosRetention: "Photos choisies ou prises par l’enfant lui-même, sans métadonnées. Effacées automatiquement 30 jours après le SOS.",
        relayTitle: "Prévenus par SMS / WhatsApp",
        relayEmpty: "Aucun SMS ni message WhatsApp pour ce SOS (aucun numéro vérifié, ou relais pas encore configuré — Réglages → « Être prévenu d’un SOS »).",
        status: {
          pending: "En attente",
          sending: "Envoi…",
          sent: "Envoyé",
          failed: "Échec",
          expired: "Abandonné",
          capped: "Plafond atteint",
          skipped: "Non envoyé",
        },
        // {kind} type de message, {channel} SMS / WhatsApp, {label} nom du numéro, {time} heure.
        relayLine: "{kind} par {channel} à « {label} » — {time}",
        kind: {
          sos: "SOS",
          update: "Message de l’enfant",
          ended: "SOS terminé",
        },
        capped: "plafond de coût atteint, rien n’est parti (le SOS reste visible ici).",
        callChild: "Appeler {name}",
        childPhoneLabel: "Numéro du téléphone de {name}",
        childPhoneAdd: "Ajouter le numéro de {name} pour l’appeler en un geste",
        childPhoneEdit: "Modifier",
        childPhoneSave: "Enregistrer",
        cancel: "Annuler",
      },
      settings: {
        title: "Partage de position",
        titleHint: "(adapté à l’âge)",
        youngChildAdvice: "Profil jeune enfant : le suivi périodique est adapté. Il reste visible de l’enfant (notification permanente).",
        teenAdvice: "Profil préado ou ado : privilégiez le partage à la demande — plus respectueux de l’autonomie. L’enfant voit chaque partage.",
        modeLabel: "Mode de partage",
        modeOff: "Désactivé",
        modeOnDemand: "À la demande",
        modeOnDemandRecommended: "À la demande — conseillé",
        modePeriodic: "Périodique",
        modePeriodicRecommended: "Périodique — conseillé",
        frequencyLabel: "Fréquence",
        every5Min: "Toutes les 5 min",
        every15Min: "Toutes les 15 min",
        every30Min: "Toutes les 30 min",
        everyHour: "Toutes les heures",
        retentionLabel: "Conservation",
        retentionDays: "{days} jours",
        accuracyLabel: "Précision",
        accuracyBalanced: "Équilibrée (moins de batterie)",
        accuracyHigh: "Haute (GPS précis)",
      },
      zones: {
        title: "Zones de sécurité",
        titleHint: "(maison, école…)",
        addButton: "Ajouter une zone",
        emptyTitle: "Aucune zone définie",
        emptyHint: "Ajoutez la maison et l’école pour recevoir une alerte « bien arrivé » lors des trajets.",
        // Réglage SÉPARÉ du partage de position (location_settings.geofence_alerts_enabled).
        alertsToggle: "<b>Alertes d’entrée et de sortie de zones</b>",
        alertsHint: "Fonctionne indépendamment du partage de position. {name} en est informé(e) dans « Mes données ».",
        alertsUnavailable: "Réglage bientôt disponible : la mise à jour du serveur n’est pas encore appliquée.",
        // {alerts} = une des valeurs notify* ci-dessous (ou vide)
        summary: "rayon {radius} m · {alerts}",
        summaryDisabled: "rayon {radius} m · {alerts} · désactivée",
        notifyEnter: "alerte arrivée",
        notifyExit: "alerte départ",
        notifyBoth: "alerte arrivée + alerte départ",
        disable: "Désactiver",
        enable: "Activer",
        edit: "Modifier",
        delete: "Supprimer",
        confirmDelete: "Supprimer « {name} » ?",
      },
      zoneForm: {
        centerMarker: "Centre de la zone",
        mapHint: "Cliquez sur la carte pour placer le centre de la zone, puis ajustez le rayon.",
        nameLabel: "Nom",
        namePlaceholder: "Maison, École…",
        typeLabel: "Type",
        typeHome: "Maison",
        typeSchool: "École",
        typeCustom: "Autre lieu",
        radiusLabel: "Rayon : {radius} m",
        notifyEnter: "Alerte « bien arrivé »",
        notifyExit: "Alerte au départ",
        center: "Centre : {lat}, {lng}",
        save: "Enregistrer",
        create: "Créer la zone",
        cancel: "Annuler",
      },
      alerts: {
        title: "Alertes de sécurité",
        unseen: { one: "({count} non vue)", other: "({count} non vues)" },
        colAlert: "Alerte",
        colWhen: "Quand",
        colState: "État",
        lowBattery: "Batterie faible",
        // {level} = niveau formaté (« 14 % »).
        lowBatteryLevel: "Batterie faible ({level})",
        seen: "Vue",
        markSeen: "Marquer vue",
      },
    },
    location: {
      loading: "Chargement de la localisation…",
      // Demande envoyée, pas encore relevée par le téléphone (suivi toutes les 5 s).
      checkInRequested: "Position demandée — en attente du téléphone.",
      // Suivi de la demande de position (statut affiché de la commande « locate »).
      locateStatus: {
        delivered: "Demande reçue par le téléphone — en attente de sa position.",
        awaiting_report: "Date limite passée — en attente du compte rendu du téléphone.",
        acked: "Le téléphone a répondu : la position s’affiche sur la carte dès qu’elle arrive.",
        failed: "Le téléphone n’a pas envoyé de position.",
        expired: "Aucune position : la demande a expiré.",
        cancelled: "Demande annulée.",
      },
      // Bouton désactivé : le téléphone répondrait « partage désactivé ».
      locateSharingOff: "Le partage de position est désactivé pour {name} : le téléphone ne répondrait pas. Pour demander sa position, activez le partage dans l’onglet Sécurité / SOS (« Partage de position »).",
      transparency: {
        title: "Localisation transparente.",
        // <b> = mode de partage actuel
        // {count} = durée de conservation en jours (pluriel)
        body: {
          one: "Seules les positions de cette application sont partagées — jamais à l’insu de l’enfant : il voit dans « Mes données » quand et comment sa position est transmise. Partage actuel : <b>{mode}</b>. Les positions sont conservées {count} jour puis supprimées.",
          other: "Seules les positions de cette application sont partagées — jamais à l’insu de l’enfant : il voit dans « Mes données » quand et comment sa position est transmise. Partage actuel : <b>{mode}</b>. Les positions sont conservées {count} jours puis supprimées.",
        },
        defaultMode: "à la demande",
      },
      sos: {
        title: "<strong>SOS en cours</strong> — déclenché {ago}.",
        hint: "Pendant les 15 premières minutes, le téléphone partage sa position toutes les 12 secondes environ ; elle s’affiche ci-dessous. Détails et accusé de réception dans l’onglet <b>Sécurité / SOS</b>.",
        // {ago} = temps relatif, {time} = heure de la position.
        lastFix: "Dernière position SOS reçue {ago} ({time}).",
        noFixYet: "Aucune position SOS reçue pour l’instant.",
        // {duration} = durée (« 3 min »).
        silent: "Aucune position reçue depuis {duration} : le téléphone ne peut peut-être pas la partager — application fermée ou localisation coupée.",
        windowOver: "La diffusion de la position s’arrête 15 minutes après le déclenchement du SOS.",
      },
      tiles: {
        lastPosition: "Dernière position",
        accuracy: "Précision",
        accuracyValue: "±{accuracy} m",
        zones: "Zones de sécurité",
        // « En direct » est réservé au SOS : ici, seulement la mise à jour de la page.
        realtime: "Mise à jour de la page",
        connected: "Automatique",
        pollingFallback: "Régulière",
      },
      map: {
        title: "Carte",
        realtime: "mise à jour automatique",
        noDevice: "Aucun appareil appairé",
        requestCheckIn: "Demander la position",
        emptyTitle: "Aucune position pour l’instant",
        emptyHint: "Dès que l’appareil enfant partage une position (périodique ou à la demande), elle apparaît ici. Les zones de sécurité se dessinent même sans position.",
        recent: "Récent",
        dayTrace: { one: "Trajet du jour sélectionné ({count} point).", other: "Trajet du jour sélectionné ({count} points)." },
        recentHint: "Points récents, tous jours confondus. Choisissez un jour pour voir le trajet détaillé.",
        // Bouton d'un jour : {day} = date courte, {count} = nombre de positions.
        dayChip: { one: "{day} · {count} point", other: "{day} · {count} points" },
        // Popups de carte
        zoneLabel: "{type} · {name} ({radius} m)",
        traceDotLabel: "{date} · ±{accuracy} m",
        positionLabel: "Position · {date} · ±{accuracy} m",
        sosPositionLabel: "SOS — Position · {date} · ±{accuracy} m",
      },
      events: {
        title: "Arrivées & départs",
        titleHint: "(zones de sécurité)",
        emptyTitle: "Aucun passage de zone",
        emptyHint: "Les alertes « bien arrivé » (école, maison) s’affichent ici dès qu’une zone est définie et franchie.",
        colEvent: "Événement",
        colZone: "Zone",
        colWhen: "Quand",
        deletedZone: "Zone supprimée",
      },
    },
    map: {
      // Attribution des tuiles (HTML autorisé : entité &copy;)
      attribution: "&copy; contributeurs OpenStreetMap",
    },
    // LOT 11 — Réglages : apparence (identité visuelle + mode) et langue.
    // ---------------------------------------------------------------------
    // LOT 14 — Page « Alertes » (centre d'alertes de la famille)
    // ---------------------------------------------------------------------
    alerts: {
      title: "Alertes de la famille",
      sub: "Tout ce qui mérite votre attention, du plus récent au plus ancien. Conservées 90 jours (un an pour un SOS).",
      live: "Mise à jour en direct",
      filterStatus: "Afficher",
      filterAll: "Toutes",
      filterUnread: "Non lues",
      filterType: "Type",
      filterAllTypes: "Tous les types",
      filterChild: "Enfant",
      filterAllChildren: "Tous les enfants",
      markAllRead: "Tout marquer comme lu",
      markRead: "Marquer comme lue",
      open: "Ouvrir la page",
      unread: "Non lue",
      emptyTitle: "Aucune alerte",
      emptyHint: "Les alertes de vos enfants apparaîtront ici.",
      emptyFilteredTitle: "Aucune alerte pour ces filtres",
      emptyFilteredHint: "Modifiez les filtres pour voir les autres alertes.",
      // Liste bornée : la cloche compte toutes les alertes non lues.
      limited: "Seules les {count} alertes les plus récentes sont affichées.",
      // {count} = nombre de fois où le même événement s'est répété
      repeated: { one: "{count} fois", other: "{count} fois" },
      unknownChild: "votre enfant",
      // Phrase de chaque alerte. {name} = prénom de l'enfant.
      text: {
        sos: "{name} a appuyé sur le bouton SOS.",
        sos_ended: "Le SOS de {name} est terminé.",
        message: "{name} vous a envoyé un message.",
        zone_enter: "{name} est dans la zone « {zone} ».",
        zone_enter_unnamed: "{name} est dans une zone.",
        zone_exit: "{name} a quitté la zone « {zone} ».",
        zone_exit_unnamed: "{name} a quitté une zone.",
        request: "{name} a envoyé une demande.",
        low_battery: "Batterie du téléphone de {name} : {level} %.",
        low_battery_unknown: "La batterie du téléphone de {name} est faible.",
        protection_off: "Sur le téléphone de {name}, une protection est désactivée : {labels}.",
        wellbeing: "Signal « {category} » pour {name} (gravité : {severity}). L’alerte ne contient que la catégorie et la gravité, jamais le contenu.",
        new_app: "Nouvelle application sur le téléphone de {name} : {apps}.",
        device_silent: "Le téléphone de {name} n’a rien envoyé depuis {since}.",
        device_removed: "Un appareil de {name} n’est plus relié à la famille.",
      },
      // Protections signalées par le téléphone, en plus des autorisations Android.
      protections: {
        filter_vpn: "Filtre Internet",
        wellbeing_analysis: "Analyse de bien-être",
      },
      listSeparator: ", ",
      // État d'envoi de la notification liée à l'alerte.
      push: {
        sent: { one: "Notification envoyée ({sent} appareil sur {targets})", other: "Notification envoyée ({sent} appareils sur {targets})" },
        pending: "Notification en cours d’envoi",
        failed: "La notification n’a pas pu être envoyée",
        no_subscriber: "Aucun appareil abonné : pas de notification",
        // Raison commune à toute la famille : chaque parent abonné a coupé ce type.
        muted: "Pas de notification : les parents abonnés ont coupé ce type d’alerte",
        throttled: "Alertes trop rapprochées : pas de notification",
        // Aucun délai promis : le SOS différé peut être couvert par un plus récent, vu ou pris en charge entre-temps.
        deferred: "SOS très rapprochés : notification différée",
        sos_not_notified: "Pas de notification : le SOS n’en avait pas eu",
      },
      severity: { info: "Information", warning: "À regarder", critical: "Urgent" },
    },

    settings: {
      // LOT 14 — Alertes et notifications (préférences du parent connecté).
      notifications: {
        title: "Alertes et notifications",
        sub: "Choisissez les alertes qui déclenchent une notification, et les appareils qui la reçoivent. Toutes les alertes restent visibles dans la page « Alertes ».",
        deviceTitle: "Sur cet appareil",
        enable: "Recevoir les alertes sur cet appareil",
        enabling: "Activation…",
        disable: "Ne plus recevoir les alertes sur cet appareil",
        enabledHere: "Cet appareil reçoit les alertes.",
        explain: "Une notification s’affiche même quand la console est fermée. Elle ne contient ni position ni détail : par exemple « SOS de Léa ». Le détail se lit dans la console.",
        serverNotReady: "Les notifications ne sont pas encore activées sur le serveur. En attendant, les alertes s’affichent dans la console ouverte.",
        unsupported: "Ce navigateur ne sait pas recevoir de notifications. Les alertes s’affichent dans la console ouverte.",
        iosInstallTitle: "Sur iPhone ou iPad, installez d’abord la console",
        iosInstall: "1. Dans Safari, touchez Partager.\n2. Choisissez « Sur l’écran d’accueil ».\n3. Ouvrez la console depuis sa nouvelle icône.\n4. Revenez dans Réglages et activez les alertes.",
        denied: "Les notifications sont bloquées pour la console dans ce navigateur. Autorisez-les dans les réglages du navigateur (ou du téléphone), puis revenez ici.",
        dismissed: "Vous n’avez pas autorisé les notifications. Appuyez de nouveau sur le bouton et choisissez « Autoriser ».",
        subscribeFailed: "L’abonnement n’a pas pu être créé. Vérifiez la connexion et réessayez.",
        in_use: "Ce navigateur reçoit déjà les alertes d’un autre compte. Retirez-le d’abord depuis ce compte, ou utilisez un autre navigateur.",
        lastFailed: "les derniers envois vers cet appareil ont échoué",
        test: "Envoyer une notification d’essai",
        testSending: "Envoi…",
        testSent: "Notification d’essai envoyée. Elle doit s’afficher dans quelques secondes. Si rien n’apparaît, vérifiez que les notifications du navigateur sont autorisées et que le mode « Ne pas déranger » est coupé.",
        testPending: "L’envoi prend plus de temps que prévu. La notification peut encore arriver.",
        testFailed: "La notification d’essai n’a pas pu être envoyée.",
        // Essai refusé (abonnement expiré) : la console demande aussitôt une nouvelle adresse.
        testRenewed: "L’abonnement de cet appareil avait expiré : il vient d’être renouvelé. Envoyez une nouvelle notification d’essai pour vérifier.",
        testGone: "Cet appareil ne reçoit plus les alertes et son abonnement n’a pas pu être renouvelé. Appuyez sur « Recevoir les alertes sur cet appareil ».",
        // Déconnexion alors que cet appareil reçoit les alertes du compte (confirmation).
        signOutConfirm: "Cet appareil ne recevra plus les alertes, SOS compris. Se déconnecter quand même ?",
        // Rappel discret après la connexion : notifications autorisées, mais aucun abonnement de ce compte ici.
        reminder: "Les notifications sont autorisées sur cet appareil, mais il ne reçoit pas les alertes de ce compte.",
        reminderOpen: "Activer dans Réglages",
        reminderLater: "Plus tard",
        devicesTitle: "Appareils abonnés",
        devicesEmpty: "Aucun appareil abonné pour l’instant.",
        thisDevice: "Cet appareil",
        unnamedDevice: "Appareil",
        // {date} = date d'abonnement ; {ago} = temps relatif
        subscribedOn: "Abonné le {date}",
        lastSuccess: "dernière notification {ago}",
        neverSent: "aucune notification envoyée pour l’instant",
        expired: "Expiré : cet appareil ne reçoit plus les alertes",
        remove: "Retirer",
        removeLabel: "Retirer l’appareil {label}",
        // Nom donné à l'appareil abonné : {device} · {browser}
        deviceLabel: "{device} · {browser}",
        deviceKinds: { iphone: "iPhone", ipad: "iPad", android: "Android", mac: "Mac", windows: "Windows", linux: "Linux", other: "Appareil" },
        browsers: { chrome: "Chrome", safari: "Safari", firefox: "Firefox", edge: "Edge", samsung: "Samsung Internet", app: "Console installée", other: "Navigateur" },
        typesTitle: "Notifications par type d’alerte",
        typesHint: "Ces choix valent pour tous vos appareils abonnés. Une alerte sans notification reste dans la page « Alertes ».",
        sosLocked: "Toujours activé",
        emailTitle: "E-mail en cas de SOS",
        emailUnavailable: "L’envoi d’un e-mail en cas de SOS n’est pas disponible pour l’instant.",
        emailToggle: "Recevoir aussi un e-mail quand un enfant déclenche un SOS",
        saveFailed: "Le réglage n’a pas pu être enregistré.",
        typeHints: {
          sos: "Votre enfant a appuyé sur le bouton SOS, puis la fin du SOS.",
          sos_ended: "Fin du SOS.",
          message: "Nouveau message de l’enfant (jamais le texte dans la notification).",
          zone_enter: "Arrivée dans une zone (« bien arrivé »).",
          zone_exit: "Sortie d’une zone, si vous l’avez demandé pour cette zone.",
          request: "Temps en plus, application ou site à débloquer.",
          low_battery: "Le téléphone de l’enfant va bientôt s’éteindre.",
          protection_off: "Autorisation retirée, filtre Internet ou analyse coupés.",
          wellbeing: "Signal détecté sur le téléphone d’un préado ou d’un ado.",
          new_app: "Application installée après la mise en service.",
          device_silent: "Aucune nouvelle du téléphone depuis une journée.",
          device_removed: "Un appareil n’est plus relié à la famille.",
        },
      },
      appearance: {
        title: "Apparence",
        sub: "Le changement est immédiat. Il est enregistré sur cet appareil et dans votre compte, pour vous suivre sur vos autres appareils.",
      },
      palette: {
        legend: "Identité visuelle",
        // Exemple de la police de titre, dans la vignette d'aperçu.
        sample: "Aa",
        default: "Par défaut",
      },
      palettes: {
        cocon: { name: "Cocon", desc: "Chaleureuse et rassurante : ivoire, prune et corail." },
        clarte: { name: "Clarté", desc: "Calme et nette : bleu nuit et bleu franc." },
        jardin: { name: "Jardin", desc: "Fraîche et douce : vert sauge et touche de soleil." },
      },
      mode: {
        legend: "Mode",
        light: "Clair",
        dark: "Sombre",
        system: "Automatique",
        systemHint: "Suit le réglage de l’appareil.",
        shortcut: "Le bouton soleil / lune de l’en-tête fait la même chose.",
      },
      // LOT 20 — Être prévenu d'un SOS : SMS, WhatsApp, appel, notification.
      sosRelay: {
        title: "Être prévenu d’un SOS",
        sub: "Tous les moyens à la fois, chacun réglable : notification sur ce téléphone, SMS et WhatsApp sur vos numéros, bouton « Appeler » chez l’enfant. Le SOS part toujours tout de suite, quoi que vous choisissiez.",
        forbidden: "Réglage réservé aux comptes parents.",
        channelsTitle: "Moyens d’être prévenu",
        channel: {
          push: "Notification",
          sms: "SMS",
          whatsapp: "WhatsApp",
          call: "Bouton « Appeler »",
        },
        pushHint: "sur cet appareil : voir « Alertes et notifications » ci-dessus.",
        callHint: "l’enfant voit vos numéros cochés « montrer à l’enfant » ; son téléphone s’ouvre avec le numéro, c’est lui qui appelle.",
        configured: "Configuré",
        notConfigured: "Pas encore configuré",
        notConfiguredLong: "{channel} : pas encore configuré sur le serveur. Rien n’est envoyé tant que ce n’est pas fait.",
        caps: "Plafonds anti-dérapage : {episode} messages par SOS et {daily} par jour, pour chaque canal.",
        cost: "Coût indicatif : {sms} par SMS, {whatsapp} par message WhatsApp.",
        month: "Ce mois-ci : {sms} SMS et {whatsapp} WhatsApp vers vos numéros (environ {total}).",
        phonesTitle: "Mes numéros",
        phonesEmpty: "Aucun numéro. Ajoutez le vôtre pour recevoir les SOS par SMS ou WhatsApp.",
        phoneLabel: "Numéro (format international)",
        phonePlaceholder: "+33 6 12 34 56 78",
        nameLabel: "Nom vu par l’enfant",
        namePlaceholder: "Papa, Maman…",
        add: "Ajouter",
        contentHint: "Un SMS ou un WhatsApp de SOS contient seulement le prénom, l’heure, le message de l’enfant et un lien vers la console (connexion requise) — jamais sa position ni de photo, car il s’affiche sur un écran verrouillé.",
        invalidPhone: "Numéro invalide : indiquez-le au format international (+33…), ou un numéro français à 10 chiffres.",
        addedNotVerifiable: "Numéro enregistré. Il pourra être vérifié (code reçu par SMS) dès que le relais sera configuré ; il apparaît déjà sur le bouton « Appeler » de l’enfant si vous l’avez choisi.",
        codeSent: "Code envoyé par {channel}. Saisissez-le ci-dessous (valable 10 minutes).",
        errors: {
          failed: "Échec, réessayez.",
          invalid_phone: "Numéro invalide.",
          invalid_label: "Indiquez le nom que verra l’enfant (« Papa », « Maman »…).",
          too_many: "Trois numéros au plus.",
          duplicate: "Ce numéro est déjà enregistré.",
          not_configured: "Le relais SMS / WhatsApp n’est pas encore configuré sur le serveur : le code ne peut pas être envoyé.",
          rate_limited: "Trop de demandes : réessayez dans une heure.",
          already_verified: "Ce numéro est déjà vérifié.",
          not_found: "Numéro introuvable.",
          expired: "Code expiré : demandez-en un nouveau.",
          too_many_attempts: "Trop d’essais : demandez un nouveau code.",
          wrong_code: "Code incorrect.",
          not_verified: "Vérifiez d’abord ce numéro.",
          forbidden: "Réglage réservé aux comptes parents.",
        },
        verified: "Numéro vérifié : il recevra les SOS sur les canaux cochés.",
        verifiedBadge: "Vérifié",
        unverifiedBadge: "À vérifier",
        codeLabel: "Code reçu",
        verify: "Vérifier",
        resend: "Renvoyer un code",
        test: "Envoyer un test",
        testSending: "Envoi…",
        testSent: "Test {channel} envoyé : vérifiez votre téléphone.",
        testPending: "Test {channel} en cours d’envoi… revenez dans un instant.",
        testFailed: "Le test {channel} n’a pas pu partir.",
        testNotVerified: "Vérifiez d’abord ce numéro.",
        testRateLimited: "Trop d’essais : réessayez dans une heure.",
        needsVerification: "à vérifier avant le premier envoi",
        off: "désactivé pour ce numéro",
        active: "actif — aucun envoi pour l’instant",
        lastSent: "actif — dernière livraison {ago}",
        lastFailed: "échec {ago} ({error})",
        showToChild: "Montrer à l’enfant (bouton « Appeler »)",
        showToChildHint: "Le téléphone de l’enfant affiche « Appeler {label} » sous son SOS.",
        saveFailed: "Réglage non enregistré, réessayez.",
        remove: "Retirer",
        removeLabel: "Retirer le numéro {label}",
      },
      language: {
        title: "Langue",
        sub: "Langue de la console sur cet appareil.",
      },
      // Rappel : ces réglages ne changent RIEN à ce qui est observé chez l'enfant.
      note: "Ces réglages ne changent que l’affichage de votre console et vos notifications : ni les données recueillies, ni ce que voit l’enfant dans « Mes données ».",
    },

    privacy: {
      cancel: "Annuler",
      deleting: "Suppression…",

      // Droit d'accès (export JSON).
      export: {
        title: "Exporter les données de {name} <muted>(droit d’accès)</muted>",
        intro: "Télécharge un fichier JSON (format de données standard, lisible par d’autres logiciels) avec toutes les données enregistrées pour cet enfant (métadonnées et agrégats — jamais le contenu de tiers). L’export est inscrit au journal d’audit.",
        preparing: "Préparation…",
        button: "Télécharger l’export (fichier JSON)",
        done: "Export téléchargé.",
      },

      // Politique de rétention (purge automatique).
      retention: {
        title: "Conservation des données <muted>(suppression automatique)</muted>",
        intro: "Les données anciennes sont supprimées automatiquement selon leur type, pour ne garder que le strict nécessaire (principe de minimisation du RGPD).",
        colData: "Donnée",
        colRetention: "Conservation",
        // Durée de conservation en jours (« j » = jours).
        days: "{days} jours",
        perChildDefault: "{days} jours (réglable par enfant)",
        rows: {
          locations: "Positions (localisation)",
          domainLog: "Journal des domaines (filtrage)",
          deviceState: "État de l’appareil (batterie/stockage)",
          callSmsMetadata: "Journal des appels (sans contenu)",
          zoneTransitions: "Entrées et sorties de zones",
          safetySignals: "Alertes de sécurité ado (calculées sur l’appareil)",
          alerts: "Alertes (batterie faible…)",
          screenTime: "Temps d’écran (agrégats quotidiens)",
          timeBonuses: "Bonus de temps accordés",
          commands: "Commandes envoyées à l’appareil",
          messaging: "Messagerie interne",
          sosEpisodes: "Épisodes SOS",
          auditLog: "Journal d’audit (traçabilité)",
        },
      },

      // Droit à l'effacement — un enfant. {name} = prénom de l'enfant, que le parent
      // doit ressaisir à l'identique pour confirmer (comparaison non traduite).
      deleteChild: {
        title: "Supprimer les données de {name} <muted>(droit à l’effacement)</muted>",
        intro: "Efface <b>définitivement</b> cet enfant et toutes ses données (positions, temps d’écran, messages, signaux…). Les autres membres de la famille ne sont pas affectés. Un téléphone de cet enfant en mode <b>Renforcé</b> quitte ce mode quand il reçoit l’effacement (il doit être allumé et connecté à Internet dans les 30 jours ; au-delà, seule une réinitialisation du téléphone retire l’application). <b>Action irréversible.</b>",
        button: "Supprimer cet enfant…",
        confirmPrompt: "Confirmation : saisissez le prénom <b>{name}</b> pour confirmer.",
        confirmLabel: "Saisissez « {name} » pour confirmer",
        confirmButton: "Confirmer la suppression définitive",
      },

      // Droit à l'effacement — toute la famille. {name} = nom du foyer, à ressaisir.
      deleteFamily: {
        title: "Supprimer toute la famille « {name} » <muted>(réservé au propriétaire)</muted>",
        intro: "Efface <b>définitivement</b> la famille entière : tous les enfants, appareils, règles et données. Seul le <b>propriétaire</b> du foyer peut le faire. Un téléphone en mode <b>Renforcé</b> quitte ce mode quand il reçoit l’effacement (il doit être allumé et connecté à Internet dans les 30 jours ; au-delà, seule une réinitialisation du téléphone retire l’application).<b> Action irréversible.</b>",
        button: "Supprimer toute la famille…",
        confirmPrompt: "Confirmation : saisissez le nom du foyer <b>{name}</b> pour confirmer.",
        confirmLabel: "Saisissez « {name} » pour confirmer",
        confirmButton: "Confirmer la suppression de la famille",
      },
    },
    family: {
      childrenTitle: "Enfants",
      noChildTitle: "Aucun enfant pour l’instant",
      noChildHint: "Ajoutez un profil, puis générez un code d’appairage pour son appareil.",
      noDevice: "Aucun appareil appairé.",
      // Badge d'un appareil appairé : {name} = nom/modèle, {mode} = libellé du mode.
      deviceBadge: "{name}\u00A0· {mode}",
      deviceBadgeRevoked: "{name}\u00A0· {mode} (révoqué)",
      childrenSubtitle: "Profils et appareils reliés à votre famille",
      childrenCount: { one: "{count} enfant", other: "{count} enfants" },
      devicesCount: { one: "{count} appareil appairé", other: "{count} appareils appairés" },
      noDevicePaired: "aucun appareil appairé",
      // {a} · {b} : résumé « 1 enfant · aucun appareil appairé »
      summary: "{children} · {devices}",
      age: { one: "{count} an", other: "{count} ans" },
      noDeviceTitle: "Aucun appareil appairé pour l’instant",
      noDeviceHint: "Installez l’application enfant sur l’appareil de {name}, ouvrez-la, puis saisissez le code d’appairage de 10 caractères (par exemple 7KQ2M-X9D4F) avant son expiration. L’appareil apparaîtra ici dès qu’il sera relié.",
      devicesTitle: "Appareils",
      // Retrait (révocation) d'un appareil par le parent : coupe l'accès immédiatement.
      deviceRevoke: "Retirer",
      deviceRevokeLabel: "Retirer l’appareil {name}",
      deviceRevokeConfirm: "Retirer « {name} » ? Il perdra immédiatement tout accès aux données de {child}. Pour le réutiliser, il faudra l’appairer à nouveau avec un nouveau code.",
      // Appareil en mode Renforcé (app propriétaire de l'appareil) : le retrait le fait
      // sortir DÉFINITIVEMENT de ce mode.
      deviceRevokeConfirmReinforced: "Retirer « {name} » ? Il perdra immédiatement tout accès aux données de {child}. Ce téléphone est en mode Renforcé : il quitte ce mode DÉFINITIVEMENT dès qu’il reçoit le retrait — l’application rend son statut de propriétaire de l’appareil et redevient désinstallable. Un nouvel appairage avec un nouveau code ne rétablit pas le mode Renforcé : il faudra refaire toute son installation (réinitialisation du téléphone comprise). Pour recevoir ce retrait, le téléphone doit être allumé et connecté à Internet dans les 30 jours ; au-delà, il reste dans ce mode et l’application ne pourra être retirée qu’en réinitialisant le téléphone.",
      deviceRevokeConfirmButton: "Retirer l’appareil",
      deviceRevokeCancel: "Annuler",
      // Mode d'appareil (valeurs de l'enum DeviceMode).
      deviceMode: {
        standard: "Standard",
        reinforced: "Renforcé",
        // Renforcé choisi à l'appairage, mais l'app n'est pas propriétaire de l'appareil.
        reinforced_inactive: "Renforcé demandé — non actif sur le téléphone",
      },

      // Journal d'audit : <muted>…</muted> = précision atténuée.
      auditTitle: "Journal d’audit",
      auditSubtitle: "Transparence : chaque action est tracée",
      auditEmpty: "Aucune activité.",

      addChild: {
        nameLabel: "Prénom de l’enfant",
        namePlaceholder: "Prénom",
        birthLabel: "Date de naissance",
        submit: "Ajouter l’enfant",
        title: "Ajouter un enfant",
        birthHint: "La date de naissance adapte automatiquement les protections à l’âge de l’enfant (profil « jeune enfant » / « préado » / « ado »). Elle est facultative.",
      },

      pairing: {
        modeStandard: "Standard",
        modeReinforced: "Renforcé (appareil dédié)",
        generate: "Générer un code d’appairage",
        title: "Appairage de l’appareil",
        hint: "Un code à usage unique de 10 caractères (chiffres et lettres) relie l’appli enfant à cette famille.",
        modeLabel: "Mode",
        kicker: "Code d’appairage",
        // {time} = heure d'expiration (« 10:42 »).
        expiresAt: "Expire à {time} · usage unique",
        copy: "Copier",
        copied: "Copié",
        copyAria: "Copier le code d’appairage",
        copiedAnnounce: "Code d’appairage copié dans le presse-papiers.",
        copyFallback: "Copie impossible ici : sélectionnez le code pour le copier.",
        expired: "Code expiré — générez-en un nouveau.",
        // Sous le code : la saisie sur l'appareil enfant est tolérante (normalisée par le serveur).
        inputHelp: "10 caractères · tiret, espaces et minuscules acceptés à la saisie",
      },
    },
    messages: {
      // {name} = prénom de l'enfant.
      title: "Conversation avec {name}",
      // Annonce (lecteur d'écran) d'un nouveau message reçu de l'enfant.
      newFromChild: "Nouveau message de {name} : {body}",
      intro: "Messagerie interne, visible par l’enfant. On n’accède jamais à ses autres applications de messagerie.",
      emptyTitle: "Aucun message",
      emptyHint: "Écrivez un premier mot — il apparaîtra sur l’appareil de l’enfant.",
      // Horodatage d'un message du parent déjà lu par l'enfant ; {date} = date/heure.
      sentAtRead: "{date} · lu",
      placeholder: "Écrire un message…",
      send: "Envoyer",
    },
    overview: {
      tiles: {
        screenTimeToday: "Temps d’écran aujourd’hui",
        installedApps: "Applications installées",
        battery: "Batterie",
        // Niveau de batterie en pourcentage.
        batteryValue: "{level}",
        freeStorage: "Stockage libre",
        charging: "En charge",
        notCharging: "Pas en charge",
        // {app} = nom de l'application ; {date} = date courte.
        lastInstalled: "Dernière installée : {app} · {date}",
      },
      last7Days: "7 derniers jours",
      noScreenTimeTitle: "Pas encore de données de temps d’écran",
      noScreenTimeHint: "Elles apparaîtront après l’activation de l’accès à l’usage sur l’appareil.",
      todayByCategory: "Aujourd’hui par catégorie",
      // Sous-titre au centre de l'anneau, sous la durée totale du jour.
      donutToday: "aujourd’hui",
      noActivityToday: "Aucune activité aujourd’hui",
      topAppsToday: "Applications les plus utilisées aujourd’hui",
      tilesLabel: "Indicateurs du jour",
      topAppsSubtitle: "Durées cumulées, sans aucun contenu consulté",
      seeAllApps: "Toutes les applications",
      categorySubtitle: "Répartition du temps d’écran",
      donutTotal: "au total",
      // {avg} = durée moyenne formatée (« 2 h 06 »)
      averagePerDay: "Temps d’écran quotidien · moyenne {avg} par jour",
      legend: {
        today: "Aujourd’hui",
        previousDays: "Jours précédents",
        overLimit: "Limite dépassée",
        dailyLimit: "Limite quotidienne",
      },
      // {value} = limite formatée (« 2 h 30 ») ; affichée à côté de la ligne.
      // <l>…</l> = mot mis sur sa propre ligne, au-dessus de la valeur.
      limitLabel: "<l>Limite</l> {value}",
      limitExceeded: {
        one: "{count} jour au-delà de la limite actuelle sur ces 7 jours (bonus non comptés).",
        other: "{count} jours au-delà de la limite actuelle sur ces 7 jours (bonus non comptés).",
      },
      limitNeverExceeded: "Aucun jour au-delà de la limite actuelle sur ces 7 jours.",
      // Tendance : aujourd'hui (jusqu'ici) par rapport à hier (journée entière).
      trend: {
        less: "−{duration} par rapport à hier",
        more: "+{duration} par rapport à hier",
        same: "Autant qu’hier",
        caption: "aujourd’hui jusqu’ici, hier en journée entière",
      },
      transparency: {
        title: "Supervision active et visible sur l’appareil de {name}",
        titleNoDevice: "Aucun appareil relié pour {name} : rien n’est collecté",
        subtitle: "{name} voit à tout moment ce qui est partagé avec vous.",
        youSee: "Vous voyez",
        youNeverSee: "Vous ne voyez jamais",
        // MÊME liste, dans le même ordre, que « Mes données » côté enfant (app enfant,
        // strings.xml : une clé see.* par ligne shared_*, une clé never.* par élément
        // de never_shared). Toute modification se fait des DEUX côtés.
        see: {
          usage: "Le temps passé et le nombre d’ouvertures par application et par jour, avec l’heure de dernière utilisation et le type d’application",
          inventory: "La liste des applications installées : leur nom, leur type, leur date d’installation, et quand une application apparaît ou disparaît",
          device: "Le modèle de l’appareil, sa batterie, son stockage et l’état des autorisations de l’appli",
          location: "La position selon le mode choisi (périodique, quand vous demandez où il ou elle est, et quand la batterie est presque vide) : sur une carte, avec la date, l’heure, la précision et la batterie à ce moment-là, le trajet d’une journée, et une alerte de batterie faible",
          sos: "La position en direct pendant un SOS déclenché par l’enfant, même si le partage de position est désactivé",
          zones: "Les arrivées dans les zones (et les départs si vous les avez choisis), si les alertes de zones sont activées — même quand le partage de position est désactivé",
          calls: "Le journal des appels, s’il est activé : sens, date, durée et un code à la place du numéro (« Numéro masqué » si l’appelant le cache) — jamais ce qui a été dit",
          filter: "Le filtrage web : nom, catégorie et heure des sites bloqués et des recherches rendues plus sûres — et de chaque site visité si vous activez ce journal — et si le filtrage est actif ou coupé, et depuis quand ; jamais les pages ni leur contenu",
          safety: "Les alertes de sécurité (préado et ado) : catégorie, gravité, appli concernée, nombre et heure, calculées sur l’appareil — jamais le texte ; ainsi que l’état de l’analyse et les pauses",
          requests: "Ses demandes de temps supplémentaire",
          messages: "La lecture de vos messages et la bonne réception de vos actions (pause, sonnerie, demande de position…)",
          export: "Un export de toutes ces informations dans un fichier",
          retention: "Ces informations pendant une durée limitée, puis effacement automatique : en général de 1 mois à 1 an selon le type ; positions et sites visités : la durée que vous choisissez, jusqu’à 1 an. La liste des applis et les demandes restent tant que son profil existe (vous pouvez tout effacer en supprimant son profil)",
        },
        never: {
          content: "Le contenu de ses messages et de ses appels (hors messagerie de l’appli)",
          contacts: "Le nom de ses contacts",
          notifications: "Le texte des notifications",
          pages: "Les pages web consultées",
          passwords: "Les mots de passe",
          media: "L’image de l’écran, de la caméra ou du micro",
        },
        sameList: "{name} voit cette même liste dans « Mes données » sur son appareil, ajustée à vos réglages et à ses autorisations.",
        link: "Voir la page Confidentialité",
      },
      storage: {
        title: "Stockage de l’appareil",
        // {used}, {total}, {free} = tailles déjà formatées (« 12 Go »).
        used: "{used} utilisés sur {total}",
        free: "{free} libres",
      },
    },
    screenTime: {
      // Période d'analyse (boutons 7 / 30 jours, sous-titre de l'anneau).
      periodDays: { one: "{count} jour", other: "{count} jours" },
      tiles: {
        // {days} = durée de la période (« j » = jours).
        total: "Temps total ({days} jours)",
        averagePerDay: "Moyenne par jour",
        appLaunches: "Ouvertures d’apps",
      },
      dailyTrend: "Tendance quotidienne",
      noDataInPeriod: "Aucune donnée sur la période",
      byCategory: "Répartition par catégorie",
      noActivity: "Aucune activité",
      topApps: "Top applications",
    },
    applications: {
      emptyTitle: "Aucune application inventoriée",
      emptyHint: "L’inventaire (apps installées) remonte depuis l’appareil enfant une fois la supervision active.",
      // {count} = nombre d'applications listées ; <muted>…</muted> = partie atténuée.
      listTitle: "Applications <muted>({count})</muted>",
      // Sous-titre de la liste : période du temps affiché.
      listPeriod: { one: "Temps d’usage sur {count} jour", other: "Temps d’usage sur {count} jours" },
      searchPlaceholder: "Rechercher une application…",
      // Ligne de méta d'une app système : {category} = catégorie de l'app.
      categorySystem: "{category} · système",
      noMatch: "Aucune application ne correspond.",
      detail: {
        systemApp: "Application système",
        installedOn: "Installée le {date}",
        time: { one: "Temps ({count} jour)", other: "Temps ({count} jours)" },
        launches: { one: "Ouvertures ({count} jour)", other: "Ouvertures ({count} jours)" },
        usage: { one: "Usage du dernier jour", other: "Usage des {count} derniers jours" },
        noUsage: "Pas d’usage mesuré sur la période.",
        lastUsed: "Dernière utilisation : {date}",
      },
    },
    calls: {
      // Bandeau de transparence : <b>…</b> = en gras, <muted>…</muted> = texte atténué.
      notice: "<b>Métadonnées uniquement.</b> <muted>Qui (numéro jamais stocké en clair), quand et combien de temps — jamais le contenu des appels, qui n’est ni écouté ni enregistré. Ces informations sont aussi visibles par l’enfant.</muted>",
      emptyTitle: "Aucune métadonnée d’appel",
      emptyHint: "Cette fonction est facultative et sensible. Elle est désactivée par défaut dans l’app enfant et n’est collectée qu’avec le consentement explicite.",
      tiles: {
        incoming: "Entrants",
        outgoing: "Sortants",
        unanswered: "Manqués / rejetés",
        totalDuration: "Durée totale",
      },
      // {total} = nombre total d'événements ; <muted>…</muted> = partie atténuée.
      logTitle: "Journal des appels <muted>(sans contenu · {total} au total)</muted>",
      columns: {
        direction: "Sens",
        counterparty: "Correspondant",
        duration: "Durée",
        date: "Date",
      },
      // Sens d'un appel (valeurs de l'enum CommDirection).
      direction: {
        incoming: "Entrant",
        outgoing: "Sortant",
        missed: "Manqué",
        rejected: "Rejeté",
        blocked: "Bloqué",
      },
      // Appel réellement anonyme (aucun identifiant).
      hiddenNumber: "Numéro masqué",
      // {id} = identifiant masqué STABLE du correspondant (préfixe de hash) — jamais le numéro.
      counterpartyWithId: "Correspondant · {id}",
    },
    charts: {
      // aria-label du graphique en anneau ; {total} = total déjà formaté (ex. « 2 h 35 »).
      donutAriaLabel: "Répartition : total {total}",
      // Infobulles au survol : <k>…</k> = libellé atténué, <v>…</v> = valeur mise en avant.
      tooltip: "<k>{label} · </k><v>{value}</v>",
      tooltipWithPercent: "<k>{label} · </k><v>{value}</v><k> ({pct})</k>",
      noData: "Aucune donnée.",
      // Description accessible d'un histogramme : liste « libellé : valeur ».
      point: "{label} : {value}",
      pointSeparator: " ; ",
    },
  },

  // Actions du journal d'audit → phrases lisibles.
  // -------------------------------------------------------------------------
  // LOT 14 — Bandeau SOS affiché sur TOUTES les pages tant qu'un SOS est ouvert.
  // -------------------------------------------------------------------------
  sosAlarm: {
    title: "SOS de {name}",
    unknownChild: "votre enfant",
    triggered: "Déclenché {ago}.",
    acked: "Vous avez répondu « Aide en route ».",
    ackedByOther: "Un autre parent a répondu « Aide en route ».",
    // Affichage chez l'enfant : confirmé seulement sur un écran ALLUMÉ. {time} = heure.
    ackShown: "Il est apparu sur l’écran allumé de {name} à {time}.",
    ackPending: "Pas encore confirmé sur l’écran allumé de {name} : si vous le pouvez, appelez aussi {name}.",
    // {duration} = durée de suivi du SOS par l'app de l'enfant (« 2 h »).
    notFollowed: "Ce SOS date de plus de {duration} : le téléphone ne le suit plus, appelez {name}.",
    // Annonces aux lecteurs d'écran (changement d'état d'un SOS).
    ackedAnnounce: "SOS de {name} : vous avez répondu « Aide en route ».",
    ackedByOtherAnnounce: "SOS de {name} : un autre parent a répondu « Aide en route ».",
    endedAnnounce: "Le SOS de {name} est terminé.",
    regionLabel: "SOS en cours",
    open: "Voir le SOS",
    mute: "Couper le son",
    unmute: "Remettre le son",
    soundBlocked: "Le navigateur bloque le son tant que vous n’avez pas touché la page.",
    enableSound: "Activer le son",
    // Titre de l'onglet tant qu'un SOS est ouvert.
    tabTitle: "🆘 SOS de {name}",
  },

  // -------------------------------------------------------------------------
  // LOT 14 — Texte des NOTIFICATIONS (affichées par le service worker, y compris
  // sur un écran verrouillé) : sobre, jamais de position ni de détail.
  // {name} = prénom de l'enfant.
  // -------------------------------------------------------------------------
  push: {
    fallbackName: "votre enfant",
    title: {
      sos: "SOS de {name}",
      sos_ended: "SOS de {name} terminé",
      message: "Message de {name}",
      zone_enter: "{name} : arrivée dans une zone",
      zone_exit: "{name} : sortie d’une zone",
      request: "Demande de {name}",
      low_battery: "{name} : batterie faible",
      protection_off: "{name} : une protection est désactivée",
      wellbeing: "{name} : alerte de bien-être",
      new_app: "{name} : nouvelle application",
      device_silent: "{name} : téléphone silencieux",
      device_removed: "{name} : appareil retiré",
    },
    body: "Ouvrez la console pour voir le détail.",
    sosBody: "Ouvrez la console tout de suite.",
    genericTitle: "Nouvelle alerte",
    testTitle: "Notification d’essai",
    testBody: "Les alertes arrivent bien sur cet appareil.",
  },

  audit: {
    fallback: "Action",
    actions: {
      family_created: "Famille créée",
      pairing_code_created: "Code d’appairage généré",
      device_enrolled: "Appareil appairé",
      device_revoked: "Appareil retiré",
      rgpd_export: "Export des données (RGPD)",
      rgpd_delete_child: "Suppression d’un profil enfant (RGPD)",
      rgpd_delete_family: "Suppression de la famille (RGPD)",
    },
  },

  // Ressources d'aide (V12) — services FRANÇAIS : à adapter par pays/langue.
  helpResources: {
    r3018: { contact: "3018 (appel/chat)", desc: "Cyberharcèlement et violences numériques (e-Enfance). Gratuit, anonyme." },
    r3114: { contact: "3114 (24 h/24)", desc: "Souffrance psychique et prévention du suicide. Écoute par des soignants." },
    pharos: { contact: "internet-signalement.gouv.fr", desc: "Signalement officiel de contenus et comportements illicites en ligne." },
  },
} as const;

export default fr;
