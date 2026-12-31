#Requires -Version 7.0
[CmdletBinding()]
param([switch]$GarderTemp, [switch]$WindowsPowerShell)

Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'
$assistant = (Resolve-Path (Join-Path $PSScriptRoot '..\Activer-ModeRenforce.ps1')).Path
$fauxAdb = (Resolve-Path (Join-Path $PSScriptRoot $(if ($IsWindows) { 'adb.cmd' } else { 'adb.sh' }))).Path
$racineTemp = Join-Path $PSScriptRoot ('.tmp-tests-' + [Guid]::NewGuid().ToString('N'))
$reussites = 0
$echecs = 0

function Assembler([object[]]$Morceaux) {
    $flux = New-Object IO.MemoryStream
    foreach ($morceau in $Morceaux) {
        $octets = [byte[]]$morceau
        $flux.Write($octets, 0, $octets.Length)
    }
    return ,$flux.ToArray()
}

function Bloc([byte[]]$Contenu) {
    return Assembler @([BitConverter]::GetBytes([uint32]$Contenu.Length), $Contenu)
}

function Nouveau-Certificat([string]$Nom) {
    $rsa = [Security.Cryptography.RSA]::Create(2048)
    $demande = [Security.Cryptography.X509Certificates.CertificateRequest]::new(
        "CN=$Nom", $rsa, [Security.Cryptography.HashAlgorithmName]::SHA256,
        [Security.Cryptography.RSASignaturePadding]::Pkcs1)
    $certificat = $demande.CreateSelfSigned([DateTimeOffset]::Now.AddDays(-1), [DateTimeOffset]::Now.AddDays(2))
    $der = $certificat.RawData
    $certificat.Dispose()
    $rsa.Dispose()
    return ,$der
}

function Empreinte([byte[]]$Der) {
    $sha = [Security.Cryptography.SHA256]::Create()
    $empreinte = (($sha.ComputeHash($Der) | ForEach-Object { $_.ToString('x2') }) -join '')
    $sha.Dispose()
    return $empreinte
}

function Nouveau-FauxApk([string]$Chemin, [byte[]]$Certificat) {
    $vide = New-Object byte[] 0
    $certificats = Bloc $Certificat
    $donneesSignees = Assembler @((Bloc $vide), (Bloc $certificats), (Bloc $vide))
    $signataire = Assembler @((Bloc $donneesSignees), (Bloc $vide), (Bloc $vide))
    $signataires = Bloc $signataire
    $valeur = Bloc $signataires
    $paire = Assembler @(
        [BitConverter]::GetBytes([uint64](4 + $valeur.Length)),
        [BitConverter]::GetBytes([uint32]0x7109871a),
        $valeur)
    $taille = [uint64]($paire.Length + 24)
    $magie = [Text.Encoding]::ASCII.GetBytes('APK Sig Block 42')
    $blocSignature = Assembler @([BitConverter]::GetBytes($taille), $paire, [BitConverter]::GetBytes($taille), $magie)
    $eocd = New-Object byte[] 22
    [Buffer]::BlockCopy([BitConverter]::GetBytes([uint32]0x06054b50), 0, $eocd, 0, 4)
    [Buffer]::BlockCopy([BitConverter]::GetBytes([uint32]$blocSignature.Length), 0, $eocd, 16, 4)
    [IO.File]::WriteAllBytes($Chemin, (Assembler @($blocSignature, $eocd)))
}

function Invoquer-Assistant {
    param(
        [string]$Scenario,
        [string]$Apk,
        [string]$EmpreinteAttendue,
        [switch]$Verification,
        [string]$Entree = ''
    )
    $dossier = Join-Path $racineTemp ($Scenario + '-' + [Guid]::NewGuid().ToString('N'))
    [void](New-Item -ItemType Directory -Path $dossier -Force)
    $journal = Join-Path $dossier 'commandes.log'
    $psi = [Diagnostics.ProcessStartInfo]::new()
    $psi.FileName = if ($WindowsPowerShell) { (Get-Command powershell.exe).Source } else { (Get-Process -Id $PID).Path }
    $psi.UseShellExecute = $false
    $psi.CreateNoWindow = $true
    $psi.WindowStyle = [Diagnostics.ProcessWindowStyle]::Hidden
    $psi.RedirectStandardOutput = $true
    $psi.RedirectStandardError = $true
    $psi.RedirectStandardInput = $true
    $psi.StandardOutputEncoding = [Text.Encoding]::UTF8
    $psi.StandardErrorEncoding = [Text.Encoding]::UTF8
    foreach ($argument in @('-NoLogo', '-NoProfile', '-File', $assistant, '-AdbPath', $fauxAdb, '-EmpreinteCertificat', $EmpreinteAttendue)) {
        [void]$psi.ArgumentList.Add($argument)
    }
    if ($Verification) { [void]$psi.ArgumentList.Add('-Verifier') }
    $psi.Environment['FAUX_ADB_SCENARIO'] = $Scenario
    $psi.Environment['FAUX_ADB_JOURNAL'] = $journal
    $psi.Environment['FAUX_ADB_APK'] = $Apk
    $processus = [Diagnostics.Process]::Start($psi)
    if ($Entree) { $processus.StandardInput.Write($Entree) }
    $processus.StandardInput.Close()
    $stdout = $processus.StandardOutput.ReadToEnd()
    $stderr = $processus.StandardError.ReadToEnd()
    if (-not $processus.WaitForExit(30000)) {
        $processus.Kill($true)
        throw "Le scénario $Scenario a dépassé trente secondes."
    }
    $commandes = if (Test-Path -LiteralPath $journal) { Get-Content -LiteralPath $journal -Raw } else { '' }
    return [pscustomobject]@{
        Code = $processus.ExitCode
        Sortie = $stdout + $stderr
        Commandes = $commandes
        Dossier = $dossier
    }
}

function Verifier-Vrai([bool]$Condition, [string]$Message) {
    if (-not $Condition) { throw $Message }
}

function Verifier-Contient($Resultat, [string]$Texte) {
    Verifier-Vrai ($Resultat.Sortie -match [regex]::Escape($Texte)) "Message absent : $Texte`n$($Resultat.Sortie)"
}

function Verifier-AucuneSuppression($Resultat) {
    Verifier-Vrai ($Resultat.Commandes -notmatch '\b(pm uninstall|pm clear|settings put|pm remove-user|cmd user remove)\b') "Commande interdite : $($Resultat.Commandes)"
}

function Verifier-AucuneAction($Resultat) {
    Verifier-Vrai ($Resultat.Commandes -notmatch '\bdpm\b|am start') "dpm a été appelé : $($Resultat.Commandes)"
    Verifier-AucuneSuppression $Resultat
}

function Executer-Test([string]$Nom, [scriptblock]$Test) {
    try {
        & $Test
        $script:reussites++
        Write-Host "OK  $Nom"
    } catch {
        $script:echecs++
        Write-Host "ECHEC  $Nom`n$($_.Exception.Message)"
    }
}

[void](New-Item -ItemType Directory -Path $racineTemp -Force)
$certificat = Nouveau-Certificat 'Application factice'
$autreCertificat = Nouveau-Certificat 'Autre signature factice'
$empreinte = Empreinte $certificat
$apk = Join-Path $racineTemp 'application.apk'
$mauvaisApk = Join-Path $racineTemp 'mauvaise-signature.apk'
Nouveau-FauxApk $apk $certificat
Nouveau-FauxApk $mauvaisApk $autreCertificat

try {
    Executer-Test 'Aucun téléphone' {
        $r = Invoquer-Assistant 'aucun-telephone' $apk $empreinte -Verification
        Verifier-Vrai ($r.Code -eq 1) "Code inattendu : $($r.Code)"
        Verifier-Contient $r 'Aucun téléphone'
        Verifier-AucuneAction $r
    }
    Executer-Test 'Plusieurs téléphones' {
        $r = Invoquer-Assistant 'plusieurs' $apk $empreinte -Verification
        Verifier-Vrai ($r.Code -eq 1) "Code inattendu : $($r.Code)"
        Verifier-Contient $r 'Plusieurs appareils'
        Verifier-AucuneAction $r
    }
    Executer-Test 'Téléphone non autorisé' {
        $r = Invoquer-Assistant 'non-autorise' $apk $empreinte -Verification
        Verifier-Vrai ($r.Code -eq 1) "Code inattendu : $($r.Code)"
        Verifier-Contient $r 'Autoriser le débogage USB'
        Verifier-AucuneAction $r
    }
    Executer-Test 'Application absente' {
        $r = Invoquer-Assistant 'application-absente' $apk $empreinte -Verification
        Verifier-Vrai ($r.Code -eq 1) "Code inattendu : $($r.Code)"
        Verifier-Contient $r 'n''est pas installée'
        Verifier-AucuneAction $r
    }
    Executer-Test 'Version debug refusée' {
        $r = Invoquer-Assistant 'debug' $apk $empreinte -Verification
        Verifier-Vrai ($r.Code -eq 1) "Code inattendu : $($r.Code)"
        Verifier-Contient $r 'version de développement'
        Verifier-AucuneAction $r
    }
    Executer-Test 'Version testOnly refusée' {
        $r = Invoquer-Assistant 'test-only' $apk $empreinte -Verification
        Verifier-Vrai ($r.Code -eq 1) "Code inattendu : $($r.Code)"
        Verifier-Contient $r 'réservée aux tests'
        Verifier-AucuneAction $r
    }
    Executer-Test 'Comptes présents, types seuls affichés' {
        $r = Invoquer-Assistant 'comptes-presents' $apk $empreinte -Verification
        Verifier-Vrai ($r.Code -eq 1) "Code inattendu : $($r.Code)"
        Verifier-Contient $r 'com.google : 2'
        Verifier-Contient $r 'com.android.contacts.sim : 1'
        foreach ($secret in @('LEA.EXEMPLE@INVALID.TEST', 'COMPTE_CACHE_FAMILLE_DURAND', 'SIM_PRIVEE_NE_PAS_AFFICHER', 'name=')) {
            Verifier-Vrai ($r.Sortie -notmatch [regex]::Escape($secret)) "Donnée de compte affichée : $secret`n$($r.Sortie)"
            Verifier-Vrai ($r.Commandes -notmatch [regex]::Escape($secret)) "Donnée de compte journalisée : $secret"
        }
        Verifier-AucuneAction $r
        Verifier-Vrai ($r.Commandes -notmatch 'am start') 'L''écran des comptes a été ouvert en lecture seule.'
    }
    Executer-Test 'Sortie inattendue sans fuite ni activation' {
        $r = Invoquer-Assistant 'sortie-inattendue' $apk $empreinte -Entree 'ACTIVER'
        Verifier-Vrai ($r.Code -eq 1 -and ($r.Sortie + $r.Commandes) -notmatch 'LEA.EXEMPLE|COMPTE_CACHE|name=') 'Compte divulgué ou non détecté.'
        Verifier-AucuneAction $r
    }
    Executer-Test 'Second utilisateur refusé' {
        $r = Invoquer-Assistant 'second-utilisateur' $apk $empreinte -Verification
        Verifier-Vrai ($r.Code -eq 1) "Code inattendu : $($r.Code)"
        Verifier-Contient $r 'Android exige un seul utilisateur'
        Verifier-AucuneAction $r
    }
    Executer-Test 'Autre propriétaire refusé' {
        $r = Invoquer-Assistant 'autre-proprietaire' $apk $empreinte -Verification
        Verifier-Vrai ($r.Code -eq 1) "Code inattendu : $($r.Code)"
        Verifier-Contient $r 'Un autre propriétaire'
        Verifier-AucuneAction $r
    }
    Executer-Test 'Mauvaise signature refusée' {
        $r = Invoquer-Assistant 'mauvaise-signature' $mauvaisApk $empreinte -Verification
        Verifier-Vrai ($r.Code -eq 1) "Code inattendu : $($r.Code)"
        Verifier-Contient $r 'certificat de l''application n''est pas'
        Verifier-AucuneAction $r
    }
    Executer-Test 'Vérification seule sans changement' {
        $r = Invoquer-Assistant 'succes' $apk $empreinte -Verification
        Verifier-Vrai ($r.Code -eq 0) "Code inattendu : $($r.Code)`n$($r.Sortie)"
        Verifier-Contient $r 'Vérification réussie'
        Verifier-AucuneAction $r
    }
    Executer-Test 'Échec dpm et administrateur retiré détecté' {
        $r = Invoquer-Assistant 'echec-dpm' $apk $empreinte -Entree 'ACTIVER'
        Verifier-Vrai ($r.Code -eq 1) "Code inattendu : $($r.Code)"
        Verifier-Contient $r 'réactivez l''administrateur'
        Verifier-Vrai ($r.Commandes -match 'dpm set-device-owner') 'dpm n''a pas été appelé.'
    }
    Executer-Test 'Retrait des comptes par le parent puis succès' {
        $r = Invoquer-Assistant 'comptes-puis-vides' $apk $empreinte -Entree "`nACTIVER`n"
        Verifier-Vrai ($r.Code -eq 0) "Code inattendu : $($r.Code)`n$($r.Sortie)"
        Verifier-Contient $r 'Mode Renforcé confirmé'
        Verifier-Vrai ($r.Commandes -match 'am start -a android.settings.SYNC_SETTINGS') 'L''écran des comptes n''a pas été ouvert.'
        Verifier-Vrai (@($r.Commandes -split "`n" | Where-Object { $_.Trim([char]0xfeff, "`r") -eq 'shell dumpsys account --checkin' }).Count -ge 2) 'Les comptes n''ont pas été revérifiés.'
        Verifier-AucuneSuppression $r
    }
    Executer-Test 'Succès et vérification du propriétaire' {
        $r = Invoquer-Assistant 'succes' $apk $empreinte -Entree 'ACTIVER'
        Verifier-Vrai ($r.Code -eq 0) "Code inattendu : $($r.Code)`n$($r.Sortie)"
        Verifier-Contient $r 'Mode Renforcé confirmé'
        Verifier-Contient $r 'Coupez le débogage USB'
        Verifier-Vrai ($r.Commandes -match 'dpm set-device-owner') 'dpm n''a pas été appelé.'
        Verifier-Vrai ($r.Commandes -match 'dpm list-owners') 'Le propriétaire n''a pas été relu.'
        Verifier-AucuneSuppression $r
    }
    Executer-Test 'Conseil Samsung' {
        $r = Invoquer-Assistant 'samsung' $apk $empreinte -Entree 'ACTIVER'
        Verifier-Vrai ($r.Code -eq 0) "Code inattendu : $($r.Code)"
        Verifier-Contient $r 'Bloqueur automatique'
    }
} finally {
    if (-not $GarderTemp) { Remove-Item -LiteralPath $racineTemp -Recurse -Force -ErrorAction SilentlyContinue }
}

Write-Host "`n$reussites réussites, $echecs échecs"
if ($echecs -gt 0) { exit 1 }
