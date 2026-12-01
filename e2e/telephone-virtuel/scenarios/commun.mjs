// Gestes communs à plusieurs scénarios.
import { APPLI } from "../lib/telephone.mjs";
import { dormir, jusqua } from "../lib/outils.mjs";

export const exiger = (condition, message) => { if (!condition) throw new Error(message); };

/**
 * À la première ouverture, Android demande : « Autoriser Supervision familiale à envoyer
 * des notifications ? ». `accepter` : le parent touche « Autoriser » ; sinon « Refuser ».
 * Rend vrai si la question a été posée.
 */
export async function repondreDemandeNotifications(tel, accepter) {
  const bouton = accepter ? "permission_allow_button" : "permission_deny_button";
  for (let i = 0; i < 6; i++) {
    const [element] = await tel.chercher(null, { identifiant: bouton });
    if (element) { await tel.toucherPoint(element.x, element.y); await dormir(1_000); return true; }
    if (await tel.visible("Associer cet appareil", { paquet: APPLI })) {
      // La question peut arriver une seconde après l'écran : on regarde encore une fois.
      await dormir(1_500);
      const [tardif] = await tel.chercher(null, { identifiant: bouton });
      if (tardif) { await tel.toucherPoint(tardif.x, tardif.y); await dormir(1_000); return true; }
      return false;
    }
    await dormir(1_000);
  }
  return false;
}

/** L'enfant saisit un code dans le champ d'appairage puis touche « Associer ». */
export async function saisirCode(tel, code) {
  const champ = await jusqua(async () => (await tel.lireEcran()).find((e) => e.paquet === APPLI && e.classe === "android.widget.EditText"),
    { delai: 20_000, quoi: "le champ « Code d'appairage »" });
  await tel.toucherPoint(champ.x, champ.y);
  // Champ vidé (un essai précédent a pu y laisser un code) : fin de ligne puis effacements.
  await tel.shell("input keyevent KEYCODE_MOVE_END");
  await tel.shell(`input keyevent ${Array(12).fill("KEYCODE_DEL").join(" ")}`);
  await tel.saisir(code);
  await tel.fermerClavier();
  const bouton = await jusqua(async () => (await tel.lireEcran()).find((e) => e.paquet === APPLI && e.texte === "Associer"),
    { delai: 10_000, quoi: "le bouton « Associer »" });
  exiger(bouton.actif, `Le bouton « Associer » est resté grisé après la saisie du code (${tel.textesAffiches(APPLI).join(" | ")})`);
  await tel.toucherPoint(bouton.x, bouton.y);
}

/** Notification de supervision (id 1001) telle que le système la connaît. */
export async function notificationSupervision(tel) {
  return (await tel.notifications(APPLI)).find((n) => n.numero === 1001) ?? null;
}

/** Ouvre le volet, vérifie que la notification de supervision s'y LIT, capture, referme. */
export async function supervisionLisibleDansLeVolet(tel, nomCapture, legende) {
  await tel.ouvrirVolet();
  try {
    const vue = await jusqua(async () => (await tel.chercher("Supervision parentale active"))[0], { delai: 12_000, quoi: "« Supervision parentale active » dans le volet des notifications" });
    if (nomCapture) await tel.capture(nomCapture, legende);
    return vue;
  } finally {
    await tel.fermerVolet();
  }
}
