// Draws the app icon: a causal tree whose deepest node is the one that matters.
import AppKit

let size: CGFloat = 1024
let image = NSImage(size: NSSize(width: size, height: size))
image.lockFocus()
let rect = NSRect(x: 100, y: 100, width: 824, height: 824)
let shape = NSBezierPath(roundedRect: rect, xRadius: 185, yRadius: 185)
NSGradient(colors: [NSColor(red: 0.20, green: 0.19, blue: 0.30, alpha: 1), NSColor(red: 0.09, green: 0.09, blue: 0.14, alpha: 1)])!
    .draw(in: shape, angle: -90)

let nodes: [(CGFloat, CGFloat)] = [(512, 760), (350, 580), (674, 580), (270, 400), (430, 400), (430, 240)]
let edges = [(0, 1), (0, 2), (1, 3), (1, 4), (4, 5)]
let muted = NSColor(white: 1, alpha: 0.38)
let hot = NSColor(red: 1.0, green: 0.42, blue: 0.26, alpha: 1)
let path: Set<Int> = [0, 1, 4, 5]

for (a, b) in edges {
    let line = NSBezierPath()
    line.move(to: NSPoint(x: nodes[a].0, y: nodes[a].1))
    line.line(to: NSPoint(x: nodes[b].0, y: nodes[b].1))
    line.lineWidth = path.contains(a) && path.contains(b) ? 26 : 16
    line.lineCapStyle = .round
    (path.contains(a) && path.contains(b) ? NSColor.white : muted).setStroke()
    line.stroke()
}
for (i, n) in nodes.enumerated() {
    let r: CGFloat = i == 5 ? 62 : i == 0 ? 50 : 40
    let dot = NSBezierPath(ovalIn: NSRect(x: n.0 - r, y: n.1 - r, width: r * 2, height: r * 2))
    (i == 5 ? hot : path.contains(i) ? NSColor.white : NSColor(white: 0.62, alpha: 1)).setFill()
    dot.fill()
}
image.unlockFocus()

let rep = NSBitmapImageRep(data: image.tiffRepresentation!)!
try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: CommandLine.arguments[1]))
