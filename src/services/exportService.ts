import { jsPDF } from 'jspdf';
import { PurchaseRequest, Quote, Attachment } from '../types';
import { STATUS_LABELS, ATTACHMENT_CATEGORIES } from '../constants';
import { hasItems, getRequestItems, lineEstimated, lineFinal, itemsEstimatedTotal, itemsFinalTotal } from '../lib/requestItems';
import { workflowService } from './workflowService';

type RGB = [number, number, number];
const NOT_REQUIRED = 'No requerida';
type ApprovalStep = 'pendent_coordinacio' | 'pendent_direccio' | 'pendent_finances';
// Text del nivell de validació a l'Excel: data, "No requerida" (saltat pel càrrec de qui l'envia) o "Pendent"
const stepCell = (r: PurchaseRequest, step: ApprovalStep, approvedAt?: string) =>
  approvedAt ? new Date(approvedAt).toLocaleDateString('ca-ES')
    : workflowService.isStepSkipped(r, step) ? NOT_REQUIRED : 'Pendent';

const ORDERED_STATUSES = ['comanda_emesa', 'rebuda', 'tancada', 'incidencia'];
const itemStateLabel = (r: PurchaseRequest, it: NonNullable<PurchaseRequest['items']>[number]) =>
  it.status === 'rebutjada' ? 'No aprovat'
    : ORDERED_STATUSES.includes(r.status) ? `Rebudes ${it.receivedQuantity || 0}/${it.quantity}`
    : 'Aprovat';
import { SOM_LLAR_LOGO_BASE64 } from './somLlarLogoBase64';

export const exportService = {
  /**
   * Genera i descarrega el Full de Comanda oficial en PDF amb tota la informació de l'expedient:
   * dades, lliurament, articles i imports, pressupostos, signatures, observacions i documents.
   */
  generatePurchaseOrderPDF(
    request: PurchaseRequest,
    quotes: Quote[] = [],
    attachments: Attachment[] = []
  ) {
    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });

    const primary: RGB = [102, 36, 131]; // Morat corporatiu Som Llar (#662483)
    const dark: RGB = [30, 41, 59];
    const slate: RGB = [100, 116, 139];
    const green: RGB = [16, 185, 129];
    const LEFT = 15;
    const WIDTH = 180;
    const BOTTOM = 278;
    const ordered = ORDERED_STATUSES.includes(request.status);
    const fmtDate = (iso?: string) => (iso ? new Date(iso).toLocaleDateString('ca-ES') : '');
    const eur = (n?: number) => `${(Number(n) || 0).toLocaleString('ca-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
    const color = (c: RGB) => doc.setTextColor(c[0], c[1], c[2]);

    let y = 0;
    const ensureSpace = (needed: number) => {
      if (y + needed > BOTTOM) { doc.addPage(); y = 20; }
    };
    // keepWith: espai del contingut que ha d'anar a la mateixa pàgina que el títol
    const sectionTitle = (title: string, keepWith = 10) => {
      ensureSpace(8 + keepWith);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10.5);
      color(primary);
      doc.text(title, LEFT, y);
      doc.setDrawColor(233, 213, 255);
      doc.setLineWidth(0.3);
      doc.line(LEFT, y + 1.5, LEFT + WIDTH, y + 1.5);
      y += 7;
    };
    // Parelles etiqueta/valor en dues columnes
    const fieldGrid = (fields: [string, string][]) => {
      doc.setFontSize(8.5);
      const colW = WIDTH / 2;
      for (let i = 0; i < fields.length; i += 2) {
        const pair = fields.slice(i, i + 2).map(([label, value]) => ({
          label, lines: doc.splitTextToSize(value || '-', colW - 40) as string[]
        }));
        const h = Math.max(...pair.map(p => p.lines.length)) * 4 + 1.5;
        ensureSpace(h);
        pair.forEach((p, j) => {
          const x = LEFT + j * colW;
          doc.setFont('helvetica', 'bold');
          color(dark);
          doc.text(`${p.label}:`, x, y);
          doc.setFont('helvetica', 'normal');
          color(slate);
          doc.text(p.lines, x + 38, y);
        });
        y += h;
      }
      y += 3;
    };
    const paragraph = (label: string, text: string) => {
      doc.setFontSize(8.5);
      ensureSpace(10);
      if (label) {
        doc.setFont('helvetica', 'bold');
        color(dark);
        doc.text(label, LEFT, y);
        y += 4.5;
      }
      doc.setFont('helvetica', 'normal');
      color(slate);
      (doc.splitTextToSize(text || '-', WIDTH) as string[]).forEach(line => {
        ensureSpace(4.5);
        doc.text(line, LEFT, y);
        y += 4.2;
      });
      y += 3;
    };

    // Capçalera
    doc.setFillColor(248, 250, 252);
    doc.rect(0, 0, 210, 42, 'F');
    try {
      doc.addImage(SOM_LLAR_LOGO_BASE64, 'PNG', LEFT, 9, 46, 10.3);
    } catch {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(20);
      color(primary);
      doc.text('SOM LLAR', LEFT, 20);
    }
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    color(slate);
    doc.text('ASSOCIACIÓ SOM LLAR - GESTIÓ INTEGRAL DE COMPRES', LEFT, 26);
    doc.text('CIF: G-63024823 | www.somllar.cat', LEFT, 31);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    color(primary);
    doc.text('FULL DE COMANDA', 195, 14, { align: 'right' });
    doc.setFontSize(14);
    color(dark);
    doc.text(request.code || request.id, 195, 21, { align: 'right' });
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    color(slate);
    const statusLabel = STATUS_LABELS[request.status]?.label || request.status;
    doc.text(`Estat: ${statusLabel.toUpperCase()}`, 195, 27, { align: 'right' });
    doc.text(`Document generat el ${new Date().toLocaleDateString('ca-ES')}`, 195, 32, { align: 'right' });
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.5);
    doc.line(LEFT, 42, 195, 42);
    y = 52;

    // 1. Dades de l'expedient
    sectionTitle("1. DADES DE L'EXPEDIENT");
    const solicitant = request.requestingTechnicianName || request.createdByUserName || '-';
    const solicitantEmail = request.requestingTechnicianEmail || request.createdByUserEmail;
    fieldGrid([
      ['Sol·licitant', solicitantEmail ? `${solicitant} (${solicitantEmail})` : solicitant],
      ['Registrada per', request.createdByUserName || '-'],
      ['Data sol·licitud', fmtDate(request.createdAt)],
      ['Àrea d\'imputació', request.areaName || request.areaId || '-'],
      ['Projecte', request.projectName || request.projectId || '-'],
      ['Codi analític', request.analyticCode || '-'],
      ['Categoria', [request.category, request.subcategory].filter(Boolean).join(' / ') || '-'],
      ['Tipus de compra', request.purchaseType === 'servei' ? 'Servei' : 'Bé'],
      ['Urgència', (request.urgency || '-').toUpperCase()],
      ['Termini límit', request.deadline || 'Sense data límit'],
      ['Concurrència', request.requiresThreeQuotes ? 'Obligatori 3 pressupostos' : 'Compra directa'],
      ['Proveïdor/s', request.supplierName || 'Pendent d\'adjudicació'],
    ]);

    // 2. Lliurament
    sectionTitle('2. LLIURAMENT I RECEPCIÓ');
    fieldGrid([
      ['Lloc de recepció', request.deliveryCenterName || request.destinationCenterName || 'Sense centre especificat'],
      ['Destí (ús)', request.destinationCenterName || 'Sense centre especificat'],
      ['Persona receptora', request.receiverEmail || 'Responsables del centre'],
      ['Comanda emesa', fmtDate(request.orderIssuedAt) || 'Pendent'],
      ['Recepció completa', fmtDate(request.receivedAt) || (request.partiallyReceivedAt ? `Parcial (${fmtDate(request.partiallyReceivedAt)})` : 'Pendent')],
      ['Tancament', fmtDate(request.closedAt) || 'Pendent'],
    ]);

    // 3. Descripció i justificació
    sectionTitle('3. DESCRIPCIÓ I JUSTIFICACIÓ');
    paragraph('Descripció del material o servei:', request.itemDescription || 'Sense descripció');
    paragraph('Memòria justificativa de la necessitat:', request.justification || 'Sense justificació detallada.');

    // 4. Articles i imports
    sectionTitle('4. ARTICLES I IMPORTS');
    const items = getRequestItems(request);
    const cols = { qty: LEFT + 1, desc: LEFT + 11, supplier: 98, price: 150, total: 172, state: 195 };
    ensureSpace(14);
    doc.setFillColor(241, 245, 249);
    doc.rect(LEFT, y - 4, WIDTH, 6, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    color(dark);
    doc.text('Qt.', cols.qty, y);
    doc.text('Article', cols.desc, y);
    doc.text('Proveïdor', cols.supplier, y);
    doc.text(ordered ? 'Preu u. acordat' : 'Preu u. estimat', cols.price, y, { align: 'right' });
    doc.text('Subtotal', cols.total, y, { align: 'right' });
    doc.text('Estat', cols.state, y, { align: 'right' });
    y += 6;
    doc.setFont('helvetica', 'normal');
    items.forEach(it => {
      const descLines = doc.splitTextToSize(it.description || '', 75) as string[];
      if (it.productUrl) descLines.push(...(doc.splitTextToSize(it.productUrl, 75) as string[]));
      const supplierLines = doc.splitTextToSize(it.supplierName || '-', 32) as string[];
      const rowHeight = Math.max(descLines.length, supplierLines.length) * 3.8 + 2;
      ensureSpace(rowHeight);
      color(it.status === 'rebutjada' ? slate : dark);
      const unit = ordered ? (it.finalUnitPrice ?? it.unitPrice) : it.unitPrice;
      doc.text(String(it.quantity), cols.qty, y);
      doc.text(descLines, cols.desc, y);
      doc.text(supplierLines, cols.supplier, y);
      doc.text(eur(unit), cols.price, y, { align: 'right' });
      doc.text(eur(ordered ? lineFinal(it) : lineEstimated(it)), cols.total, y, { align: 'right' });
      doc.text(itemStateLabel(request, it), cols.state, y, { align: 'right' });
      y += rowHeight;
    });

    // Totals
    const estimated = itemsEstimatedTotal(items);
    const itemsSum = itemsFinalTotal(items);
    const total = request.finalAmount ?? (ordered ? itemsSum : request.estimatedAmount);
    ensureSpace(26);
    y += 2;
    doc.setFillColor(250, 245, 255);
    doc.setDrawColor(233, 213, 255);
    doc.roundedRect(LEFT, y, WIDTH, ordered ? 22 : 14, 2, 2, 'FD');
    doc.setFontSize(8.5);
    doc.setFont('helvetica', 'normal');
    color(slate);
    doc.text(`Import estimat inicial: ${eur(request.estimatedAmount || estimated)}`, LEFT + 5, y + 6);
    if (ordered) {
      doc.text(`Suma dels articles (preus acordats): ${eur(itemsSum)}`, LEFT + 5, y + 12);
      if (request.finalAmount !== undefined && Math.abs(request.finalAmount - itemsSum) >= 0.01) {
        doc.text(`Ajust (portes, descomptes, IVA...): ${eur(request.finalAmount - itemsSum)}`, LEFT + 5, y + 18);
      }
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    color(dark);
    doc.text(ordered ? 'IMPORT TOTAL DE LA COMANDA' : 'IMPORT PREVIST', 190, y + 6, { align: 'right' });
    doc.setFontSize(15);
    color(primary);
    doc.text(eur(total), 190, y + 14, { align: 'right' });
    y += (ordered ? 22 : 14) + 8;

    // 5. Pressupostos comparatius
    if (quotes.length > 0) {
      sectionTitle('5. PRESSUPOSTOS COMPARATIUS');
      doc.setFontSize(8);
      quotes.forEach(q => {
        const just = doc.splitTextToSize(q.justification || '', 95) as string[];
        const h = Math.max(1, just.length) * 3.8 + 2;
        ensureSpace(h);
        doc.setFont('helvetica', q.isSelected ? 'bold' : 'normal');
        color(q.isSelected ? primary : dark);
        doc.text(`${q.isSelected ? '[ADJUDICAT] ' : ''}${q.supplierName}`, LEFT, y);
        doc.text(eur(q.amount), 110, y, { align: 'right' });
        doc.setFont('helvetica', 'normal');
        color(slate);
        if (just.length) doc.text(just, 115, y);
        y += h;
      });
      y += 4;
    }

    // Signatures
    const sigNum = quotes.length > 0 ? 6 : 5;
    const boxW = 56;
    const boxH = 36;
    sectionTitle(`${sigNum}. REGISTRE DIGITAL DE SIGNATURES`, boxH + 4);
    ensureSpace(boxH + 4);
    const signatureBox = (x: number, title: string, step: ApprovalStep, at?: string, by?: string, comment?: string) => {
      doc.setDrawColor(226, 232, 240);
      doc.setFillColor(248, 250, 252);
      doc.roundedRect(x, y, boxW, boxH, 2, 2, 'FD');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.5);
      color(dark);
      doc.text(title, x + 3, y + 6);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7);
      if (at) {
        color(green);
        doc.text('SIGNAT DIGITALMENT', x + 3, y + 12);
        color(slate);
        doc.text(doc.splitTextToSize(by || '-', boxW - 6) as string[], x + 3, y + 17);
        doc.text(`Data: ${fmtDate(at)}`, x + 3, y + 25);
        if (comment) doc.text((doc.splitTextToSize(`"${comment}"`, boxW - 6) as string[]).slice(0, 2), x + 3, y + 30);
      } else if (workflowService.isStepSkipped(request, step)) {
        color(slate);
        doc.text(NOT_REQUIRED, x + 3, y + 14);
        doc.text('pel càrrec de qui la sol·licita', x + 3, y + 19);
      } else {
        color(slate);
        doc.text('Pendent de validació', x + 3, y + 16);
      }
    };
    signatureBox(LEFT, 'COORDINACIÓ (N2)', 'pendent_coordinacio', request.coordinationApprovedAt, request.coordinationApprovedBy, request.coordinationComment);
    signatureBox(LEFT + 62, "DIRECCIÓ D'ÀREA (N3)", 'pendent_direccio', request.areaDirectionApprovedAt, request.areaDirectionApprovedBy, request.areaDirectionComment);
    signatureBox(LEFT + 124, 'ADM I FINANCES (N4)', 'pendent_finances', request.financeApprovedAt, request.financeApprovedBy, request.financeComment);
    y += boxH + 8;

    // Observacions i incidències
    const notes = [request.observations, request.lastReturnComment && `Última esmena (${request.lastReturnedBy || ''}, ${fmtDate(request.lastReturnedAt)}): ${request.lastReturnComment}`,
      request.rejectionComment && `Rebuig (${request.rejectedBy || ''}, ${fmtDate(request.rejectedAt)}): ${request.rejectionComment}`]
      .filter(Boolean).join('\n\n');
    if (notes) {
      sectionTitle(`${sigNum + 1}. OBSERVACIONS`);
      paragraph('', notes);
    }

    // Documents adjunts
    if (attachments.length > 0) {
      sectionTitle(`${sigNum + (notes ? 2 : 1)}. DOCUMENTS ADJUNTS`);
      doc.setFontSize(8);
      attachments.forEach(a => {
        const category = ATTACHMENT_CATEGORIES.find(c => c.id === a.category)?.name || a.category;
        const line = `• ${a.fileName} (${category}) - ${a.uploadedByUserName || ''}, ${fmtDate(a.createdAt)}`;
        (doc.splitTextToSize(line, WIDTH) as string[]).forEach(l => {
          ensureSpace(4.5);
          doc.setFont('helvetica', 'normal');
          color(slate);
          doc.text(l, LEFT, y);
          y += 4.2;
        });
      });
    }

    // Peu de pàgina a totes les pàgines
    const pages = doc.getNumberOfPages();
    for (let p = 1; p <= pages; p++) {
      doc.setPage(p);
      doc.setFontSize(7);
      doc.setTextColor(148, 163, 184);
      doc.text("Document oficial generat automàticament des del Portal de Compres Som Llar. Propietat de l'Associació Som Llar.", 105, 287, { align: 'center' });
      doc.text(`${request.code || request.id} · Pàgina ${p} de ${pages}`, 195, 292, { align: 'right' });
    }

    const fileName = `Full_de_Comanda_${(request.code || request.id).replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`;
    doc.save(fileName);
  },

  /**
   * Exporta un conjunt de sol·licituds a fitxer Excel (.xlsx) per a administració i finances
   */
  async exportRequestsToExcel(requests: PurchaseRequest[], filename = 'Expedients_Compres_Som_Llar.xlsx') {
    const XLSX = await import('xlsx');

    const data = requests.map(r => ({
      'Codi Expedient': r.code || r.id,
      'Data Sol·licitud': r.createdAt ? new Date(r.createdAt).toLocaleDateString('ca-ES') : '',
      'Estat Actual': STATUS_LABELS[r.status]?.label || r.status,
      'Sol·licitant': r.requestingTechnicianName || '',
      'Email Sol·licitant': r.requestingTechnicianEmail || r.createdByUserEmail || '',
      'Àrea': r.areaName || r.areaId || '',
      'Centre Destí': r.destinationCenterName || '',
      'Projecte': r.projectId || '',
      'Codi Analític': r.analyticCode || '',
      'Tipus Compra': r.purchaseType || 'be',
      'Descripció': r.itemDescription || '',
      'Articles': hasItems(r)
        ? r.items!.map(it => `${it.quantity}× ${it.description}${it.status === 'rebutjada' ? ' (no aprovat)' : ''}`).join('; ')
        : '',
      'Import Estimat (€)': r.estimatedAmount || 0,
      'Import Adjudicat (€)': r.finalAmount !== undefined ? r.finalAmount : (r.estimatedAmount || 0),
      'Proveïdor Adjudicat': r.supplierName || '',
      'Urgència': r.urgency || 'mitjana',
      'Termini': r.deadline || '',
      'Validació Coordinació': stepCell(r, 'pendent_coordinacio', r.coordinationApprovedAt),
      'Validació Direcció': stepCell(r, 'pendent_direccio', r.areaDirectionApprovedAt),
      'Aprovació Finances': stepCell(r, 'pendent_finances', r.financeApprovedAt),
      'Data Recepció': r.receivedAt ? new Date(r.receivedAt).toLocaleDateString('ca-ES') : '',
      'Data Tancament': r.closedAt ? new Date(r.closedAt).toLocaleDateString('ca-ES') : ''
    }));

    const worksheet = XLSX.utils.json_to_sheet(data);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Expedients');

    // Full amb una fila per article (només sol·licituds amb línies d'article)
    const itemRows = requests.filter(hasItems).flatMap(r => r.items!.map(it => ({
      'Codi Expedient': r.code || r.id,
      'Estat Expedient': STATUS_LABELS[r.status]?.label || r.status,
      'Article': it.description,
      'Quantitat': it.quantity,
      'Preu Unitari Estimat (€)': it.unitPrice,
      'Preu Unitari Acordat (€)': it.finalUnitPrice ?? '',
      'Subtotal (€)': ORDERED_STATUSES.includes(r.status) ? lineFinal(it) : lineEstimated(it),
      'Proveïdor': it.supplierName || '',
      'Enllaç': it.productUrl || '',
      'Estat Article': itemStateLabel(r, it),
      'Unitats Rebudes': it.receivedQuantity || 0,
      'Motiu No Aprovació': it.rejectionReason || '',
    })));
    if (itemRows.length > 0) {
      const itemsSheet = XLSX.utils.json_to_sheet(itemRows);
      itemsSheet['!cols'] = Object.keys(itemRows[0]).map(k => ({ wch: Math.max(k.length + 2, 14) }));
      XLSX.utils.book_append_sheet(workbook, itemsSheet, 'Articles');
    }

    // Ajust automàtic de columnes
    const colWidths = Object.keys(data[0] || {}).map(k => ({ wch: Math.max(k.length + 2, 14) }));
    worksheet['!cols'] = colWidths;

    XLSX.writeFile(workbook, filename);
  }
};
