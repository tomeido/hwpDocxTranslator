import fs from 'fs';
import path from 'path';
import pdf from 'pdf-parse';
import { Document, Packer, Paragraph, TextRun, HeadingLevel } from 'docx';
import OpenAI from 'openai';

// ============================================
// Configuration - Ollama Local (qwen3:8b)
// ============================================
const OLLAMA_BASE_URL = 'http://127.0.0.1:11434/v1';
const MODEL_NAME = 'qwen3:8b';

const client = new OpenAI({
    baseURL: OLLAMA_BASE_URL,
    apiKey: 'ollama',
});

/**
 * Extract text from PDF
 */
async function extractTextFromPDF(pdfPath) {
    console.log('📄 PDF에서 텍스트 추출 중...');
    const dataBuffer = fs.readFileSync(pdfPath);
    const data = await pdf(dataBuffer);
    return data.text;
}

/**
 * Translate paragraph using Ollama
 */
async function translateParagraph(text) {
    if (!text.trim()) return '';

    const systemPrompt = `You are a professional Korean to English translator. 
Translate the following Korean text to English. 
Maintain the original paragraph structure.
Only output the translation, do not add any explanations or notes.
If there are already English words or phrases, keep them as is.`;

    try {
        const response = await client.chat.completions.create({
            model: MODEL_NAME,
            messages: [
                { role: 'system', content: systemPrompt },
                { role: 'user', content: text }
            ],
            temperature: 0.3,
        });

        return response.choices[0].message.content.trim();
    } catch (error) {
        console.error('⚠️ 번역 오류:', error.message);
        return text; // Error 시 원본 반환
    }
}

/**
 * Create Word Document
 */
async function createWordDoc(translatedParagraphs, outputPath) {
    console.log('📝 Word 문서 생성 중...');

    const doc = new Document({
        sections: [{
            properties: {},
            children: translatedParagraphs.map(text => {
                return new Paragraph({
                    children: [
                        new TextRun({
                            text: text,
                            size: 22, // 11pt
                            font: "Calibri",
                        }),
                    ],
                    spacing: {
                        after: 200,
                    },
                });
            }),
        }],
    });

    const buffer = await Packer.toBuffer(doc);
    fs.writeFileSync(outputPath, buffer);
    console.log(`✅ Word 문서 저장 완료: ${outputPath}`);
}

/**
 * Main function
 */
async function translateToWord(inputPath, outputPath) {
    console.log('\n' + '='.repeat(50));
    console.log('🌐 PDF → Word 번역 도구 (방법 3)');
    console.log('   Using: Ollama + qwen3:8b');
    console.log('='.repeat(50) + '\n');

    try {
        const rawText = await extractTextFromPDF(inputPath);

        // Split by paragraphs (double newlines)
        const paragraphs = rawText.split(/\n\s*\n/).filter(p => p.trim());
        console.log(`📦 총 ${paragraphs.length}개의 단락 발견`);

        const translatedParagraphs = [];
        for (let i = 0; i < paragraphs.length; i++) {
            console.log(`   - 단락 ${i + 1}/${paragraphs.length} 번역 중...`);
            const translated = await translateParagraph(paragraphs[i]);
            translatedParagraphs.push(translated);
        }

        await createWordDoc(translatedParagraphs, outputPath);

        console.log('\n🎉 모든 작업이 완료되었습니다!');
        console.log(`이제 Word에서 파일을 열어 확인하고 '다른 이름으로 저장' > 'PDF'로 저장하세요.`);

    } catch (error) {
        console.error('❌ 실행 중 오류 발생:', error.message);
    }
}

const args = process.argv.slice(2);
if (args.length < 1) {
    console.log('사용법: node index-word.js <입력PDF> [출력Word]');
    process.exit(0);
}

const inputPath = path.resolve(args[0]);
const outputPath = args[1]
    ? path.resolve(args[1])
    : inputPath.replace(/\.pdf$/i, '_translated.docx');

translateToWord(inputPath, outputPath);
