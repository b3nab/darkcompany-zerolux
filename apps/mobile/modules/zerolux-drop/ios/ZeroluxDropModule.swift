import ExpoModulesCore
import UIKit
import UniformTypeIdentifiers

/// A view that takes what is dragged onto it from anywhere on the phone: the thumbnail of a
/// screenshot just taken, a photo, a file of another app.
public class ZeroluxDropModule: Module {
  public func definition() -> ModuleDefinition {
    Name("ZeroluxDrop")

    View(ZeroluxDropView.self) {
      Events("onOver", "onTaking", "onFiles")

      // "images", "files", or nothing: then what is dragged is for whatever is under it.
      Prop("accepts") { (view, accepts: String?) in
        view.accepts = accepts
      }
    }
  }
}

public final class ZeroluxDropView: ExpoView, UIDropInteractionDelegate, UITextDropDelegate {
  let onOver = EventDispatcher()
  let onTaking = EventDispatcher()
  let onFiles = EventDispatcher()
  var accepts: String?

  public required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    addInteraction(UIDropInteraction(delegate: self))
  }

  // Whether it is for this view.

  public func dropInteraction(_ interaction: UIDropInteraction, canHandle session: UIDropSession)
    -> Bool
  {
    session.items.contains { takes($0.itemProvider) }
  }

  private func takes(_ provider: NSItemProvider) -> Bool {
    guard let accepts else { return false }
    if provider.hasItemConformingToTypeIdentifier(UTType.image.identifier) { return true }
    guard accepts == "files" else { return false }
    // Words and links are written where they are dropped. A file of words is a file: it has a name.
    let file = provider.hasItemConformingToTypeIdentifier(UTType.fileURL.identifier)
    if !file && provider.hasItemConformingToTypeIdentifier(UTType.url.identifier) { return false }
    return provider.hasItemConformingToTypeIdentifier(UTType.data.identifier)
      && (file || provider.suggestedName != nil || !provider.canLoadObject(ofClass: NSString.self))
  }

  // A field being written in takes whatever is dropped on it, and an image is no words: what is
  // for this view passes through it. Each is told as a finger, or what it drags, first reaches it.

  public override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
    let hit = super.hitTest(point, with: event)
    var view = hit
    while let one = view, one !== self {
      if let field = one as? UIView & UITextDroppable {
        if field.textDropDelegate == nil { field.textDropDelegate = self }
        break
      }
      view = one.superview
    }
    return hit
  }

  public func textDroppableView(
    _ textDroppableView: UIView & UITextDroppable, willBecomeEditableForDrop drop: UITextDropRequest
  ) -> UITextDropEditability {
    drop.dropSession.items.contains { takes($0.itemProvider) } ? .no : .temporary
  }

  public func textDroppableView(
    _ textDroppableView: UIView & UITextDroppable, proposalForDrop drop: UITextDropRequest
  ) -> UITextDropProposal {
    drop.dropSession.items.contains { takes($0.itemProvider) }
      ? UITextDropProposal(operation: .cancel) : drop.suggestedProposal
  }

  // While it is over it.

  public func dropInteraction(_ interaction: UIDropInteraction, sessionDidEnter session: UIDropSession)
  {
    onOver(["over": true])
  }

  public func dropInteraction(
    _ interaction: UIDropInteraction, sessionDidUpdate session: UIDropSession
  ) -> UIDropProposal {
    UIDropProposal(operation: .copy)
  }

  public func dropInteraction(_ interaction: UIDropInteraction, sessionDidExit session: UIDropSession)
  {
    onOver(["over": false])
  }

  public func dropInteraction(_ interaction: UIDropInteraction, sessionDidEnd session: UIDropSession)
  {
    onOver(["over": false])
  }

  // Dropped: each file as it is where it comes from, copied among the app's own.

  public func dropInteraction(_ interaction: UIDropInteraction, performDrop session: UIDropSession) {
    let providers = session.items.map(\.itemProvider).filter(takes)
    onOver(["over": false])
    onTaking([:])
    let all = DispatchGroup()
    let lock = NSLock()
    var taken = [[String: String]?](repeating: nil, count: providers.count)
    for (at, provider) in providers.enumerated() {
      all.enter()
      Self.file(of: provider) { file in
        lock.withLock { taken[at] = file }
        all.leave()
      }
    }
    all.notify(queue: .main) { [weak self] in
      let files = taken.compactMap { $0 }
      self?.onFiles(["files": files, "failed": taken.count - files.count])
    }
  }

  /// The formats every harness takes as they are: of the ones an image comes in, these first.
  private static let plain: [UTType] = [.png, .jpeg, .gif, .webP]

  private static func file(
    of provider: NSItemProvider, then: @escaping ([String: String]?) -> Void
  ) {
    let types = provider.registeredTypeIdentifiers.compactMap { UTType($0) }
    let images = types.filter { $0.conforms(to: .image) }
    guard
      let type = plain.first(where: images.contains) ?? images.first
        ?? types.first(where: { $0.conforms(to: .data) && !$0.conforms(to: .url) })
        ?? types.first(where: { $0.conforms(to: .data) })
    else { return then(nil) }
    // It writes one whatever the image comes as: a file, bytes, a picture in memory.
    provider.loadFileRepresentation(forTypeIdentifier: type.identifier) { url, _ in
      // The file is there only until this returns.
      then(url.flatMap { url in
        keep(named: name(of: provider, at: url, type), type) {
          try FileManager.default.copyItem(at: url, to: $0)
        }
      })
    }
  }

  /// Its own name, with the ending its type has when it has none.
  private static func name(of provider: NSItemProvider, at url: URL, _ type: UTType) -> String {
    let name = provider.suggestedName ?? url.lastPathComponent
    guard (name as NSString).pathExtension.isEmpty else { return name }
    let ending = url.pathExtension.isEmpty ? type.preferredFilenameExtension : url.pathExtension
    return ending.map { "\(name).\($0)" } ?? name
  }

  private static func keep(
    named name: String, _ type: UTType, _ write: (URL) throws -> Void
  ) -> [String: String]? {
    let files = FileManager.default
    let folder = files.temporaryDirectory
      .appendingPathComponent("dropped", isDirectory: true)
      .appendingPathComponent(UUID().uuidString, isDirectory: true)
    let place = folder.appendingPathComponent(name.replacingOccurrences(of: "/", with: "-"))
    do {
      try files.createDirectory(at: folder, withIntermediateDirectories: true)
      try write(place)
    } catch {
      return nil
    }
    // As the file says it is, else as what was dragged said.
    let mime = UTType(filenameExtension: place.pathExtension)?.preferredMIMEType
      ?? type.preferredMIMEType
    return [
      "uri": place.absoluteString, "name": name, "type": mime ?? "application/octet-stream",
    ]
  }
}
