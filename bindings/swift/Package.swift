// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "MDZ",
    platforms: [.iOS(.v13), .macOS(.v10_15)],
    products: [.library(name: "MDZ", targets: ["MDZ"])],
    dependencies: [
        .package(url: "https://github.com/weichsel/ZIPFoundation.git", exact: "0.9.21")
    ],
    targets: [
        .target(name: "MDZ", dependencies: ["ZIPFoundation"]),
        .testTarget(name: "MDZTests", dependencies: ["MDZ"])
    ]
)
