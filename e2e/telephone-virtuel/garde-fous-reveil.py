"""Vérifie le manifeste et les classes définies dans l'APK release, sans émulateur."""
import os
from pathlib import Path
import subprocess
import sys
import xml.etree.ElementTree as ET

apk = sys.argv[1]
outil = Path(os.environ["ANDROID_HOME"]) / "cmdline-tools/latest/bin/apkanalyzer"


def lire(*args):
    return subprocess.check_output([outil, *args, apk], text=True)


android = "{http://schemas.android.com/apk/res/android}"
nom = android + "name"
manifest = ET.fromstring(lire("manifest", "print"))
classes = {ligne.split()[-1] for ligne in lire("dex", "packages", "--defined-only").splitlines()
           if ligne.split()[:1] == ["C"]}
distributeur = "org.unifiedpush.android.embedded_fcm_distributor."
connecteur = "org.unifiedpush.android.connector."


def verifier(condition, message):
    if not condition:
        sys.exit("Réveil instantané : " + message)


def composant(type_xml, classe, exporte, actions, permission=None):
    elements = manifest.findall(f"./application/{type_xml}[@{nom}='{classe}']")
    verifier(len(elements) == 1, f"{classe} absent ou dupliqué")
    element = elements[0]
    verifier(element.get(android + "enabled", "true") == "true", f"{classe} désactivé")
    verifier(element.get(android + "exported") == exporte, f"export incorrect de {classe}")
    verifier(element.get(android + "permission") == permission, f"permission incorrecte de {classe}")
    manquantes = set(actions) - {a.get(nom) for a in element.findall("intent-filter/action")}
    verifier(not manquantes, f"{classe} sans {manquantes}")
    verifier(classe in classes, f"{classe} absent des DEX")


composant("receiver", distributeur + "impl.UnifiedPushReceiver", "false",
          ["org.unifiedpush.android.distributor.REGISTER", "org.unifiedpush.android.distributor.UNREGISTER"])
composant("receiver", distributeur + "impl.FirebaseReceiver", "true",
          ["com.google.android.c2dm.intent.REGISTRATION", "com.google.android.c2dm.intent.RECEIVE"],
          "com.google.android.c2dm.permission.SEND")
composant("receiver", connecteur + "internal.MessagingReceiverImpl", "true",
          [connecteur + action for action in ("NEW_ENDPOINT", "REGISTRATION_FAILED", "MESSAGE", "UNREGISTERED")])
composant("service", "fr.controleparental.child.sync.DeviceWakeService", "false", [connecteur + "PUSH_EVENT"])
verifier(any(a.get(nom) == "android.intent.action.MY_PACKAGE_REPLACED" for a in manifest.findall(
    f"./application/receiver[@{nom}='fr.controleparental.child.service.BootReceiver']/intent-filter/action")),
    "reprise après mise à jour absente")
verifier(any(p.get(nom) == "com.google.android.gms" for p in manifest.findall("./queries/package")),
         "services Google Play invisibles")
for classe in (distributeur + "c2m.MessengerIpcClient", distributeur + "c2m.C2mRequests",
               "com.google.crypto.tink.apps.fixed_webpush.WebPushHybridDecrypt",
               "com.google.crypto.tink.subtle.EllipticCurves"):
    verifier(classe in classes, f"{classe} absent des DEX")
print("Réveil release conforme : trois récepteurs, service interne, Google Play, IPC Messenger et Tink.")
