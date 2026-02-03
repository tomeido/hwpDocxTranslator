import { PDFDocument, rgb, StandardFonts } from 'pdf-lib';
import fs from 'fs';

async function createSamplePDF() {
    const pdfDoc = await PDFDocument.create();
    const font = await pdfDoc.embedFont(StandardFonts.Helvetica);

    const page = pdfDoc.addPage([595.28, 841.89]); // A4

    // Note: This sample uses romanized Korean for testing
    // Real Korean PDFs with proper fonts will work correctly
    const sampleText = `Sample Document for Translation Testing

Hoesa Sogae (Company Introduction)
Steellife is a professional architectural materials company.

Jepum Annae (Product Guide)
- Water Wave Panel
- Stainless Steel Products
- Custom Metal Works

Yeonrakcheo (Contact Information)
Email: info@steellife.com
Phone: 02-1234-5678

This sample demonstrates the PDF structure.
For actual Korean PDF translation, please use a real Korean PDF file.`;

    const lines = sampleText.split('\n');
    let y = 780;

    for (const line of lines) {
        page.drawText(line, {
            x: 50,
            y: y,
            size: 12,
            font: font,
            color: rgb(0, 0, 0),
        });
        y -= 20;
    }

    const pdfBytes = await pdfDoc.save();
    fs.writeFileSync('sample_test.pdf', pdfBytes);
    console.log('Sample PDF created: sample_test.pdf');
}

createSamplePDF();
