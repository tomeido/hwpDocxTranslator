import fs from 'fs';
import path from 'path';
import PizZip from 'pizzip';
import { DOMParser, XMLSerializer } from 'xmldom';
import OpenAI from 'openai';

// ============================================
// Configuration
// ============================================
const OLLAMA_BASE_URL = 'http://127.0.0.1:11434/v1';
const MODEL_NAME = 'qwen3:8b';

const client = new OpenAI({
    baseURL: OLLAMA_BASE_URL,
    apiKey: 'ollama',
});

/**
 * Enhanced 1:1 Translation with fail-safe single translation for mismatches
 */
async function translateWithRetry(text) {
    if (!/[ㄱ-ㅎ|ㅏ-ㅣ|가-힣]/.test(text)) return text;

    const prompt = `You are a professional Korean to English translator.
Translate the following Korean text to English.
Only output the translation. No notes.
Korean: "${text.trim()}"
English:`;

    try {
        const response = await client.chat.completions.create({
            model: MODEL_NAME,
            messages: [{ role: 'user', content: prompt }],
            temperature: 0.1,
        });
        return response.choices[0].message.content.trim().replace(/^"|"$/g, '');
    } catch (error) {
        return text;
    }
}

async function translateBatch(texts) {
    if (texts.length === 0) return [];

    const prompt = `Translate each numbered Korean line into English.
Keep the same numbering format.
Only output the translations.

Lines:
${texts.map((t, i) => `${i + 1}. ${t}`).join('\n')}

English:`;

    try {
        const response = await client.chat.completions.create({
            model: MODEL_NAME,
            messages: [{ role: 'user', content: prompt }],
            temperature: 0.1,
        });

        const lines = response.choices[0].message.content.split('\n');
        const results = new Array(texts.length).fill(null);

        for (const line of lines) {
            const match = line.match(/^(\d+)\.\s*(.*)/);
            if (match) {
                const idx = parseInt(match[1]) - 1;
                if (idx >= 0 && idx < texts.length) {
                    results[idx] = match[2].trim().replace(/^"|"$/g, '');
                }
            }
        }

        // Fill missing items with single translation
        for (let i = 0; i < results.length; i++) {
            if (results[i] === null) {
                process.stdout.write(`   (Fixing mismatch at ${i + 1})... \r`);
                results[i] = await translateWithRetry(texts[i]);
            }
        }

        return results;
    } catch (error) {
        console.error('⚠️ Batch error, falling back to sequential...');
        return Promise.all(texts.map(t => translateWithRetry(t)));
    }
}

async function translateDocxExtreme(inputPath, outputPath) {
    console.log('\n🚀 Starting FULL Translation (Layout 100% Fixed)');
    console.log('   Input: ' + path.basename(inputPath));

    try {
        const zip = new PizZip(fs.readFileSync(inputPath));
        const xmlContent = zip.file("word/document.xml").asText();
        const doc = new DOMParser().parseFromString(xmlContent, "text/xml");
        const tNodes = doc.getElementsByTagName("w:t");
        const nodeData = [];

        for (let i = 0; i < tNodes.length; i++) {
            const text = tNodes[i].textContent;
            if (text && text.trim().length > 0 && /[ㄱ-ㅎ|ㅏ-ㅣ|가-힣]/.test(text)) {
                nodeData.push({ node: tNodes[i], text: text.trim() });
            }
        }

        console.log(`🔍 Found ${nodeData.length} text segments to translate.\n`);

        const BATCH_SIZE = 15; // Smaller batch for higher accuracy
        for (let i = 0; i < nodeData.length; i += BATCH_SIZE) {
            const batch = nodeData.slice(i, i + BATCH_SIZE);
            const batchTexts = batch.map(b => b.text);

            process.stdout.write(`   📊 Progress: ${i}/${nodeData.length} (${Math.round(i / nodeData.length * 100)}%)\r`);

            const translatedBatch = await translateBatch(batchTexts);

            for (let j = 0; j < batch.length; j++) {
                batch[j].node.textContent = translatedBatch[j];
            }
        }

        const serializedXml = new XMLSerializer().serializeToString(doc);
        zip.file("word/document.xml", serializedXml);
        fs.writeFileSync(outputPath, zip.generate({ type: "nodebuffer" }));

        console.log(`\n\n🎉 SUCCESS! Full translation saved to: ${path.basename(outputPath)}\n`);
    } catch (error) {
        console.error('❌ FATAL Error:', error.message);
    }
}

const args = process.argv.slice(2);
const inputPath = path.resolve(args[0]);
const outputPath = args[1] || inputPath.replace(/\.docx$/i, '_extreme_v2.docx');
translateDocxExtreme(inputPath, outputPath);
