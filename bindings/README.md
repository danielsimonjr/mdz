# MDZ readers

The [Rust crate](rust/README.md) supports archive inspection and optional integrity
checks. The Go, Kotlin and Swift bindings below are read-only alpha implementations.
Each opens a local ZIP, reads `manifest.json` and returns the format version,
entry point and UTF-8 Markdown. Run this file I/O off the UI thread on mobile.

The readers accept one version key, either `mdz_version` or the legacy
`mdx_version`. They support versions 1.x and 2.0.x. Version 2.0 requires an
explicit content entry point. Only legacy v1 archives may default to
`document.md`. ZIP names and the entry point follow the relative path rules
in [§2.3](../spec/MDZ_FORMAT_SPECIFICATION_v2.0.md#23-path-conventions).

Limits are 10,000 ZIP entries, 1 MiB of decoded manifest bytes and 16 MiB of
decoded Markdown bytes. The readers reject duplicate ZIP names, count bytes
during decompression and never extract files to disk. They do not load assets,
execute cells, verify signatures, validate the full schema or implement Markdown
rendering. The underlying ZIP libraries may read the central directory before
entry limits are checked. Apply upload size limits upstream.

## Go

The module in [go/](go/) uses Go 1.22+ and the standard library. Import
`github.com/danielsimonjr/mdz/bindings/go` as `mdz`.

```go
doc, err := mdz.Open("paper.mdz")
if err != nil {
    return err
}
fmt.Println(doc.Version, doc.EntryPoint, doc.Markdown)
```

## Kotlin for Android

Include [MdzDocument.kt](kotlin/MdzDocument.kt) in your Android source set.
It uses Android's built-in `org.json` and `java.util.zip`. For standalone JVM
use, add `org.json:json:20250517`. Handle I/O, JSON and argument errors at the
file selection boundary.

```kotlin
val doc = org.mdzformat.MdzDocument.open(java.io.File("paper.mdz"))
println(doc.markdown)
```

## Swift for iOS

Add [swift/](swift/) as a local Swift package in Xcode and link the MDZ product.
SwiftPM resolves ZIPFoundation. Requires iOS 13+ or macOS 10.15+.

```swift
import Foundation
import MDZ

let doc = try MDZ.Document(url: URL(fileURLWithPath: "paper.mdz"))
print(doc.markdown)
```

## Testing

Run from the repository root with Python 3, Go, Kotlin/JVM, a JDK and Swift
5.9+ installed. Set `JSON_JAR` to the absolute path of the JVM JSON dependency.
See [reader CI](../.github/workflows/readers.yml) for the compiler and JAR
download checksums.

```sh
export MDZ_FIXTURES="$(mktemp -d)"
python3 bindings/reader_fixtures.py "$MDZ_FIXTURES"
(cd bindings/go && go test -v ./...)
(cd bindings/kotlin && kotlinc *.kt -cp "$JSON_JAR" -d "$MDZ_FIXTURES/reader.jar" &&
  kotlin -cp "$MDZ_FIXTURES/reader.jar:$JSON_JAR" ReaderTestKt)
(cd bindings/swift && swift test)
```

Each suite opens the repository example and shared synthetic cases for nested
entry points, legacy data, default paths, ambiguous or invalid versions,
unsafe and missing paths, oversized content and invalid UTF-8. These are archive
reader tests. Full conformance remains a requirement for 1.0.
