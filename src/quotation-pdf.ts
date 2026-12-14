export async function downloadQuotationPdf(element: HTMLElement, requestCode: string) {
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([
    import('html2canvas'),
    import('jspdf'),
  ]);

  await document.fonts?.ready;
  await Promise.all([...element.querySelectorAll('img')].map(image => image.decode().catch(() => undefined)));
  let breakPositions: number[] = [];
  const canvas = await html2canvas(element, {
    backgroundColor: '#ffffff',
    scale: 2,
    useCORS: true,
    logging: false,
    windowWidth: 1000,
    onclone: (clonedDocument) => {
      const clonedReview = clonedDocument.querySelector<HTMLElement>('.quotation-review');
      if (!clonedReview) return;
      clonedReview.style.width = '900px';
      clonedReview.style.maxWidth = 'none';
      clonedReview.style.background = '#ffffff';
      const top = clonedReview.getBoundingClientRect().top;
      breakPositions = [...clonedReview.querySelectorAll('.quotation-review-section, .quotation-cart-line, .quotation-items-table tr, .quotation-total')].flatMap(node => { const rect = node.getBoundingClientRect(); return [rect.top - top, rect.bottom - top]; }).sort((a, b) => a - b);
    },
  });
  if (!canvas.width || !canvas.height) throw new Error('Nội dung báo giá chưa sẵn sàng');

  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });
  const margin = 10;
  const imageWidth = 210 - margin * 2;
  const pageHeight = 297 - margin * 2;
  const pixelsPerMm = canvas.width / imageWidth;
  const pageHeightPx = Math.floor(pageHeight * pixelsPerMm);

  // Capture break positions in the cloned document, where PDF width may differ from the modal.
  for (let offset = 0, page = 0; offset < canvas.height; page += 1) {
    const limit = Math.min(offset + pageHeightPx, canvas.height);
    const boundary = limit < canvas.height ? breakPositions.map(y => Math.round(y * canvas.width / 900)).filter(y => y > offset + pageHeightPx * 0.35 && y <= limit).at(-1) : limit;
    const sliceHeight = (boundary ?? limit) - offset;
    const pageCanvas = document.createElement('canvas');
    pageCanvas.width = canvas.width;
    pageCanvas.height = sliceHeight;
    const context = pageCanvas.getContext('2d');
    if (!context) throw new Error('Trình duyệt không hỗ trợ tạo file PDF');
    context.drawImage(canvas, 0, offset, canvas.width, sliceHeight, 0, 0, canvas.width, sliceHeight);
    if (page > 0) pdf.addPage();
    pdf.addImage(pageCanvas.toDataURL('image/jpeg', 0.94), 'JPEG', margin, margin, imageWidth, sliceHeight / pixelsPerMm, undefined, 'FAST');
    offset += sliceHeight;
  }

  const filename = `bao-gia-${requestCode.toLowerCase()}.pdf`;
  const url = URL.createObjectURL(pdf.output('blob'));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return filename;
}
