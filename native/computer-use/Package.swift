// swift-tools-version: 5.9
import PackageDescription

let package = Package(
  name: "ComputerUse",
  platforms: [.macOS(.v14)],
  products: [
    .executable(name: "t3-computer-use", targets: ["t3-computer-use"]),
    .library(name: "ComputerUseCore", targets: ["ComputerUseCore"]),
  ],
  targets: [
    .target(name: "ComputerUseCore"),
    .executableTarget(name: "t3-computer-use", dependencies: ["ComputerUseCore"]),
    .testTarget(name: "ComputerUseCoreTests", dependencies: ["ComputerUseCore"]),
  ]
)
