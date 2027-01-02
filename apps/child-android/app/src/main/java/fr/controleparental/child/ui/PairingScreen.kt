package fr.controleparental.child.ui

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.ui.text.style.TextAlign
import fr.controleparental.child.ui.components.AppLogo
import fr.controleparental.child.ui.components.ChildCard
import fr.controleparental.child.ui.components.readableWidth
import fr.controleparental.child.ui.theme.ChildThemeColors
import android.content.Context
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.OffsetMapping
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.input.TransformedText
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import fr.controleparental.child.R
import fr.controleparental.child.data.SupervisionStore
import fr.controleparental.child.pairing.PairingCode
import fr.controleparental.child.pairing.PairingMessage
import fr.controleparental.child.pairing.PairingMessages
import fr.controleparental.child.pairing.PairingProtocol
import fr.controleparental.child.service.Unenrollment
import fr.controleparental.child.BuildConfig
import fr.controleparental.child.ui.components.VersionLine
import kotlinx.coroutines.delay

/**
 * Écran d'appairage (LOT 12, docs/14-APPAIRAGE.md §1) : code de 10 caractères
 * Crockford, normalisé à l'affichage et à l'envoi, affiché `XXXXX-XXXXX`.
 *
 * [notice] : raison d'un désenrôlement subi (session perdue, appareil retiré),
 * affichée en tête jusqu'au prochain essai. Appareil retiré avec statut de
 * propriétaire rendu (LOT 13d) : le texte dit aussi que l'application peut être
 * désinstallée — relu à la fin du démontage, selon l'état RÉEL du téléphone. Le
 * passage à « mes données » après succès est piloté par MainActivity
 * (SupervisionStore.current).
 */
@Composable
fun PairingScreen(
    store: SupervisionStore,
    notice: SupervisionStore.UnenrollReason?,
    legacyBlocked: Boolean = false,
    topBanner: (@Composable () -> Unit)? = null,
) {
    // Appel en cours / dernière erreur : niveau processus (survit à la recréation).
    val pairing by PairingController.state.collectAsState()
    var blockedUntil by remember { mutableLongStateOf(store.pairingBlockedUntil) }
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    val context = LocalContext.current
    // Fin d'un démontage (statut de propriétaire éventuellement rendu) : message relu.
    val teardownsDone by Unenrollment.finished.collectAsState()

    // Nouvelle erreur : relire le blocage.
    LaunchedEffect(pairing.errorSeq) {
        blockedUntil = store.pairingBlockedUntil
        now = System.currentTimeMillis()
    }

    // Compte à rebours `too_many_attempts` : Valider reste désactivé jusqu'au terme.
    val blocked = blockedUntil > now
    LaunchedEffect(blockedUntil) {
        while (blockedUntil > System.currentTimeMillis()) {
            now = System.currentTimeMillis()
            delay(1_000)
        }
        now = System.currentTimeMillis()
    }

    val busy = pairing.busy
    val errorCode = pairing.errorCode
    val shownError = when {
        blocked -> errorMessage(
            context, "too_many_attempts", ((blockedUntil - now + 999) / 1000).toInt(),
        )
        busy -> null
        errorCode != null && errorCode != "too_many_attempts" -> errorMessage(context, errorCode, null)
        else -> null
    }
    // Annonce des erreurs par TalkBack sans voler le focus.
    val announce = Modifier.semantics { liveRegion = LiveRegionMode.Polite }

    // LOT 16 : style de la charte (logo, titres Nunito, gros bouton), bord à bord.
    Column(
        modifier = Modifier
            .fillMaxSize()
            .safeDrawingPadding()
            .verticalScroll(rememberScrollState())
            .readableWidth()
            .padding(24.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        topBanner?.invoke()
        AppLogo(72.dp)
        Spacer(Modifier.height(20.dp))
        notice?.let {
            // LOT 21 — fin à 18 ans (`cause` = `majority`) : le vrai message, pas « demande un
            // nouveau code » (tout nouvel appairage serait refusé). Le démontage, lui, est le
            // même que pour un retrait par le parent.
            val noticeRes = remember(it, teardownsDone) {
                if (it == SupervisionStore.UnenrollReason.DEVICE_REMOVED && store.unenrolledForMajority) R.string.pairing_majority_ended
                else Unenrollment.messageRes(context, it)
            }
            Text(
                stringResource(noticeRes),
                modifier = announce,
                color = MaterialTheme.colorScheme.error,
                style = MaterialTheme.typography.bodyMedium,
            )
            Spacer(Modifier.height(16.dp))
        }
        Text(stringResource(R.string.pairing_title), style = MaterialTheme.typography.headlineMedium, textAlign = TextAlign.Center)
        Spacer(Modifier.height(8.dp))
        Text(
            stringResource(R.string.pairing_intro),
            style = MaterialTheme.typography.bodyMedium,
        )
        Spacer(Modifier.height(24.dp))
        PairingForm(pairing, blocked, legacyBlocked, shownError != null) { code ->
            store.acknowledgeUnenrolled()
            PairingController.submit(context, store, code)
        }

        shownError?.let {
            Spacer(Modifier.height(16.dp))
            Text(it, modifier = announce, color = MaterialTheme.colorScheme.error)
        }

        Spacer(Modifier.height(32.dp))
        ChildCard(color = ChildThemeColors.current.successSoft, contentColor = ChildThemeColors.current.successInk, borderColor = null, radius = 18.dp) {
            Text(stringResource(R.string.pairing_transparency), style = MaterialTheme.typography.bodySmall)
        }
        // LOT 24 — version, pour le dépannage : celle de l'APK (la console a son propre numéro).
        Spacer(Modifier.height(16.dp))
        VersionLine(BuildConfig.VERSION_CODE, BuildConfig.BUILD_TIME.takeIf { it.isNotEmpty() })
    }
}

/** Formulaire indépendant du stockage et du réseau, utilisable avec le clavier Android en test. */
@Composable
internal fun PairingForm(
    pairing: PairingController.State,
    blocked: Boolean,
    legacyBlocked: Boolean,
    hasError: Boolean,
    onSubmit: (String) -> Unit,
) {
    // Champ conservé à la rotation / recréation de l'activité.
    var field by rememberSaveable(stateSaver = TextFieldValue.Saver) { mutableStateOf(TextFieldValue("")) }
    var rejectedChar by rememberSaveable { mutableStateOf(false) }
    var pasteRejected by rememberSaveable { mutableStateOf(false) }
    // Dernière erreur déjà traitée (vidage du champ) : survit à la rotation, pour
    // ne pas effacer de nouveau une saisie en cours.
    var handledErrorSeq by rememberSaveable { mutableIntStateOf(0) }
    LaunchedEffect(pairing.errorSeq) {
        if (pairing.errorSeq != handledErrorSeq) {
            if (pairing.errorCode == "code_expired" || pairing.errorCode == "code_already_used") {
                field = TextFieldValue("")
                rejectedChar = false
                pasteRejected = false
            }
            handledErrorSeq = pairing.errorSeq
        }
    }

    val busy = pairing.busy
    val canSubmit = PairingCode.isValid(field.text) && !busy && !blocked && !legacyBlocked

    fun submit() {
        if (!canSubmit) return
        onSubmit(PairingCode.normalize(field.text))
    }

    val announce = Modifier.semantics { liveRegion = LiveRegionMode.Polite }
    OutlinedTextField(
        value = field,
        onValueChange = { input ->
            val edit = PairingCode.applyEdit(
                field.text, field.selection.start, field.selection.end,
                input.text, input.selection.start, input.selection.end,
                keepTypedLetters = true,
            )
            rejectedChar = edit.rejected
            pasteRejected = edit.pasteRejected
            val selection = TextRange(edit.selStart, edit.selEnd)
            // Le clavier renvoie le mot entier. Sans sa composition, Compose ajoute
            // chaque préfixe au précédent au lieu de le remplacer (1, 3, 6, 10).
            field = when {
                edit.code == input.text -> input
                // Même un séparateur peut faire partie du mot en cours. On ne
                // le retire qu'une fois le mot validé par le clavier.
                input.composition != null && !edit.rejected && !edit.pasteRejected &&
                    input.text.filterNot(PairingCode::isSeparator) == edit.code -> input
                edit.code == field.text && selection == field.selection -> field
                else -> TextFieldValue(edit.code, selection)
            }
        },
        label = { Text(stringResource(R.string.pairing_code_label)) },
        supportingText = {
            when {
                pasteRejected ->
                    Text(stringResource(R.string.pairing_code_paste_rejected), modifier = announce)
                rejectedChar ->
                    Text(stringResource(R.string.pairing_code_rejected_char), modifier = announce)
                else -> Text(stringResource(R.string.pairing_code_hint))
            }
        },
        isError = rejectedChar || pasteRejected || hasError,
        singleLine = true,
        enabled = !busy && !legacyBlocked,
        textStyle = MaterialTheme.typography.titleLarge,
        modifier = Modifier.fillMaxWidth(),
        visualTransformation = GroupedCodeTransformation,
        keyboardOptions = KeyboardOptions(
            capitalization = KeyboardCapitalization.Characters,
            autoCorrectEnabled = false,
            keyboardType = KeyboardType.Ascii,
            imeAction = ImeAction.Done,
        ),
        keyboardActions = KeyboardActions(onDone = { submit() }),
    )
    Spacer(Modifier.height(16.dp))
    Button(
        enabled = canSubmit,
        onClick = { submit() },
        modifier = Modifier.fillMaxWidth().heightIn(min = 56.dp),
        shape = RoundedCornerShape(16.dp),
    ) {
        Text(stringResource(if (busy) R.string.pairing_submitting else R.string.pairing_submit), style = MaterialTheme.typography.labelLarge)
    }
}

/** Affichage uniquement : les positions du clavier restent celles du texte saisi. */
internal object GroupedCodeTransformation : VisualTransformation {
    override fun filter(text: AnnotatedString): TransformedText {
        val raw = text.text
        val code = PairingCode.normalize(raw)
        // Pendant une composition, plusieurs positions peuvent correspondre
        // au même emplacement visible (espaces ou tirets du clavier).
        val positions = IntArray(raw.length + 1)
        raw.forEachIndexed { index, c ->
            positions[index + 1] = positions[index] + if (PairingCode.isSeparator(c)) 0 else 1
        }
        val mapping = object : OffsetMapping {
            override fun originalToTransformed(offset: Int) =
                PairingCode.originalToGrouped(positions[offset], code.length)

            override fun transformedToOriginal(offset: Int): Int {
                val target = PairingCode.groupedToOriginal(offset, code.length)
                return positions.indexOfLast { it == target }
            }
        }
        return TransformedText(AnnotatedString(PairingCode.grouped(code)), mapping)
    }
}

/** Code d'erreur (contrat §2–§5) → libellé français de strings.xml. */
private fun errorMessage(context: Context, code: String, retryAfterSeconds: Int?): String =
    when (PairingMessages.forCode(code)) {
        PairingMessage.INVALID_FORMAT -> context.getString(R.string.pairing_error_invalid_format)
        PairingMessage.NOT_FOUND -> context.getString(R.string.pairing_error_not_found)
        PairingMessage.ALREADY_USED -> context.getString(R.string.pairing_error_already_used)
        PairingMessage.EXPIRED -> context.getString(R.string.pairing_error_expired)
        PairingMessage.TOO_MANY_ATTEMPTS -> context.getString(
            R.string.pairing_error_too_many_attempts,
            PairingProtocol.retryMinutes(retryAfterSeconds ?: 60),
        )
        PairingMessage.INVALID_DEVICE -> context.getString(R.string.pairing_error_invalid_device)
        PairingMessage.DEVICE_MUST_REPAIR -> context.getString(R.string.pairing_error_device_must_repair)
        PairingMessage.CONNECTION_PROBLEM -> context.getString(R.string.pairing_error_connection_problem)
        PairingMessage.UNAVAILABLE -> context.getString(R.string.pairing_error_unavailable)
        PairingMessage.PAIRING_DISABLED -> context.getString(R.string.pairing_error_disabled)
        PairingMessage.NETWORK_RATE_LIMITED -> context.getString(R.string.pairing_error_network_rate_limited)
        PairingMessage.SESSION_EXPIRED -> context.getString(R.string.pairing_session_expired)
        PairingMessage.DEVICE_REVOKED -> context.getString(R.string.pairing_device_revoked)
        PairingMessage.GENERIC -> context.getString(R.string.pairing_error_generic, code)
    }
