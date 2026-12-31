package fr.controleparental.child.service

import android.content.Context
import fr.controleparental.child.data.AppInventoryCollector
import fr.controleparental.child.data.SupervisionStore
import fr.controleparental.child.enforce.EnforcementManager
import fr.controleparental.child.enforce.PolicyCache
import fr.controleparental.child.enforce.PolicyClient
import fr.controleparental.child.enforce.ReinforcedEnforcer
import fr.controleparental.child.filter.FilterCache
import org.json.JSONObject

/** Application immédiate des règles déjà connues quand dpm rend l'app propriétaire. */
object ReinforcedActivation {

    suspend fun applyNow(context: Context) {
        val app = context.applicationContext ?: context
        val store = runCatching { SupervisionStore(app) }.getOrNull() ?: return
        val device = SupervisionStore.current.value?.deviceId ?: return
        whileEnrolled(device) {
            if (store.isEnrolled) applyLocked(app)
        }
    }

    internal suspend fun whileEnrolled(device: String, apply: () -> Unit) =
        Unenrollment.ifStillEnrolled(device, apply)

    // Une révocation postérieure à la mise en service doit rester respectée,
    // notamment lors de la reprise du service après un redémarrage.
    internal fun onFirstActivation(handled: Boolean, forgetRevocation: () -> Unit) {
        if (!handled) forgetRevocation()
    }

    private fun applyLocked(app: Context) {
        val enforcer = runCatching { ReinforcedEnforcer(app) }.getOrNull() ?: return
        if (!enforcer.isDeviceOwner()) return
        val cache = PolicyCache(app)
        onFirstActivation(cache.ownerActivationHandled) {
            FilterCache(app).revoked = false
            runCatching { AdminReceiver.notifyChange(app, activated = true) }
            cache.ownerActivationHandled = true
        }
        enforcer.applySupportMessages(enrolled = true)
        enforcer.applyBaseProtections(enrolled = true, settingsLocked = cachedSettingsLock(cache))
        val manager = EnforcementManager(app)
        manager.loadFromCache()
        val installed = runCatching {
            AppInventoryCollector(app).collect().mapTo(HashSet()) { it.packageName }
        }.getOrDefault(emptySet())
        manager.applyStaticSuspensions(enforcer, installed)
        SupervisionService.start(app, FgsPolicy.Origin.SYSTEM_RESTART)
    }

    fun cachedSettingsLock(cache: PolicyCache): Boolean {
        val json = cache.rulesJson ?: return false
        return runCatching {
            PolicyClient.parseRuleSet(JSONObject(json)).policy?.lockSystemSettings == true
        }.getOrDefault(false)
    }
}
