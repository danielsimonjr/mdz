import Foundation
import ZIPFoundation

/// Primary Markdown document. Opens only the manifest and selected entry.
public struct Document {
    public enum ReadError: Error {
        case invalidManifest, invalidEntry, unsafePath, limitExceeded
    }

    public let version: String
    public let entryPoint: String
    public let markdown: String

    public init(url: URL) throws {
        let archive = try Archive(url: url, accessMode: .read)
        var files: [String: Entry] = [:]
        for entry in archive {
            guard files.count < 10_000 else { throw ReadError.limitExceeded }
            guard files[entry.path] == nil else { throw ReadError.invalidEntry }
            files[entry.path] = entry
        }

        func read(_ path: String, limit: Int) throws -> Data {
            guard let entry = files[path], entry.type == .file else { throw ReadError.invalidEntry }
            guard entry.uncompressedSize <= UInt64(limit) else { throw ReadError.limitExceeded }
            var data = Data()
            let crc = try archive.extract(entry) { chunk in
                guard chunk.count <= limit - data.count else { throw ReadError.limitExceeded }
                data.append(chunk)
            }
            guard crc == entry.checksum, data.count == entry.uncompressedSize else {
                throw ReadError.invalidEntry
            }
            return data
        }

        let bytes = try read("manifest.json", limit: 1 << 20)
        guard String(data: bytes, encoding: .utf8) != nil,
              let manifest = try JSONSerialization.jsonObject(with: bytes) as? [String: Any],
              (manifest["mdz_version"] == nil) != (manifest["mdx_version"] == nil),
              let version = (manifest["mdz_version"] ?? manifest["mdx_version"]) as? String,
              !version.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              let content = manifest["content"] as? [String: Any],
              let path = (content["entry_point"] ?? "document.md") as? String else {
            throw ReadError.invalidManifest
        }
        guard !path.contains(where: { ":\\\0".contains($0) }),
              !path.components(separatedBy: "/").contains(where: { ["", ".", ".."].contains($0) }) else {
            throw ReadError.unsafePath
        }
        guard let markdown = String(data: try read(path, limit: 16 << 20), encoding: .utf8) else {
            throw ReadError.invalidEntry
        }
        self.version = version
        self.entryPoint = path
        self.markdown = markdown
    }
}
