package io.github.jep317.taches

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/** Notes en Markdown sur le widget : même aperçu que l'appli PC, HTML sûr. */
class ArticleTest {
    @Test
    fun casCommunsAvecLAppliPc() {
        // Mêmes cas que tests/editeur.test.mjs (appli web et panneau Windows).
        val f = listOf("../../tests/cas-communs/markdown.json", "../tests/cas-communs/markdown.json", "tests/cas-communs/markdown.json")
            .map { File(it) }.first { it.exists() }
        val cas = JSONObject(f.readText()).getJSONArray("cas")
        assertTrue(cas.length() >= 5)
        for (n in 0 until cas.length()) {
            val c = cas.getJSONObject(n)
            val md = c.getString("md")
            assertEquals("texteSimple de « $md »", c.getString("texteSimple"), Article.texteSimple(md))
            assertEquals("tempsDeLecture de « $md »", c.getInt("tempsDeLecture"), Article.tempsDeLecture(md))
        }
    }

    @Test
    fun titresListesCitation() {
        assertEquals("<h3>Grand</h3><h4>Petit</h4>", Article.html("# Grand\n### Petit"))
        assertEquals("<ul><li>a</li><li>b</li></ul><ol><li>c</li></ol>", Article.html("- a\n- b\n1. c"))
        assertEquals("<blockquote>un<br>deux</blockquote>", Article.html("> un\n> deux"))
        assertEquals("<p>a<br>b</p><p>c</p>", Article.html("a\nb\n\nc"))
    }

    @Test
    fun miseEnFormeEtLiens() {
        assertEquals("<p><b>g</b> <i>i</i> <s>b</s></p>", Article.html("**g** *i* ~~b~~"))
        assertEquals("<p>Voir <u>la note</u> et <u>A_b</u></p>", Article.html("Voir [[Impro|la note]] et [[A_b]]"))
        assertEquals("<p>0 1 2</p>", Article.html("0 1 2"))
    }

    @Test
    fun htmlSaisiNeutralise() {
        val h = Article.html("<script>alert(1)</script> [x](javascript:alert(1))")
        assertFalse(h, h.contains("<script"))
        assertFalse(h, h.contains("<a "))
    }

    @Test
    fun images() {
        assertEquals(listOf("images/2026-12/a.webp", "https://exemple.fr/b.png"),
            Article.images("texte\n![x](images/2026-12/a.webp)\n  ![](https://exemple.fr/b.png)  \n![non](http://x.fr/c.png)"))
        assertEquals(emptyList<String>(), Article.images(null))
        assertTrue(Article.html("![x](images/a.webp)").contains("<img src=\"images/a.webp\">"))
    }

    @Test
    fun tempsDeLecture() {
        assertEquals(1, Article.tempsDeLecture(null))
        assertEquals(2, Article.tempsDeLecture("mot ".repeat(500)))
    }
}
