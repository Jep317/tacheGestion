package io.github.jep317.taches

import android.text.Html
import android.text.Spanned

/**
 * Notes mises en forme : le texte est rangé en Markdown simple (titres « ## », citations « > », listes « - »,
 * **gras**, *italique*, [liens](https://…)), comme dans l'appli PC. Ici on l'affiche joliment.
 */
object Article {
    private val TITRE = Regex("""^(#{1,3})\s+(.*)$""")
    private val CITATION = Regex("""^>\s?(.*)$""")
    private val PUCE = Regex("""^\s*[-*•]\s+(.*)$""")
    private val NUMERO = Regex("""^\s*\d+[.)]\s+(.*)$""")
    private val TRAIT = Regex("""^(-{3,}|\*{3,})$""")
    /** Image collée dans la note, seule sur sa ligne : « ![image](images/2026-12/xxx.webp) » (stockage privé) ou https://… */
    private val IMAGE = Regex("""^!\[([^\]\n]*)\]\(((?:images/|https://)[^)\s]+)\)$""")
    private val IMAGE_DANS_TEXTE = Regex("""!\[[^\]\n]*\]\([^)\s]*\)""")
    /** Lien vers une autre note : « [[Titre]] » ou « [[Titre|texte affiché]] » (affiché souligné, sans crochets). */
    private val LIEN_NOTE = Regex("""\[\[([^\[\]\n|]+?)(?:\|([^\[\]\n]+?))?\]\]""")
    private fun texteDuLien(m: MatchResult) = m.groupValues[2].ifBlank { m.groupValues[1] }.trim()

    /** Les images d'une note, dans l'ordre (chemins « images/… » ou adresses https). */
    fun images(md: String?): List<String> = (md ?: "").replace("\r\n", "\n").split("\n")
        .mapNotNull { IMAGE.find(it.trim())?.groupValues?.get(2) }

    private fun echap(t: String) = t.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\"", "&quot;")

    private fun enLigne(t: String): String {
        // Les liens [[…]] sont mis de côté pendant la mise en forme, puis remis soulignés.
        val liens = mutableListOf<String>()
        val sans = LIEN_NOTE.replace(t) { m -> liens += "<u>" + echap(texteDuLien(m)) + "</u>"; "\uE000${liens.size - 1}\uE001" }
        return formatLigne(sans).replace(Regex("\uE000(\\d+)\uE001")) { liens[it.groupValues[1].toInt()] }
    }

    private fun formatLigne(t: String): String = echap(t)
        .replace(Regex("""\[([^\]\n]+)\]\((https?://[^)\s]+)\)"""), "<a href=\"$2\">$1</a>")
        .replace(Regex("""\*\*([^*\n]+?)\*\*"""), "<b>$1</b>")
        .replace(Regex("""(^|[^*\w])\*([^*\n]+?)\*(?!\w)"""), "$1<i>$2</i>")
        .replace(Regex("""(^|[^_\w])_([^_\n]+?)_(?!\w)"""), "$1<i>$2</i>")
        .replace(Regex("""~~([^~\n]+?)~~"""), "<s>$1</s>")

    /** Markdown simple -> HTML compris par Android (Html.fromHtml). */
    fun html(md: String): String {
        val out = StringBuilder()
        val para = mutableListOf<String>()
        var typeListe: String? = null
        val liste = mutableListOf<String>()
        val citation = mutableListOf<String>()
        fun fermerPara() {
            if (para.isNotEmpty()) { out.append("<p>").append(para.joinToString("<br>") { enLigne(it) }).append("</p>"); para.clear() }
        }
        fun fermerListe() {
            if (typeListe != null) {
                out.append("<$typeListe>"); liste.forEach { out.append("<li>").append(enLigne(it)).append("</li>") }; out.append("</$typeListe>")
            }
            typeListe = null; liste.clear()
        }
        fun fermerCitation() {
            if (citation.isNotEmpty()) { out.append("<blockquote>").append(citation.joinToString("<br>") { enLigne(it) }).append("</blockquote>"); citation.clear() }
        }
        fun fermer() { fermerPara(); fermerListe(); fermerCitation() }

        for (brute in md.replace("\r\n", "\n").split("\n")) {
            val l = brute.trimEnd()
            if (l.isBlank()) { fermer(); continue }
            val img = IMAGE.find(l.trim())
            if (img != null) { fermer(); out.append("<p><img src=\"").append(echap(img.groupValues[2])).append("\"></p>"); continue }
            val titre = TITRE.find(l)
            val cit = CITATION.find(l)
            val puce = PUCE.find(l)
            val num = NUMERO.find(l)
            when {
                titre != null -> {
                    fermer()
                    val n = if (titre.groupValues[1].length == 3) "h4" else "h3"
                    out.append("<$n>").append(enLigne(titre.groupValues[2])).append("</$n>")
                }
                TRAIT.matches(l.trim()) -> { fermer(); out.append("<p>· · ·</p>") }
                cit != null -> { fermerPara(); fermerListe(); citation += cit.groupValues[1] }
                puce != null -> {
                    if (typeListe != "ul") { fermer(); typeListe = "ul" }
                    liste += puce.groupValues[1]
                }
                num != null -> {
                    if (typeListe != "ol") { fermer(); typeListe = "ol" }
                    liste += num.groupValues[1]
                }
                else -> { fermerListe(); fermerCitation(); para += l }
            }
        }
        fermer()
        return out.toString()
    }

    fun mettreEnForme(md: String, images: Html.ImageGetter? = null): CharSequence {
        val s: Spanned = Html.fromHtml(html(md), Html.FROM_HTML_MODE_COMPACT, images, null)
        // Html.fromHtml laisse des sauts de ligne en trop à la fin.
        var fin = s.length
        while (fin > 0 && s[fin - 1] == '\n') fin--
        return s.subSequence(0, fin)
    }

    /** Le texte sans les marques (aperçu dans le widget). */
    fun texteSimple(md: String?): String = (md ?: "")
        .replace(IMAGE_DANS_TEXTE, " ")
        .replace(LIEN_NOTE) { texteDuLien(it) }
        .replace(Regex("""(?m)^\s{0,3}(#{1,3}|>|[-*•]|\d+[.)])\s+"""), "")
        .replace(Regex("""(?m)^(-{3,}|\*{3,})$"""), "")
        .replace(Regex("""\[([^\]]+)\]\([^)]+\)"""), "$1")
        .replace("**", "").replace("~~", "")
        .replace(Regex("""(^|\W)[*_]([^*_\n]+)[*_](?=\W|$)"""), "$1$2")
        .replace(Regex("""\s+"""), " ")
        .trim()

    fun tempsDeLecture(md: String?): Int {
        val mots = texteSimple(md).split(' ').count { it.isNotEmpty() }
        return maxOf(1, Math.round(mots / 220f))
    }
}
