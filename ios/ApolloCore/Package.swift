// swift-tools-version:5.9
// ApolloCore — everything of the Apollo app that does not draw the screen: records and their merging, the rules of the
// courses, the API client. It builds on iOS, macOS and Linux, so its tests run on any machine with Swift.
import PackageDescription

let package = Package(
    name: "ApolloCore",
    platforms: [.iOS(.v17), .macOS(.v13)],
    products: [
        .library(name: "ApolloCore", targets: ["ApolloCore"]),
    ],
    targets: [
        .target(
            name: "ApolloCore",
            resources: [.copy("Resources/site")]
        ),
        .testTarget(
            name: "ApolloCoreTests",
            dependencies: ["ApolloCore"],
            resources: [.copy("Fixtures")]
        ),
    ]
)
