package fr.controleparental.child.data

import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager

/** Utilitaires de résolution de métadonnées d'app (libellé, catégorie). */
object AppMeta {

    /**
     * Lot B7 / A6 — Messageries connues (alignées sur `apps/parent-web/src/lib/knownServices.ts`) :
     * classées en « messaging » AVANT ApplicationInfo.CATEGORY_SOCIAL pour qu'une limite sur les
     * réseaux sociaux ne bloque jamais les SMS ni WhatsApp/Telegram/Signal à l'insu du parent.
     */
    val KNOWN_MESSAGING_PACKAGES: Set<String> = setOf(
        "com.google.android.apps.messaging",
        "com.samsung.android.messaging",
        "com.android.mms",
        "com.android.messaging",
        "com.whatsapp",
        "com.whatsapp.w4b",
        "org.telegram.messenger",
        "org.telegram.messenger.web",
        "org.thunderdog.challegram",
        "org.thoughtcrime.securesms",
        "com.facebook.orca",
        "com.facebook.mlite",
        "com.viber.voip",
        "com.skype.raider",
    )

    /** Catégorie lisible pour un paquet et son ApplicationInfo.category (API 26+). */
    fun categoryFor(packageName: String?, category: Int): String {
        if (packageName != null && packageName in KNOWN_MESSAGING_PACKAGES) return "messaging"
        return when (category) {
            ApplicationInfo.CATEGORY_GAME -> "game"
            ApplicationInfo.CATEGORY_AUDIO -> "audio"
            ApplicationInfo.CATEGORY_VIDEO -> "video"
            ApplicationInfo.CATEGORY_IMAGE -> "image"
            ApplicationInfo.CATEGORY_SOCIAL -> "social"
            ApplicationInfo.CATEGORY_NEWS -> "news"
            ApplicationInfo.CATEGORY_MAPS -> "maps"
            ApplicationInfo.CATEGORY_PRODUCTIVITY -> "productivity"
            else -> "other"
        }
    }

    /** Catégorie lisible à partir d'ApplicationInfo (API 26+). */
    fun categoryOf(info: ApplicationInfo): String = categoryFor(info.packageName, info.category)

    fun isSystem(info: ApplicationInfo): Boolean =
        (info.flags and (ApplicationInfo.FLAG_SYSTEM or ApplicationInfo.FLAG_UPDATED_SYSTEM_APP)) != 0

    /** Libellé + catégorie pour un package, ou null si introuvable/masqué. */
    fun resolve(pm: PackageManager, packageName: String): Pair<String, String>? = try {
        val info = pm.getApplicationInfo(packageName, 0)
        pm.getApplicationLabel(info).toString() to categoryOf(info)
    } catch (_: PackageManager.NameNotFoundException) {
        null
    }
}
