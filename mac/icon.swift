// Draws the app icon: a causal tree traced down to the one node that matters.
import AppKit

let size: CGFloat = 1024
let image = NSImage(size: NSSize(width: size, height: size))
image.lockFocus()
let ctx = NSGraphicsContext.current!.cgContext

func rgb(_ r: CGFloat, _ g: CGFloat, _ b: CGFloat, _ a: CGFloat = 1) -> NSColor {
    NSColor(srgbRed: r / 255, green: g / 255, blue: b / 255, alpha: a)
}

// Plate, with the soft shadow macOS icons sit on.
let plate = NSRect(x: 100, y: 100, width: 824, height: 824)
let shape = NSBezierPath(roundedRect: plate, xRadius: 186, yRadius: 186)
ctx.saveGState()
ctx.setShadow(offset: CGSize(width: 0, height: -12), blur: 28, color: NSColor(white: 0, alpha: 0.32).cgColor)
rgb(24, 22, 38).setFill()
shape.fill()
ctx.restoreGState()

ctx.saveGState()
shape.addClip()
NSGradient(colors: [rgb(66, 60, 110), rgb(38, 35, 62), rgb(19, 18, 30)], atLocations: [0, 0.45, 1], colorSpace: .sRGB)!
    .draw(in: plate, angle: -90)

// Warmth rising from the root.
let root = NSPoint(x: 512, y: 262)
let hot = rgb(255, 107, 66)
NSGradient(colors: [hot.withAlphaComponent(0.42), hot.withAlphaComponent(0.10), hot.withAlphaComponent(0)], atLocations: [0, 0.5, 1], colorSpace: .sRGB)!
    .draw(fromCenter: root, radius: 0, toCenter: root, radius: 430, options: [])
// A sheen across the top edge.
NSGradient(colors: [NSColor(white: 1, alpha: 0.16), NSColor(white: 1, alpha: 0)])!
    .draw(in: NSRect(x: 100, y: 620, width: 824, height: 304), angle: -90)
ctx.restoreGState()

let rim = NSBezierPath(roundedRect: plate.insetBy(dx: 3, dy: 3), xRadius: 183, yRadius: 183)
rim.lineWidth = 6
NSColor(white: 1, alpha: 0.10).setStroke()
rim.stroke()

// The tree. Index 6 is the root cause; the lit path runs 0 → 1 → 4 → 6.
let nodes: [NSPoint] = [
    NSPoint(x: 512, y: 772), NSPoint(x: 336, y: 606), NSPoint(x: 688, y: 606),
    NSPoint(x: 232, y: 440), NSPoint(x: 432, y: 440), NSPoint(x: 688, y: 440), root,
]
let edges = [(0, 1), (0, 2), (1, 3), (1, 4), (2, 5), (4, 6)]
let lit: Set<Int> = [0, 1, 4, 6]

func branch(_ a: NSPoint, _ b: NSPoint) -> NSBezierPath {
    let p = NSBezierPath()
    let mid = (a.y + b.y) / 2
    p.move(to: a)
    p.curve(to: b, controlPoint1: NSPoint(x: a.x, y: mid), controlPoint2: NSPoint(x: b.x, y: mid))
    p.lineCapStyle = .round
    return p
}

for (a, b) in edges where !(lit.contains(a) && lit.contains(b)) {
    let p = branch(nodes[a], nodes[b])
    p.lineWidth = 15
    NSColor(white: 1, alpha: 0.26).setStroke()
    p.stroke()
}
ctx.saveGState()
ctx.setShadow(offset: .zero, blur: 22, color: NSColor(white: 1, alpha: 0.35).cgColor)
for (a, b) in edges where lit.contains(a) && lit.contains(b) {
    let p = branch(nodes[a], nodes[b])
    p.lineWidth = 25
    NSColor.white.setStroke()
    p.stroke()
}
ctx.restoreGState()

func dot(_ c: NSPoint, _ r: CGFloat) -> NSBezierPath {
    NSBezierPath(ovalIn: NSRect(x: c.x - r, y: c.y - r, width: r * 2, height: r * 2))
}

for (i, n) in nodes.enumerated() where i != 6 {
    if lit.contains(i) {
        NSColor.white.setFill()
        dot(n, i == 0 ? 50 : 42).fill()
    } else {
        rgb(124, 119, 160).setFill()
        dot(n, 34).fill()
    }
}

// The root cause: a ringed, glowing node.
let ring = dot(root, 112)
ring.lineWidth = 12
hot.withAlphaComponent(0.45).setStroke()
ring.stroke()
ctx.saveGState()
ctx.setShadow(offset: .zero, blur: 46, color: hot.withAlphaComponent(0.9).cgColor)
hot.setFill()
dot(root, 74).fill()
ctx.restoreGState()
NSGradient(colors: [rgb(255, 150, 104), rgb(255, 98, 58)])!.draw(in: dot(root, 74), angle: -90)

image.unlockFocus()

let rep = NSBitmapImageRep(data: image.tiffRepresentation!)!
try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: CommandLine.arguments[1]))
