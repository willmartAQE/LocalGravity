import Foundation
import AppKit
import PDFKit
import Vision

struct PageResult: Codable {
    let page: Int
    let nativeText: String
    let ocrText: String
    let usedOCR: Bool
    let confidence: Double?
}

struct DocumentResult: Codable {
    let pageCount: Int
    let nativePages: Int
    let ocrPages: Int
    let pages: [PageResult]
}

func render(page: PDFPage, scale: CGFloat = 2.0) -> CGImage? {
    let bounds = page.bounds(for: .mediaBox)
    let width = max(1, Int(bounds.width * scale))
    let height = max(1, Int(bounds.height * scale))
    guard let context = CGContext(
        data: nil,
        width: width,
        height: height,
        bitsPerComponent: 8,
        bytesPerRow: 0,
        space: CGColorSpaceCreateDeviceRGB(),
        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    ) else { return nil }
    context.setFillColor(NSColor.white.cgColor)
    context.fill(CGRect(x: 0, y: 0, width: width, height: height))
    context.saveGState()
    context.scaleBy(x: scale, y: scale)
    page.draw(with: .mediaBox, to: context)
    context.restoreGState()
    return context.makeImage()
}

func recognize(image: CGImage) throws -> (String, Double?) {
    var observations: [VNRecognizedTextObservation] = []
    let request = VNRecognizeTextRequest { request, error in
        if error == nil { observations = request.results as? [VNRecognizedTextObservation] ?? [] }
    }
    request.recognitionLevel = .accurate
    request.recognitionLanguages = ["it-IT", "en-US"]
    request.usesLanguageCorrection = true
    let handler = VNImageRequestHandler(cgImage: image, options: [:])
    try handler.perform([request])
    let sorted = observations.sorted {
        let vertical = abs($0.boundingBox.midY - $1.boundingBox.midY)
        if vertical > 0.015 { return $0.boundingBox.midY > $1.boundingBox.midY }
        return $0.boundingBox.minX < $1.boundingBox.minX
    }
    let candidates = sorted.compactMap { $0.topCandidates(1).first }
    let text = candidates.map(\.string).joined(separator: "\n")
    let confidence = candidates.isEmpty ? nil : Double(candidates.reduce(Float(0)) { $0 + $1.confidence } / Float(candidates.count))
    return (text, confidence)
}

guard CommandLine.arguments.count == 2 else {
    FileHandle.standardError.write(Data("Usage: iuman-document-ocr <pdf>\n".utf8))
    exit(2)
}

let url = URL(fileURLWithPath: CommandLine.arguments[1])
guard let document = PDFDocument(url: url) else {
    FileHandle.standardError.write(Data("Unable to open PDF\n".utf8))
    exit(3)
}

var pages: [PageResult] = []
var nativePages = 0
var ocrPages = 0
for index in 0..<document.pageCount {
    guard let page = document.page(at: index) else { continue }
    let nativeText = (page.string ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    let needsOCR = nativeText.count < 80
    var ocrText = ""
    var confidence: Double? = nil
    if needsOCR, let image = render(page: page) {
        do {
            let result = try recognize(image: image)
            ocrText = result.0
            confidence = result.1
            if !ocrText.isEmpty { ocrPages += 1 }
        } catch {
            FileHandle.standardError.write(Data("OCR page \(index + 1) failed: \(error)\n".utf8))
        }
    }
    if !nativeText.isEmpty { nativePages += 1 }
    pages.append(PageResult(page: index + 1, nativeText: nativeText, ocrText: ocrText, usedOCR: needsOCR && !ocrText.isEmpty, confidence: confidence))
}

let result = DocumentResult(pageCount: document.pageCount, nativePages: nativePages, ocrPages: ocrPages, pages: pages)
let encoder = JSONEncoder()
encoder.outputFormatting = [.withoutEscapingSlashes]
FileHandle.standardOutput.write(try encoder.encode(result))
