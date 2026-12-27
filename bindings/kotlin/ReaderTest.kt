import java.io.File
import org.mdzformat.MdzDocument

fun main() {
    val root = File(requireNotNull(System.getenv("MDZ_FIXTURES")))
    val example = MdzDocument.open(File("../../examples/example-document.mdz"))
    check("MDZ" in example.markdown)
    val sample = MdzDocument("2.0.0", "pages/intro.md", "## Hello, 世界\n")
    check(MdzDocument.open(File(root, "canonical.mdz")) == sample)
    check(MdzDocument.open(File(root, "legacy.mdz")) == sample.copy(version = "1.1.0"))
    check(MdzDocument.open(File(root, "default.mdz")) == sample.copy(version = "1.1.0", entryPoint = "document.md"))
    for (case in listOf("bad-char", "control", "trailing-dot", "trailing-space", "long-path", "unknown-version", "bad-version", "no-entry", "ambiguous", "unsafe", "missing", "oversize", "invalid-utf8", "no-version", "wrong-type")) {
        val file = File(root, "$case.mdz")
        check(file.isFile && runCatching { MdzDocument.open(file) }.isFailure) { "Expected rejection of $case" }
    }
    println("Kotlin reader passed the example and all shared cases")
}
