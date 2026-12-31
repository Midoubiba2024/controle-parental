#Requires -Version 5.1
$ErrorActionPreference = 'Stop'
$scenario = $env:FAUX_ADB_SCENARIO
# Comme le vrai adb : « shell » avale l'entrée de l'assistant, sauf avec -n.
if ($args[0] -eq 'shell') {
    if ($args[1] -eq '-n') { $args = @('shell') + @($args | Select-Object -Skip 2) }
    else { [void][Console]::In.ReadToEnd() }
}
$cle = ($args -join ' ')
if ($env:FAUX_ADB_JOURNAL) {
    Add-Content -LiteralPath $env:FAUX_ADB_JOURNAL -Value $cle -Encoding UTF8
}
$dossierEtat = Split-Path -Parent $env:FAUX_ADB_JOURNAL
$active = Join-Path $dossierEtat 'proprietaire-actif'
$adminRetire = Join-Path $dossierEtat 'admin-retire'
$comptesRetires = Join-Path $dossierEtat 'comptes-retires'

function Sortir([int]$Code = 0) { exit $Code }

switch -Regex ($cle) {
    '^devices$' {
        Write-Output 'List of devices attached'
        switch ($scenario) {
            'aucun-telephone' { }
            'plusieurs' {
                Write-Output 'emulator-5554 device'
                Write-Output 'emulator-5556 device'
            }
            'non-autorise' { Write-Output 'emulator-5554 unauthorized' }
            default { Write-Output 'emulator-5554 device' }
        }
        Sortir
    }
    '^shell getprop ro.product.manufacturer$' {
        if ($scenario -eq 'samsung') { Write-Output 'samsung' } else { Write-Output 'Google' }
        Sortir
    }
    '^shell pm path fr.coconfamilial.enfant$' {
        if ($scenario -eq 'application-absente') {
            Write-Error 'package not found'
            Sortir 1
        }
        Write-Output 'package:/data/app/test/base.apk'
        Sortir
    }
    '^shell dumpsys package fr.coconfamilial.enfant$' {
        $flags = 'HAS_CODE ALLOW_CLEAR_USER_DATA'
        if ($scenario -eq 'debug') { $flags += ' DEBUGGABLE' }
        if ($scenario -eq 'test-only') { $flags += ' TEST_ONLY' }
        Write-Output "Packages:`n  Package [fr.coconfamilial.enfant]`n    pkgFlags=[ $flags ]"
        Sortir
    }
    '^pull /data/app/test/base.apk ' {
        [IO.File]::Copy($env:FAUX_ADB_APK, $args[-1], $true)
        Write-Output '1 file pulled'
        Sortir
    }
    '^shell pm list users$' {
        Write-Output 'Users:'
        Write-Output "`tUserInfo{0:Proprietaire:c13} running"
        if ($scenario -eq 'second-utilisateur') { Write-Output "`tUserInfo{10:Invite:10}" }
        Sortir
    }
    '^shell dpm list-owners$' {
        if (Test-Path -LiteralPath $active) {
            Write-Output 'User  0: admin=fr.coconfamilial.enfant/fr.controleparental.child.service.AdminReceiver,DeviceOwner'
        }
        Sortir
    }
    '^shell dumpsys device_policy$' {
        if ($scenario -eq 'autre-proprietaire') {
            Write-Output "Device Owner:\n  admin=ComponentInfo{org.autre.owner/.Admin}"
        }
        Write-Output 'Enabled Device Admins (User 0, provisioningState: 0):'
        if (-not (Test-Path -LiteralPath $adminRetire)) {
            Write-Output '    fr.coconfamilial.enfant/fr.controleparental.child.service.AdminReceiver:'
        }
        Sortir
    }
    '^shell dumpsys account --checkin$' {
        Write-Output 'User UserInfo{0:COMPTE_CACHE_FAMILLE_DURAND:c13}:'
        if ($scenario -eq 'sortie-inattendue') {
            Write-Output 'Account {name=LEA.EXEMPLE@INVALID.TEST, type=com.google}'
        }
        if (($scenario -eq 'comptes-presents' -or $scenario -eq 'comptes-puis-vides') -and -not (Test-Path -LiteralPath $comptesRetires)) {
            Write-Output '  com.google,2'
            Write-Output '  com.android.contacts.sim,1'
        }
        Sortir
    }
    '^shell am start -a android.settings.SYNC_SETTINGS$' {
        if ($scenario -eq 'comptes-puis-vides') { New-Item -ItemType File -Path $comptesRetires -Force | Out-Null }
        Write-Output 'Starting: Intent { act=android.settings.SYNC_SETTINGS }'
        Sortir
    }
    '^shell dpm set-device-owner fr.coconfamilial.enfant/fr.controleparental.child.service.AdminReceiver$' {
        if ($scenario -eq 'echec-dpm') {
            New-Item -ItemType File -Path $adminRetire -Force | Out-Null
            Write-Error 'java.lang.IllegalStateException: Not allowed'
            Sortir 1
        }
        New-Item -ItemType File -Path $active -Force | Out-Null
        Write-Output 'Success: Device owner set to package fr.coconfamilial.enfant'
        Sortir
    }
    default {
        Write-Error "Commande adb factice inattendue : $cle"
        Sortir 2
    }
}
