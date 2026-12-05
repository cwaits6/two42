// Draws the images the app bundles that no SF Symbol gives as is:
//   assets/tabs/prayer*.png   the Prayer tab's praying hands, without the sparkles
//   assets/demo/person-*.png  stand-in photos for the demo backend's people
// Run from mobile/ on a Mac (no Simulator needed): swift scripts/app-images.swift
import AppKit

func png(_ size: CGFloat, _ scale: CGFloat, _ draw: (CGRect) -> Void) -> Data {
  let pixels = Int(size * scale)
  let rep = NSBitmapImageRep(
    bitmapDataPlanes: nil, pixelsWide: pixels, pixelsHigh: pixels, bitsPerSample: 8, samplesPerPixel: 4,
    hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
  rep.size = NSSize(width: size, height: size)
  NSGraphicsContext.saveGraphicsState()
  NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
  draw(CGRect(x: 0, y: 0, width: size, height: size))
  NSGraphicsContext.restoreGraphicsState()
  return rep.representation(using: .png, properties: [:])!
}

func symbol(_ name: String, points: CGFloat, colors: [NSColor]) -> NSImage {
  let config = NSImage.SymbolConfiguration(pointSize: points, weight: .regular)
    .applying(NSImage.SymbolConfiguration(paletteColors: colors))
  return NSImage(systemSymbolName: name, accessibilityDescription: nil)!.withSymbolConfiguration(config)!
}

func centered(_ image: NSImage, in box: CGRect, dy: CGFloat = 0) {
  let fit = min(box.width / image.size.width, box.height / image.size.height, 1)
  let size = NSSize(width: image.size.width * fit, height: image.size.height * fit)
  image.draw(in: CGRect(x: box.midX - size.width / 2, y: box.midY - size.height / 2 + dy, width: size.width, height: size.height))
}

func write(_ data: Data, _ path: String) {
  try! data.write(to: URL(fileURLWithPath: path))
  print(path)
}

// The sparkles are the symbol's second layer, so a clear second palette colour leaves the hands alone.
// A tab bar icon's canvas is 28 points; the tab bar tints the template image itself.
for (symbolName, file) in [("hands.sparkles", "prayer"), ("hands.sparkles.fill", "prayer-selected")] {
  for scale in [2, 3] {
    let hands = symbol(symbolName, points: 22, colors: [.black, .clear])
    write(png(28, CGFloat(scale)) { centered(hands, in: $0) }, "assets/tabs/\(file)@\(scale)x.png")
  }
}

let photos: [(String, NSColor, NSColor)] = [
  ("person-1", NSColor(red: 0.95, green: 0.83, blue: 0.76, alpha: 1), NSColor(red: 0.37, green: 0.16, blue: 0.09, alpha: 1)),
  ("person-2", NSColor(red: 0.87, green: 0.92, blue: 0.87, alpha: 1), NSColor(red: 0.18, green: 0.43, blue: 0.27, alpha: 1)),
]
for (file, ground, figure) in photos {
  let data = png(96, 1) { box in
    ground.setFill()
    box.fill()
    centered(symbol("person.fill", points: 64, colors: [figure]), in: box, dy: -8)
  }
  write(data, "assets/demo/\(file).png")
}
