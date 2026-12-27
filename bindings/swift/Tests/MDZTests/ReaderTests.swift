import Foundation
import XCTest
import MDZ

final class ReaderTests: XCTestCase {
    func testExample() throws {
        let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
        let doc = try Document(url: root.appendingPathComponent("../../../../examples/example-document.mdz"))
        XCTAssertTrue(doc.markdown.contains("MDZ"))
    }

    func testSharedCases() throws {
        guard let directory = ProcessInfo.processInfo.environment["MDZ_FIXTURES"] else {
            throw XCTSkip("See bindings/README.md for shared fixtures")
        }
        let root = URL(fileURLWithPath: directory)
        for name in ["canonical", "legacy", "default"] {
            let doc = try Document(url: root.appendingPathComponent(name + ".mdz"))
            XCTAssertEqual(doc.version, name == "canonical" ? "2.0.0" : "1.1.0")
            XCTAssertEqual(doc.entryPoint, name == "default" ? "document.md" : "pages/intro.md")
            XCTAssertEqual(doc.markdown, "## Hello, 世界\n")
        }
        for name in ["bad-char", "control", "trailing-dot", "trailing-space", "long-path", "unknown-version", "bad-version", "no-entry", "ambiguous", "unsafe", "missing", "oversize", "invalid-utf8", "no-version", "wrong-type"] {
            let url = root.appendingPathComponent(name + ".mdz")
            XCTAssertTrue(FileManager.default.fileExists(atPath: url.path))
            XCTAssertThrowsError(try Document(url: url), name)
        }
    }
}
