import fs from 'fs';
import path from 'path';
import pdf from 'pdf-parse';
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
    apiKey: 'ollama',
});

/**
 * Extract text from PDF file
 */
async function extractTextFromPDF(pdfPath) {
    console.log('📄 PDF에서 텍스트 추출 중...');
    const dataBuffer = fs.readFileSync(pdfPath);
    const data = await pdf(dataBuffer);
    console.log(`   - 페이지 수: ${data.numpages}`);
    console.log(`   - 추출된 문자 수: ${data.text.length}`);
    return {
        text: data.text,
        numPages: data.numpages
    };
}

/**
 * Translate Korean text to English using Ollama
 */
async function translateWithOllama(koreanText, retryCount = 0) {
    const maxRetries = 3;

    console.log('🤖 Ollama (qwen2.5:7b)로 번역 중...');

    const systemPrompt = `You are a professional Korean to English translator. 
Translate the following Korean text to English. 
Maintain the original formatting, paragraph structure, and line breaks as much as possible.
Only output the translation, do not add any explanations, notes, or thinking.
If there are already English words or phrases, keep them as is.`;

    try {
        const response = await client.chat.completions.create({
            model: MODEL_NAME,
            messages: [
                { role: 'system', content: systemPrompt },
                { role: 'user', content: koreanText }
            ],
            temperature: 0.3,
        });

        if (!response?.choices?.[0]?.message?.content) {
            if (retryCount < maxRetries) {
                await new Promise(resolve => setTimeout(resolve, 1000));
                return translateWithOllama(koreanText, retryCount + 1);
            }
            return koreanText;
        }

        const translatedText = response.choices[0].message.content;
        console.log('   - 번역 완료!');
        return translatedText;
    } catch (error) {
        console.error('⚠️ 번역 오류:', error.message);
        if (retryCount < maxRetries) {
            await new Promise(resolve => setTimeout(resolve, 1000));
            return translateWithOllama(koreanText, retryCount + 1);
        }
        return koreanText;
    }
}

/**
 * Sanitize text for PDF
 */
function sanitizeForPDF(text) {
    let sanitized = text
        .replace(/[""]/g, '"')
        .replace(/['']/g, "'")
        .replace(/[–—]/g, '-')
        .replace(/…/g, '...')
        .replace(/•/g, '-')
        .replace(/→/g, '->')
        .replace(/←/g, '<-')
        .replace(/©/g, '(c)')
        .replace(/®/g, '(R)')
        .replace(/™/g, '(TM)');

    sanitized = sanitized.replace(/[^\x00-\x7F]/g, '');
    sanitized = sanitized.replace(/  +/g, ' ');
    sanitized = sanitized.replace(/\n\n\n+/g, '\n\n');

    return sanitized;
}

/**
 * Split text into chunks for large documents
 */
function splitTextIntoChunks(text, maxChunkSize = 4000) {
    const paragraphs = text.split(/\n\n+/);
    const chunks = [];
    let currentChunk = '';

    for (const paragraph of paragraphs) {
        if ((currentChunk + paragraph).length > maxChunkSize && currentChunk) {
            chunks.push(currentChunk.trim());
            currentChunk = paragraph;
        } else {
            currentChunk += (currentChunk ? '\n\n' : '') + paragraph;
        }
    }

    if (currentChunk.trim()) {
        chunks.push(currentChunk.trim());
    }

    return chunks;
}

/**
 * Translate large text in chunks
 */
async function translateLargeText(text) {
    const chunks = splitTextIntoChunks(text);
    console.log(`📦 텍스트를 ${chunks.length}개 청크로 분할`);

    const translatedChunks = [];
    for (let i = 0; i < chunks.length; i++) {
        console.log(`   - 청크 ${i + 1}/${chunks.length} 번역 중...`);
        const translated = await translateWithOllama(chunks[i]);
        translatedChunks.push(translated);
    }

    return translatedChunks.join('\n\n');
}

/**
 * Create a new PDF with translated text
 */
async function createTranslatedPDF(translatedText, originalNumPages, outputPath) {
    console.log('📝 번역된 PDF 생성 중...');

    const cleanText = sanitizeForPDF(translatedText);

    const pdfDoc = await PDFDocument.create();
    const font = await pdfDoc.embedFont(StandardFonts.Helvetica);

    const fontSize = 11;
    const lineHeight = fontSize * 1.4;
    const margin = 50;
    const pageWidth = 595.28;
    const pageHeight = 841.89;
    const contentWidth = pageWidth - (margin * 2);

    const lines = [];
    const paragraphs = cleanText.split('\n');

    for (const paragraph of paragraphs) {
        if (!paragraph.trim()) {
            lines.push('');
            continue;
        }

        const words = paragraph.split(' ');
        let currentLine = '';

        for (const word of words) {
            const testLine = currentLine ? `${currentLine} ${word}` : word;
            const testWidth = font.widthOfTextAtSize(testLine, fontSize);

            if (testWidth > contentWidth && currentLine) {
                lines.push(currentLine);
                currentLine = word;
            } else {
                currentLine = testLine;
            }
        }

        if (currentLine) {
            lines.push(currentLine);
        }
    }

    let currentPage = pdfDoc.addPage([pageWidth, pageHeight]);
    let yPosition = pageHeight - margin;

    for (const line of lines) {
        if (yPosition < margin + lineHeight) {
            currentPage = pdfDoc.addPage([pageWidth, pageHeight]);
            yPosition = pageHeight - margin;
        }

        if (line.trim()) {
            currentPage.drawText(line, {
                x: margin,
                y: yPosition,
                size: fontSize,
                font: font,
                color: rgb(0, 0, 0),
            });
        }

        yPosition -= lineHeight;
    }

    const pdfBytes = await pdfDoc.save();
    fs.writeFileSync(outputPath, pdfBytes);
    console.log(`✅ 번역된 PDF 저장 완료: ${outputPath}`);

    return pdfDoc.getPageCount();
}

/**
 * Main translation function
 */
async function translatePDF(inputPath, outputPath) {
    console.log('\n' + '='.repeat(50));
    console.log('🌐 PDF 번역 도구 (한글 → 영어)');
    console.log('   Using: Ollama + qwen2.5:7b (Local)');
    console.log('='.repeat(50) + '\n');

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
        const { text, numPages } = await extractTextFromPDF(inputPath);

        if (!text.trim()) {
            console.error('❌ PDF에서 텍스트를 추출할 수 없습니다.');
            process.exit(1);
        }

        const translatedText = await translateLargeText(text);
        const newPageCount = await createTranslatedPDF(translatedText, numPages, outputPath);

        console.log('\n' + '='.repeat(50));
        console.log('🎉 번역 완료!');
        console.log(`   원본 페이지 수: ${numPages}`);
        console.log(`   번역본 페이지 수: ${newPageCount}`);
        console.log('='.repeat(50) + '\n');

    } catch (error) {
        console.error('\n❌ 오류 발생:', error.message);
        process.exit(1);
    }
}

// ============================================
// CLI Entry Point
// ============================================
const args = process.argv.slice(2);

if (args.length < 1) {
    console.log(`
사용법: node index.js <입력PDF> [출력PDF]

이 버전은 Ollama + qwen2.5:7b를 로컬에서 사용합니다.

사전 준비:
  1. Ollama 설치: https://ollama.ai
  2. 모델 다운로드: ollama pull qwen2.5:7b
  3. Ollama 실행: ollama serve

예시:
  node index.js document.pdf
  node index.js document.pdf translated_document.pdf
`);
    process.exit(0);
}

const inputPath = path.resolve(args[0]);
const outputPath = args[1]
    ? path.resolve(args[1])
    : inputPath.replace(/\.pdf$/i, '_en.pdf');

translatePDF(inputPath, outputPath);
