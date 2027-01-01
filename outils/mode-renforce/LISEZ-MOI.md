# Assistant Windows du mode Renforcé

L’appairage en mode Standard doit être terminé avant l’activation. Dans **⁧أمانة⁩ Amana** (supervision familiale), activez « Verrouillage de l’écran à distance ». Activez le débogage USB dans les options pour les développeurs. Branchez ensuite **un seul téléphone** en USB et double-cliquez sur `Activer-ModeRenforce.cmd`. Si Windows affiche « Windows a protégé votre ordinateur », choisissez « Informations complémentaires », puis « Exécuter quand même ».

L’assistant fonctionne sans droits d’administrateur. Il cherche `adb` dans le PATH et le SDK Android. S’il est absent, il télécharge les platform-tools officiels depuis `dl.google.com` dans ce dossier et vérifie la signature Authenticode de Google avant de les utiliser.

Pour vérifier le téléphone sans rien modifier ni appeler `dpm`, ouvrez PowerShell dans ce dossier :

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\Activer-ModeRenforce.ps1 -Verifier
```

L’assistant vérifie le paquet `fr.coconfamilial.enfant`, son certificat, l’absence des drapeaux debug et testOnly, l’administrateur actif, les propriétaires, les utilisateurs et les comptes. L’empreinte de production vient du manifeste public `latest.json` de la release `app-enfant-v2`. Le paramètre `-EmpreinteCertificat` sert aux variantes de test signées avec une autre clé.

Android fournit les totaux par type via `dumpsys account --checkin`, y compris pour les comptes masqués, les applications et la carte SIM. Aucun nom de compte n’est demandé ou enregistré. Si des comptes sont présents, seuls leur type et leur nombre sont affichés. Vérifiez leur synchronisation, retirez-les vous-même dans l’écran Android ouvert par l’assistant, puis laissez-le tout revérifier. Il ne supprime, n’efface et ne désinstalle rien.

L’activation exige de taper exactement `ACTIVER`. En cas de refus, réactivez l’administrateur de l’application si le message le demande. Dans les 30 minutes suivant l’activation, avant le verrouillage éventuel des réglages, remettez les comptes nécessaires, coupez le débogage USB et réactivez le Bloqueur automatique sur Samsung.

## Tests avec un faux adb

Aucun téléphone n’est utilisé :

```powershell
pwsh -NoProfile -File .\tests\Tester-Assistant.ps1
pwsh -NoProfile -File .\tests\Tester-Assistant.ps1 -WindowsPowerShell
```

Les tests couvrent les appareils absents, multiples ou non autorisés, l’application absente, debug ou testOnly, les comptes et leur confidentialité, le second utilisateur, l’autre propriétaire, la mauvaise signature, `-Verifier`, l’échec de `dpm`, la réactivation de l’administrateur et la réussite.
