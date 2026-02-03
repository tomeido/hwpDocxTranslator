import fs from 'fs';
import path from 'path';
import { Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell, WidthType, BorderStyle } from 'docx';
import OpenAI from 'openai';
import mammoth from 'mammoth';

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
 * Translate text using Ollama
 */
async function translateText(text) {
    if (!text || !text.trim() || !/[ㄱ-ㅎ|ㅏ-ㅣ|가-힣]/.test(text)) return text;

    // Clean text for translation
    const cleanText = text.trim();

    const systemPrompt = `You are a professional Korean to English translator. 
Translate the given Korean text to English. 
IMPORTANT: 
1. Only output the translation.
2. Maintain the same tone and style.
3. Keep technical terms accurate.
4. If the text is already English, return it as is.
5. Do not add any meta-comments or explanations.`;

    try {
        const response = await client.chat.completions.create({
            model: MODEL_NAME,
            messages: [
                { role: 'system', content: systemPrompt },
                { role: 'user', content: cleanText }
            ],
            temperature: 0.1,
        });

        return response.choices[0].message.content.trim();
    } catch (error) {
        console.error('⚠️ Translation error:', error.message);
        return text;
    }
}

/**
 * Process a Docx file and translate its content while maintaining basic structure
 * Note: Perfect layout retention is extremely hard in pure JS without python-docx.
 * We will use mammoth to extract paragraphs and recreate a similar structure.
 */
async function processDocxTranslation(inputPath, outputPath) {
    console.log('\n' + '='.repeat(50));
    console.log('🌐 Docx Translator (Layout Preservation Attempt)');
    console.log('   Using: Ollama + qwen3:8b');
    console.log('   Input: ' + path.basename(inputPath));
    console.log('='.repeat(50) + '\n');

    try {
        // Extract raw text with structure hints from mammoth
        console.log('📖 Extracting structure from docx...');
        const result = await mammoth.extractRawText({ path: inputPath });
        const rawLines = result.value.split('\n');

        const docChildren = [];

        console.log(`🤖 Translating ${rawLines.length} lines/paragraphs...`);

        for (let i = 0; i < rawLines.length; i++) {
            const line = rawLines[i].trim();
            if (!line) continue;

            process.stdout.write(`   - [${i + 1}/${rawLines.length}] Processing... `);

            const translated = await translateText(line);
            console.log('Done.');

            docChildren.push(
                new Paragraph({
                    children: [
                        new TextRun({
                            text: translated,
                            size: 20, // 10pt
                            font: "Arial",
                        }),
                    ],
                    spacing: { after: 120 },
                })
            );
        }

        // Create new docx
        const doc = new Document({
            sections: [{
                properties: {},
                children: docChildren,
            }],
        });

        const buffer = await Packer.toBuffer(doc);
        fs.writeFileSync(outputPath, buffer);
        console.log(`\n✅ Translated Docx saved: ${outputPath}`);
        console.log('Note: This version preserves the sequence of paragraphs.');

    } catch (error) {
        console.error('❌ Error during Docx translation:', error.message);
    }
}

const args = process.argv.slice(2);
if (args.length < 1) {
    console.log('Usage: node index-docx.js <input.docx> [output.docx]');
    process.exit(0);
}

const inputPath = path.resolve(args[0]);
const outputPath = args[1]
    ? path.resolve(args[1])
    : inputPath.replace(/\.docx$/i, '_translated.docx');

processDocxTranslation(inputPath, outputPath);
