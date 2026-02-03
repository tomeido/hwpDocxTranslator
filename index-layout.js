import fs from 'fs';
import path from 'path';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { PDFDocument, rgb, StandardFonts } from 'pdf-lib';
import OpenAI from 'openai';

// ============================================
// Configuration - Ollama Local (qwen2.5:7b)
// ============================================
const OLLAMA_BASE_URL = 'http://127.0.0.1:11434/v1';
const MODEL_NAME = 'qwen3:8b';

// ============================================
// Initialize Ollama Client (OpenAI Compatible)
// ============================================
const client = new OpenAI({
    baseURL: OLLAMA_BASE_URL,
    apiKey: 'ollama', // Ollama doesn't need API key, but OpenAI client requires it
});

/**
 * Extract text items with position information from a PDF page
 */
async function extractTextWithPositions(pdfPath) {
    console.log('📄 PDF에서 텍스트와 위치 정보 추출 중...');

    const data = new Uint8Array(fs.readFileSync(pdfPath));
    const pdf = await getDocument({ data, useSystemFonts: true }).promise;

    const pages = [];

    for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
        const page = await pdf.getPage(pageNum);
        const viewport = page.getViewport({ scale: 1.0 });
        const textContent = await page.getTextContent();

        const textItems = [];

        for (const item of textContent.items) {
            if (item.str && item.str.trim()) {
                const tx = item.transform;
                textItems.push({
                    text: item.str,
                    x: tx[4],
                    y: tx[5],
                    width: item.width,
                    height: item.height || Math.abs(tx[0]) || 12,
                    fontSize: Math.abs(tx[0]) || Math.abs(tx[3]) || 12,
                    fontName: item.fontName || 'Helvetica'
                });
            }
        }

        pages.push({
            pageNum,
            width: viewport.width,
            height: viewport.height,
            textItems
        });

        console.log(`   - 페이지 ${pageNum}: ${textItems.length}개 텍스트 항목`);
    }

    console.log(`   - 총 ${pdf.numPages}페이지 처리 완료`);
    return pages;
}

/**
 * Group text items into lines based on Y position
 */
function groupTextIntoLines(textItems, yThreshold = 5) {
    if (textItems.length === 0) return [];

    const sorted = [...textItems].sort((a, b) => {
        const yDiff = b.y - a.y;
        if (Math.abs(yDiff) < yThreshold) {
            return a.x - b.x;
        }
        return yDiff;
    });

    const lines = [];
    let currentLine = [sorted[0]];

    for (let i = 1; i < sorted.length; i++) {
        const item = sorted[i];
        const lastItem = currentLine[currentLine.length - 1];

        if (Math.abs(item.y - lastItem.y) < yThreshold) {
            currentLine.push(item);
        } else {
            currentLine.sort((a, b) => a.x - b.x);
            lines.push(currentLine);
            currentLine = [item];
        }
    }

    if (currentLine.length > 0) {
        currentLine.sort((a, b) => a.x - b.x);
        lines.push(currentLine);
    }

    return lines;
}

/**
 * Translate text using Ollama (qwen2.5:7b)
 */
async function translateText(koreanText, retryCount = 0) {
    const maxRetries = 3;

    const systemPrompt = `You are a professional Korean to English translator.
Translate the given Korean text to English.
Keep the translation concise and direct.
Only output the translated text, nothing else.
If text is already in English, keep it as is.
Do not add any explanations, notes, or thinking process.`;

    try {
        const response = await client.chat.completions.create({
            model: MODEL_NAME,
            messages: [
                { role: 'system', content: systemPrompt },
                { role: 'user', content: koreanText }
            ],
            temperature: 0.2,
        });

        if (!response || !response.choices || !response.choices[0] || !response.choices[0].message) {
            console.log('⚠️ 빈 응답 받음, 재시도...');
            if (retryCount < maxRetries) {
                await new Promise(resolve => setTimeout(resolve, 1000));
                return translateText(koreanText, retryCount + 1);
            }
            return koreanText;
        }

        return response.choices[0].message.content?.trim() || koreanText;
    } catch (error) {
        console.error('⚠️ 번역 오류:', error.message);
        if (retryCount < maxRetries) {
            await new Promise(resolve => setTimeout(resolve, 1000));
            return translateText(koreanText, retryCount + 1);
        }
        return koreanText;
    }
}

/**
 * Check if text contains Korean characters
 */
function containsKorean(text) {
    return /[\uAC00-\uD7AF\u1100-\u11FF\u3130-\u318F]/.test(text);
}

/**
 * Sanitize text for PDF (remove non-printable chars)
 */
function sanitizeForPDF(text) {
    let sanitized = text
        .replace(/[""]/g, '"')
        .replace(/['']/g, "'")
        .replace(/[–—]/g, '-')
        .replace(/…/g, '...')
        .replace(/•/g, '-')
        .replace(/→/g, '->')
        .replace(/←/g, '<-');

    sanitized = sanitized.replace(/[^\x20-\x7E\n\r\t]/g, '');

    return sanitized.trim();
}

/**
 * Calculate font size to fit text within given width
 */
function calculateFittingFontSize(text, maxWidth, font, originalFontSize) {
    let fontSize = originalFontSize;
    const minFontSize = 5;

    while (fontSize > minFontSize) {
        const textWidth = font.widthOfTextAtSize(text, fontSize);
        if (textWidth <= maxWidth) {
            return fontSize;
        }
        fontSize -= 0.5;
    }

    return minFontSize;
}

/**
 * Truncate text to fit within width
 */
function truncateTextToFit(text, maxWidth, font, fontSize) {
    let truncated = text;
    while (truncated.length > 0) {
        const width = font.widthOfTextAtSize(truncated, fontSize);
        if (width <= maxWidth) {
            return truncated;
        }
        truncated = truncated.slice(0, -1);
    }
    return text.charAt(0);
}

/**
 * Create PDF with preserved layout - improved version
 */
async function createTranslatedPDFWithLayout(originalPdfPath, pages, outputPath) {
    console.log('📝 레이아웃을 유지하면서 번역된 PDF 생성 중...');

    const originalPdfBytes = fs.readFileSync(originalPdfPath);
    const pdfDoc = await PDFDocument.load(originalPdfBytes);

    const helvetica = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const helveticaBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

    const pdfPages = pdfDoc.getPages();

    for (let i = 0; i < pages.length; i++) {
        const pageData = pages[i];
        const pdfPage = pdfPages[i];

        const lines = groupTextIntoLines(pageData.textItems);

        for (const lineItems of lines) {
            const lineText = lineItems.map(item => item.text).join(' ');

            if (!containsKorean(lineText)) continue;

            const firstItem = lineItems[0];
            const lastItem = lineItems[lineItems.length - 1];
            const lineX = firstItem.x;
            const lineY = firstItem.y;
            const originalWidth = (lastItem.x + (lastItem.width || 0)) - firstItem.x;
            const lineWidth = Math.max(originalWidth, 50); // Minimum width
            const lineHeight = Math.max(...lineItems.map(item => item.height || 12), 12);
            const originalFontSize = Math.min(Math.max(firstItem.fontSize || 10, 6), 14);

            // Get translated text
            const translatedText = lineItems[0].translatedText || lineText;
            const sanitizedText = sanitizeForPDF(translatedText);

            if (!sanitizedText) continue;

            // Calculate dynamic font size to fit the text
            // English is typically 1.3-1.5x longer than Korean
            let fontSize = calculateFittingFontSize(sanitizedText, lineWidth, helvetica, originalFontSize);

            // If font is too small, truncate the text instead
            let finalText = sanitizedText;
            if (fontSize < 6) {
                fontSize = Math.max(originalFontSize * 0.7, 6);
                finalText = truncateTextToFit(sanitizedText, lineWidth, helvetica, fontSize);
                if (finalText.length < sanitizedText.length) {
                    finalText = finalText.trim() + '...';
                }
            }

            // Draw white rectangle to cover original text
            // Make it slightly larger to ensure full coverage
            pdfPage.drawRectangle({
                x: lineX - 1,
                y: lineY - (lineHeight * 0.3),
                width: lineWidth + 2,
                height: lineHeight + (lineHeight * 0.3),
                color: rgb(1, 1, 1),
            });

            // Draw translated text
            pdfPage.drawText(finalText, {
                x: lineX,
                y: lineY,
                size: fontSize,
                font: helvetica,
                color: rgb(0, 0, 0),
            });
        }
    }

    const modifiedPdfBytes = await pdfDoc.save();
    fs.writeFileSync(outputPath, modifiedPdfBytes);
    console.log(`✅ 번역된 PDF 저장 완료: ${outputPath}`);
}

/**
 * Main translation function with layout preservation
 */
async function translatePDFWithLayout(inputPath, outputPath) {
    console.log('\n' + '='.repeat(55));
    console.log('🌐 PDF 번역 도구 (한글 → 영어) - 레이아웃 유지 모드');
    console.log('   Using: Ollama + qwen2.5:7b (Local)');
    console.log('='.repeat(55) + '\n');

    if (!fs.existsSync(inputPath)) {
        console.error(`❌ 파일을 찾을 수 없습니다: ${inputPath}`);
        process.exit(1);
    }

    // Check if Ollama is running
    try {
        await client.models.list();
    } catch (error) {
        console.error('❌ Ollama에 연결할 수 없습니다!');
        console.error('   다음 명령으로 Ollama를 시작하세요:');
        console.error('   > ollama serve');
        console.error('   > ollama pull qwen2.5:7b');
        process.exit(1);
    }

    console.log(`📥 입력 파일: ${inputPath}`);
    console.log(`📤 출력 파일: ${outputPath}\n`);

    try {
        // Step 1: Extract text with positions
        const pages = await extractTextWithPositions(inputPath);

        // Step 2: Collect all Korean text for translation
        console.log('\n🔍 한글 텍스트 수집 중...');
        const koreanLines = [];

        for (const page of pages) {
            const lines = groupTextIntoLines(page.textItems);
            for (const lineItems of lines) {
                const lineText = lineItems.map(item => item.text).join(' ');
                if (containsKorean(lineText)) {
                    koreanLines.push({
                        text: lineText,
                        lineItems
                    });
                }
            }
        }

        console.log(`   - ${koreanLines.length}개 한글 라인 발견`);

        // Step 3: Translate in batches (faster with local Ollama)
        console.log('\n🤖 번역 중...');
        const batchSize = 15; // Larger batch size for local processing
        let translatedCount = 0;

        for (let i = 0; i < koreanLines.length; i += batchSize) {
            const batch = koreanLines.slice(i, i + batchSize);
            const batchTexts = batch.map((item, idx) => `[${idx + 1}] ${item.text}`).join('\n');

            console.log(`   - 배치 ${Math.floor(i / batchSize) + 1}/${Math.ceil(koreanLines.length / batchSize)} 번역 중...`);

            const translatedBatch = await translateText(batchTexts);

            const translatedLines = translatedBatch.split('\n').filter(line => line.trim());

            for (let j = 0; j < batch.length; j++) {
                let translated = translatedLines[j] || batch[j].text;
                translated = translated.replace(/^\[\d+\]\s*/, '');
                batch[j].lineItems[0].translatedText = translated;
            }

            translatedCount += batch.length;
        }

        console.log(`   - ${translatedCount}개 라인 번역 완료`);

        // Step 4: Create PDF with layout
        await createTranslatedPDFWithLayout(inputPath, pages, outputPath);

        console.log('\n' + '='.repeat(55));
        console.log('🎉 번역 완료! (레이아웃 유지)');
        console.log(`   원본 페이지 수: ${pages.length}`);
        console.log('='.repeat(55) + '\n');

    } catch (error) {
        console.error('\n❌ 오류 발생:', error.message);
        console.error(error.stack);
        process.exit(1);
    }
}

// ============================================
// CLI Entry Point
// ============================================
const args = process.argv.slice(2);

if (args.length < 1) {
    console.log(`
사용법: node index-layout.js <입력PDF> [출력PDF]

이 버전은 Ollama + qwen2.5:7b를 로컬에서 사용합니다.

사전 준비:
  1. Ollama 설치: https://ollama.ai
  2. 모델 다운로드: ollama pull qwen2.5:7b
  3. Ollama 실행: ollama serve

예시:
  node index-layout.js document.pdf
  node index-layout.js document.pdf translated.pdf
`);
    process.exit(0);
}

const inputPath = path.resolve(args[0]);
const outputPath = args[1]
    ? path.resolve(args[1])
    : inputPath.replace(/\.pdf$/i, '_en.pdf');

translatePDFWithLayout(inputPath, outputPath);
