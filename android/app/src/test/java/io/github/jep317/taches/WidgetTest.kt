package io.github.jep317.taches

import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/** Widget : chaque mise en page de ligne doit être comptée, sinon la ligne reste sur « Chargement… ». */
class WidgetTest {
    @Test
    fun assezDeTypesDeLignes() {
        val chemin = "src/main/java/io/github/jep317/taches/Widget.kt"
        val f = listOf(chemin, "app/$chemin", "android/app/$chemin").map { File(it) }.first { it.exists() }
        val fabrique = f.readText().substringAfter("class Fabrique").substringBefore("class RouteurActivity")
        val mises = Regex("""R\.layout\.(ligne_\w+)""").findAll(fabrique).map { it.groupValues[1] }.toSet()
        // Android réserve un type à sa propre ligne « Chargement… » : il en faut un de plus que de mises en page.
        assertTrue(
            "Fabrique utilise ${mises.size} mises en page ($mises) : TYPES_DE_LIGNES doit valoir au moins ${mises.size + 1}",
            Fabrique.TYPES_DE_LIGNES >= mises.size + 1,
        )
    }
}
