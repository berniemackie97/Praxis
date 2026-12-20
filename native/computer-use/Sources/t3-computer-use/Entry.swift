import ComputerUseCore

@main
struct Entry {
  static func main() async {
    await ComputerUseService().run()
  }
}
