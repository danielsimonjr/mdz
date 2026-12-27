package org.mdzformat

import java.io.ByteArrayOutputStream
import java.io.File
import java.util.zip.CRC32
import java.util.zip.ZipFile
import org.json.JSONObject

/** Primary Markdown document. Assets are never extracted or loaded. */
data class MdzDocument(val version: String, val entryPoint: String, val markdown: String) {
    companion object {
        fun open(file: File): MdzDocument = ZipFile(file).use { archive ->
            require(archive.size() <= 10_000) { "Too many entries" }
            val names = mutableSetOf<String>()
            for (entry in archive.entries()) {
                require(names.add(entry.name)) { "Duplicate ZIP entry" }
            }

            fun read(name: String, limit: Int): String {
                val entry = requireNotNull(archive.getEntry(name)) { "Missing $name" }
                require(!entry.isDirectory && entry.size in 0..limit.toLong()) { "Invalid entry size" }
                val bytes = ByteArrayOutputStream()
                val crc = CRC32()
                archive.getInputStream(entry).use { stream ->
                    val buffer = ByteArray(8192)
                    while (true) {
                        val count = stream.read(buffer)
                        if (count < 0) break
                        require(count <= limit - bytes.size()) { "Entry exceeds size limit" }
                        crc.update(buffer, 0, count)
                        bytes.write(buffer, 0, count)
                    }
                }
                require(entry.crc == crc.value && entry.size == bytes.size().toLong()) { "Corrupt entry" }
                return bytes.toByteArray().decodeToString(throwOnInvalidSequence = true)
            }

            val manifest = JSONObject(read("manifest.json", 1 shl 20))
            require(manifest.has("mdz_version") xor manifest.has("mdx_version")) { "Expected one version field" }
            val version = manifest.opt("mdz_version") ?: manifest.opt("mdx_version")
            require(version is String && version.isNotBlank()) { "Invalid version" }
            val content = manifest.getJSONObject("content")
            val path = content.opt("entry_point") ?: "document.md"
            require(path is String && path.none { it in ":\\\u0000" } &&
                path.split('/').none { it.isEmpty() || it == "." || it == ".." }) { "Unsafe entry point" }
            MdzDocument(version, path, read(path, 16 shl 20))
        }
    }
}
