package fr.controleparental.child.ui.theme

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import fr.controleparental.child.R

/**
 * Thème Amana de l'app enfant : palette de la charte en
 * clair ET en sombre, police Nunito EMBARQUÉE (res/font, licence OFL :
 * apps/child-android/licences/Nunito-OFL.txt), tailles en sp (elles suivent la taille
 * de texte choisie sur le téléphone), formes arrondies.
 */
@Immutable
data class ChildColors(
    val dark: Boolean,
    val young: Boolean,
    val border: Color,
    val inkSecondary: Color,
    val brandDark: Color,
    val brandSoft: Color,
    val teal: Color,
    val onTeal: Color,
    val tealSoft: Color,
    val tealInk: Color,
    val success: Color,
    val onSuccess: Color,
    val successSoft: Color,
    val successInk: Color,
    val sos: Color,
    val onSos: Color,
    val sosText: Color,
    val sosSoft: Color,
    val sosSoftInk: Color,
    val warningBg: Color,
    val warningInk: Color,
    val messageBg: Color,
    val messageBorder: Color,
    val messageTitle: Color,
    val homeMessage: Color,
    val homeCoran: Color,
    val onHomeCard: Color,
    val gold: Color,
    val onGold: Color,
    val nightBg: Color,
    val nightInk: Color,
    val neutralBg: Color,
    val neutralInk: Color,
) {
    companion object {
        fun from(p: Palette, dark: Boolean = false, young: Boolean = false) = ChildColors(
            dark = dark, young = young,
            border = Color(p.bordure), inkSecondary = Color(p.secondaire),
            brandDark = Color(p.marqueFonce), brandSoft = Color(p.marqueDoux),
            teal = Color(p.sarcelle), onTeal = Color(p.surSarcelle), tealSoft = Color(p.sarcelleDoux), tealInk = Color(p.sarcelleEncre),
            success = Color(p.succes), onSuccess = Color(p.surSucces), successSoft = Color(p.succesDoux), successInk = Color(p.succesEncre),
            sos = Color(p.sos), onSos = Color(p.surSos), sosText = Color(p.sosTexte), sosSoft = Color(p.sosDoux), sosSoftInk = Color(p.sosDouxEncre),
            warningBg = Color(p.attentionFond), warningInk = Color(p.attentionEncre),
            messageBg = Color(p.messageFond), messageBorder = Color(p.messageBordure), messageTitle = Color(p.messageTitre),
            homeMessage = Color(p.carteBleue), homeCoran = Color(p.carteTerre), onHomeCard = Color(p.surCarteColoree),
            gold = Color(p.boutonOr), onGold = Color(p.surBoutonOr),
            nightBg = Color(p.nuitFond), nightInk = Color(p.nuitEncre),
            neutralBg = Color(p.neutreFond), neutralInk = Color(p.neutreEncre),
        )
    }
}

val LocalChildColors = staticCompositionLocalOf { ChildColors.from(Palette.Clair) }

/** Couleurs de la charte qui n'ont pas de rôle Material 3 (SOS, succès, attention…). */
object ChildThemeColors {
    val current: ChildColors
        @Composable @ReadOnlyComposable get() = LocalChildColors.current
}

val Nunito = FontFamily(
    Font(R.font.nunito_regular, FontWeight.Normal),
    Font(R.font.nunito_semibold, FontWeight.SemiBold),
    Font(R.font.nunito_bold, FontWeight.Bold),
    Font(R.font.nunito_extrabold, FontWeight.ExtraBold),
)

private fun style(size: Int, line: Int, weight: FontWeight) =
    TextStyle(fontFamily = Nunito, fontWeight = weight, fontSize = size.sp, lineHeight = line.sp)

/**
 * Échelle de la charte : titre d'écran 28, titre de carte 20, corps 17–19, secondaire
 * 15–16, onglets 14, bouton principal 18 (sp).
 */
val ChildTypography = Typography(
    displayLarge = style(40, 44, FontWeight.ExtraBold),
    displayMedium = style(36, 42, FontWeight.ExtraBold),
    displaySmall = style(34, 40, FontWeight.ExtraBold),
    headlineLarge = style(28, 34, FontWeight.ExtraBold),
    headlineMedium = style(28, 34, FontWeight.ExtraBold),
    headlineSmall = style(24, 30, FontWeight.ExtraBold),
    titleLarge = style(22, 28, FontWeight.ExtraBold),
    titleMedium = style(20, 26, FontWeight.ExtraBold),
    titleSmall = style(18, 24, FontWeight.Bold),
    bodyLarge = style(19, 26, FontWeight.SemiBold),
    bodyMedium = style(17, 24, FontWeight.Normal),
    bodySmall = style(15, 21, FontWeight.Normal),
    labelLarge = style(18, 22, FontWeight.Bold),
    labelMedium = style(16, 20, FontWeight.Bold),
    labelSmall = style(14, 18, FontWeight.Bold),
)

private val ChildShapes = Shapes(
    extraSmall = RoundedCornerShape(8.dp),
    small = RoundedCornerShape(12.dp),
    medium = RoundedCornerShape(15.dp),
    large = RoundedCornerShape(15.dp),
    extraLarge = RoundedCornerShape(28.dp),
)

private val YoungShapes = Shapes(
    extraSmall = RoundedCornerShape(12.dp),
    small = RoundedCornerShape(20.dp),
    medium = RoundedCornerShape(24.dp),
    large = RoundedCornerShape(20.dp),
    extraLarge = RoundedCornerShape(32.dp),
)

private fun lightScheme(p: Palette) = lightColorScheme(
    primary = Color(p.marque), onPrimary = Color(p.surMarque),
    primaryContainer = Color(p.marqueDoux), onPrimaryContainer = Color(p.marqueFonce),
    secondary = Color(p.sarcelle), onSecondary = Color(p.surSarcelle),
    secondaryContainer = Color(p.sarcelleDoux), onSecondaryContainer = Color(p.sarcelleEncre),
    tertiary = Color(p.succes), onTertiary = Color(p.surSucces),
    tertiaryContainer = Color(p.succesDoux), onTertiaryContainer = Color(p.succesEncre),
    background = Color(p.fond), onBackground = Color(p.encre),
    surface = Color(p.carte), onSurface = Color(p.encre),
    surfaceVariant = Color(p.neutreFond), onSurfaceVariant = Color(p.secondaire),
    surfaceContainerLowest = Color(p.carte), surfaceContainerLow = Color(p.carte),
    surfaceContainer = Color(p.carte), surfaceContainerHigh = Color(p.carte), surfaceContainerHighest = Color(p.neutreFond),
    outline = Color(p.secondaire), outlineVariant = Color(p.bordure),
    error = Color(p.sosTexte), onError = Color(p.surSos),
    errorContainer = Color(p.sosDoux), onErrorContainer = Color(p.sosDouxEncre),
)

private fun darkScheme(p: Palette) = darkColorScheme(
    primary = Color(p.marque), onPrimary = Color(p.surMarque),
    primaryContainer = Color(p.marqueDoux), onPrimaryContainer = Color(p.marqueFonce),
    secondary = Color(p.sarcelle), onSecondary = Color(p.surSarcelle),
    secondaryContainer = Color(p.sarcelleDoux), onSecondaryContainer = Color(p.sarcelleEncre),
    tertiary = Color(p.succesEncre), onTertiary = Color(p.succesDoux),
    tertiaryContainer = Color(p.succesDoux), onTertiaryContainer = Color(p.succesEncre),
    background = Color(p.fond), onBackground = Color(p.encre),
    surface = Color(p.carte), onSurface = Color(p.encre),
    surfaceVariant = Color(p.neutreFond), onSurfaceVariant = Color(p.secondaire),
    surfaceContainerLowest = Color(p.fond), surfaceContainerLow = Color(p.carte),
    surfaceContainer = Color(p.carte), surfaceContainerHigh = Color(p.carte), surfaceContainerHighest = Color(p.neutreFond),
    outline = Color(p.secondaire), outlineVariant = Color(p.bordure),
    error = Color(p.sosTexte), onError = Color(p.surMarque),
    errorContainer = Color(p.sosDoux), onErrorContainer = Color(p.sosDouxEncre),
)

@Composable
fun ChildTheme(
    darkTheme: Boolean = isSystemInDarkTheme(),
    look: Look = Look.AMANA,
    young: Boolean = false,
    content: @Composable () -> Unit,
) {
    val palette = androidx.compose.runtime.remember(darkTheme, look, young) { look.palette(darkTheme, young) }
    CompositionLocalProvider(LocalChildColors provides ChildColors.from(palette, darkTheme, young)) {
        MaterialTheme(
            colorScheme = if (darkTheme) darkScheme(palette) else lightScheme(palette),
            typography = ChildTypography,
            shapes = if (young) YoungShapes else ChildShapes,
            content = content,
        )
    }
}
