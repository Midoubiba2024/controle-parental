#Requires -Version 5.1
[CmdletBinding()]
param(
    [switch]$Verifier,
    [string]$AdbPath,
    [string]$EmpreinteCertificat = 'd26dbcf3d88b7f9ab20c499125f79aae7c1ed49c7e1c3a5e53f44f6653961f30'
)

Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object Text.UTF8Encoding($false)
$script:Paquet = 'fr.coconfamilial.enfant'
$script:Composant = 'fr.coconfamilial.enfant/fr.controleparental.child.service.AdminReceiver'
$script:Adb = $null
$script:Serie = $null
$ancienneSerie = $env:ANDROID_SERIAL

function Ecrire([string]$Texte = '') {
    Write-Host $Texte
}

function Arreter([string]$Message) {
    throw $Message
}

function Convertir-Hex([byte[]]$Octets) {
    $sha = [System.Security.Cryptography.SHA256]::Create()
    try {
        return (($sha.ComputeHash($Octets) | ForEach-Object { $_.ToString('x2') }) -join '')
    } finally {
        $sha.Dispose()
    }
}

function Lire-U32([byte[]]$Donnees, [int]$Position) {
    if ($Position -lt 0 -or $Position + 4 -gt $Donnees.Length) { Arreter 'Le certificat de l''application est illisible.' }
    return [BitConverter]::ToUInt32($Donnees, $Position)
}

function Lire-U64([byte[]]$Donnees, [int]$Position) {
    if ($Position -lt 0 -or $Position + 8 -gt $Donnees.Length) { Arreter 'Le certificat de l''application est illisible.' }
    return [BitConverter]::ToUInt64($Donnees, $Position)
}

function Lire-Bloc([byte[]]$Donnees, [ref]$Position) {
    $taille = [uint64](Lire-U32 $Donnees $Position.Value)
    $Position.Value += 4
    if ($taille -gt [uint64]($Donnees.Length - $Position.Value)) { Arreter 'Le certificat de l''application est illisible.' }
    $bloc = New-Object byte[] ([int]$taille)
    [Buffer]::BlockCopy($Donnees, $Position.Value, $bloc, 0, [int]$taille)
    $Position.Value += [int]$taille
    return $bloc
}

function Lire-CertificatSignataire([byte[]]$Valeur) {
    $p = 0
    $signataires = Lire-Bloc $Valeur ([ref]$p)
    $p = 0
    $signataire = Lire-Bloc $signataires ([ref]$p)
    if ($p -ne $signataires.Length) { Arreter 'Plusieurs signataires inattendus.' }
    $p = 0
    $donneesSignees = Lire-Bloc $signataire ([ref]$p)
    $p = 0
    [void](Lire-Bloc $donneesSignees ([ref]$p))
    $certificats = Lire-Bloc $donneesSignees ([ref]$p)
    $p = 0
    return Lire-Bloc $certificats ([ref]$p)
}

function Lire-EmpreintesApk([string]$Chemin) {
    $apk = [IO.File]::ReadAllBytes($Chemin)
    $eocd = -1
    $debut = [Math]::Max(0, $apk.Length - 65557)
    for ($i = $apk.Length - 22; $i -ge $debut; $i--) {
        if ((Lire-U32 $apk $i) -eq 0x06054b50) { $eocd = $i; break }
    }
    if ($eocd -lt 0) { Arreter 'Le fichier APK transmis par le téléphone est illisible.' }
    $central = [int](Lire-U32 $apk ($eocd + 16))
    if ($central -lt 32 -or $central -gt $apk.Length) { Arreter 'Le bloc de signature de l''application est absent.' }
    $magie = [Text.Encoding]::ASCII.GetString($apk, $central - 16, 16)
    if ($magie -cne 'APK Sig Block 42') { Arreter 'Le bloc de signature de l''application est absent.' }
    $taille = [uint64](Lire-U64 $apk ($central - 24))
    if ($taille -lt 24 -or $taille -gt [uint64]($central - 8)) { Arreter 'Le bloc de signature de l''application est illisible.' }
    $depart = $central - [int]$taille - 8
    if ($depart -lt 0 -or (Lire-U64 $apk $depart) -ne $taille) { Arreter 'Le bloc de signature de l''application est illisible.' }

    $valeurs = @{}
    $p = $depart + 8
    $fin = $central - 24
    while ($p -lt $fin) {
        $taillePaire = [uint64](Lire-U64 $apk $p)
        $p += 8
        if ($taillePaire -lt 4 -or $taillePaire -gt [uint64]($fin - $p)) { Arreter 'Le bloc de signature de l''application est illisible.' }
        $id = [int64](Lire-U32 $apk $p)
        $p += 4
        $tailleValeur = [int]$taillePaire - 4
        $valeur = New-Object byte[] $tailleValeur
        [Buffer]::BlockCopy($apk, $p, $valeur, 0, $tailleValeur)
        if ($valeurs.ContainsKey($id)) { Arreter 'Bloc de signature en double.' }
        $valeurs[$id] = $valeur
        $p += $tailleValeur
    }

    foreach ($id in @([int64]0x1b93ad61, [Convert]::ToInt64('f05368c0', 16), [int64]0x7109871a)) {
        if ($valeurs.ContainsKey($id)) {
            Convertir-Hex (Lire-CertificatSignataire $valeurs[$id])
        }
    }

}

function Trouver-Adb {
    if ($AdbPath) {
        if (-not (Test-Path -LiteralPath $AdbPath -PathType Leaf)) { Arreter 'Le fichier adb indiqué est introuvable.' }
        return (Resolve-Path -LiteralPath $AdbPath).Path
    }

    $commande = Get-Command adb.exe -ErrorAction SilentlyContinue
    if (-not $commande) { $commande = Get-Command adb -ErrorAction SilentlyContinue }
    if ($commande) { return $commande.Source }

    $racines = @($env:ANDROID_HOME, $env:ANDROID_SDK_ROOT)
    if ($env:LOCALAPPDATA) { $racines += Join-Path $env:LOCALAPPDATA 'Android\Sdk' }
    foreach ($racine in $racines) {
        if (!$racine) { continue }
        $candidat = Join-Path $racine 'platform-tools\adb.exe'
        if (Test-Path -LiteralPath $candidat -PathType Leaf) { return $candidat }
    }

    $dossier = Join-Path $PSScriptRoot 'platform-tools'
    $adb = Join-Path $dossier 'adb.exe'
    if (-not (Test-Path -LiteralPath $adb -PathType Leaf)) {
        Ecrire 'adb est absent. Téléchargement des outils officiels de Google…'
        $zip = Join-Path $PSScriptRoot 'platform-tools-windows.zip'
        try {
            Invoke-WebRequest -Uri 'https://dl.google.com/android/repository/platform-tools-latest-windows.zip' -OutFile $zip -UseBasicParsing
            Expand-Archive -LiteralPath $zip -DestinationPath $PSScriptRoot -Force
        } catch {
            Arreter 'Impossible de télécharger les outils Google. Vérifiez la connexion Internet puis relancez l''assistant.'
        } finally {
            Remove-Item -LiteralPath $zip -Force -ErrorAction SilentlyContinue
        }
    }

    $signature = Get-AuthenticodeSignature -LiteralPath $adb
    $editeur = if ($signature.SignerCertificate) { $signature.SignerCertificate.Subject } else { '' }
    if ($signature.Status -ne 'Valid' -or $editeur -notmatch '(^|, )(CN|O)=Google LLC([, ]|$)') {
        Arreter 'La signature Google des outils téléchargés n''est pas valide. Ils ne seront pas utilisés.'
    }
    return $adb
}

function Invoquer-Adb {
    param([string[]]$Arguments)
    # Sans -n, « adb shell » lit le clavier de l'assistant et avale la réponse
    # du parent : ACTIVER n'arrivait jamais jusqu'à la question.
    if ($Arguments[0] -eq 'shell') { $Arguments = @('shell', '-n') + @($Arguments | Select-Object -Skip 1) }
    # Les messages natifs (y compris les erreurs) ne sont jamais réaffichés.
    # En 5.1, une ligne sur stderr peut sinon interrompre le script avant
    # la lecture du code retour (notamment si Android a retiré l’admin).
    $ErrorActionPreference = 'Continue'
    $sortie = & $script:Adb @Arguments 2>$null
    $code = $LASTEXITCODE
    return [pscustomobject]@{ Sortie = ($sortie -join "`n"); Code = $code }
}

function Exiger-Adb {
    param([string[]]$Arguments, [string]$Message)
    $r = Invoquer-Adb $Arguments
    if ($r.Code -ne 0) { Arreter $Message }
    return $r.Sortie
}

function Selectionner-Telephone {
    $r = Invoquer-Adb @('devices')
    if ($r.Code -ne 0) { Arreter 'adb ne répond pas. Fermez les autres outils Android puis relancez l''assistant.' }
    $lignes = @($r.Sortie -split "`r?`n" | Where-Object { $_ -match '\S' -and $_ -notmatch '^List of devices attached' })
    $appareils = @($lignes | ForEach-Object {
        $morceaux = $_ -split '\s+'
        if ($morceaux.Count -ge 2) { [pscustomobject]@{ Serie = $morceaux[0]; Etat = $morceaux[1] } }
    })
    if ($appareils.Count -eq 0) { Arreter 'Aucun téléphone n''est branché. Branchez un seul téléphone en USB et autorisez le débogage sur son écran.' }
    if ($appareils.Count -gt 1) { Arreter 'Plusieurs appareils sont branchés. Débranchez-les tous sauf le téléphone déjà appairé.' }
    if ($script:Serie -and $script:Serie -cne $appareils[0].Serie) { Arreter 'Le téléphone a changé. Recommencez les vérifications.' }
    $script:Serie = $appareils[0].Serie
    $env:ANDROID_SERIAL = $script:Serie
    if ($appareils[0].Etat -eq 'unauthorized') {
        Arreter 'Le téléphone n''a pas autorisé cet ordinateur. Déverrouillez-le et acceptez la question « Autoriser le débogage USB ». Sur Samsung, vérifiez aussi que le Bloqueur automatique autorise les commandes par câble.'
    }
    if ($appareils[0].Etat -ne 'device') {
        Arreter 'Le téléphone n''est pas prêt. Déverrouillez-le, vérifiez l''autorisation de débogage USB puis relancez l''assistant. Sur Samsung, vérifiez le Bloqueur automatique.'
    }
}

function Lire-Comptes {
    # AccountManagerService --checkin interroge la base Android, y compris les
    # comptes masqués. Il ne demande jamais les noms des comptes.
    $erreur = 'Android ne permet pas de vérifier les comptes. Aucune activation.'
    $sortie = Exiger-Adb @('shell', 'dumpsys', 'account', '--checkin') $erreur
    $lignes = @($sortie -split '\r?\n' | Where-Object { $_.Trim() })
    if (!$lignes.Count -or $lignes[0] -notmatch '^User UserInfo\{0:.*\}:$') { Arreter $erreur }
    foreach ($ligne in ($lignes | Select-Object -Skip 1)) {
        if ($ligne -notmatch '^\s*([A-Za-z0-9_.-]+),([1-9][0-9]*)\s*$') { Arreter $erreur }
        [pscustomobject]@{ Type = $Matches[1]; Nombre = $Matches[2] }
    }
}

function Afficher-Comptes($Comptes) {
    Ecrire 'Comptes encore présents (type et nombre seulement) :'
    foreach ($compte in $Comptes) { Ecrire ('  - {0} : {1}' -f $compte.Type, $compte.Nombre) }
}

function Lire-Politique {
    $erreur = 'Impossible de vérifier les administrateurs Android. Sur Samsung, vérifiez le Bloqueur automatique.'
    $etat = Exiger-Adb @('shell', 'dumpsys', 'device_policy') $erreur
    if ($etat -notmatch 'Enabled Device Admins \(User 0[),]' -or $etat -match 'DUMP TIMEOUT') { Arreter $erreur }
    $composant = [regex]::Escape($script:Composant)
    $admin = $etat -match "(?m)^\s*$composant\s*:"
    $actif = $etat -match "(?m)^\s*Device Owner:\s*admin=ComponentInfo\{$composant\}"
    if ($etat -match '(?m)^\s*Profile Owner\b' -or (!$actif -and $etat -match '(?m)^\s*Device Owner:')) {
        Arreter 'Un autre propriétaire ou administrateur de profil est déjà présent. Aucun changement.'
    }
    return [pscustomobject]@{ AdminActif = $admin; DejaActif = $actif }
}

function Verifier-Application {
    $chemin = Exiger-Adb @('shell', 'pm', 'path', $script:Paquet) 'L''application Supervision familiale n''est pas installée. Appairez-la en mode Standard avant cet assistant.'
    $ligne = @($chemin -split "`r?`n" | Where-Object { $_ -match '^package:' }) | Select-Object -First 1
    if (-not $ligne) { Arreter 'Le chemin de l''application est illisible. Aucune modification n''a été faite.' }
    $distant = $ligne.Substring(8).Trim()
    $info = Exiger-Adb @('shell', 'dumpsys', 'package', $script:Paquet) 'Impossible de vérifier la version installée de l''application.'
    if ($info -notmatch '(?im)^\s*(pkg)?flags=\[') { Arreter 'Version Android illisible. Activation annulée.' }
    if ($info -match '\bDEBUGGABLE\b') { Arreter 'L''application installée est une version de développement. Installez la version publiée et appairez-la avant de continuer.' }
    if ($info -match '\bTEST_ONLY\b') { Arreter 'L''application installée est une version réservée aux tests. Installez la version publiée et appairez-la avant de continuer.' }

    $local = Join-Path $PSScriptRoot ('verification-' + [Guid]::NewGuid().ToString('N') + '.apk')
    try {
        [void](Exiger-Adb @('pull', $distant, $local) 'Impossible de lire le certificat de l''application installée.')
        $empreintes = @(Lire-EmpreintesApk $local)
        $attendue = $EmpreinteCertificat.Replace(':', '').ToLowerInvariant()
        if ($attendue -notmatch '^[0-9a-f]{64}$') { Arreter 'L''empreinte de certificat configurée est illisible.' }
        if ($empreintes.Count -eq 0 -or @($empreintes | Where-Object { $_ -ne $attendue }).Count -gt 0) {
            Arreter 'Le certificat de l''application n''est pas celui de notre version publiée. Aucune modification n''a été faite.'
        }
    } finally {
        Remove-Item -LiteralPath $local -Force -ErrorAction SilentlyContinue
    }
    Ecrire 'Application présente, version publiée et certificat conforme.'
}

function Verifier-Utilisateurs {
    $sortie = Exiger-Adb @('shell', 'pm', 'list', 'users') 'Impossible de vérifier les utilisateurs Android.'
    $utilisateurs = [regex]::Matches($sortie, 'UserInfo\{(\d+):')
    if ($utilisateurs.Count -ne 1 -or $utilisateurs[0].Groups[1].Value -ne '0') {
        Arreter 'Android exige un seul utilisateur. Le parent doit retirer les autres utilisateurs ou profils dans les Réglages, puis relancer l''assistant. L''assistant ne retire rien.'
    }
    Ecrire 'Un seul utilisateur Android.'
}

function Faire-Verifications {
    Selectionner-Telephone
    Verifier-Application
    Verifier-Utilisateurs
    $politique = Lire-Politique
    $dejaActif = $politique.DejaActif
    $adminActif = $politique.AdminActif
    if (-not $dejaActif -and -not $adminActif) {
        Arreter 'L''administrateur de Supervision familiale n''est pas actif. Ouvrez l''application et activez l''administrateur de l''appareil, puis relancez l''assistant.'
    }
    $comptes = @(Lire-Comptes)
    return [pscustomobject]@{ DejaActif = $dejaActif; AdminActif = $adminActif; Comptes = $comptes }
}

function Afficher-Samsung {
    $fabricant = Exiger-Adb @('shell', 'getprop', 'ro.product.manufacturer') 'Impossible de lire le fabricant du téléphone.'
    if ($fabricant -match '(?i)samsung') {
        Ecrire 'Samsung : si une commande USB est refusée, ouvrez Réglages → Sécurité et confidentialité → Bloqueur automatique et autorisez temporairement les commandes par câble. Réactivez ensuite cette protection.'
    }
}

try {
    Ecrire '=== Activation du mode Renforcé ==='
    Ecrire 'L''appairage Standard doit déjà être terminé. Aucun compte, fichier ou réglage ne sera supprimé par cet assistant.'
    $script:Adb = Trouver-Adb
    $etat = Faire-Verifications

    if ($etat.DejaActif) {
        Ecrire 'Le mode Renforcé est déjà actif sur ce téléphone. Rien à changer.'
        exit 0
    }

    if ($etat.Comptes.Count -gt 0) {
        Afficher-Comptes $etat.Comptes
        if ($Verifier) {
            Ecrire 'Vérification terminée : aucun changement n''a été fait. Retirez les comptes avant l''activation.'
            exit 1
        }
        Ecrire 'Vérifiez d''abord que leur synchronisation est terminée pour ne perdre aucune donnée.'
        while ($true) {
            Ecrire 'L''écran des comptes va s''ouvrir. Le PARENT retire chaque compte sur le téléphone ; l''assistant ne le fait jamais.'
            [void](Invoquer-Adb @('shell', 'am', 'start', '-a', 'android.settings.SYNC_SETTINGS'))
            [void](Read-Host 'Quand tous les comptes sont retirés, revenez ici et appuyez sur Entrée')
            $etat = Faire-Verifications
            if ($etat.Comptes.Count -eq 0) { break }
            Afficher-Comptes $etat.Comptes
        }
    } elseif ($Verifier) {
        Ecrire 'Vérification réussie : le téléphone peut être activé. Aucun changement n''a été fait.'
        exit 0
    }

    Afficher-Samsung
    Ecrire ''
    Ecrire 'Résumé : un seul téléphone, application publiée (vérifiez que l''appairage est terminé), un seul utilisateur, aucun autre propriétaire, aucun compte.'
    Ecrire 'Android va nommer Supervision familiale propriétaire de l''appareil. Les appels, le 112, les SMS et Internet restent disponibles.'
    Ecrire 'Le mode sans échec et la réinitialisation ne sont jamais verrouillés par l''application.'
    Ecrire 'Après activation, vous avez 30 minutes pour remettre les comptes et couper le débogage USB avant le verrouillage éventuel des réglages.'
    $confirmation = Read-Host 'Pour continuer, écrivez ACTIVER ; tout autre texte annule'
    if ($confirmation -cne 'ACTIVER') {
        Ecrire 'Activation annulée. Le téléphone n''a pas été modifié.'
        exit 1
    }

    $etat = Faire-Verifications
    if ($etat.DejaActif -or $etat.Comptes.Count) { Arreter 'La situation a changé. Relancez la vérification.' }
    $resultat = Invoquer-Adb @('shell', 'dpm', 'set-device-owner', $script:Composant)
    if ($resultat.Code -ne 0) {
        $adminReste = (Lire-Politique).AdminActif
        if ($etat.AdminActif -and -not $adminReste) {
            Ecrire 'Android a refusé l''activation et a retiré l''administrateur de l''application. Sur le téléphone, ouvrez Supervision familiale et réactivez l''administrateur de l''appareil.'
        } else {
            Ecrire 'Android a refusé l''activation. Le téléphone n''a pas reçu le mode Renforcé. Vérifiez les comptes, les utilisateurs et les autres propriétaires avant un nouvel essai.'
        }
        Afficher-Samsung
        exit 1
    }

    $sortie = Exiger-Adb @('shell', 'dpm', 'list-owners') 'Confirmation impossible. Vérifiez le mode dans Appareil sur le téléphone.'
    $actif = $sortie -match ('(?m)^\s*User\s+0:\s+admin=' + [regex]::Escape($script:Composant) + ',DeviceOwner\b')
    if (-not $actif) { Arreter 'Android n''a pas confirmé le mode Renforcé. Ne recommencez pas à l''aveugle : réouvrez l''application et vérifiez son écran Appareil.' }

    Ecrire ''
    Ecrire 'Mode Renforcé confirmé par Android.'
    Ecrire 'Sur le téléphone, lisez l''écran d''information de l''application.'
    Ecrire 'Remettez les comptes nécessaires dans les Réglages dans les 30 minutes suivant l''activation.'
    Ecrire 'Coupez le débogage USB dans les options pour développeurs, débranchez le câble et, sur Samsung, réactivez le Bloqueur automatique.'
    exit 0
} catch {
    Write-Verbose $_.ScriptStackTrace
    Ecrire ''
    Ecrire $_.Exception.Message
    Ecrire 'Aucune suppression ni désinstallation n''a été effectuée.'
    exit 1
} finally {
    $env:ANDROID_SERIAL = $ancienneSerie
}
