import Foundation
import CoreGraphics
import ImageIO

// Generate once at install time. A fixed seed keeps the background still
// between launches and avoids replacing identical assets on reinstall.
let width = 2560
let height = 1600
guard CommandLine.arguments.count >= 2 else { exit(2) }
let output = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)

struct Noise {
    var state: UInt32
    mutating func unit() -> Double {
        state ^= state << 13
        state ^= state >> 17
        state ^= state << 5
        return Double(state) / 4294967296.0
    }

    mutating func signed() -> Double { unit() * 2 - 1 }
}

// Scatter tapered, randomly oriented marks with subpixel centers. Marks can
// overlap freely or leave gaps. Extend the field beyond each edge to avoid a rim.
func scatter(_ field: inout [Double], noise: inout Noise, count: Int,
             length: ClosedRange<Double>, thickness: ClosedRange<Double>, strength: Double) {
    let pad = length.upperBound
    for _ in 0..<count {
        let cx = noise.unit() * (Double(width) + 2 * pad) - pad
        let cy = noise.unit() * (Double(height) + 2 * pad) - pad
        let angle = noise.unit() * .pi
        let c = cos(angle), s = sin(angle)
        let a = length.lowerBound + noise.unit() * (length.upperBound - length.lowerBound)
        let b = thickness.lowerBound + noise.unit() * (thickness.upperBound - thickness.lowerBound)
        let rx = abs(c * a) + abs(s * b), ry = abs(s * a) + abs(c * b)
        let left = max(0, Int(ceil(cx - rx))), right = min(width - 1, Int(cx + rx))
        let top = max(0, Int(ceil(cy - ry))), bottom = min(height - 1, Int(cy + ry))
        let intensity = noise.signed() * strength
        guard left <= right, top <= bottom else { continue }
        for y in top...bottom {
            let dy = Double(y) - cy
            for x in left...right {
                let dx = Double(x) - cx
                let u = (dx * c + dy * s) / a
                let v = (dy * c - dx * s) / b
                let weight = 1 - u * u - v * v
                if weight > 0 { field[y * width + x] += intensity * weight * weight }
            }
        }
    }
}

func matte(paper: Bool) throws {
    var noise = Noise(state: paper ? 72831 : 41839)
    // Independent fine samples carry the contrast. Only a small fraction of
    // the paper is touched by short fibers, with no broad patches of light or shade.
    var fibers = [Double](repeating: 0, count: paper ? width * height : 0)
    if paper {
        scatter(&fibers, noise: &noise, count: 68000, length: 2...5, thickness: 0.55...1.0, strength: 2.6)
    }

    // Varying black/white AND alpha together creates a periodic brightness
    // error under bilinear scaling. Use constant alpha and vary RGB alone.
    // The amplitudes match the first texture after native window scaling.
    let amplitude = paper ? 7.85 : 5.97
    let base = paper ? (206, 220, 226) : (39, 63, 70)
    let alpha: UInt8 = 102
    let scale = 255.0 / Double(alpha)
    let falloff = (0..<width).map { x in
        let dx = (Double(x) / Double(width) - 0.075) / 0.21
        return exp(-dx * dx)
    }
    var pixels = Data(count: width * height * 4)
    pixels.withUnsafeMutableBytes { (bytes: UnsafeMutableRawBufferPointer) in
        let buffer = bytes.bindMemory(to: UInt8.self)
        for y in 0..<height {
            // The footer samples the center strip. Keep the glow at the top.
            let dy = (Double(y) / Double(height) - 0.105) / 0.195
            let glow = exp(-dy * dy) * (paper ? 3.8 : 7.0)
            for x in 0..<width {
                let i = y * width + x
                let detail = noise.signed() * amplitude + (paper ? fibers[i] : 0)
                let value = detail + falloff[x] * glow
                let offset = Int((scale * value).rounded())
                buffer[i * 4] = UInt8(clamping: base.0 + offset)
                buffer[i * 4 + 1] = UInt8(clamping: base.1 + offset)
                buffer[i * 4 + 2] = UInt8(clamping: base.2 + offset)
                buffer[i * 4 + 3] = alpha
            }
        }
    }
    let name = paper ? "studio-paper-v5.png" : "studio-grain-v5.png"
    let target = output.appendingPathComponent(name)
    let colorSpace = CGColorSpace(name: CGColorSpace.sRGB) ?? CGColorSpaceCreateDeviceRGB()
    guard let provider = CGDataProvider(data: pixels as CFData),
          let image = CGImage(width: width, height: height, bitsPerComponent: 8,
                bitsPerPixel: 32, bytesPerRow: width * 4, space: colorSpace,
                bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.last.rawValue),
                provider: provider, decode: nil, shouldInterpolate: true, intent: .defaultIntent),
          let writer = CGImageDestinationCreateWithURL(target as CFURL, "public.png" as CFString, 1, nil)
    else { throw CocoaError(.fileWriteUnknown) }
    CGImageDestinationAddImage(writer, image, nil)
    guard CGImageDestinationFinalize(writer) else { throw CocoaError(.fileWriteUnknown) }
}

try matte(paper: true)
try matte(paper: false)
