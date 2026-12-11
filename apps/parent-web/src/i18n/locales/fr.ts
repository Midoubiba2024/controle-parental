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
    // Bouton qui ferme le message affiché en haut de la console.
    flashClose: "Fermer le message",
    footerTagline: "Contrôle parental transparent.",
    footerPrivacy: "Jamais le contenu de ses messages, appels ou pages web — seulement ce qui est listé dans « Mes données ».",
    // Pied de barre latérale et de l'écran de connexion (phrase de transparence).
    footerNote: "Contrôle parental transparent. Jamais le contenu de ses messages, appels ou pages web — seulement ce qui est listé dans « Mes données ».",
    // LOT 24 — numéro de version de la console, en pied du menu (même numérotation que l'appli enfant).
    consoleVersion: "Console v{build}",
    consoleVersionDated: "Console v{build} · {date} {time}",
    consoleVersionDev: "Console : version de développement",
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
    // LOT 17 : {time} = heure prévue du prochain relevé (« 14:35 »).
    deviceFreshnessNext: "Appareil de {name} · relevé {ago} · prochain vers {time}",
    // LOT 17 : le relevé attendu n'est pas arrivé ; {interval} = « 15 min », « 2 h ».
    deviceFreshnessLate: "Appareil de {name} · relevé {ago} · en retard (prévu toutes les {interval})",
    // LOT 17 : « Actualiser maintenant » (relevé complet immédiat, par le canal des commandes).
    refresh: {
      button: "Actualiser maintenant",
      buttonShort: "Actualiser",
      sending: "Demande envoyée au téléphone…",
      waiting: "En attente du téléphone (moins de 30 secondes en général)…",
      done: "Relevé reçu : les données sont à jour.",
      timeout: "Pas encore de réponse du téléphone (éteint, sans réseau ou supervision arrêtée). Le relevé arrivera dès qu’il se reconnectera.",
      sendFailed: "Demande non envoyée. La mise à jour du serveur n’est peut-être pas encore appliquée : réessayez plus tard.",
      failed: "Le téléphone n’a pas pu envoyer son relevé.",
      // Revue N1 : échecs propres à « Actualiser maintenant ».
      supervision_not_visible: "Rien n’a été relevé : la notification de supervision est coupée sur le téléphone. Seul l’état des autorisations a été envoyé.",
      supervision_stopped: "Rien n’a été relevé : la supervision est arrêtée sur le téléphone (l’enfant doit rouvrir l’application). Seul l’état des autorisations a été envoyé.",
    },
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
    // Pastille de « Famille » : notes d'âge non lues (LOT 15).
    familyNotices: { one: "{count} note à lire", other: "{count} notes à lire" },
    noticesBanner: { one: "Une note importante vous attend dans la page Famille (âge, position ou fin de supervision).", other: "{count} notes importantes vous attendent dans la page Famille (âge, position ou fin de supervision)." },
    noticesBannerAction: "Voir les notes",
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
      body: "Sur l’appareil : <b>{labels}</b>. Une autorisation nécessaire a été retirée. Demandez à l’enfant de la réactiver depuis l’onglet « Réglages » de son appli (rien n’est caché — l’app reste visible et transparente).",
      separator: " · ",
      // LOT 17 (#37) : jamais accordée depuis l'appairage — installation en cours, pas un retrait.
      pendingTitle: "Installation en cours",
      pendingBody: {
        one: "Il reste {count} autorisation à accorder sur le téléphone : <b>{labels}</b>. L’enfant peut le faire depuis son écran « Mes données ».",
        other: "Il reste {count} autorisations à accorder sur le téléphone : <b>{labels}</b>. L’enfant peut le faire depuis son écran « Mes données ».",
      },
      // LOT 17 : état affiché ancien ; {age} = « 47 min », « 2 h ».
      stale: "État relevé il y a {age} : il a peut-être changé depuis.",
    },
    // LOT 21 — heure du téléphone de l'enfant fortement changée depuis l'appairage.
    clockShift: {
      title: "L’heure du téléphone a été changée",
      // {duration} = durée déjà formatée (« 3 heures »).
      // Décalage NET mesuré par le téléphone depuis l'heure qu'il affichait À L'APPAIRAGE : ce
      // n'est pas une comparaison avec l'heure exacte (relecture du LOT 21, constat 6).
      ahead: "Depuis l’appairage, elle a été avancée de {duration} au total, par rapport à l’heure qu’affichait le téléphone à l’appairage (pas forcément l’heure exacte). Android a décalé d’autant l’historique d’utilisation : par prudence, le temps d’écran qui pourrait dater d’avant l’appairage ou d’une coupure n’est pas compté, il peut paraître plus faible.",
      behind: "Depuis l’appairage, elle a été reculée de {duration} au total, par rapport à l’heure qu’affichait le téléphone à l’appairage (pas forcément l’heure exacte). Android a décalé d’autant l’historique d’utilisation : par prudence, le temps d’écran qui pourrait dater d’avant l’appairage ou d’une coupure n’est pas compté, il peut paraître plus faible.",
      minutes: { one: "{count} minute", other: "{count} minutes" },
      hours: { one: "{count} heure", other: "{count} heures" },
      days: { one: "{count} jour", other: "{count} jours" },
    },
    createFamily: {
      title: "Créer une famille",
      namePlaceholder: "Nom du foyer",
      submit: "Créer la famille",
    },
  },

  // LOT 17 — choix d'une fréquence (relevés, position périodique).
  cadence: {
    everyMinutes: { one: "Chaque minute", other: "Toutes les {count} min" },
    everyHours: { one: "Toutes les heures", other: "Toutes les {count} h" },
    option: "{every} · consommation {level}",
    summary: "{every} · consommation {level}.",
    consumption: { low: "faible", medium: "moyenne", high: "élevée" },
    custom: "Personnalisé…",
    customLabel: "Nombre de minutes ({min} à {max})",
    apply: "Appliquer",
    invalid: "Saisissez un nombre entier de minutes entre {min} et {max}.",
    batteryWarning: "Moins de 5 minutes : la batterie du téléphone sera nettement plus sollicitée.",
    short: { minutes: "{count} min", hours: "{count} h" },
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
      // Vrai depuis le LOT 15 : réglages, commandes et ouverture des pages sensibles.
      audit: "Vos règles, vos commandes et l’ouverture des pages sensibles depuis cette console sont inscrites dans un journal.",
    },
    // Variante courte des points (petits écrans, < 480 px) : une ligne chacun.
    pointsShort: {
      visible: "Toujours visible sur son appareil",
      metadata: "Jamais le contenu",
      audit: "Règles et commandes journalisées",
    },
    signInSubtitle: "Connectez-vous à votre espace parent.",
    signUpSubtitle: "Créez votre compte parent.",
    // LOT 22 : inscriptions sur invitation (hook serveur « Before User Created », 0075).
    signUpInviteOnly: "La création de compte est réservée aux adultes invités par un parent de la famille : utilisez l’adresse e-mail indiquée dans l’invitation.",
    showPassword: "Afficher le mot de passe",
    hidePassword: "Masquer le mot de passe",
    // Mot de passe oublié (LOT 15).
    forgotLink: "Mot de passe oublié ?",
    forgotSubtitle: "Recevez par e-mail un lien pour choisir un nouveau mot de passe.",
    forgotSubmit: "Envoyer le lien",
    // Même message que le compte existe ou non (on ne révèle pas qui a un compte).
    forgotSent: "Si un compte existe pour cette adresse, un e-mail vient de partir. Ouvrez le lien qu’il contient pour choisir un nouveau mot de passe. Pensez à regarder dans les courriers indésirables.",
    backToSignIn: "Retour à la connexion",
    confirmPassword: "Confirmer le mot de passe",
    passwordHint: "Au moins {min} caractères. Une phrase facile à retenir est un bon choix.",
    linkExpired: "Ce lien a expiré ou a déjà été utilisé. Demandez-en un nouveau.",
    passwordIssue: {
      tooShort: "Le mot de passe doit compter au moins {min} caractères.",
      mismatch: "Les deux mots de passe ne sont pas identiques.",
      sameAsEmail: "Le mot de passe ne doit pas être votre adresse e-mail.",
    },
  },

  // Écrans de sécurité du compte (LOT 15) : double authentification, nouveau mot de passe.
  auth: {
    signOut: "Se déconnecter",
    // Confirmation d'identité juste avant une suppression (compte, enfant, famille).
    reauth: {
      introPassword: "Par sécurité, confirmez votre identité avec votre mot de passe juste avant la suppression.",
      introCode: "Par sécurité, confirmez votre identité avec un nouveau code à 6 chiffres de votre application juste avant la suppression.",
      password: "Mot de passe actuel",
      unavailable: "Impossible de vérifier votre identité pour l’instant. Rechargez la page, puis recommencez.",
    },
    codeLabel: "Code à 6 chiffres",
    challenge: {
      title: "Vérification en deux étapes",
      intro: "Ouvrez votre application de codes sur votre téléphone et saisissez le code à 6 chiffres affiché pour cette console.",
      submit: "Vérifier",
      lostPhone: "Je n’ai plus accès à mon application de codes",
    },
    recovery: {
      // Exemple de code (10 caractères en 2 groupes), affiché dans les champs de saisie.
      placeholder: "7KQ2M-X9D4F",
      title: "Utiliser un code de secours",
      intro: "Saisissez l’un des codes de secours que vous avez notés en activant la double authentification. Un code ne sert qu’une fois.",
      consequence: "La double authentification sera ensuite retirée de votre compte : votre mot de passe suffira de nouveau. Pensez à la réactiver.",
      label: "Code de secours (10 caractères)",
      submit: "Utiliser ce code",
      back: "Revenir au code à 6 chiffres",
      noCodesTitle: "Vous n’avez plus vos codes de secours ?",
      noCodesBody: "Seule la personne qui administre le service (celle qui a installé cette console pour votre famille) peut alors retirer la double authentification de votre compte. Vos données ne sont pas perdues. Un autre propriétaire de la famille garde son propre accès.",
      done: "Code accepté. La double authentification a été retirée de votre compte.",
      retryIn: { one: "Trop d’essais. Réessayez dans {count} minute.", other: "Trop d’essais. Réessayez dans {count} minutes." },
    },
    reset: {
      title: "Nouveau mot de passe",
      intro: "Choisissez le nouveau mot de passe de votre compte parent.",
      mfaFirst: "Votre compte est protégé par la double authentification : saisissez d’abord votre code à 6 chiffres.",
      newLabel: "Nouveau mot de passe",
      submit: "Enregistrer le mot de passe",
      done: "Mot de passe modifié.",
      cancel: "Annuler et se déconnecter",
    },
    offer: {
      title: "Protégez l’accès à votre console",
      intro: "Votre compte donne accès aux informations de votre enfant, et à sa position si vous choisissez de l’activer. Avec la double authentification, un mot de passe volé ne suffit plus : il faut aussi un code affiché par votre téléphone.",
      point1: "Deux minutes suffisent, avec une application gratuite.",
      point2: "Des codes de secours vous évitent de rester bloqué si vous perdez votre téléphone.",
      point3: "Une fois activée, elle est exigée à chaque connexion, y compris par le serveur.",
      start: "Activer maintenant",
      later: "Plus tard",
      laterHint: "Vous pourrez l’activer à tout moment dans Réglages. Un rappel restera affiché.",
      requiredIntro: "Pour ce service, la double authentification est obligatoire : activez-la pour ouvrir la console. Elle protège l’accès aux informations de votre enfant : un mot de passe volé ne suffit plus.",
    },
    setup: {
      title: "Activer la double authentification",
      step1Title: "1. Installez une application de codes",
      step1Body: "Sur votre téléphone, par exemple Google Authenticator, Microsoft Authenticator, 2FAS ou Aegis. Si vous en utilisez déjà une, passez à l’étape 2.",
      step2Title: "2. Scannez ce QR code",
      step2Body: "Dans l’application, choisissez « Ajouter un compte », puis visez l’image ci-dessous.",
      qrAlt: "QR code à scanner avec votre application de codes",
      // Lien otpauth:// : utile quand la console est ouverte sur le téléphone même.
      openApp: "Sur ce téléphone ? Ouvrir dans l’application de codes",
      manualLabel: "Impossible de scanner ? Saisissez cette clé dans l’application :",
      copyKey: "Copier la clé",
      step3Title: "3. Saisissez le code affiché par l’application",
      verify: "Activer",
      cancel: "Annuler",
      preparing: "Préparation…",
      codesTitle: "Notez vos codes de secours",
      codesIntro: "Si vous perdez votre téléphone, un de ces codes vous rendra l’accès. Chaque code ne sert qu’une fois. Ils ne seront plus jamais affichés : notez-les ou imprimez-les, et rangez-les à l’abri (pas seulement sur ce téléphone).",
      codesUnavailable: "La double authentification est activée, mais les codes de secours n’ont pas pu être créés. Vous pourrez les créer dans Réglages.",
      copy: "Copier",
      copied: "Copié",
      download: "Télécharger",
      // Contenu du fichier texte téléchargé.
      fileTitle: "Codes de secours — console parent (double authentification)",
      fileNote: "Chaque code ne sert qu’une fois. Conservez ce document à l’abri.",
      // {date} = date du jour (AAAA-MM-JJ).
      fileName: "codes-de-secours-{date}.txt",
      confirmSaved: "J’ai noté mes codes de secours en lieu sûr",
      finish: "Terminer",
    },
    banner: {
      text: "Votre compte n’est protégé que par un mot de passe.",
      action: "Activer la double authentification",
    },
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
    // LOT 22 : refus du hook serveur (aucune invitation vivante pour cette adresse).
    signupClosed: "Les inscriptions sont réservées aux adultes invités par un parent de la famille. Demandez une invitation, puis créez votre compte avec l’adresse e-mail indiquée.",
    captchaFailed: "Vérification anti-robot échouée : réessayez.",
    userBanned: "Ce compte est bloqué.",
    // LOT 15 — compte, famille, consentements.
    mfaRequired: "Vérification en deux étapes requise : reconnectez-vous et saisissez votre code à 6 chiffres.",
    mfaCodeInvalid: "Code incorrect ou expiré. Vérifiez l’heure de votre téléphone et réessayez avec le code affiché.",
    mfaNetworkChanged: "Votre connexion a changé de réseau pendant la vérification (Wi-Fi ou données mobiles). Réessayez sans changer de réseau.",
    mfaNotEnabled: "La double authentification n’est pas activée sur ce compte.",
    reauthCodeInvalid: "Ce code est incorrect ou a expiré. Recommencez pour en recevoir un nouveau.",
    reauthNeeded: "Par sécurité, déconnectez-vous, reconnectez-vous, puis recommencez.",
    adultAccountRequired: "Cette action est réservée au compte d’un adulte.",
    ownerRequired2: "Seul le propriétaire de la famille peut faire cela.",
    invalidEmail: "Adresse e-mail invalide.",
    invalidRole: "Rôle invalide.",
    alreadyMember: "Cette personne fait déjà partie de la famille.",
    tooManyInvitations: "Trop d’invitations en cours : annulez-en une ou attendez son expiration.",
    lastOwner: "Une famille doit toujours garder un propriétaire. Nommez d’abord un autre propriétaire.",
    inviteCodeInvalid: "Code d’invitation invalide. Vérifiez la saisie, et que vous êtes connecté avec l’adresse e-mail qui a été invitée.",
    inviteCodeExpired: "Cette invitation a expiré ou a été annulée. Demandez-en une nouvelle.",
    inviteCodeUsed: "Cette invitation a déjà été utilisée.",
    recoveryCodeInvalid: "Code de secours incorrect.",
    tooManyAttempts: "Trop d’essais. Réessayez dans un quart d’heure.",
    tooManyRequests: "Trop de demandes. Réessayez plus tard.",
    familyDecisionRequired: "Choisissez d’abord ce que devient chaque famille dont vous êtes le seul propriétaire.",
    attestationRequired: "Avant d’appairer un appareil, confirmez que vous exercez l’autorité parentale et que l’enfant est informé (page Famille).",
    invalidBirthDate: "Date de naissance invalide.",
    childIsAdult: "Cette personne est majeure : elle ne peut pas être supervisée.",
    supervisionEnded: "La supervision de cet enfant est terminée (18 ans).",
    wellbeingNotAllowed: "L’analyse de bien-être n’est pas proposée pour un jeune enfant.",
    familyMismatch: "Cet enfant ou cet appareil n’appartient pas à cette famille : l’action est refusée.",
    commandImmutable: "Une commande déjà envoyée ne peut plus être modifiée. Annulez-la, puis envoyez-en une nouvelle.",
    nameTaken: "Ce nom est déjà porté par un autre adulte de la famille : choisissez-en un autre.",
    birthDateRequired: "La date de naissance est nécessaire : elle adapte les protections à l’âge et arrête la supervision à 18 ans. Elle peut être corrigée, pas effacée.",
    fullHistoryNotAllowed: "Le journal de tous les sites visités n’est pas proposé pour un jeune enfant : seuls les sites bloqués sont notés.",
    noteRequired: "Expliquez votre réponse en quelques mots.",
    alreadyHandled: "Cette demande a déjà reçu une réponse.",
    deviceRequired: "Cette action se fait depuis l’appareil de l’enfant.",
    alreadyPending: "Une demande du même type attend déjà une réponse.",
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
        refresh_report: "Actualisation du relevé",
        update_app: "Mise à jour de l’application",
        ring_stop: "Arrêt de la sonnerie",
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
        messageHint: "Par exemple : « À table ! ». Écrit avant « Pause » ou « Verrouiller », il part juste après, dans un message séparé qui a son propre compte rendu.",
        messageLevel: "Comment l’afficher sur le téléphone",
        messageLevels: {
          important: "Important",
          normal: "Normal",
        },
        messageLevelHints: {
          important: "En grand au milieu de l’écran, avec un son court (même en silencieux), et un bouton « J’ai lu » : vous voyez quand l’enfant l’a lu. Écran éteint, il s’affiche par-dessus l’écran verrouillé si l’autorisation « Notifications plein écran » est accordée sur le téléphone (sur Android 14 et plus, l’enfant l’accorde avec le bouton « Autoriser » de la carte ou de la notification du message ; sinon, une notification prioritaire), sans le texte tant que le téléphone n’est pas déverrouillé. Il n’est jamais posé par-dessus certains écrans du téléphone (urgence, SOS) : il s’affiche alors plus tard, jusqu’à 2 minutes après. Au plus un son toutes les 5 minutes.",
          normal: "Dans une notification, comme les autres applications (son habituel, discret en silencieux).",
        },
        readAt: "Lu à {time}",
        notReadYet: "Pas encore lu",
        readLegacy: "Affiché en notification : l’application de l’enfant est à mettre à jour pour l’affichage en grand et « J’ai lu ».",
        readFallback: "Affiché en simple notification : l’affichage en grand n’a pas pu être préparé sur le téléphone (stockage sécurisé indisponible). Pas de « J’ai lu » pour ce message.",
        ringStop: "Arrêter la sonnerie",
        ringState: {
          ringing: "Le téléphone sonne…",
          child_button: "Sonnerie arrêtée par l’enfant.",
          child_key: "Sonnerie arrêtée par l’enfant (bouton du téléphone).",
          parent: "Sonnerie arrêtée par vous.",
          timeout: "Sonnerie arrêtée seule après 1 minute.",
          other: "Sonnerie arrêtée.",
          ended: "Sonnerie terminée (elle s’arrête toute seule au bout d’une minute).",
        },
        send: "Envoyer",
        pauseDuration: "Durée de la pause",
        pauseUntilResume: "Jusqu’à « Reprendre »",
        pauseMinutes: { one: "{count} minute", other: "{count} minutes" },
        pauseDurationHint: "La pause se termine toute seule à la fin de la durée, même si le téléphone n’a plus de réseau.",
        ringHint: "« Faire sonner » : le téléphone sonne jusqu’à une minute, même en silencieux ou en vibreur. Il ne sonne pas quand le téléphone est occupé (appel ou écran d’urgence, et jusqu’à 2 minutes après), quand la supervision est arrêtée, ni quand « Ne pas déranger » coupe les alarmes. Un grand bouton « Arrêter la sonnerie » s’affiche sur le téléphone (par-dessus l’écran verrouillé si l’écran était éteint et que l’autorisation « Notifications plein écran » est accordée sur le téléphone ; sinon la notification « Arrêter la sonnerie ») ; un bouton de volume l’arrête aussi, et vous pouvez l’arrêter d’ici.",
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
          notifications_off: "Message non affiché : les notifications sont coupées sur le téléphone. Utilisez l’onglet Messages : l’enfant retrouve vos messages sur l’accueil de son appli.",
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
          ring_in_call: "Le téléphone n’a pas sonné : il était occupé (appel en cours ou tout juste terminé). Réessayez dans quelques minutes.",
          ring_supervision_stopped: "Le téléphone n’a pas sonné : la supervision est arrêtée sur le téléphone (l’enfant doit rouvrir l’application).",
          message_fullscreen: "Message affiché en grand sur l’écran du téléphone.",
          message_waiting: "Pas encore affiché en grand : il le sera dès que possible sur le téléphone (parfois jusqu’à 2 minutes plus tard).",
          message_priority_notification: "Message affiché en notification prioritaire : l’affichage en grand n’était pas possible à ce moment (écran allumé mais verrouillé, écran de pause ou application de l’enfant ouverts, supervision arrêtée…). Il passera en grand dès que possible si le téléphone le permet ; pour cela, autorisez sur le téléphone « Affichage par-dessus les autres applications », « Accès aux données d’usage » et, sur Android 14 et plus, « Notifications plein écran ».",
          message_notification_fallback: "Message affiché en simple notification : l’affichage en grand n’a pas pu être préparé sur le téléphone (stockage sécurisé indisponible). Pas de « J’ai lu » pour ce message.",
          ring_stopped: "Sonnerie arrêtée.",
          ring_not_ringing: "Le téléphone ne sonnait plus.",
          lock_in_call: "Écran non verrouillé : un appel téléphonique était en cours (peut-être le 112) et le téléphone n’a pas pu attendre sa fin — date limite de la commande trop proche, ou supervision arrêtée. Réessayez après l’appel.",
          // LOT 18 — « Mettre à jour maintenant ».
          update_check_started: "Le téléphone vérifie et installe la dernière version (jamais pendant un SOS ou un appel).",
          // LOT 17 : « Actualiser maintenant ».
          report_sent: "Relevé complet envoyé (temps d’écran, applications, état du téléphone).",
          report_failed: "Le téléphone n’a pas pu envoyer son relevé (problème de réseau ou de serveur). Réessayez.",
        },
        // Revue N1 : résultat d'« Actualiser maintenant » dans l'historique (au lieu des textes de position).
        refreshResult: {
          supervision_not_visible: "Rien n’a été relevé : la notification de supervision est coupée sur le téléphone.",
          supervision_stopped: "Rien n’a été relevé : la supervision est arrêtée sur le téléphone.",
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
        // Aucun préréglage ne correspond exactement aux réglages enregistrés (LOT 15, W1).
        presetCustom: "Réglages personnalisés : aucun préréglage ne correspond exactement aux réglages ci-dessous. Choisissez-en un pour l’appliquer en entier.",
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
        // LOT 24 — appuis répétés pendant ce SOS (compteur et heure posés par le serveur).
        repressed: "{name} a appuyé de nouveau sur SOS (×{count}, dernier à {time}).",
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
        photosRetention: "Photos choisies ou prises par l’enfant lui-même, sans métadonnées. Effacées automatiquement 30 jours après le SOS. Chaque consultation est inscrite au journal.",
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
        frequencyApplied: "Appliquée sur le téléphone.",
        frequencyPending: "En attente d’application sur le téléphone. Si cela dure, le téléphone est éteint ou sans réseau, ou son application doit être mise à jour (elle partage alors la position au plus toutes les 5 minutes).",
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
        // Sans réglage enregistré : défaut serveur du LOT 15 (position désactivée).
        defaultMode: "désactivé",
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
        // LOT 24 — appui répété pendant le même SOS (nouvelle alerte au plus une fois par 2 min).
        sos_repress: "Relance : {name} a appuyé de nouveau sur SOS (×{count}).",
        sos_repress_after_help: "Relance après « Aide en route » : {name} a appuyé de nouveau sur SOS (×{count}).",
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
        // LOT 18 — le téléphone n'a pas installé la dernière version depuis plus de 24 heures.
        app_update: "Mises à jour automatiques (en retard depuis plus de 24 heures)",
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
        termsRequired: "Les textes ont changé (photos du SOS, SMS et WhatsApp, prestataire Twilio). Tant que vous ne les avez pas acceptés pour chaque enfant (page Famille), aucun SMS ni WhatsApp n’est envoyé ; la notification et la console continuent de fonctionner.",
        channel: {
          push: "Notification",
          sms: "SMS",
          whatsapp: "WhatsApp",
          call: "Bouton « Appeler »",
          smsFree: "SMS gratuits Free",
          smsPaid: "SMS (service payant)",
          whatsappFree: "WhatsApp gratuit (CallMeBot, non officiel)",
          whatsappPaid: "WhatsApp (service officiel payant)",
        },
        whatsappFreeHint: "service gratuit NON officiel, à activer numéro par numéro si vous le choisissez ; message minimal (prénom, heure, lien).",
        viaCallMeBot: "(gratuit, par CallMeBot — non officiel)",
        available: "Disponible",
        smsFreeHint: "pour un numéro Free Mobile : vous saisissez vos identifiants Free sur ce numéro, plus rien à régler côté serveur.",
        monthFree: "Et {sms} SMS gratuits par Free.",
        viaFree: "(gratuit, par Free)",
        // LOT 26 — opérateur d'un numéro et SMS gratuits Free.
        carrier: {
          label: "Opérateur",
          names: {
            free: "Free",
            orange: "Orange",
            sfr: "SFR",
            bouygues: "Bouygues Telecom",
            other: "Autre / je ne sais pas",
          },
          noFreeGateway: "{carrier} ne propose pas aux particuliers de passerelle SMS gratuite (seul Free le fait).",
          otherHint: "Sans passerelle SMS gratuite connue pour ce numéro (seul Free en propose une).",
          paidReady: "Les SMS vers ce numéro passent par le service SMS payant du serveur, qui est configuré.",
          paidNotReady: "Le service SMS payant du serveur n’est pas encore configuré : pour ce numéro, vous êtes prévenu par la notification (sur iPhone, console ajoutée à l’écran d’accueil) et l’enfant peut vous joindre avec le bouton « Appeler ».",
        },
        // LOT 26 — WhatsApp gratuit par CallMeBot (service NON officiel, choix du parent).
        callmebot: {
          title: "WhatsApp gratuit (CallMeBot, service non officiel)",
          toggle: "WhatsApp gratuit (CallMeBot, service non officiel)",
          toggleHint: "Recevoir les SOS sur le WhatsApp de ce numéro par un service gratuit non officiel.",
          warning: "Service gratuit non officiel, sans garantie de délai ni de confidentialité. Le message ne contient que le prénom, l’heure et un lien vers la console, jamais le texte de l’enfant, sa position ni ses photos.",
          unavailable: "La fonction de relais du serveur ne connaît pas encore ce service (à redéployer) : la clé peut déjà être enregistrée.",
          termsRequired: "Acceptez d’abord les textes mis à jour (page Famille, pour chaque enfant) : ils nomment ce service. Rien d’autre n’est bloqué en attendant.",
          helpTitle: "Comment obtenir la clé ?",
          step1: "Ouvrez la page officielle de CallMeBot pour connaître le numéro actuel du bot et l’ajouter à vos contacts :",
          step2: "Depuis le WhatsApp du numéro {phone}, envoyez au bot le message « I allow callmebot to send me messages ».",
          step3: "Attendez la réponse du bot : elle contient votre clé (apikey).",
          step4: "Recopiez cette clé ci-dessous.",
          officialPage: "callmebot.com (page officielle)",
          sameNumber: "La clé est propre à CE numéro WhatsApp : CallMeBot n’envoie qu’à lui. Le code de vérification arrivera sur ce WhatsApp.",
          keyLabel: "Clé CallMeBot (apikey)",
          writeOnly: "La clé est enregistrée chiffrée et ne sera plus jamais affichée, ni ici ni par le serveur.",
          save: "Activer avec cette clé",
          saved: "WhatsApp gratuit activé pour ce numéro (CallMeBot).",
          savedCodeSent: "WhatsApp gratuit activé. Un code de vérification part sur ce WhatsApp : saisissez-le ci-dessus (valable 10 minutes).",
          removed: "Clé CallMeBot retirée : plus aucun WhatsApp par ce service vers ce numéro.",
          confirmed: "Acceptée par CallMeBot",
          refused: "Refusée par CallMeBot le {date} : vérifiez la clé ou remplacez-la",
          test: "Envoyer un WhatsApp d’essai",
          errors: {
            failed: "Échec, réessayez.",
            invalid_callmebot_key: "Clé invalide : recopiez-la exactement, sans espace.",
            terms_required: "Acceptez d’abord les textes mis à jour (page Famille, pour chaque enfant) : ils nomment ce service.",
            not_found: "Numéro introuvable.",
            forbidden: "Réglage réservé aux comptes parents.",
          },
        },
        free: {
          title: "SMS gratuits Free",
          intro: "Free Mobile offre à ses abonnés l’option gratuite « Notifications par SMS ». Avec votre identifiant et votre clé, les SOS arrivent par SMS sur votre ligne Free, sans aucun frais ni réglage côté serveur.",
          helpTitle: "Où trouver l’identifiant et la clé ?",
          step1: "Connectez-vous à votre Espace abonné Free Mobile avec CETTE ligne.",
          step1For: "Connectez-vous à votre Espace abonné Free Mobile avec la ligne {phone}.",
          step2: "Ouvrez « Mes options ».",
          step3: "Activez l’option « Notifications par SMS » (gratuite).",
          step4: "Recopiez ici l’identifiant utilisateur et la clé d’identification au service affichés sous l’option.",
          sameLine: "Important : la clé doit être celle de CE numéro. Free n’envoie qu’à la ligne titulaire de la clé : c’est elle qui recevra le code de vérification, puis les SOS.",
          userLabel: "Identifiant Free",
          userPlaceholder: "8 chiffres",
          keyLabel: "Clé d’API (clé d’identification)",
          writeOnly: "Votre clé est enregistrée chiffrée et ne sera plus jamais affichée, ni ici ni par le serveur : pour la changer, utilisez « Remplacer la clé ».",
          save: "Enregistrer la clé",
          cancel: "Annuler",
          saved: "Clé Free enregistrée.",
          savedCodeSent: "Clé Free enregistrée. Un code de vérification part gratuitement sur votre ligne Free : saisissez-le ci-dessus (valable 10 minutes).",
          savedNotYet: "Clé Free enregistrée. Le code de vérification partira par Free dès que la fonction de relais du serveur sera à jour.",
          addedWithoutKey: "Numéro enregistré. Ajoutez vos identifiants Free sur ce numéro pour recevoir le code de vérification puis les SOS gratuitement.",
          storedOn: "Clé enregistrée le {date}.",
          confirmed: "Acceptée par Free",
          refused: "Refusée par Free le {date} : vérifiez l’option ou remplacez la clé",
          test: "Envoyer un SMS d’essai",
          replace: "Remplacer la clé",
          remove: "Retirer la clé",
          removed: "Clé Free retirée : plus aucun SMS gratuit vers ce numéro.",
          unavailable: "La fonction de relais du serveur ne connaît pas encore la route Free (à redéployer) : votre clé peut déjà être enregistrée, les SMS partiront dès sa mise à jour.",
          errors: {
            failed: "Échec, réessayez.",
            invalid_free_user: "Identifiant Free invalide : 6 à 12 chiffres, tel qu’affiché dans votre Espace abonné.",
            invalid_free_key: "Clé invalide : recopiez-la exactement, sans espace.",
            invalid_carrier: "Opérateur inconnu.",
            not_found: "Numéro introuvable.",
            forbidden: "Réglage réservé aux comptes parents.",
          },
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
          country_not_allowed: "Numéro non accepté. Sont possibles : la France métropolitaine ; la Guadeloupe, Saint-Martin et Saint-Barthélemy (+590) ; la Martinique (+596) ; la Guyane (+594) ; La Réunion et Mayotte (+262) ; les autres pays de l’Union européenne. Pas la Nouvelle-Calédonie, la Polynésie française, Saint-Pierre-et-Miquelon, Wallis-et-Futuna ni les pays hors UE.",
          terms_required: "Acceptez d’abord les textes mis à jour (page Famille, pour chaque enfant) : ils décrivent les SMS et WhatsApp envoyés.",
          invalid_carrier: "Opérateur inconnu.",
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
      // LOT 18 — version de la console (mise à jour automatique, même ouverte).
      version: {
        title: "Version de la console",
        value: "Version {version}",
        built: "Version {version}, publiée le {date}",
        dev: "Version de développement (pas de mise à jour automatique)",
        // LOT 24 — numéro lisible (numéro de publication), le commit en détail secondaire.
        build: "Console v{build}",
        buildOn: "Console v{build}, publiée le {date}",
        commit: "Détail technique : commit {commit}",
        auto: "La console passe toute seule à la nouvelle version dès sa publication, même ouverte. Elle attend la fin d’une saisie en cours et ne se recharge jamais pendant un SOS affiché.",
      },
      // Rappel : ces réglages ne changent RIEN à ce qui est observé chez l'enfant.
      note: "Les réglages d’apparence, de langue et de notifications ne changent que l’affichage de votre console et vos notifications : ni les données recueillies, ni ce que voit l’enfant dans « Mes données ».",

      // LOT 15 — Compte et sécurité.
      account: {
        title: "Compte et sécurité",
        sub: "Votre compte parent ouvre l’accès aux informations de votre enfant : protégez-le.",
        signedInAs: "Connecté avec {email}",
        childrenCount: { one: "{count} enfant", other: "{count} enfants" },
        mfa: {
          title: "Double authentification",
          statusOn: "Activée",
          statusOff: "Non activée",
          descOn: "À chaque connexion, la console demande le code à 6 chiffres de votre application de codes. Le serveur refuse tout accès sans ce code.",
          descOff: "Votre mot de passe suffit aujourd’hui pour ouvrir la console. Ajoutez un code affiché par votre téléphone : un mot de passe volé ne suffira plus.",
          enable: "Activer la double authentification",
          disable: "Désactiver…",
          disableConfirm: "Désactiver la double authentification ? Votre mot de passe suffira de nouveau pour ouvrir la console.",
          disableButton: "Désactiver",
          cancel: "Annuler",
          disabled: "Double authentification désactivée.",
          enabledDone: "Double authentification activée.",
          codesLeft: { one: "{count} code de secours restant.", other: "{count} codes de secours restants." },
          codesNone: "Vous n’avez aucun code de secours : si vous perdez votre téléphone, vous resterez bloqué. Créez-en maintenant.",
          regenerate: "Créer de nouveaux codes de secours",
          regenerateHint: "Les anciens codes ne fonctionneront plus.",
          regenerateConfirm: "Créer de nouveaux codes de secours ? Les anciens codes ne fonctionneront plus.",
          regenerateButton: "Créer les nouveaux codes",
          requiredNote: "La double authentification est obligatoire pour tous les adultes de ce service : elle ne peut pas être désactivée.",
        },
        password: {
          title: "Changer de mot de passe",
          submit: "Changer le mot de passe",
          // Connexion de plus de 24 h : Supabase exige un code reçu par e-mail.
          codeSent: "Par sécurité, un code vient d’être envoyé à {email}. Saisissez-le ci-dessous, puis validez de nouveau.",
          codeLabel: "Code reçu par e-mail",
          codeMissing: "Saisissez le code reçu par e-mail.",
          done: "Mot de passe modifié.",
        },
        email: {
          title: "Changer d’adresse e-mail",
          newLabel: "Nouvelle adresse e-mail",
          submit: "Changer l’adresse",
          sent: "Un e-mail de confirmation a été envoyé à {email}. L’adresse ne changera qu’après ouverture du lien qu’il contient.",
        },
        delete: {
          title: "Supprimer mon compte",
          intro: "Supprime <b>définitivement</b> votre compte parent. Voici ce que cela entraîne pour chaque famille.",
          button: "Supprimer mon compte…",
          loading: "Vérification de vos familles…",
          none: "Vous n’appartenez à aucune famille : seul votre compte sera supprimé.",
          leave: "<b>{name}</b> : vous quitterez cette famille. Les autres adultes gardent leur accès ; rien n’est effacé.",
          familyDeleted: "<b>{name}</b> : vous êtes le seul adulte. La famille, ses profils d’enfants ({children}) et toutes leurs données seront <b>supprimés définitivement</b>. Les appareils appairés perdront leur accès.",
          decision: "<b>{name}</b> : vous êtes le seul propriétaire ({children}). Choisissez ce que devient la famille :",
          transferTo: "La confier à {who}, qui en devient propriétaire",
          deleteFamily: "La supprimer avec toutes ses données",
          confirmPrompt: "Pour confirmer, saisissez votre adresse e-mail <b>{email}</b>.",
          confirmLabel: "Saisissez votre adresse e-mail pour confirmer",
          confirmButton: "Supprimer définitivement mon compte",
          cancel: "Annuler",
        },
      },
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
        readableButton: "Télécharger la version lisible",
        readableHint: "La version lisible est une page à ouvrir dans le navigateur et à imprimer. Elle montre au plus 5 000 lignes par rubrique et masque les identifiants techniques ; le fichier JSON contient tout, sous forme brute.",
      },

      // Version lisible de l'export (page HTML générée dans le navigateur).
      exportReadable: {
        docTitle: "Données de {name}",
        generated: "Document créé le {date} depuis la console parent.",
        intro: "Ce document montre ce que le service a enregistré pour cet enfant (au plus 5 000 lignes par rubrique ; le fichier JSON contient tout). Il ne contient jamais le contenu des SMS, des appels, des autres applications ni des pages web. Il contient les messages écrits dans l’application entre les parents et l’enfant.",
        empty: "Aucune donnée.",
        rows: { one: "{count} ligne", other: "{count} lignes" },
        truncated: "Les {shown} premières lignes sur {total}. Le fichier JSON contient tout.",
        yes: "oui",
        no: "non",
        sections: {
          child: "Profil",
          devices: "Appareils",
          consents: "Accords enregistrés",
          usage_daily: "Temps d’écran par jour et par application",
          app_inventory: "Applications installées",
          device_status: "État de l’appareil",
          comm_events: "Appels (sans contenu)",
          access_policies: "Règles générales",
          screen_time_limits: "Limites de temps d’écran",
          app_rules: "Règles par application",
          child_schedules: "Plannings",
          commands: "Commandes envoyées à l’appareil",
          requests: "Demandes de l’enfant",
          time_grants: "Bonus de temps",
          messages: "Messages entre parent et enfant",
          location_settings: "Réglages de position",
          location_fixes: "Positions",
          geofences: "Zones",
          geofence_events: "Entrées et sorties de zones",
          sos_events: "Alertes SOS",
          safety_alerts: "Alertes (batterie faible…)",
          filter_policy: "Réglages de filtrage",
          filter_rules: "Sites autorisés ou bloqués",
          domain_events: "Sites bloqués ou notés",
          filter_status: "État du filtrage",
          safety_signals: "Alertes de sécurité ado",
          safety_settings: "Réglages de sécurité ado",
          safety_status: "État de l’analyse de bien-être",
          privacy_pauses: "Pauses de confidentialité",
          audit_log: "Journal",
          child_notices: "Notes sur l’âge",
          data_requests: "Demandes sur ses données",
          parent_alerts: "Alertes envoyées aux parents",
          // LOT 17 — parties du registre app.rgpd_export_parts (0061).
          report_settings: "Fréquence des relevés",
          device_report_state: "État des relevés de l’appareil",
          command_receipts: "Accusés du téléphone (message lu, fin de sonnerie)",
          device_push_tokens: "Jetons de notification des appareils",
          schedules: "Plannings horaires",
          schedule_windows: "Créneaux des plannings",
          app_update_status: "Mises à jour de l’application",
          // LOT 20 — SOS enrichi.
          sos_notes: "Messages joints à ses SOS",
          sos_photos: "Photos jointes à ses SOS (effacées après 30 jours)",
          child_phones: "Numéro de son téléphone",
          sos_relay: "SMS et WhatsApp envoyés aux parents pour ses SOS",
        },
        // Colonnes affichées (toute colonne absente d'ici est masquée : identifiant technique).
        columns: {
          display_name: "Prénom", birth_date: "Date de naissance", age_profile: "Tranche d’âge",
          // LOT 18 — mises à jour de l'application de l'enfant.
          version_name: "Version installée", available_version_name: "Dernière version publiée",
          available_since: "Nouvelle version connue depuis le", reported_at: "Dernier compte rendu le",
          supervision_ended_at: "Supervision arrêtée le", supervision_end_reason: "Motif de l’arrêt",
          created_at: "Créé le", updated_at: "Modifié le", platform: "Système", mode: "Mode", label: "Nom",
          model: "Modèle", os_version: "Version du système", enrolled_at: "Appairé le", last_seen_at: "Vu le", revoked_at: "Retiré le",
          purpose: "Objet", basis: "Donné par", granted: "Accord", version: "Version du texte", source: "Origine",
          day: "Jour", package_name: "Application (identifiant)", app_label: "Application", category: "Catégorie",
          total_foreground_ms: "Durée", launch_count: "Ouvertures", last_used_at: "Dernière utilisation",
          installed_at: "Installée le", first_seen_at: "Vue la première fois le", removed_at: "Désinstallée le", is_system: "Application du système",
          captured_at: "Relevé le", battery_level: "Batterie (%)", is_charging: "En charge",
          storage_total_bytes: "Stockage total", storage_free_bytes: "Stockage libre",
          perm_usage_access: "Accès au temps d’écran", perm_overlay: "Écran de pause", perm_notifications: "Notifications", perm_location: "Position",
          occurred_at: "Date", direction: "Sens", duration_ms: "Durée", kind: "Type",
          status: "État", type: "Type", payload: "Détail", expires_at: "Expire le", delivered_at: "Reçue le", acked_at: "Confirmée le",
          child_note: "Message de l’enfant", parent_note: "Réponse du parent", decided_at: "Décidée le",
          grant_date: "Jour", bonus_minutes: "Minutes", scope_package: "Application concernée",
          sender: "Auteur", body: "Message", read_at: "Lu le",
          enabled: "Activé", retention_days: "Conservation (jours)", periodic_interval_sec: "Intervalle des relevés",
          high_accuracy: "Haute précision", geofence_alerts_enabled: "Alertes de zones",
          latitude: "Latitude", longitude: "Longitude", accuracy_m: "Précision (m)",
          name: "Nom", center_lat: "Latitude du centre", center_lng: "Longitude du centre", radius_m: "Rayon (m)",
          notify_enter: "Prévenir à l’arrivée", notify_exit: "Prévenir au départ",
          geofence_name: "Zone", transition: "Mouvement", started_at: "Début", ended_at: "Fin", message: "Message",
          acknowledged_at: "Vue le",
          domain: "Site", action: "Action", note: "Note", blocked_categories: "Catégories bloquées",
          safe_search: "Recherche sécurisée", youtube_restriction: "YouTube restreint", whitelist_only: "Seulement les sites autorisés",
          ask_to_browse: "Demander l’accès à un site", log_allowed: "Journal complet des sites", age_preset: "Préréglage d’âge",
          vpn_active: "Filtrage actif", last_active_at: "Actif pour la dernière fois le", last_revoked_at: "Coupé pour la dernière fois le",
          severity: "Gravité", occurrence_count: "Nombre", source_app: "Application",
          analysis_enabled: "Analyse activée", analysis_active: "Analyse en cours", mutual_visibility: "Visibilité mutuelle",
          enforcement_mode: "Mode d’application", daily_limit_minutes: "Limite (minutes par jour)",
          grace_enabled: "Délai de grâce", grace_minutes: "Délai de grâce (minutes)", grace_uses_per_day: "Délais de grâce par jour",
          block_new_apps: "Nouvelles applications bloquées", max_content_rating: "Classification maximale",
          lock_system_settings: "Réglages du système verrouillés", vacation_from: "Vacances du", vacation_until: "Vacances jusqu’au",
          day_of_week: "Jour de la semaine", limit_minutes: "Limite (minutes)",
          target_type: "Cible", target_value: "Valeur",
          actor_role: "Auteur", detail: "Détail", dismissed_at: "Lue le", response_note: "Réponse", handled_at: "Traitée le",
          repeat_count: "Nombre de fois", last_occurred_at: "Dernière fois le", push_state: "Notification", first_notified_at: "Notifiée le",
          // LOT 20 — SOS enrichi.
          quick_code: "Message rapide", width: "Largeur (px)", height: "Hauteur (px)", uploaded_at: "Envoyée le",
          phone: "Numéro", channel: "Canal", sent_at: "Envoyé le",
        },
        // « Clé : valeur » dans une cellule détaillée.
        pair: "{key} : {value}",
        values: {
          keys: {
            message: "Message", minutes: "Minutes", package_name: "Application", scope: "Portée",
            from: "Avant", to: "Après", label: "Nom", reason: "Motif", kind: "Type", status: "État",
            role: "Rôle", fields: "Modifié", days_left: "Jours restants", date: "Date", age: "Âge",
            zone: "Zone", apps: "Applications", battery_level: "Batterie (%)",
          },
          direction: { incoming: "Reçu", outgoing: "Passé", missed: "Manqué", rejected: "Refusé", blocked: "Bloqué" },
          platform: { android: "Android", ios: "iOS", web: "Web" },
          sender: { parent: "Parent", child: "Enfant" },
          status: {
            pending: "En attente", delivered: "Reçue", acked: "Confirmée", expired: "Expirée", cancelled: "Annulée",
            approved: "Acceptée", denied: "Refusée", done: "Traitée", declined: "Refusée",
            // LOT 20 — photos et SMS / WhatsApp des SOS.
            ready: "Envoyée", sending: "Envoi en cours", sent: "Envoyé", failed: "Échec", capped: "Plafond atteint", skipped: "Non envoyé",
          },
          statusSos: { active: "En cours", acked: "Vue par un parent", resolved: "Terminée" },
          // LOT 20 — SOS enrichi (messages rapides, canal des relais).
          quick_code: { lost: "Je suis perdu(e)", danger: "Je me sens en danger", call_me: "Appelle-moi", battery_low: "Ma batterie est faible" },
          channel: { sms: "SMS", whatsapp: "WhatsApp" },
          // Alertes du LOT 14 (export) : gravité et état de la notification.
          alertSeverity: { info: "Information", warning: "Attention", critical: "Urgent" },
          pushState: { none: "Aucune", pending: "En attente", sent: "Envoyée", failed: "Échec de l’envoi", skipped: "Non envoyée" },
          fixSource: { periodic: "Relevé régulier", on_demand: "À la demande", sos: "SOS" },
          grantSource: { request: "Demande de l’enfant", reward: "Récompense", manual: "Ajout du parent" },
          consentSource: { rpc: "Choix enregistré", activation: "Activation d’une fonction", deactivation: "Désactivation d’une fonction", legacy: "Repris de l’existant" },
          ruleAction: { block: "Bloquer", allow: "Autoriser", limit: "Limiter", always_allow: "Toujours autoriser" },
          target_type: { package: "Application", category: "Catégorie" },
          commandType: {
            lock_now: "Verrouiller", pause: "Pause", resume: "Fin de pause", ring: "Faire sonner",
            message: "Message", locate: "Demander la position",
          },
          kind: {
            call: "Appel", low_battery: "Batterie faible", access: "Copie des données", erasure: "Effacement des données",
            profile_changed: "Changement de tranche d’âge", age_15: "15 ans", majority_soon: "18 ans bientôt", majority_reached: "18 ans",
            // LOT 20 — type d'un SMS / WhatsApp de SOS.
            sos: "SOS", update: "Message de l’enfant", ended: "SOS terminé",
          },
          supervision_end_reason: { majority: "Majorité (18 ans)" },
          dow: { 0: "Dimanche", 1: "Lundi", 2: "Mardi", 3: "Mercredi", 4: "Jeudi", 5: "Vendredi", 6: "Samedi" },
        },
      },

      // LOT 15 — Textes légaux, accords, demandes de l'enfant.
      legalCard: {
        title: "Politique de confidentialité et notices",
        intro: "Ces textes décrivent ce que fait réellement le service. La notice est à lire avec votre enfant, dans la version de son âge.",
        version: "Version du {version}",
        tabPolicy: "Politique de confidentialité",
        tabChild6: "Notice enfant (6-10 ans)",
        tabChild11: "Notice enfant (11 ans et plus)",
        tabsLabel: "Texte à afficher",
        print: "Imprimer ce texte",
      },
      consents: {
        title: "Accords enregistrés pour {name}",
        intro: "Chaque accord est daté et lié à la version des textes acceptée. Un retrait s’ajoute à la liste : rien n’est réécrit.",
        none: "Aucun accord enregistré.",
        childPending: "{name} n’a pas encore donné sa réponse depuis son appareil. Cet écran arrivera avec une prochaine mise à jour de l’application enfant : en attendant, recueillez son avis vous-même.",
        attestMissing: "L’attestation du parent n’est pas enregistrée pour {name} : confirmez-la dans la page Famille avant d’appairer un appareil.",
        granted: "Accord",
        withdrawn: "Retrait",
        refused: "Refus",
        // {who} = auteur ; {origin} = comment l'accord a été inscrit ; {version} = version du texte.
        meta: "{who} · {origin} · texte du {version}",
        origin: {
          attestation: "attestation",
          answer: "réponse depuis son appareil",
          activation: "activation d’une fonction",
          deactivation: "coupure d’une fonction",
          legacy: "réglage antérieur aux accords datés",
        },
        // Accord repris d'un réglage antérieur (version « legacy ») : aucun texte n'a été montré.
        metaLegacy: "{who} · {origin} · aucun texte daté",
        purposes: {
          parental_authority: "Exercice de l’autorité parentale",
          child_informed: "Enfant informé de la supervision",
          supervision: "Supervision (réponse de l’enfant)",
          wellbeing_analysis: "Analyse de bien-être",
          full_web_history: "Journal complet des sites",
          location_tracking: "Suivi régulier de la position",
          other: "Autre",
        },
        who: {
          parent: "Parent",
          child_assent: "Enfant (assentiment)",
          child_consent: "Enfant (consentement)",
          system: "Automatique",
        },
      },
      dataRequests: {
        title: "Demandes de {name} sur ses données",
        // Honnêteté : l'écran Android n'existe pas encore (RPC prêtes, cf. docs/18).
        intro: "Quand l’application enfant le proposera (prochaine mise à jour), votre enfant pourra demander depuis son appareil une copie de ses données ou leur effacement. Ses demandes apparaîtront ici. Il faut y répondre dans un délai d’un mois ; la réponse est inscrite au journal.",
        none: "Aucune demande.",
        kindAccess: "Demande une copie de ses données",
        kindErasure: "Demande l’effacement de ses données",
        statusPending: "En attente",
        statusDone: "Traitée",
        statusDeclined: "Refusée",
        statusCancelled: "Retirée par l’enfant",
        childNote: "Son message : « {note} »",
        yourAnswer: "Réponse donnée : « {note} »",
        due: "À traiter avant le {date}.",
        accessHint: "Téléchargez l’export ci-dessus, remettez à votre enfant la version lisible ET le fichier JSON (qui contient tout), puis marquez la demande comme traitée.",
        erasureHint: "Parlez-en avec votre enfant. Vous pouvez désactiver une fonction, réduire une durée de conservation, ou supprimer le profil plus bas. Si vous refusez, expliquez pourquoi.",
        markDone: "Marquer comme traitée",
        decline: "Refuser…",
        declineQuestion: "Refuser cette demande ? Expliquez votre refus à votre enfant : le motif lui sera montré.",
        declineLabel: "Motif du refus (montré à l’enfant)",
        declineSubmit: "Envoyer le refus",
        cancel: "Annuler",
      },

      // Politique de rétention (purge automatique).
      retention: {
        title: "Conservation des données <muted>(suppression automatique)</muted>",
        intro: "Les données anciennes sont supprimées automatiquement selon leur type, par une tâche quotidienne du serveur, pour ne garder que le strict nécessaire (principe de minimisation du RGPD).",
        // {date} = date et heure du dernier passage de la tâche quotidienne.
        lastRun: "Dernier passage de l’effacement automatique : {date}.",
        neverRun: "L’effacement automatique n’est encore jamais passé.",
        staleHint: "La tâche quotidienne du serveur ne semble pas active : sans elle, ni effacement, ni rappels d’anniversaire, ni arrêt à 18 ans. Prévenez la personne qui administre l’hébergement (SETUP.md, mise en service du LOT 15).",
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
          alerts: "Alertes de l’appareil (batterie faible…)",
          screenTime: "Temps d’écran (agrégats quotidiens)",
          timeBonuses: "Bonus de temps accordés",
          commands: "Commandes envoyées à l’appareil",
          messaging: "Messagerie interne",
          sosEpisodes: "Épisodes SOS",
          auditLog: "Journal (qui a fait quoi)",
          uninstalledApps: "Applications désinstallées (après la désinstallation)",
          decidedRequests: "Demandes de l’enfant traitées",
          pairingCodes: "Codes d’appairage utilisés ou expirés",
          invitations: "Invitations d’adultes utilisées ou expirées",
          dataRequests: "Demandes de l’enfant sur ses données, une fois traitées",
          notices: "Notes sur l’âge, une fois lues",
          privacyPauses: "Pauses de l’analyse de bien-être (après leur fin)",
          parentAlerts: "Alertes de la page « Alertes » des parents (et leur état lu ou non lu)",
          parentSosAlerts: "Alertes de SOS et de fin de SOS",
          pushOutbox: "Notifications envoyées aux appareils des parents (file d’envoi)",
          pushSubscriptions: "Appareils abonnés aux notifications, après l’expiration de l’abonnement",
          consents: "Accords enregistrés",
          afterMajority: "Profil d’un enfant devenu majeur",
        },
        whileProfile: "Tant que le profil existe",
        afterMajority: "90 jours après l’arrêt de la supervision (18 ans)",
      },

      // Droit à l'effacement — un enfant. {name} = prénom de l'enfant, que le parent
      // doit ressaisir à l'identique pour confirmer (comparaison non traduite).
      deleteChild: {
        title: "Supprimer les données de {name} <muted>(droit à l’effacement)</muted>",
        intro: "Efface <b>définitivement</b> cet enfant et toutes ses données (positions, temps d’écran, messages, signaux…). Les autres membres de la famille ne sont pas affectés. Le journal garde la trace des actions des adultes, sans son prénom ni le détail. Un téléphone de cet enfant en mode <b>Renforcé</b> quitte ce mode quand il reçoit l’effacement (il doit être allumé et connecté à Internet dans les 30 jours ; au-delà, seule une réinitialisation du téléphone retire l’application). <b>Action irréversible.</b>",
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
      // LOT 17 — fréquence des relevés de cet enfant (0057). {name} = prénom.
      reports: {
        title: "Fréquence des relevés",
        hint: "Temps d’écran, applications et état du téléphone, plus le journal des appels s’il est activé (jamais le contenu des appels). Jusqu’à chaque minute quand le téléphone est actif ; en veille, Android peut espacer les envois. Le SOS part toujours tout de suite ; « Faire sonner », les messages, la pause et le verrouillage arrivent en 15 secondes environ, quelle que soit cette fréquence. {name} voit ce réglage dans « Mes données ».",
        label: "Envoyer un relevé",
        saved: "Enregistré. Le téléphone le confirme en général en moins de 15 secondes.",
        // Revue N2 : « appliqué » seulement sur accusé de l'appareil.
        applied: "Appliqué sur le téléphone (fréquence : {interval}).",
        pending: "En attente d’application sur le téléphone. Si cela dure, le téléphone est éteint ou sans réseau, ou son application doit être mise à jour (elle envoie alors un relevé par heure).",
        unavailable: "Réglage bientôt disponible : la mise à jour du serveur n’est pas encore appliquée.",
      },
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
      // LOT 24 — appareils distinguables (incident du 10/12/2026 : deux « SM-A176B », le
      // mauvais retiré). {date} = date et heure d'appairage ; {ago} = « il y a 3 min ».
      device: {
        dateAt: "{date} à {time}",
        nameWithDate: "{name} · appairé le {date}",
        enrolledOn: "Appairé le {date}",
        lastSign: "Dernières nouvelles : {ago}",
        badgeActive: "actif",
        badgeSilent: "muet — dernier signe {ago}",
        seenActive: "actif {ago}",
        seenSilent: "sans nouvelles {ago}",
        silentSuggest: "Ce téléphone ne donne plus de nouvelles ({ago}). Le retirer ?",
        silentSuggestButton: "Retirer ce téléphone",
        revokeConfirm: "Retirer {name}, appairé le {date}, {seen} ? Il ne sera plus supervisé : toutes les restrictions seront levées sur ce téléphone, et il perdra tout accès aux données de {child}. Pour le réutiliser, il faudra l’appairer à nouveau avec un nouveau code.",
        revokeConfirmReinforced: "Retirer {name}, appairé le {date}, {seen} ? Il ne sera plus supervisé : toutes les restrictions seront levées sur ce téléphone, et il perdra tout accès aux données de {child}. Ce téléphone est en mode Renforcé : il quitte ce mode DÉFINITIVEMENT dès qu’il reçoit le retrait ; un nouvel appairage ne le rétablit pas (il faudra refaire toute l’installation, réinitialisation comprise). Il doit être allumé et connecté dans les 30 jours pour recevoir ce retrait.",
        revokeWarnInService: "Attention : ce téléphone semble être celui en service. L’autre ({other}, appairé le {date}) ne donne plus de nouvelles ({ago}).",
        revokeOtherInstead: "Retirer plutôt l’autre",
      },
      // LOT 18 — Mises à jour automatiques de l'application de l'enfant.
      update: {
        // LOT 24 — un seul numéro lisible (celui du fichier controle-parental-enfant-v295.apk).
        appVersion: "Appli enfant : v{code}",
        appVersionDated: "Appli enfant : v{code} ({date})",
        appUpToDate: "à jour",
        appBehind: "mise à jour en attente (v{code} disponible)",
        appLatestUnknown: "dernière version publiée pas encore lue par le téléphone",
        installed: "Version installée : {version}",
        installedOn: "Version installée : {version} · mise à jour installée le {date}",
        latest: "Dernière version publiée : {version}",
        unknownVersion: "Version inconnue : l’application du téléphone date d’avant les mises à jour automatiques.",
        stateLabel: "Mises à jour : {state}",
        state: {
          unknown: "pas encore vérifiées",
          up_to_date: "à jour",
          update_available: "nouvelle version en attente",
          downloading: "en cours (téléchargement)",
          installing: "en cours (installation)",
          needs_permission: "en attente d’une autorisation sur le téléphone",
          pending_user_action: "en attente d’un appui sur le téléphone",
          failed: "échec, nouvel essai automatique",
          incompatible: "impossibles avec la version installée",
          check_failed: "vérification impossible",
        },
        reason: {
          update_notifications_off: "Les notifications de l’appli (ou celles du canal « Mises à jour ») sont coupées sur le téléphone : la mise à jour attend, car l’enfant ne serait pas prévenu. Réactivez-les dans les réglages du téléphone.",
          signature_mismatch: "Le téléphone porte une version d’essai (signée par une autre clé) : réinstallez une fois la version release (notice d’installation, §7). Ensuite, tout se fera tout seul.",
          manifest_unreachable: "Le téléphone n’arrive pas à joindre le serveur des mises à jour (pas d’Internet ?).",
          network: "Téléchargement interrompu (réseau).",
          storage: "Pas assez de place libre sur le téléphone.",
          checksum_mismatch: "Fichier reçu abîmé : il sera téléchargé à nouveau.",
          package_mismatch: "Fichier refusé : ce n’est pas l’application de supervision.",
          version_mismatch: "Fichier refusé : sa version ne correspond pas à celle annoncée.",
          archive_unreadable: "Fichier reçu illisible : il sera téléchargé à nouveau.",
          user_action_required: "Android demande une confirmation : sur le téléphone, touchez la notification « Touche pour installer la mise à jour ».",
          install_timeout: "Android n’a pas répondu à temps.",
          install_session: "Android a refusé de commencer l’installation.",
          install_aborted: "Installation annulée sur le téléphone.",
          install_blocked: "Installation bloquée par Android.",
          install_invalid: "Fichier refusé par Android.",
          install_conflict: "Conflit avec l’application installée.",
          install_incompatible: "Version incompatible avec ce téléphone.",
          install_failed: "Installation refusée par Android.",
          download_too_large: "Fichier reçu plus gros que prévu : refusé, nouvel essai plus tard.",
        },
        needsPermissionHelp: "Sur le téléphone, touchez la notification « Autoriser les mises à jour », puis activez « Autoriser cette source ». Une seule fois.",
        late: "En retard depuis {since}.",
        retry: "Mettre à jour maintenant",
        retryLabel: "Mettre à jour maintenant l’application du téléphone {name}",
        retrySent: "Demande envoyée : la mise à jour démarrera dans la demi-heure environ.",
        reportedAt: "Dernier compte rendu : {when}",
      },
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
      auditSubtitle: "Qui a fait quoi, pour quel enfant, quand. Conservé 2 ans.",
      journal: {
        filterLabel: "Afficher",
        filterAll: "Toute la famille",
        older: "Afficher les entrées plus anciennes",
      },

      // LOT 15 — Adultes de la famille (second parent).
      members: {
        title: "Adultes de la famille",
        sub: "Les personnes qui peuvent voir et régler la supervision des enfants.",
        you: "vous",
        // Marque « (vous) » après le nom de l'adulte connecté.
        youSuffix: "(vous)",
        applyRole: "Changer le rôle",
        applyRoleLabel: "Donner le rôle « {role} » à {name}",
        mfaOn: "Double authentification activée",
        mfaOff: "Sans double authentification",
        roleLabel: "Rôle de {name}",
        ownerOnly: "Seul un propriétaire peut inviter un adulte, changer un rôle ou retirer quelqu’un.",
        roleHelp: "Propriétaire : gère aussi les adultes et peut supprimer la famille. Parent et tuteur : voient et règlent la supervision des enfants.",
        remove: "Retirer",
        removeLabel: "Retirer {name} de la famille",
        removeConfirm: "Retirer {name} de la famille ? Cette personne perdra immédiatement tout accès aux données des enfants.",
        removeButton: "Retirer de la famille",
        leave: "Quitter la famille",
        leaveConfirm: "Quitter cette famille ? Vous n’aurez plus accès aux données des enfants. Les autres adultes gardent leur accès.",
        leaveButton: "Quitter la famille",
        cancel: "Annuler",
        nameLabel: "Votre nom affiché",
        namePlaceholder: "Par exemple : Maman",
        nameHint: "Ce nom apparaît dans le journal à la place de votre adresse e-mail, et pour l’enfant quand son application le proposera (prochaine mise à jour). Deux adultes de la famille ne peuvent pas porter le même nom.",
        nameSave: "Enregistrer",
        nameSaved: "Nom enregistré.",
      },
      invite: {
        title: "Inviter un adulte",
        intro: "Indiquez l’adresse e-mail de son compte. Vous recevrez un code à lui transmettre : il ne fonctionne qu’avec ce compte, une seule fois, pendant 24 heures.",
        emailLabel: "Adresse e-mail de la personne",
        roleLabel: "Rôle",
        submit: "Créer l’invitation",
        ticketLabel: "Code d’invitation pour {email} (affiché une seule fois)",
        kicker: "Code d’invitation pour {email}",
        howTo: "Cette personne crée son compte (ou se connecte) avec cette adresse, puis saisit le code dans « J’ai reçu un code d’invitation ».",
        expiresAt: "Valable jusqu’au {date} · usage unique",
        copy: "Copier",
        copied: "Copié",
        pendingTitle: "Invitations en attente",
        pendingItem: "{email} · {role} · jusqu’au {date}",
        revoke: "Annuler",
        revokeLabel: "Annuler l’invitation de {email}",
      },
      join: {
        title: "J’ai reçu un code d’invitation",
        intro: "Saisissez le code de 10 caractères transmis par le propriétaire de la famille. Vous devez être connecté avec l’adresse e-mail qui a été invitée.",
        codeLabel: "Code d’invitation",
        submit: "Rejoindre la famille",
        done: "Vous avez rejoint la famille « {name} ».",
      },

      // LOT 15 — Profil de l'enfant.
      edit: {
        button: "Modifier",
        buttonLabel: "Modifier le profil de {name}",
        title: "Modifier le profil",
        hint: "La tranche d’âge est calculée à partir de la date de naissance et suit l’âge de l’enfant automatiquement.",
        save: "Enregistrer",
        cancel: "Annuler",
        birthMissing: "Date de naissance non renseignée : ajoutez-la pour que les protections suivent l’âge de {name}.",
        majority: "Supervision possible jusqu’au {date} (18 ans) : elle s’arrêtera automatiquement ce jour-là.",
        ended: "Supervision terminée le {date} (18 ans). Plus rien n’est recueilli. Ce profil et ses données seront effacés le {purge}.",
        endedBadge: "Supervision terminée",
      },
      // Enfant sans date de naissance (créé avant le LOT 15). {name} = prénom.
      birthNeeded: "Renseignez d’abord la date de naissance de {name} avec « Modifier le profil » : elle est nécessaire pour relier un appareil et pour arrêter la supervision à 18 ans.",
      attest: {
        needed: "Avant d’appairer un appareil pour {name}, merci de confirmer :",
        // LOT 26 — nouvelle version des textes : relecture proposée, rien n'est bloqué.
        updated: "Les textes ont été mis à jour pour {name} : merci de les relire et de confirmer.",
        updatedHint: "Nouveauté : l’alerte d’un SOS peut passer par l’opérateur de votre téléphone (SMS gratuits Free) ou, si vous l’activez, par un service WhatsApp gratuit non officiel (CallMeBot). Rien d’autre ne change : l’appairage, le SOS, les notifications et les SMS continuent de fonctionner ; seule l’activation du WhatsApp gratuit attend votre confirmation.",
        authority: "J’exerce l’autorité parentale sur cet enfant.",
        // Notice à lire avec l'enfant, affichée dans l'attestation. {name} = prénom.
        readChild6: "Lire la notice à expliquer à {name} (6-10 ans)",
        readChild11: "Lire la notice à expliquer à {name} (11 ans et plus)",
        theChild: "l’enfant",
        informed: "J’ai expliqué à l’enfant ce que fait cette application, avec la notice qui lui est destinée.",
        readTexts: "La notice destinée à l’enfant et la politique de confidentialité sont dans la page Confidentialité.",
        // {version} : politique de confidentialité (LEGAL_VERSION) ; {childVersion} : notices
        // de l'enfant (CHILD_NOTICE_VERSION, LOT 21), datées séparément.
        version: "Textes en vigueur : politique de confidentialité du {version}, notices de l’enfant du {childVersion}.",
        submit: "Confirmer",
      },
      wizard: {
        step: "Étape {n} sur {total}",
        identityTitle: "Qui est l’enfant ?",
        birthRequired: "La date de naissance est nécessaire : elle adapte les protections à l’âge et arrête la supervision à 18 ans.",
        profilePreview: "Tranche d’âge : {profile}",
        attestTitle: "Votre engagement",
        next: "Continuer",
        back: "Retour",
        cancel: "Annuler",
        choicesTitle: "Que souhaitez-vous activer pour {name} ?",
        choicesIntro: "Rien n’est obligatoire, et rien d’intrusif n’est coché d’avance. Tout se modifie ensuite dans les pages de la console.",
        screenTimeLabel: "Limiter le temps d’écran",
        screenTimeHint: "Suggestion pour cet âge : {minutes} minutes par jour. L’enfant voit le temps qu’il lui reste.",
        minutesIssue: "Indiquez une durée entre 15 et 720 minutes par jour.",
        minutesLabel: "Minutes par jour",
        filteringLabel: "Filtrer les sites inadaptés",
        filteringHint: "Bloque les sites pour adultes. Vous voyez le nom des sites bloqués, jamais les pages consultées.",
        locationLabel: "Pouvoir demander sa position",
        locationHint: "Vous pourrez demander « où es-tu ? ». Votre enfant sait que c’est possible (son écran « Mes données » l’indique) et une notification sur son téléphone lui dit à chaque fois que vous avez demandé où il ou elle est. Désactivé si vous ne cochez pas.",
        zonesLabel: "Être prévenu des arrivées dans une zone",
        zonesHint: "Par exemple « bien arrivé à l’école ». Les zones se créent ensuite dans la page Sécurité / SOS.",
        // Jeune enfant : le journal complet des sites et le bien-être ne sont pas proposés.
        notHereYoung: "Le suivi régulier de la position ne s’active pas ici, mais dans sa page : l’activer y inscrit votre accord (daté, visible dans Confidentialité) et l’enfant le voit dans « Mes données ». Le journal de tous les sites visités et l’analyse de bien-être ne sont pas proposés avant 11 ans.",
        notHere: "Le suivi régulier de la position, le journal de tous les sites visités et l’analyse de bien-être ne s’activent pas ici, mais dans leur page. Les activer y inscrit votre accord (daté, visible dans Confidentialité) et l’enfant le voit dans « Mes données ».",
        create: "Créer le profil",
        birthIssue: {
          missing: "Indiquez la date de naissance.",
          invalid: "Date de naissance invalide.",
          future: "La date de naissance est dans le futur.",
          adult: "Cette personne est majeure : elle ne peut pas être supervisée.",
        },
      },
      notices: {
        title: "Âge et autonomie",
        profileChanged: "{name} est maintenant dans la tranche « {profile} ».",
        hintPreteen: "C’est le moment de revoir les règles avec votre enfant : horaires plus souples, demandes de sites, davantage d’explications. Aucune fonction nouvelle n’a été activée.",
        hintTeen: "Nous vous proposons d’alléger la supervision et d’en décider avec votre enfant. Aucune fonction nouvelle n’a été activée.",
        hintYoung: "Les protections reviennent au profil le plus encadré ; l’analyse de bien-être est éteinte.",
        age15: "{name} a 15 ans : la majorité numérique.",
        age15Hint: "À partir de cet âge, sa réponse est enregistrée comme son consentement et son avis pèse davantage. Nous vous proposons de revoir ensemble ce qui reste utile (position, filtrage, temps d’écran) et d’alléger le reste. Rien ne change tant que vous ne modifiez pas les réglages.",
        majoritySoon: { one: "{name} aura 18 ans demain ({date}).", other: "{name} aura 18 ans dans {count} jours ({date})." },
        majoritySoonHint: "La supervision s’arrêtera automatiquement ce jour-là : appareils retirés, plus aucune donnée recueillie. Pensez à exporter ce que vous souhaitez garder.",
        majorityReached: "{name} est majeur : la supervision est arrêtée.",
        majorityReachedHint: "Ses appareils ont été retirés et plus rien n’est recueilli. Les données restantes s’effacent selon les durées de conservation ; le profil sera supprimé 90 jours après l’arrêt.",
        dismiss: "J’ai compris",
        seeRules: "Revoir les règles",
        // Familles existantes au passage du LOT 15 : réglage de position conservé, à vérifier.
        locationReview: "Position de {name} : le réglage d’avant est conservé",
        locationReviewHint: "Pour un nouvel enfant, le partage de position est désormais désactivé au départ. Pour {name}, rien n’a changé : la position reste disponible à la demande, avec les alertes de zones. Vérifiez que ce choix vous convient.",
        // Réglages sensibles activés avant le LOT 15 et non proposés à cet âge (0052).
        settingsReconciled: "Réglages de {name} mis en cohérence avec son âge",
        settingsReconciledHint: "Le journal de tous les sites visités ou l’analyse de bien-être, activés avant la mise en place des accords datés, ne sont pas proposés à cet âge (ou après la fin de la supervision) : ils ont été coupés, et c’est inscrit au journal. Rien d’autre n’a changé.",
        other: "Une note concerne {name}",
        seeLocation: "Vérifier le réglage de position",
      },
      auditEmpty: "Aucune activité.",

      addChild: {
        nameLabel: "Prénom de l’enfant",
        namePlaceholder: "Prénom",
        birthLabel: "Date de naissance",
        submit: "Ajouter l’enfant",
        title: "Ajouter un enfant",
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
          device: "Le modèle de l’appareil, sa batterie, son stockage et l’état des autorisations de l’appli, ainsi que la version de l’appli et l’état de ses mises à jour (faite, en attente ou bloquée) ; si l’heure du téléphone a été changée de plus de 5 minutes depuis l’appairage, de combien (seulement l’écart)",
          location: "La position selon le mode choisi (périodique, quand vous demandez où il ou elle est, et quand la batterie est presque vide) : sur une carte, avec la date, l’heure, la précision et la batterie à ce moment-là, le trajet d’une journée, et une alerte de batterie faible",
          sos: "La position en direct pendant un SOS déclenché par l’enfant, même si le partage de position est désactivé",
          zones: "Les arrivées dans les zones (et les départs si vous les avez choisis), si les alertes de zones sont activées — même quand le partage de position est désactivé",
          calls: "Le journal des appels, s’il est activé : sens, date, durée et un code à la place du numéro (« Numéro masqué » si l’appelant le cache) — jamais ce qui a été dit",
          filter: "Le filtrage web : nom, catégorie et heure des sites bloqués et des recherches rendues plus sûres — et de chaque site visité si vous activez ce journal — et si le filtrage est actif ou coupé, et depuis quand ; jamais les pages ni leur contenu",
          safety: "Les alertes de sécurité (préado et ado) : catégorie, gravité, appli concernée, nombre et heure, calculées sur l’appareil — jamais le texte ; ainsi que l’état de l’analyse et les pauses",
          requests: "Ses demandes de temps supplémentaire",
          messages: "La lecture de vos messages et la bonne réception de vos actions (pause, sonnerie, demande de position…) ; si vous faites sonner ou verrouillez le téléphone pendant un appel, il ne sonne pas ou il attend la fin de l’appel, et vous voyez qu’il était occupé — jamais avec qui l’enfant parle ni ce qu’il dit",
          alerts: "Une alerte sur vos appareils abonnés et dans la page « Alertes » : SOS et fin du SOS, arrivée ou départ d’une zone, demande ou message, batterie presque vide, protection coupée ou contournée, nouvelle application, appareil sans nouvelles depuis une journée ou retiré — la notification ne montre que le prénom et le type d’alerte",
          export: "Un export de toutes ces informations dans un fichier",
          retention: "Ces informations pendant une durée limitée, puis effacement automatique : en général de 1 mois à 1 an selon le type ; positions et sites visités : la durée que vous choisissez, jusqu’à 1 an. La liste des applis installées reste tant que son profil existe ; une appli désinstallée est effacée 90 jours après, une demande de temps traitée 180 jours après, une demande sur ses données 1 an après la réponse ; le journal des actions est gardé 2 ans (vous pouvez tout effacer en supprimant son profil). À ses 18 ans, plus rien n’est recueilli et son profil est effacé 90 jours plus tard",
        },
        never: {
          content: "Le contenu de ses messages et de ses appels (hors messagerie de l’appli)",
          contacts: "Le nom de ses contacts",
          notifications: "Le texte des notifications",
          pages: "Les pages web consultées",
          passwords: "Les mots de passe",
          media: "L’image de l’écran, de la caméra ou du micro (sauf les photos que l’enfant joint lui-même à son SOS)",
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
  // LOT 18 (#42) — mise à jour automatique de la console.
  appUpdate: {
    updated: "Console mise à jour (version {version}).",
    pendingInput: "Une nouvelle version de la console est prête : elle s’installera dès que votre saisie sera enregistrée ou abandonnée.",
    pendingSos: "Une nouvelle version de la console est prête : elle s’installera après le SOS.",
    pendingManual: "Une nouvelle version de la console est prête. Rechargez la page quand vous le souhaitez (ce navigateur ne permet pas la mise à jour automatique sans risque).",
    dismiss: "Fermer",
  },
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
    // Action inconnue de cette version de la console : jamais de code technique à l'écran.
    fallback: "Autre action",
    // Qui a agi.
    actor: {
      you: "Vous",
      system: "Automatique",
      device: "Appareil de {name}",
      deviceUnknown: "Appareil de l’enfant",
      deleted: "Compte supprimé",
    },
    forChild: "pour {name}",
    // Précisions affichées sous certaines actions.
    detail: {
      roleChange: "{from} → {to}",
      profileChange: "{from} → {to}",
      about: "Concerne : {name}",
      label: "« {label} »",
      // Changement de nom affiché d'un adulte : ancien → nouveau.
      renamed: "{from} → {to}",
      noName: "(sans nom)",
      erased: "Détail retiré : le profil de l’enfant a été effacé",
    },
    actions: {
      family_created: "Famille créée",
      pairing_code_created: "Code d’appairage généré",
      device_enrolled: "Appareil appairé",
      device_revoked: "Appareil retiré",
      rgpd_export: "Export des données",
      rgpd_delete_child: "Suppression d’un profil enfant",
      rgpd_delete_family: "Suppression de la famille",
      // Règles (un libellé par table et par opération).
      access_policies_insert: "Règles générales créées",
      access_policies_update: "Règles générales modifiées",
      access_policies_delete: "Règles générales supprimées",
      screen_time_limits_insert: "Limite de temps d’écran ajoutée",
      screen_time_limits_update: "Limite de temps d’écran modifiée",
      screen_time_limits_delete: "Limite de temps d’écran supprimée",
      app_rules_insert: "Règle d’application ajoutée",
      app_rules_update: "Règle d’application modifiée",
      app_rules_delete: "Règle d’application supprimée",
      child_schedules_insert: "Planning attribué",
      child_schedules_update: "Planning modifié",
      child_schedules_delete: "Planning retiré",
      filter_policy_insert: "Réglages de filtrage créés",
      filter_policy_update: "Réglages de filtrage modifiés",
      filter_policy_delete: "Réglages de filtrage supprimés",
      filter_rules_insert: "Site ajouté à une liste de filtrage",
      filter_rules_update: "Règle de site modifiée",
      filter_rules_delete: "Site retiré d’une liste de filtrage",
      safety_settings_insert: "Réglages de sécurité ado créés",
      safety_settings_update: "Réglages de sécurité ado modifiés",
      safety_settings_delete: "Réglages de sécurité ado supprimés",
      location_settings_insert: "Réglages de position créés",
      location_settings_update: "Réglages de position modifiés",
      location_settings_delete: "Réglages de position supprimés",
      geofences_insert: "Zone créée",
      geofences_update: "Zone modifiée",
      geofences_delete: "Zone supprimée",
      time_grants_insert: "Bonus de temps accordé",
      time_grants_update: "Bonus de temps modifié",
      time_grants_delete: "Bonus de temps retiré",
      schedules_insert: "Planning horaire créé",
      schedules_update: "Planning horaire modifié",
      schedules_delete: "Planning horaire supprimé",
      schedule_windows_insert: "Plage horaire ajoutée",
      schedule_windows_update: "Plage horaire modifiée",
      schedule_windows_delete: "Plage horaire retirée",
      request_decided: "Réponse à une demande de l’enfant",
      // Commandes envoyées à l'appareil.
      command_lock_now: "Verrouillage de l’appareil demandé",
      command_pause: "Pause de l’appareil demandée",
      command_resume: "Fin de la pause demandée",
      command_ring: "Sonnerie de l’appareil demandée",
      command_message: "Message affiché sur l’appareil",
      command_locate: "Position demandée",
      command_cancelled: "Commande annulée",
      report_settings_insert: "Fréquence des relevés réglée",
      report_settings_update: "Fréquence des relevés modifiée",
      report_settings_delete: "Fréquence des relevés remise par défaut",
      command_refresh_report: "Relevé demandé (« Actualiser maintenant »)",
      // LOT 18 — « Mettre à jour maintenant ».
      command_update_app: "Mise à jour de l’application de l’enfant demandée",
      command_ring_stop: "Arrêt de la sonnerie demandé",
      // Consultations sensibles.
      view_location_map: "Carte et positions consultées",
      view_web_history: "Historique des sites consulté",
      view_wellbeing_alerts: "Alertes de sécurité ado consultées",
      view_call_log: "Journal des appels consulté",
      // Adultes de la famille.
      member_invited: "Invitation d’un adulte créée",
      member_invitation_revoked: "Invitation annulée",
      member_joined: "Un adulte a rejoint la famille",
      member_role_changed: "Rôle d’un adulte modifié",
      member_removed: "Adulte retiré de la famille",
      member_left: "Un adulte a quitté la famille",
      member_owner_transferred: "Propriété de la famille transférée automatiquement",
      member_renamed: "Nom affiché d’un adulte modifié",
      account_mfa_enabled: "Double authentification activée",
      account_mfa_disabled: "Double authentification désactivée",
      child_sensitive_reconciled: "Réglages sensibles coupés (non proposés à cet âge)",
      device_deleted: "Appareil supprimé",
      // Profil et âge.
      child_created: "Profil enfant créé",
      child_profile_updated: "Profil enfant corrigé (prénom ou date de naissance)",
      child_age_profile_changed: "Tranche d’âge mise à jour",
      child_purged_after_majority: "Profil effacé, 90 jours après la majorité",
      supervision_ended: "Supervision arrêtée (18 ans)",
      // Consentements et droits.
      consent_parent_attested: "Attestation du parent enregistrée",
      consent_child_recorded: "Réponse de l’enfant enregistrée",
      rights_requested: "Demande de l’enfant sur ses données",
      rights_handled: "Réponse à une demande de l’enfant",
      rights_cancelled: "Demande retirée par l’enfant",
      // Compte.
      account_mfa_recovery_codes_generated: "Codes de secours créés",
      account_mfa_recovery_used: "Code de secours utilisé (double authentification retirée)",
      // LOT 20 — numéro du téléphone de l'enfant (jamais le numéro lui-même).
      child_phone_set: "Numéro du téléphone de l’enfant enregistré",
      child_phone_removed: "Numéro du téléphone de l’enfant retiré",
      view_sos_photo: "Photo jointe à un SOS consultée",
      parent_phone_free_credentials_set: "Identifiants « SMS gratuits Free » enregistrés pour un numéro (jamais la clé)",
      parent_phone_free_credentials_cleared: "Identifiants « SMS gratuits Free » retirés d’un numéro",
      parent_phone_callmebot_key_set: "WhatsApp gratuit (CallMeBot, non officiel) activé pour un numéro (jamais la clé)",
      parent_phone_callmebot_key_cleared: "Clé WhatsApp gratuit (CallMeBot) retirée d’un numéro",
    },
  },

  // LOT 15 — TEXTES LÉGAUX (politique de confidentialité, notices enfant).
  // Versionnés : toute modification de fond impose de changer LEGAL_VERSION
  // (src/lib/legal.ts) ET app.legal_version() (migration), car les accords
  // enregistrés renvoient à la version acceptée. Copie lisible : docs/legal/.
  // Mise en forme : paragraphes séparés par une ligne vide ; « • » = puce.
  legal: {
    policy: {
      title: "Politique de confidentialité",
      s1: {
        title: "1. Qui est responsable de vos données",
        body: "Ce service de contrôle parental est installé et administré par votre famille, pour votre famille. Le responsable du traitement est le parent propriétaire de la famille dans la console. Pour toute question, adressez-vous à lui, puis à la personne qui administre l’hébergement du service.\n\nLes données sont hébergées chez Supabase (société américaine), dans son centre de données de Paris (Union européenne). La console parent est une page web publiée sur GitHub Pages. Les e-mails du compte (confirmation, mot de passe oublié) passent par le service d’envoi d’e-mails choisi par la personne qui administre l’hébergement.\n\nIl n’y a ni publicité, ni mesure d’audience, ni revente, ni partage des données de l’enfant à des fins commerciales.",
      },
      s2: {
        title: "2. Ce que le service enregistre sur l’enfant",
        body: "Surtout des informations générales et des totaux. Seule exception : les messages écrits dans l’application entre les parents et l’enfant sont gardés en entier, pour que chacun puisse les relire.\n\n• Le profil : prénom, date de naissance, tranche d’âge.\n• Le temps d’écran : pour chaque application et chaque jour, la durée, le nombre d’ouvertures, l’heure de la dernière utilisation et le type d’application.\n• La liste des applications installées, avec leur date d’installation.\n• L’état de l’appareil : modèle, batterie, espace libre, et si les autorisations de l’application enfant sont actives ; si l’heure du téléphone a été changée de plus de 5 minutes depuis l’appairage, de combien (l’écart seulement).\n• Les appels, si l’enfant donne l’accès : type d’appel, date, heure et durée. Le numéro est remplacé par un code, qui ne l’affiche pas (un numéro déjà connu peut toutefois être reconnu) ; ni nom de contact, ni contenu.\n• La position, seulement si un parent l’a activée : quand un parent la demande, quand la batterie est presque vide, ou régulièrement si le suivi régulier est choisi ; et pendant un SOS déclenché par l’enfant, même si le partage est éteint. Pour un enfant ajouté avant cette version du service, la position à la demande et les alertes de zones restent actives comme avant : la console invite le parent à vérifier ce réglage.\n• Les entrées et sorties des zones créées par un parent, si les alertes de zones sont activées.\n• Le filtrage web : le nom des sites bloqués, leur type et l’heure. Tous les sites visités (nom et heure seulement) uniquement si un parent active le journal complet, jamais avant 11 ans. L’état du filtrage (actif ou coupé).\n• L’analyse de bien-être, pour un préado ou un ado seulement et si un parent l’active : le texte des notifications est analysé sur l’appareil et n’en sort jamais ; seule une alerte est transmise (catégorie, gravité, application concernée, nombre, heure), ainsi que l’état de l’analyse et ses pauses.\n• Les demandes de l’enfant, les messages que ses parents lui écrivent dans l’application, les alertes SOS.\n• Avec un SOS qu’il déclenche lui-même, et seulement s’il le choisit : un court message (message tout prêt ou texte de 200 caractères au plus) et jusqu’à 3 photos qu’il choisit dans sa galerie ou qu’il prend lui-même avec l’appareil photo du téléphone. L’application n’a pas accès à la caméra et ne prend jamais de photo elle-même. Les photos sont réduites et débarrassées de leurs informations cachées (position, date, modèle du téléphone) avant d’être envoyées.\n• Le numéro du téléphone de l’enfant, si un parent l’enregistre (pour l’appeler en un geste depuis la console).\n• Les alertes envoyées aux parents à partir de ces informations (SOS et fin du SOS, arrivée ou départ d’une zone, demande ou message de l’enfant, batterie presque vide, protection coupée ou contournée, nouvelle application, appareil sans nouvelles depuis une journée ou retiré, alerte de bien-être) : type, heure et court détail (nom de la zone ou de l’application, niveau de batterie, catégorie et gravité) ; jamais le texte d’un message, sauf le message que l’enfant joint lui-même à son SOS. Pour chaque alerte, l’état de la notification et, pour chaque parent, s’il l’a lue.\n• Les règles choisies par les parents, les accords enregistrés et le journal des actions.",
      },
      s3: {
        title: "3. Ce que le service n’enregistre jamais",
        body: "• Le contenu des SMS, des appels, des autres messageries (WhatsApp, Snapchat…) et des notifications.\n• Les pages web consultées et leur contenu.\n• Le nom des contacts.\n• Les mots de passe et ce qui est tapé au clavier.\n• L’image de l’écran, de la caméra ou le son du micro. Seule exception : les photos que l’enfant choisit lui-même de joindre à son SOS (voir plus haut).\n\nL’application n’est jamais cachée : une notification permanente indique à l’enfant que la supervision est active, et l’écran « Mes données » lui montre ce qui est partagé. L’appel d’urgence (112) n’est jamais bloqué.",
      },
      s4: {
        title: "4. Ce que le service enregistre sur les parents",
        body: "• L’adresse e-mail et le mot de passe du compte (le mot de passe est conservé par Supabase sous une forme brouillée qui ne permet pas de le relire), et, si vous l’activez, la double authentification.\n• Le nom affiché que vous choisissez et votre rôle dans la famille.\n• Vos préférences d’affichage.\n• Le journal de vos actions : réglages modifiés, commandes envoyées à l’appareil, exports, et ouverture des pages sensibles depuis la console (carte, historique des sites, alertes de sécurité ado, journal des appels).\n• L’adresse e-mail d’une personne que vous invitez, jusqu’à 30 jours après la fin de l’invitation.\n• Si vous recevez les alertes sur un appareil : l’adresse d’abonnement fournie par son navigateur, les clés qui servent à chiffrer les notifications, un nom d’appareil (par exemple « iPhone · Safari ») et les dates d’abonnement, du dernier envoi réussi et du dernier échec. Vos choix de notification par type d’alerte, les alertes que vous avez lues et quand ; pour un SOS, le parent qui l’a vu en premier.\n• Si vous voulez être prévenu d’un SOS par SMS ou WhatsApp : vos numéros de téléphone, le nom vu par l’enfant (« Papa », « Maman »…), vos choix (SMS, WhatsApp, montrer le numéro à l’enfant pour son bouton « Appeler »), la date de vérification du numéro et, pour chaque envoi, son type, son canal, son état et son heure. Le code de vérification n’est jamais gardé en clair. Les numéros ne sont montrés à l’enfant qu’une fois vérifiés.",
      },
      s5: {
        title: "5. Pourquoi, et sur quelle base",
        body: "Le service aide les parents à protéger et accompagner leur enfant mineur. Il repose sur l’autorité parentale et sur l’information de l’enfant : avant tout appairage, le parent atteste exercer l’autorité parentale et avoir expliqué à l’enfant ce que fait l’application, avec la notice adaptée à son âge. À partir de 15 ans, la réponse du jeune est enregistrée comme son consentement ; un refus est montré aux parents, qui doivent en tenir compte, mais n’arrête rien automatiquement.\n\nLe serveur sait déjà enregistrer la réponse de l’enfant depuis son appareil ; l’écran correspondant arrivera avec une prochaine mise à jour de l’application enfant. En attendant, c’est au parent de recueillir son avis.\n\nLes fonctions les plus sensibles (analyse de bien-être, journal complet des sites, suivi régulier de la position) sont éteintes par défaut. Les activer enregistre l’accord du parent qui le fait ; l’enfant en est informé dans « Mes données ».",
      },
      s6: {
        title: "6. Qui peut voir ces données",
        body: "• Les adultes de la famille (propriétaire, parent, tuteur) invités par le propriétaire.\n• L’enfant, pour ses propres données, depuis son appareil.\n• La personne qui administre l’hébergement du service pour la famille a un accès technique à la base de données.\n• Supabase (hébergement) et GitHub (publication de la console) agissent comme prestataires techniques. Supabase garde des journaux techniques (dont l’adresse internet des appareils et des navigateurs), selon ses propres durées.\n• Quand le filtrage web est actif, le téléphone de l’enfant demande l’adresse des sites autorisés au service Quad9 (fondation suisse) : Quad9 voit le nom de ces sites et l’adresse internet du téléphone, jamais le nom de l’enfant.\n• Sur Android, la position est calculée par les services de localisation de Google présents sur le téléphone.\n• Le fond de carte vient d’OpenStreetMap : pour l’afficher, le navigateur du parent demande les images de la zone regardée aux serveurs d’OpenStreetMap, qui voient donc cette zone et l’adresse internet du parent, jamais l’identité de l’enfant.\n• Si un parent active les notifications sur un appareil, chaque notification passe par le service de notification de son navigateur (Google, Mozilla, Apple ou Microsoft, selon le navigateur). Le message est chiffré pour ce seul appareil : ce service ne peut pas le lire ; il voit l’adresse d’abonnement de l’appareil, l’heure de l’envoi, un identifiant technique de l’alerte et si l’envoi est urgent (c’est le cas d’un SOS). Sur l’appareil du parent, la notification affiche le prénom de l’enfant et le type d’alerte (par exemple « SOS de Léa »), sans position ni détail, y compris sur l’écran verrouillé selon les réglages du téléphone.\n• Si un parent choisit d’être prévenu d’un SOS par SMS ou par WhatsApp : ces messages passent par Twilio (société américaine, prestataire d’envoi), et, pour WhatsApp, par Meta (WhatsApp). Ils contiennent le prénom de l’enfant, l’heure du SOS, un lien vers la console (connexion requise), le texte des derniers messages que l’enfant a joints à son SOS et le nombre de photos jointes ; jamais sa position, jamais les photos elles-mêmes. Ils s’affichent sur l’écran du téléphone du parent, y compris verrouillé. Ces données peuvent être traitées hors de l’Union européenne : le transfert repose sur les garanties prévues par le RGPD (clauses contractuelles types de la Commission européenne, ou cadre de protection des données UE–États-Unis quand le prestataire y adhère). Le numéro du parent est aussi connu de ces prestataires. Un parent abonné Free Mobile peut aussi recevoir ces SMS par l’option gratuite « Notifications par SMS » de son propre abonnement : le SMS est alors remis directement par Free Mobile (opérateur français, sans transfert hors de l’Union européenne), sans passer par Twilio ; l’identifiant et la clé de cette option, saisis par le parent, sont gardés chiffrés et ne sont jamais réaffichés.\n• Si un parent l’active explicitement pour son numéro, l’alerte d’un SOS peut aussi lui parvenir sur WhatsApp par CallMeBot, un service gratuit NON officiel (sans lien avec WhatsApp ni Meta), sans garantie de délai ni de confidentialité, qui peut traiter les données hors de l’Union européenne. Ce message ne contient que le prénom de l’enfant, l’heure du SOS et un lien vers la console (connexion requise) : jamais le texte de l’enfant, sa position, ses photos ni leur nombre. CallMeBot connaît aussi le numéro WhatsApp du parent. La clé de ce service, saisie par le parent, est gardée chiffrée et n’est jamais réaffichée.\n\nPersonne d’autre que ces prestataires. Un adulte qui a activé la double authentification ne peut rien lire sans son code, même avec son mot de passe, ni abonner un appareil à ses alertes.",
      },
      s7: {
        title: "7. Combien de temps",
        body: "Les données anciennes sont effacées automatiquement par une tâche quotidienne du serveur (la page Confidentialité de la console indique son dernier passage) :\n\n• État de l’appareil, commandes : 30 jours.\n• Positions et sites : la durée choisie par le parent, 30 jours par défaut, un an au plus.\n• Appels, zones, alertes (dont celles de la page « Alertes » des parents, avec leur état lu ou non lu) : 90 jours.\n• Temps d’écran, bonus, demandes traitées : 180 jours.\n• Messages, SOS et leurs alertes, demandes sur les données une fois traitées : un an. Les messages joints par l’enfant à son SOS et la trace des SMS / WhatsApp envoyés pour ce SOS suivent le SOS : un an.\n• Photos jointes par l’enfant à un SOS : 30 jours.\n• Numéros de téléphone des parents : tant que le parent les garde (un numéro jamais vérifié : 30 jours), avec les clés des services d’envoi gratuits (Free, CallMeBot) que le parent y a enregistrées, effacées avec le numéro ou dès que le parent les retire. Numéro de l’enfant : tant que le profil existe. SMS d’essai et codes de vérification envoyés : 30 jours ; trace des demandes de code (pour limiter les envois) : 24 heures.\n• Notifications envoyées aux appareils des parents (file d’envoi) : 7 jours. Appareil abonné aux notifications : jusqu’à son retrait, ou 30 jours après l’expiration de son abonnement. Choix de notification : tant que le compte du parent existe.\n• Journal des actions : deux ans. Quand un enfant est supprimé, ses entrées perdent son prénom, le lien vers lui et leur détail : seule reste la trace de ce qu’ont fait les adultes (qui, quoi, quand).\n• Applications désinstallées : 90 jours après la désinstallation.\n• Pauses de l’analyse de bien-être : 90 jours après leur fin.\n• Notes sur l’âge : 90 jours après lecture, un an au plus.\n• Codes d’appairage et invitations : 30 jours après usage ou expiration ; essais de codes : 24 heures.\n• Profil, liste des applications installées, règles, état du filtrage et de l’analyse, accords et demandes en attente : tant que le profil existe.\n\nLe détail figure dans la page Confidentialité de la console.",
      },
      s8: {
        title: "8. La fin de la supervision à 18 ans",
        body: "La supervision s’arrête automatiquement le jour des 18 ans de l’enfant, d’après sa date de naissance (obligatoire dans la console) : ses appareils sont retirés, plus rien n’est recueilli, et un nouvel appairage est refusé. Les parents sont prévenus 90, 30 et 7 jours avant. Les données restantes suivent les durées ci-dessus, et le profil est effacé 90 jours après l’arrêt (le journal garde, sans le prénom, la trace des actions des adultes).",
      },
      s9: {
        title: "9. Vos droits et ceux de l’enfant",
        body: "Depuis la console, un parent peut à tout moment : télécharger toutes les données d’un enfant (fichier brut et version lisible), corriger son prénom et sa date de naissance, supprimer un enfant, supprimer la famille, supprimer son propre compte. Par sécurité, ces trois suppressions demandent de confirmer son identité juste avant (mot de passe, ou code à 6 chiffres si la double authentification est active).\n\nL’enfant a les mêmes droits sur ses données : il peut demander à ses parents une copie ou un effacement. Le serveur est prêt pour qu’il le fasse aussi depuis son appareil ; cet écran arrivera avec une prochaine mise à jour de l’application enfant. Il faut lui répondre dans un délai d’un mois, et expliquer un refus.\n\nVous pouvez aussi vous adresser à la CNIL (www.cnil.fr) si vous estimez que vos droits ne sont pas respectés.",
      },
      s10: {
        title: "10. Évolution de ce texte",
        body: "Ce texte porte une date de version. S’il change sur le fond, la nouvelle version est datée et les accords déjà enregistrés gardent la trace de la version acceptée.",
      },
    },
    child6: {
      title: "Ce que fait cette application — pour toi (6-10 ans)",
      s1: {
        title: "Pourquoi cette application est là",
        body: "Tes parents ont installé cette application sur ton appareil pour t’aider à bien l’utiliser et pour te protéger. Elle n’est jamais cachée : tu la vois toujours.",
      },
      s2: {
        title: "Ce que tes parents voient",
        body: "• Combien de temps tu passes sur tes jeux et tes applications.\n• Quelles applications sont installées.\n• Si la batterie de ton appareil est presque vide.\n• Si l’heure de ton appareil a été changée de plus de 5 minutes : seulement de combien.\n• Les sites qui ont été bloqués.\n• Tes appels, seulement si tu le permets : quand, et combien de temps. Jamais ce qui est dit.\n• Où tu es, seulement s’ils l’ont choisi (la page « Mes données » te le montre), et quand ta batterie est presque vide. Quand ils demandent où tu es, ton appareil te le dit.\n• Si tu appuies sur SOS, ils voient où tu es.\n• Avec ton SOS, si tu le choisis, tu peux écrire un message et joindre des photos que tu choisis ou que tu prends toi-même. Ton message part aussi par SMS ou WhatsApp sur le téléphone de tes parents, s’ils l’ont choisi. Selon le choix de tes parents, l’alerte peut aussi passer par l’opérateur de leur téléphone (SMS) ou par un service WhatsApp non officiel ; ce service ne reçoit que ton prénom et l’heure. Tes photos, seulement dans leur console, et elles sont effacées après 30 jours.\n• Le bouton « Appeler » de ton SOS ouvre le téléphone avec le numéro de papa ou maman : c’est toi qui appuies pour appeler.\n• Quand tu arrives dans un endroit qu’ils ont choisi (la maison, l’école), s’ils l’ont activé.\n• Les messages que tes parents t’envoient dans l’application, et tes demandes de temps.\n• Tes parents reçoivent une alerte sur leur téléphone quand tu appuies sur SOS, quand tu arrives dans un endroit qu’ils ont choisi (ou que tu en pars, s’ils l’ont demandé), quand tu fais une demande, quand ta batterie est presque vide, quand une nouvelle application est installée, quand une protection de l’application est coupée, ou si ton appareil ne donne plus de nouvelles pendant une journée.",
      },
      s3: {
        title: "Ce que tes parents ne voient jamais",
        body: "• Ce que tu écris à tes amis et ce qu’ils t’écrivent.\n• Ce que tu dis au téléphone.\n• Tes photos (sauf celles que tu choisis toi-même de joindre à ton SOS).\n• Ton écran, ta caméra, ton micro.",
      },
      s4: {
        title: "Ce que tes parents peuvent faire",
        body: "• Choisir combien de temps tu peux utiliser l’appareil.\n• Bloquer des applications ou des sites qui ne sont pas pour ton âge.\n• Mettre l’appareil en pause. Tu le vois à l’écran.\n• Faire sonner l’appareil ou le verrouiller. Si tu es au téléphone à ce moment-là, il ne sonne pas ou il attend la fin de l’appel, et tes parents voient que ton téléphone était occupé. Ils ne voient jamais avec qui tu parles ni ce que tu dis.\n\nTu peux toujours demander plus de temps. Tu peux toujours appeler les secours (le 112).",
      },
      s5: {
        title: "Si quelque chose t’inquiète",
        body: "Tu as un bouton SOS pour prévenir tes parents. Et tu peux toujours leur poser des questions : dans l’application, la page « Mes données » te montre tout ce qui est partagé. Tu peux aussi leur demander de voir tes données, ou de les effacer.",
      },
    },
    child11: {
      title: "Ce que fait cette application — pour toi (11 ans et plus)",
      s1: {
        title: "L’idée",
        body: "Tes parents utilisent cette application pour t’accompagner, pas pour t’espionner. Elle n’est jamais cachée : une notification reste affichée, et l’écran « Mes données » te montre à tout moment ce qui est partagé.",
      },
      s2: {
        title: "Ce qui est partagé avec tes parents",
        body: "• Ton temps d’écran, application par application, et la liste de tes applications.\n• L’état de ton appareil (batterie, espace libre), et de combien son heure a été changée si c’est de plus de 5 minutes (seulement l’écart).\n• Tes appels, seulement si tu donnes l’accès : date, heure, durée. Le numéro est remplacé par un code (un numéro que tes parents connaissent déjà peut être reconnu). Jamais ce qui est dit.\n• Les sites bloqués par le filtrage. Tous les sites visités (leur nom et l’heure) seulement si tes parents activent ce réglage ; tu le vois alors dans « Mes données ».\n• Ta position, seulement si tes parents l’ont activée : quand ils la demandent, quand ta batterie est presque vide, ou régulièrement s’ils l’ont choisi. Et pendant un SOS que tu déclenches, même si le partage est éteint.\n• Tes arrivées et départs dans les zones qu’ils ont créées (maison, collège…), si ce réglage est activé.\n• Pour le filtrage, le nom des sites passe par un service extérieur (Quad9), qui ne sait pas qui tu es.\n• Des alertes sur le téléphone de tes parents : quand tu déclenches un SOS (et quand il se termine), quand tu arrives dans une zone ou en pars (selon leurs réglages), quand tu leur fais une demande ou leur envoies un message (jamais le texte), quand ta batterie est presque vide, quand une autorisation de l’application ou l’analyse de bien-être est coupée, quand le filtrage est coupé ou contourné, quand une nouvelle application est installée, ou si ton téléphone ne donne plus de nouvelles depuis une journée. La notification montre seulement ton prénom et le type d’alerte ; le détail se lit dans leur console. Ces alertes sont effacées après 90 jours (un an pour un SOS).\n• Avec un SOS que tu déclenches, si tu le choisis : un message (tout prêt ou écrit par toi) et jusqu’à 3 photos que tu choisis ou que tu prends toi-même (l’application n’a pas accès à ta caméra). Les photos sont réduites et perdent leurs informations cachées (position, date) avant de partir ; tes parents les voient dans leur console, et elles sont effacées après 30 jours. Si tes parents l’ont choisi, ton SOS et ton message leur arrivent aussi par SMS ou WhatsApp (via le prestataire Twilio, et Meta pour WhatsApp) : ton prénom, l’heure, ton message et un lien, jamais ta position ni tes photos. Selon le choix de tes parents, l’alerte peut aussi passer par l’opérateur de leur téléphone (SMS) ou par un service WhatsApp non officiel ; il ne reçoit que ton prénom et l’heure. L’écran de ton SOS te dit par quels moyens tes parents sont prévenus.\n• Le numéro de ton téléphone, si un parent l’enregistre pour pouvoir t’appeler en un geste.",
      },
      s3: {
        title: "L’analyse de bien-être",
        body: "Si tes parents l’activent et si tu accordes l’accès aux notifications, le texte de tes notifications est analysé sur ton appareil pour repérer un danger (harcèlement, contact suspect, mal-être). Le texte ne quitte jamais ton appareil. Tes parents reçoivent seulement une alerte : la catégorie, la gravité, l’application, le nombre de fois et l’heure. Sur leur téléphone, la notification dit seulement « alerte de bien-être », sans la catégorie. Tu peux mettre l’analyse en pause ; tes parents voient qu’une pause est en cours, pas ce qui est masqué.",
      },
      s4: {
        title: "Ce qui n’est jamais partagé",
        body: "Le contenu de tes SMS, de tes appels et de tes messages sur les autres applications, le nom de tes contacts, les pages que tu consultes, tes mots de passe, ton écran, ta caméra, ton micro. Tes photos non plus, sauf celles que tu choisis toi-même de joindre à ton SOS.",
      },
      s5: {
        title: "Ce que tes parents peuvent faire",
        body: "Fixer des limites de temps et des horaires, bloquer une application ou un site, mettre l’appareil en pause ou le verrouiller, le faire sonner, t’envoyer un message, demander ta position. Les pauses, le verrouillage, la sonnerie et les messages s’affichent sur ton écran. Si tu es en appel quand tes parents font sonner ou verrouillent ton téléphone, il ne sonne pas ou il attend la fin de l’appel, et ils voient que ton téléphone était occupé ; ils ne voient jamais avec qui tu parles ni ce que tu dis. Quand tes parents demandent ta position, une notification te le dit ; « Mes données » te dit s’ils peuvent la demander. La plupart de leurs actions (règles, commandes, consultation de ta position depuis la console) sont inscrites dans un journal, que tu peux lire dans « Mes données ». L’appel d’urgence (112) n’est jamais bloqué.",
      },
      s6: {
        title: "Tes droits",
        body: "• Tu peux demander plus de temps, ou l’accès à un site si tes parents ont activé cette option.\n• Tu peux demander à tes parents une copie de tes données, ou leur effacement : ils doivent te répondre dans un délai d’un mois, et t’expliquer un refus. Tu peux aussi le demander directement depuis ton appareil, dans « Mes données ».\n• Tes parents doivent t’avoir expliqué tout cela avant de relier ton appareil. Après l’appairage, ton appareil te demande aussi ton avis. À partir de 15 ans, ta réponse compte comme ton consentement : si tu dis non, tes parents le voient et doivent en parler avec toi. L’application ne s’arrête pas toute seule.\n• À 18 ans, la supervision s’arrête automatiquement : plus rien n’est recueilli, et les règles sont levées dès que ton appareil se connecte.",
      },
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
