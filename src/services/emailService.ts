import { PurchaseRequest, RequestStatus, EmailLog } from '../types';
import { collection, addDoc } from 'firebase/firestore';
import { db, auth } from '../lib/firebase';
import { STATUS_LABELS } from '../constants';
import { hasItems, lineEstimated, lineFinal } from '../lib/requestItems';

const GOOGLE_SCRIPT_WEBHOOK_URL = import.meta.env.VITE_GOOGLE_SCRIPT_WEBHOOK_URL || 'https://script.google.com/macros/s/AKfycbx9_0gwoVDMUz65D3tW0nqp5RoAbs7VaqcPMonWhNqTgME9iUOwyrpOBZQg19Qn3gKj3Q/exec'; 

export interface WorkerWelcomePayload {
  name: string;
  email: string;
  areaName: string;
  roleName: string;
  hierarchyCode?: string;
}

const getPlatformUrl = (customUrl?: string) => {
  if (customUrl) return customUrl;
  if (typeof window !== 'undefined' && window.location.origin && !window.location.origin.includes('localhost')) {
    return window.location.origin;
  }
  return import.meta.env.VITE_APP_URL || 'https://compres-somllar.vercel.app';
};

/**
 * Escapa el text introduït pels usuaris abans d'inserir-lo a l'HTML dels correus.
 */
// Color sòlid d'un degradat: Outlook i altres clients ignoren els degradats
const solidOf = (gradient: string) => gradient.match(/#[0-9a-fA-F]{6}/)?.[0] || '#059669';

const escapeHtml = (value: unknown): string =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const eurosEs = (n: number) => `${n.toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
const ORDERED_STATUSES: RequestStatus[] = ['comanda_emesa', 'rebuda', 'tancada'];

/**
 * Línies d'article per al text pla dels correus (buit per als expedients antics d'una sola línia).
 */
const itemsPlainText = (request: PurchaseRequest): string => {
  if (!hasItems(request)) return '';
  const ordered = ORDERED_STATUSES.includes(request.status);
  return `- Articles:\n` + request.items!.map(it => {
    const rejected = it.status === 'rebutjada';
    const amount = eurosEs(ordered ? lineFinal(it) : lineEstimated(it));
    const received = ordered && !rejected ? ` · rebudes ${it.receivedQuantity || 0}/${it.quantity}` : '';
    return `    · ${it.quantity}× ${it.description} — ${amount}${it.supplierName ? ` (${it.supplierName})` : ''}${received}${rejected ? ' [NO APROVAT]' : ''}`;
  }).join('\n') + '\n';
};

/**
 * Fila HTML amb la llista d'articles (buida per als expedients antics d'una sola línia).
 */
const itemsHtmlRow = (request: PurchaseRequest): string => {
  if (!hasItems(request)) return '';
  const ordered = ORDERED_STATUSES.includes(request.status);
  const rows = request.items!.map(it => {
    const rejected = it.status === 'rebutjada';
    const amount = eurosEs(ordered ? lineFinal(it) : lineEstimated(it));
    const meta = [
      it.supplierName ? escapeHtml(it.supplierName) : '',
      ordered && !rejected ? `rebudes ${it.receivedQuantity || 0}/${it.quantity}` : '',
      rejected ? '<span style="color: #dc2626; font-weight: 700;">no aprovat</span>' : '',
    ].filter(Boolean).join(' · ');
    const name = it.productUrl
      ? `<a href="${escapeHtml(it.productUrl)}" style="color: #0f172a;">${escapeHtml(it.description)}</a>`
      : escapeHtml(it.description);
    return `<li style="margin: 0 0 4px 0;${rejected ? ' text-decoration: line-through; color: #94a3b8;' : ''}">` +
      `<strong>${it.quantity}×</strong> ${name} — ${escapeHtml(amount)}` +
      (meta ? `<br><span style="font-size: 11px; color: #64748b;">${meta}</span>` : '') +
      `</li>`;
  }).join('');
  return `
                      <tr>
                        <td style="font-size: 12px; color: #64748b; font-weight: 600; vertical-align: top;">Articles:</td>
                        <td style="font-size: 13px; color: #0f172a;"><ul style="margin: 0; padding-left: 16px;">${rows}</ul></td>
                      </tr>`;
};

export const emailService = {
  /**
   * 1. Correu de Benvinguda: Quan es dóna d'alta un nou treballador.
   * Disseny net, amable i amb botó destacat per iniciar sessió amb Microsoft.
   */
  async sendWelcomeNotification(worker: WorkerWelcomePayload, customAppUrl?: string) {
    const platformUrl = getPlatformUrl(customAppUrl);
    const subject = `👋 Benvingut/da a Som Llar - Gestió de Compres`;
    const roleDisplay = worker.hierarchyCode ? `${worker.roleName} (${worker.hierarchyCode})` : worker.roleName;

    const plainTextBody = `Hola ${worker.name},\n\n` +
      `T'informem que s'ha donat d'alta el teu compte a la plataforma corporativa de Gestió de Compres de Som Llar.\n\n` +
      `Les teves dades d'accés són:\n` +
      `- Nom: ${worker.name}\n` +
      `- Àrea d'adscripció: ${worker.areaName}\n` +
      `- Càrrec / Nivell: ${roleDisplay}\n` +
      `- Correu electrònic: ${worker.email}\n\n` +
      `Pots accedir directament fent clic al següent enllaç:\n` +
      `${platformUrl}\n\n` +
      `Recorda que has d'iniciar sessió amb el teu compte de Microsoft (@somllar.cat). No cal contrasenya addicional.\n\n` +
      `Cordialment,\n` +
      `Equip de Gestió de Compres · Som Llar`;

    const htmlEmail = `
<!DOCTYPE html>
<html lang="ca">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(subject)}</title>
</head>
<body style="margin: 0; padding: 0; background-color: #f1f5f9; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #1e293b;">
  <table width="100%" border="0" cellspacing="0" cellpadding="0" style="background-color: #f1f5f9; padding: 35px 15px;">
    <tr>
      <td align="center">
        <!-- Container -->
        <table width="100%" border="0" cellspacing="0" cellpadding="0" style="max-width: 580px; background-color: #ffffff; border: 1px solid #e2e8f0; border-radius: 20px; overflow: hidden; box-shadow: 0 10px 25px -5px rgba(0,0,0,0.08);">
          
          <!-- Header corporatiu -->
          <tr>
            <td bgcolor="#059669" style="background-color: #059669; background-image: linear-gradient(135deg, #059669 0%, #047857 100%); padding: 36px 32px 30px; text-align: center;">
              <div style="background-color: rgba(255,255,255,0.2); display: inline-block; padding: 6px 16px; border-radius: 30px; margin-bottom: 12px;">
                <span style="font-size: 11px; font-weight: 800; letter-spacing: 0.15em; text-transform: uppercase; color: #ffffff;">SOM LLAR</span>
              </div>
              <h1 style="margin: 0; font-size: 24px; font-weight: 800; color: #ffffff; letter-spacing: -0.02em;">Gestió de Compres</h1>
              <p style="margin: 6px 0 0; font-size: 13px; color: #d1fae5; font-weight: 500;">Plataforma Corporativa d'Adquisicions</p>
            </td>
          </tr>

          <!-- Cos Principal -->
          <tr>
            <td style="padding: 36px 32px 28px;">
              <h2 style="margin-top: 0; font-size: 20px; font-weight: 800; color: #0f172a;">Hola, ${escapeHtml(worker.name)}! 👋</h2>
              <p style="font-size: 14px; line-height: 1.6; color: #475569; margin-bottom: 24px;">
                T'informem que s'ha creat i activat correctament el teu compte a la plataforma de <strong>Gestió de Compres de Som Llar</strong>. A partir d'ara podràs gestionar o validar sol·licituds segons el teu àmbit de responsabilitat.
              </p>

              <!-- Dades d'Accés Card -->
              <table width="100%" border="0" cellspacing="0" cellpadding="0" style="background-color: #f8fafc; border: 1px solid #e2e8f0; border-radius: 14px; margin-bottom: 28px;">
                <tr>
                  <td style="padding: 20px 22px;">
                    <p style="margin: 0 0 14px; font-size: 11px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.15em; color: #059669;">DADES DEL TEU COMPTE</p>
                    
                    <table width="100%" border="0" cellspacing="0" cellpadding="5">
                      <tr>
                        <td width="38%" style="font-size: 13px; color: #64748b; font-weight: 600;">Àrea adscrita:</td>
                        <td style="font-size: 13px; color: #0f172a; font-weight: 700;">${escapeHtml(worker.areaName)}</td>
                      </tr>
                      <tr>
                        <td style="font-size: 13px; color: #64748b; font-weight: 600;">Càrrec / Nivell:</td>
                        <td style="font-size: 13px; color: #0f172a; font-weight: 700;">${escapeHtml(roleDisplay)}</td>
                      </tr>
                      <tr>
                        <td style="font-size: 13px; color: #64748b; font-weight: 600;">Correu d'accés:</td>
                        <td style="font-size: 13px; color: #0284c7; font-weight: 700;">${escapeHtml(worker.email)}</td>
                      </tr>
                    </table>
                  </td>
                </tr>
              </table>

              <!-- Botó CTA Destacat -->
              <table width="100%" border="0" cellspacing="0" cellpadding="0" style="margin: 28px 0;">
                <tr>
                  <td align="center">
                    <a href="${escapeHtml(platformUrl)}" target="_blank" style="background-color: #059669; background: linear-gradient(135deg, #10b981 0%, #059669 100%); color: #ffffff; padding: 15px 36px; font-size: 15px; font-weight: 800; text-decoration: none; border-radius: 12px; display: inline-block; box-shadow: 0 10px 18px -4px rgba(16, 185, 129, 0.35); letter-spacing: 0.02em;">
                      Accedir a la Plataforma &rarr;
                    </a>
                  </td>
                </tr>
              </table>

              <!-- Instruccions Microsoft 365 -->
              <div style="background-color: #eff6ff; border: 1px solid #bfdbfe; border-radius: 12px; padding: 14px 18px; margin-top: 24px;">
                <p style="margin: 0; font-size: 12px; line-height: 1.55; color: #1e40af;">
                  🔐 <strong>Inici de sessió ràpid:</strong> Fes clic al botó superior, selecciona <em>"Inicia sessió amb Microsoft"</em> i utilitza el teu correu corporatiu acabat en <strong>@somllar.cat</strong>. No necessites cap contrasenya addicional.
                </p>
              </div>

              <!-- Enllaç alternatiu -->
              <p style="font-size: 11px; color: #94a3b8; line-height: 1.5; margin-top: 22px; word-break: break-all;">
                Si el botó no funciona, pots copiar i enganxar aquest enllaç al navegador:<br>
                <a href="${escapeHtml(platformUrl)}" style="color: #059669; text-decoration: underline;">${escapeHtml(platformUrl)}</a>
              </p>
            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td style="border-top: 1px solid #e2e8f0; padding: 22px 32px; background-color: #f8fafc; text-align: center;">
              <p style="margin: 0 0 4px; font-size: 11px; color: #64748b; font-weight: 600;">Som Llar · Gestió de Compres</p>
              <p style="margin: 0; font-size: 10px; color: #94a3b8;">Missatge automàtic enviat des del sistema corporatiu de compres.</p>
            </td>
          </tr>

        </table>
      </td>
    </tr>
  </table>
</body>
</html>
    `;

    await this.postWebhook({
      type: 'welcome',
      eventKey: 'alta_treballador',
      to: worker.email,
      subject,
      name: worker.name,
      area: worker.areaName,
      role: roleDisplay,
      url: platformUrl,
      actionUrl: platformUrl,
      buttonText: 'Accedir a la Plataforma',
      description: `Alta de compte a Som Llar Compres per a ${worker.name} (${worker.areaName}, ${roleDisplay})`,
      status: 'Compte Activat',
      body: plainTextBody,
      htmlBody: htmlEmail,
    });
  },

  /**
   * Genera el component de la Línia de Temps Visual (Stepper) adaptat per a clients de correu.
   */
  renderEmailStepper(status: RequestStatus): string {
    type StepType = 'completed' | 'active' | 'pending' | 'returned' | 'rejected';
    interface StepInfo {
      type: StepType;
      label: string;
      sub: string;
    }

    const steps: StepInfo[] = [
      { type: 'completed', label: '1. Sol·licitud', sub: 'Registrada' },
      { type: 'pending', label: '2. Validació', sub: 'Pendent' },
      { type: 'pending', label: '3. Comanda', sub: 'Pendent' },
      { type: 'pending', label: '4. Recepció', sub: 'Pendent' },
      { type: 'pending', label: '5. Tancat', sub: 'Pendent' }
    ];

    if (status === 'esborrany') {
      steps[0] = { type: 'active', label: '1. Sol·licitud', sub: 'Esborrany' };
    } else if (status === 'enviada' || status === 'pendent_coordinacio') {
      steps[0] = { type: 'completed', label: '1. Sol·licitud', sub: 'Completada' };
      steps[1] = { type: 'active', label: '2. Validació', sub: 'N2 Coord.' };
    } else if (status === 'pendent_direccio') {
      steps[0] = { type: 'completed', label: '1. Sol·licitud', sub: 'Completada' };
      steps[1] = { type: 'active', label: '2. Validació', sub: 'N3 Direcció' };
    } else if (status === 'pendent_finances' || status === 'pendent_administracio' || status === 'pendent_3_pressupostos' || status === 'pendent_comparativa') {
      steps[0] = { type: 'completed', label: '1. Sol·licitud', sub: 'Completada' };
      steps[1] = { type: 'active', label: '2. Validació', sub: 'N4 Finances' };
    } else if (status === 'retornada') {
      steps[0] = { type: 'completed', label: '1. Sol·licitud', sub: 'Completada' };
      steps[1] = { type: 'returned', label: '2. Validació', sub: 'Esmena !' };
    } else if (status === 'rebutjada') {
      steps[0] = { type: 'completed', label: '1. Sol·licitud', sub: 'Completada' };
      steps[1] = { type: 'rejected', label: '2. Validació', sub: 'Rebutjada' };
    } else if (status === 'aprovada') {
      steps[0] = { type: 'completed', label: '1. Sol·licitud', sub: 'Completada' };
      steps[1] = { type: 'completed', label: '2. Validació', sub: 'Aprovat' };
      steps[2] = { type: 'active', label: '3. Comanda', sub: 'Preparant' };
    } else if (status === 'comanda_emesa') {
      steps[0] = { type: 'completed', label: '1. Sol·licitud', sub: 'Completada' };
      steps[1] = { type: 'completed', label: '2. Validació', sub: 'Aprovat' };
      steps[2] = { type: 'completed', label: '3. Comanda', sub: 'Emesa' };
      steps[3] = { type: 'active', label: '4. Recepció', sub: 'En trànsit' };
    } else if (status === 'rebuda') {
      steps[0] = { type: 'completed', label: '1. Sol·licitud', sub: 'Completada' };
      steps[1] = { type: 'completed', label: '2. Validació', sub: 'Aprovat' };
      steps[2] = { type: 'completed', label: '3. Comanda', sub: 'Emesa' };
      steps[3] = { type: 'completed', label: '4. Recepció', sub: 'Rebuda' };
      steps[4] = { type: 'active', label: '5. Tancat', sub: 'Facturació' };
    } else if (status === 'tancada') {
      steps[0] = { type: 'completed', label: '1. Sol·licitud', sub: 'Completada' };
      steps[1] = { type: 'completed', label: '2. Validació', sub: 'Aprovat' };
      steps[2] = { type: 'completed', label: '3. Comanda', sub: 'Emesa' };
      steps[3] = { type: 'completed', label: '4. Recepció', sub: 'Rebuda' };
      steps[4] = { type: 'completed', label: '5. Tancat', sub: 'Arxivat' };
    } else if (status === 'incidencia') {
      steps[0] = { type: 'completed', label: '1. Sol·licitud', sub: 'Completada' };
      steps[1] = { type: 'completed', label: '2. Validació', sub: 'Aprovat' };
      steps[2] = { type: 'completed', label: '3. Comanda', sub: 'Emesa' };
      steps[3] = { type: 'returned', label: '4. Recepció', sub: 'Incidència !' };
    }

    const renderCircle = (type: StepType, num: number) => {
      if (type === 'completed') {
        return `<div style="display:inline-block; width:26px; height:26px; line-height:26px; border-radius:50%; background-color:#10b981; color:#ffffff; font-size:12px; font-weight:800; text-align:center;">✓</div>`;
      }
      if (type === 'active') {
        return `<div style="display:inline-block; width:26px; height:26px; line-height:26px; border-radius:50%; background-color:#0284c7; color:#ffffff; font-size:11px; font-weight:800; text-align:center; box-shadow:0 0 0 3px rgba(2,132,199,0.25);">${num}</div>`;
      }
      if (type === 'returned') {
        return `<div style="display:inline-block; width:26px; height:26px; line-height:26px; border-radius:50%; background-color:#f59e0b; color:#ffffff; font-size:12px; font-weight:800; text-align:center; box-shadow:0 0 0 3px rgba(245,158,11,0.25);">!</div>`;
      }
      if (type === 'rejected') {
        return `<div style="display:inline-block; width:26px; height:26px; line-height:26px; border-radius:50%; background-color:#e11d48; color:#ffffff; font-size:12px; font-weight:800; text-align:center;">✕</div>`;
      }
      return `<div style="display:inline-block; width:26px; height:26px; line-height:26px; border-radius:50%; background-color:#e2e8f0; color:#94a3b8; font-size:11px; font-weight:700; text-align:center;">${num}</div>`;
    };

    return `
      <!-- Stepper / Barra de Progrés Visual -->
      <table width="100%" border="0" cellspacing="0" cellpadding="0" style="background-color: #f8fafc; border: 1px solid #e2e8f0; border-radius: 14px; margin: 18px 0 24px; padding: 14px 6px;">
        <tr>
          ${steps.map((s, idx) => {
            const titleColor = (s.type === 'completed' || s.type === 'active') ? '#0f172a' : (s.type === 'returned' ? '#b45309' : (s.type === 'rejected' ? '#be123c' : '#94a3b8'));
            const subColor = s.type === 'active' ? '#0284c7' : (s.type === 'returned' ? '#d97706' : (s.type === 'rejected' ? '#e11d48' : (s.type === 'completed' ? '#059669' : '#94a3b8')));
            return `
              <td align="center" style="width: 20%; padding: 4px 2px; vertical-align: top;">
                ${renderCircle(s.type, idx + 1)}
                <div style="margin-top: 6px; font-size: 10px; font-weight: 800; text-transform: uppercase; color: ${titleColor}; line-height: 1.2;">
                  ${s.label}
                </div>
                <div style="margin-top: 2px; font-size: 9px; font-weight: 600; color: ${subColor}; line-height: 1.2;">
                  ${s.sub}
                </div>
              </td>
            `;
          }).join('')}
        </tr>
      </table>
    `;
  },

  /**
   * 2. Correu de Tasca: algú ha d'actuar sobre l'expedient.
   * - 'approve': validar (Coordinació N2, Direcció d'Àrea N3 o Finances N4).
   * - 'emit_order': emetre la comanda (Administració de Compres N5).
   * - 'close_invoice': conformar la factura i tancar (Comptabilitat).
   */
  async sendPendingApprovalNotification(
    request: PurchaseRequest, 
    approverEmail: string, 
    approverRoleName: string, 
    customAppUrl?: string,
    extraData?: {
      actorName?: string;
      comment?: string;
      task?: 'approve' | 'emit_order' | 'close_invoice';
      eventKey?: string;
    }
  ) {
    const platformUrl = getPlatformUrl(customAppUrl);
    const requestUrl = `${platformUrl}/compres/${request.id}`;
    const requestCode = request.code || request.id;
    const amountFormatted = `${((request.finalAmount ?? request.estimatedAmount) || 0).toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
    const urgencyLabel = (request.urgency || 'mitjana').toUpperCase();
    const requester = request.requestingTechnicianName || request.createdByUserName || 'Treballador/a';

    const copy = {
      approve: {
        subjectPrefix: "Pendent d'Aprovació",
        badge: 'CIRCUIT DE SIGNATURES',
        title: 'Pendent de la teva Aprovació',
        subtitle: `Autorització requerida com a ${approverRoleName}`,
        intro: `S'ha registrat la sol·licitud d'adquisició <strong>${escapeHtml(requestCode)}</strong> que necessita la teva revisió i signatura per continuar el curs administratiu:`,
        plainIntro: `Tens una nova sol·licitud de compra pendent de la teva revisió i aprovació com a ${approverRoleName}.`,
        phase: `2. Validació (${approverRoleName})`,
        nextStep: 'fes clic al botó inferior per comprovar les justificacions, pressupostos i aprovar o retornar la demanda.',
        button: `Revisar i Validar com a ${approverRoleName}`,
        statusLabel: `Pendent d'aprovació (${approverRoleName})`,
      },
      emit_order: {
        subjectPrefix: 'Emetre Comanda',
        badge: 'TRAMITACIÓ DE COMANDA',
        title: 'Sol·licitud Aprovada: cal emetre la Comanda',
        subtitle: `Tasca assignada a ${approverRoleName}`,
        intro: `La sol·licitud <strong>${escapeHtml(requestCode)}</strong> ja té totes les aprovacions necessàries i està a punt per emetre la comanda formal al proveïdor:`,
        plainIntro: `La sol·licitud de compra ja està aprovada i cal emetre la comanda formal al proveïdor (${approverRoleName}).`,
        phase: `3. Comanda (${approverRoleName})`,
        nextStep: 'fes clic al botó inferior per revisar els pressupostos, adjudicar el proveïdor i emetre la comanda formal.',
        button: 'Emetre la Comanda',
        statusLabel: "Aprovada: pendent d'emetre la comanda",
      },
      close_invoice: {
        subjectPrefix: 'Conformitat de Factura',
        badge: 'CONFORMITAT DE FACTURA',
        title: 'Material Rebut: cal conformar la Factura',
        subtitle: `Tasca assignada a ${approverRoleName}`,
        intro: `El centre de destí ha confirmat la recepció de l'expedient <strong>${escapeHtml(requestCode)}</strong>. Cal creuar l'albarà amb la factura del proveïdor i tancar l'expedient:`,
        plainIntro: `El centre de destí ha confirmat la recepció del material. Cal conformar la factura i tancar l'expedient (${approverRoleName}).`,
        phase: `5. Tancament (${approverRoleName})`,
        nextStep: "fes clic al botó inferior per revisar la documentació, conformar la factura i tancar l'expedient.",
        button: 'Conformar Factura i Tancar',
        statusLabel: 'Rebuda: pendent de conformitat de factura',
      },
    }[extraData?.task || 'approve'];

    const subject = `🔔 [Acció Requerida] ${copy.subjectPrefix}: ${requestCode} - ${request.itemDescription}`;

    const plainTextBody = `Hola,\n\n` +
      `${copy.plainIntro}\n\n` +
      `Fase actual del circuit: ${copy.phase} — EL TEU TORN\n\n` +
      `Detalls de la sol·licitud:\n` +
      `- Codi d'expedient: ${requestCode}\n` +
      `- Sol·licitant: ${requester}\n` +
      `- Àrea: ${request.areaName || request.areaId}\n` +
      `- Projecte / Codi Analític: ${request.projectId || 'S/P'} / ${request.analyticCode || 'S/C'}\n` +
      `- Concepte: ${request.itemDescription}\n` +
      itemsPlainText(request) +
      `- Import: ${amountFormatted}\n` +
      `- Urgència: ${urgencyLabel}\n` +
      (extraData?.actorName ? `- Tramitat per: ${extraData.actorName}\n` : '') +
      (extraData?.comment ? `- Comentaris: ${extraData.comment}\n` : '') +
      `\nPots accedir a l'expedient fent clic al següent enllaç:\n` +
      `${requestUrl}\n\n` +
      `Cordialment,\n` +
      `Circuit de Validacions · Som Llar`;

    const stepperHtml = this.renderEmailStepper(request.status);

    const htmlEmail = `
<!DOCTYPE html>
<html lang="ca">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(subject)}</title>
</head>
<body style="margin: 0; padding: 0; background-color: #f1f5f9; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #1e293b;">
  <table width="100%" border="0" cellspacing="0" cellpadding="0" style="background-color: #f1f5f9; padding: 30px 15px;">
    <tr>
      <td align="center">
        <!-- Container -->
        <table width="100%" border="0" cellspacing="0" cellpadding="0" style="max-width: 590px; background-color: #ffffff; border: 1px solid #e2e8f0; border-radius: 20px; overflow: hidden; box-shadow: 0 10px 25px -5px rgba(0,0,0,0.08);">
          
          <!-- Capçalera corporativa -->
          <tr>
            <td bgcolor="#0284c7" style="background-color: #0284c7; background-image: linear-gradient(135deg, #0284c7 0%, #0369a1 100%); padding: 32px 32px 26px; text-align: center;">
              <div style="background-color: rgba(255,255,255,0.2); display: inline-block; padding: 5px 14px; border-radius: 30px; margin-bottom: 10px;">
                <span style="font-size: 11px; font-weight: 800; letter-spacing: 0.15em; text-transform: uppercase; color: #ffffff;">${copy.badge}</span>
              </div>
              <h1 style="margin: 0; font-size: 22px; font-weight: 800; color: #ffffff; letter-spacing: -0.01em;">${copy.title}</h1>
              <p style="margin: 6px 0 0; font-size: 13px; color: #e0f2fe; font-weight: 500;">${escapeHtml(copy.subtitle)}</p>
            </td>
          </tr>

          <!-- Contingut -->
          <tr>
            <td style="padding: 28px 30px 24px;">
              <p style="font-size: 14px; line-height: 1.6; color: #334155; margin-top: 0; margin-bottom: 16px;">
                ${copy.intro}
              </p>

              <!-- Línia de temps visual -->
              ${stepperHtml}

              <!-- Fitxa Resum de la Compra -->
              <table width="100%" border="0" cellspacing="0" cellpadding="0" style="background-color: #f8fafc; border: 1px solid #e2e8f0; border-radius: 14px; margin-bottom: 22px;">
                <tr>
                  <td style="padding: 18px 20px;">
                    <div style="display: flex; justify-content: space-between; margin-bottom: 12px; border-bottom: 1px solid #e2e8f0; padding-bottom: 10px;">
                      <span style="font-size: 14px; font-weight: 800; color: #0284c7;">${escapeHtml(requestCode)}</span>
                      <span style="font-size: 11px; font-weight: 800; text-transform: uppercase; background-color: #e2e8f0; color: #475569; padding: 3px 8px; border-radius: 6px;">Urgència: ${escapeHtml(urgencyLabel)}</span>
                    </div>

                    <table width="100%" border="0" cellspacing="0" cellpadding="5">
                      <tr>
                        <td width="34%" style="font-size: 12px; color: #64748b; font-weight: 600;">Sol·licitant:</td>
                        <td style="font-size: 13px; color: #0f172a; font-weight: 700;">${escapeHtml(requester)}</td>
                      </tr>
                      <tr>
                        <td style="font-size: 12px; color: #64748b; font-weight: 600;">Àrea adscrita:</td>
                        <td style="font-size: 13px; color: #0f172a; font-weight: 700;">${escapeHtml(request.areaName || request.areaId)}</td>
                      </tr>
                      <tr>
                        <td style="font-size: 12px; color: #64748b; font-weight: 600;">Projecte / Analític:</td>
                        <td style="font-size: 13px; color: #0f172a; font-weight: 600;">${escapeHtml(request.projectId || 'Sense projecte')} · ${escapeHtml(request.analyticCode || 'Sense codi')}</td>
                      </tr>
                      <tr>
                        <td style="font-size: 12px; color: #64748b; font-weight: 600; vertical-align: top;">Concepte:</td>
                        <td style="font-size: 13px; color: #0f172a; font-weight: 700;">${escapeHtml(request.itemDescription)}</td>
                      </tr>${itemsHtmlRow(request)}
                      <tr>
                        <td style="font-size: 12px; color: #64748b; font-weight: 600; padding-top: 8px;">Import estimat:</td>
                        <td style="font-size: 16px; color: #059669; font-weight: 800; padding-top: 8px;">${escapeHtml(amountFormatted)}</td>
                      </tr>
                      ${extraData?.actorName ? `
                      <tr>
                        <td style="font-size: 12px; color: #64748b; font-weight: 600;">Tramitat per:</td>
                        <td style="font-size: 13px; color: #0f172a; font-weight: 600;">${escapeHtml(extraData.actorName)}</td>
                      </tr>
                      ` : ''}
                    </table>
                  </td>
                </tr>
              </table>

              ${request.requiresThreeQuotes || (request.estimatedAmount && request.estimatedAmount >= 5000) ? `
              <!-- Alerta 3 pressupostos -->
              <div style="background-color: #fffbeb; border: 1px solid #fde68a; border-radius: 12px; padding: 12px 16px; margin-bottom: 20px;">
                <p style="margin: 0; font-size: 12px; line-height: 1.5; color: #b45309;">
                  ⚠️ <strong>Contractació major (> 5.000 €):</strong> Aquest expedient requereix un mínim de 3 pressupostos comparatius abans de l'adjudicació definitiva.
                </p>
              </div>
              ` : ''}

              <!-- Bloc Què passa ara? -->
              <table width="100%" border="0" cellspacing="0" cellpadding="0" style="background-color: #eff6ff; border: 1px solid #bfdbfe; border-radius: 14px; margin-bottom: 24px;">
                <tr>
                  <td style="padding: 16px 18px;">
                    <span style="display: inline-block; padding: 2px 8px; border-radius: 20px; font-size: 10px; font-weight: 800; text-transform: uppercase; background-color: #dbeafe; color: #1e40af; margin-bottom: 6px;">
                      ACCIÓ REQUERIDA
                    </span>
                    <h3 style="margin: 0 0 4px; font-size: 13px; font-weight: 800; color: #1e3a8a;">
                      Què has de fer a continuació?
                    </h3>
                    <p style="margin: 0; font-size: 12px; line-height: 1.55; color: #2563eb;">
                      Com a <strong>${escapeHtml(approverRoleName)}</strong>, ${copy.nextStep}
                    </p>
                  </td>
                </tr>
              </table>

              <!-- Botó d'Acció Smart CTA -->
              <table width="100%" border="0" cellspacing="0" cellpadding="0" style="margin: 24px 0 16px;">
                <tr>
                  <td align="center">
                    <a href="${escapeHtml(requestUrl)}" target="_blank" style="background-color: #0284c7; background-image: linear-gradient(135deg, #0284c7 0%, #0369a1 100%); color: #ffffff; padding: 15px 36px; font-size: 15px; font-weight: 800; text-decoration: none; border-radius: 12px; display: inline-block; box-shadow: 0 10px 18px -4px rgba(2, 132, 199, 0.35); letter-spacing: 0.02em;">
                      👉 ${escapeHtml(copy.button)} &rarr;
                    </a>
                  </td>
                </tr>
              </table>

              <!-- Suport i Contacte -->
              <table width="100%" border="0" cellspacing="0" cellpadding="0" style="margin-top: 20px; border-top: 1px dashed #e2e8f0; padding-top: 16px;">
                <tr>
                  <td align="center">
                    <p style="margin: 0; font-size: 11px; color: #94a3b8; line-height: 1.5;">
                      Dubtes amb aquest expedient? Respon a aquest correu o contacta amb <a href="mailto:finances@somllar.cat" style="color: #0284c7; text-decoration: underline; font-weight: 600;">finances@somllar.cat</a>.
                    </p>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td style="border-top: 1px solid #e2e8f0; padding: 20px 32px; background-color: #f8fafc; text-align: center;">
              <p style="margin: 0 0 4px; font-size: 11px; color: #64748b; font-weight: 600;">Som Llar · Gestió de Compres</p>
              <p style="margin: 0; font-size: 10px; color: #94a3b8;">Notificació automàtica del circuit corporatiu de compres.</p>
            </td>
          </tr>

        </table>
      </td>
    </tr>
  </table>
</body>
</html>
    `;

    await this.postWebhook({
      type: 'pending_approval',
      eventKey: extraData?.eventKey,
      to: approverEmail,
      subject,
      requestId: request.id,
      requestCode,
      description: request.itemDescription,
      amount: amountFormatted,
      requester,
      area: request.areaName || request.areaId,
      status: copy.statusLabel,
      url: requestUrl,
      actionUrl: requestUrl,
      buttonText: copy.button,
      body: plainTextBody,
      htmlBody: htmlEmail,
    });
  },

  /**
   * 3. Correu d'Actualització d'Estat: Dirigit al Sol·licitant / Creador de la compra.
   * Inclou la línia de temps visual (Stepper), el bloc "Què passa ara?" i el CTA intel·ligent.
   */
  async sendStatusUpdateNotification(
    request: PurchaseRequest, 
    targetEmail: string, 
    newStatus: RequestStatus, 
    comment?: string, 
    customAppUrl?: string,
    extraData?: {
      actorName?: string;
      actorRole?: string;
      previousStatus?: RequestStatus;
      // 'registered': confirmació d'enviament; 'center': avís al responsable del centre de destí
      variant?: 'registered' | 'center' | 'partial';
      eventKey?: string;
    }
  ) {
    const platformUrl = getPlatformUrl(customAppUrl);
    const requestUrl = `${platformUrl}/compres/${request.id}`;
    const requestCode = request.code || request.id;
    const statusInfo = STATUS_LABELS[newStatus] || { label: newStatus, color: 'bg-slate-100 text-slate-800' };
    const amountFormatted = `${((request.finalAmount ?? request.estimatedAmount) || 0).toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;

    // Resolució intel·ligent de contingut segons l'estat
    let headline = `Actualització de la teva sol·licitud`;
    let bannerColor = 'linear-gradient(135deg, #059669 0%, #047857 100%)';
    let icon = '📦';
    let badgeText = 'ESTAT ACTUALITZAT';
    let badgeBg = '#f1f5f9';
    let badgeColor = '#334155';
    let nextStepTitle = 'Propers passos';
    let nextStepExplanation = 'La teva sol·licitud continua avançant en el circuit de gestió.';
    let buttonText = "Veure l'Expedient Complet &rarr;";
    let buttonGradient = 'linear-gradient(135deg, #059669 0%, #047857 100%)';

    if (extraData?.variant === 'registered') {
      const phaseText: Partial<Record<RequestStatus, string>> = {
        pendent_coordinacio: 'la Coordinació de la teva àrea (N2)',
        pendent_direccio: "la Direcció d'Àrea (N3)",
        pendent_finances: 'la Direcció ADM i Finances (N4)',
      };
      icon = '📨';
      headline = `Sol·licitud Registrada`;
      bannerColor = 'linear-gradient(135deg, #0284c7 0%, #0369a1 100%)';
      badgeText = 'SOL·LICITUD REGISTRADA';
      badgeBg = '#e0f2fe';
      badgeColor = '#0369a1';
      nextStepTitle = 'Què passa ara?';
      nextStepExplanation = newStatus === 'aprovada'
        ? "Pel teu càrrec no cal validació prèvia: la sol·licitud passa directament a Administració de Compres per emetre la comanda. Rebràs un avís quan s'emeti."
        : `La sol·licitud s'ha enviat a ${phaseText[newStatus] || 'validació'}. Només rebràs un altre avís si es retorna per esmenar, si es rebutja o quan s'emeti la comanda.`;
      buttonText = '📄 Consultar Estat de la Compra &rarr;';
      buttonGradient = 'linear-gradient(135deg, #0284c7 0%, #0369a1 100%)';
    } else if (newStatus === 'comanda_emesa' && extraData?.variant === 'partial') {
      icon = '📦';
      headline = `Entrega Parcial Rebuda`;
      bannerColor = 'linear-gradient(135deg, #d97706 0%, #b45309 100%)';
      badgeText = 'REBUDA PARCIALMENT';
      badgeBg = '#fef3c7';
      badgeColor = '#92400e';
      nextStepTitle = 'Què falta?';
      nextStepExplanation = "Ha arribat una part del material de la comanda. A la llista d'articles pots veure quantes unitats de cadascun s'han rebut. Quan arribi la resta, el responsable del centre la registrarà i rebràs un nou avís.";
      buttonText = '📄 Consultar Estat de la Compra &rarr;';
      buttonGradient = 'linear-gradient(135deg, #d97706 0%, #b45309 100%)';
    } else if (newStatus === 'comanda_emesa' && extraData?.variant === 'center') {
      icon = '🚚';
      headline = `Comanda en Camí al teu Centre`;
      bannerColor = 'linear-gradient(135deg, #4f46e5 0%, #4338ca 100%)';
      badgeText = 'RECEPCIÓ PENDENT';
      badgeBg = '#e0e7ff';
      badgeColor = '#3730a3';
      nextStepTitle = 'Què has de fer quan arribi el material?';
      nextStepExplanation = `S'ha emès la comanda al proveïdor amb entrega a ${request.destinationCenterName || 'el teu centre'}. Com a responsable de recepció del centre, quan arribi el material o es completi el servei accedeix a la plataforma i prem el botó per confirmar la recepció.`;
      buttonText = '📦 Confirmar Recepció del Material &rarr;';
      buttonGradient = 'linear-gradient(135deg, #4f46e5 0%, #4338ca 100%)';
    } else if (newStatus === 'comanda_emesa') {
      icon = '🚚';
      headline = `Comanda Tramitada al Proveïdor!`;
      bannerColor = 'linear-gradient(135deg, #4f46e5 0%, #4338ca 100%)';
      badgeText = 'COMANDA EN CURS';
      badgeBg = '#e0e7ff';
      badgeColor = '#3730a3';
      nextStepTitle = 'I ara què?';
      nextStepExplanation = 'La comanda ja ha estat emesa al proveïdor. Quan arribi el material o es completi el servei, el responsable del centre de destí en confirmarà la recepció a la plataforma.';
      buttonText = '📄 Consultar Estat de la Compra &rarr;';
      buttonGradient = 'linear-gradient(135deg, #4f46e5 0%, #4338ca 100%)';
    } else if (newStatus === 'rebuda') {
      icon = '✅';
      headline = `Compra Rebuda i Confirmada!`;
      bannerColor = 'linear-gradient(135deg, #059669 0%, #047857 100%)';
      badgeText = 'RECEPCIÓ COMPLETADA';
      badgeBg = '#dcfce7';
      badgeColor = '#166534';
      nextStepTitle = 'Conformitat de Factura i Tancament';
      nextStepExplanation = 'La recepció ha quedat registrada satisfactòriament. Ara Comptabilitat creuarà l\'albarà amb la factura oficial del proveïdor per autoritzar el pagament i tancar l\'expedient.';
      buttonText = '📄 Veure Conformitat i Albarans &rarr;';
      buttonGradient = 'linear-gradient(135deg, #059669 0%, #047857 100%)';
    } else if (newStatus === 'aprovada') {
      icon = '🎉';
      headline = `Sol·licitud Validada i Aprovada!`;
      bannerColor = 'linear-gradient(135deg, #10b981 0%, #059669 100%)';
      badgeText = 'APROVACIÓ COMPLETADA';
      badgeBg = '#d1fae5';
      badgeColor = '#065f46';
      nextStepTitle = 'Emissió de la Comanda Formal';
      nextStepExplanation = 'La teva sol·licitud compta amb totes les signatures internes (Coordinació, Direcció i Finances). L\'equip de compres està preparant la comanda formal amb el proveïdor. Rebràs un avís tan bon punt sigui emesa.';
      buttonText = '📄 Consultar Detall de la Compra &rarr;';
      buttonGradient = 'linear-gradient(135deg, #10b981 0%, #059669 100%)';
    } else if (newStatus === 'retornada') {
      icon = '✏️';
      headline = `Esmena Requerida a la teva Sol·licitud`;
      bannerColor = 'linear-gradient(135deg, #f59e0b 0%, #d97706 100%)';
      badgeText = 'ACCIÓ REQUERIDA';
      badgeBg = '#fef3c7';
      badgeColor = '#92400e';
      nextStepTitle = 'Revisió i Correcció Necessària';
      nextStepExplanation = 'L\'aprovador ha retornat la sol·licitud perquè cal revisar alguna dada o adjuntar documentació addicional. Fes clic a continuació per corregir-la i tornar-la a enviar.';
      buttonText = '✏️ Esmenar Sol·licitud Ara &rarr;';
      buttonGradient = 'linear-gradient(135deg, #f59e0b 0%, #d97706 100%)';
    } else if (newStatus === 'rebutjada') {
      icon = '❌';
      headline = `Sol·licitud de Compra Rebutjada`;
      bannerColor = 'linear-gradient(135deg, #e11d48 0%, #be123c 100%)';
      badgeText = 'SOL·LICITUD DENEGADA';
      badgeBg = '#ffe4e6';
      badgeColor = '#9f1239';
      nextStepTitle = 'Motiu de la Denegació';
      nextStepExplanation = 'Aquesta despesa no ha estat autoritzada en la fase d\'aprovació. Pots revisar les observacions completes de l\'aprovador al detall de l\'expedient.';
      buttonText = '📄 Veure Motiu i Detalls &rarr;';
      buttonGradient = 'linear-gradient(135deg, #e11d48 0%, #be123c 100%)';
    } else if (newStatus === 'tancada') {
      icon = '🏁';
      headline = `Expedient Finalitzat i Tancat`;
      bannerColor = 'linear-gradient(135deg, #334155 0%, #1e293b 100%)';
      badgeText = 'EXPEDIENT TANCAT';
      badgeBg = '#f1f5f9';
      badgeColor = '#334155';
      nextStepTitle = 'Procés Administrativament Completat';
      nextStepExplanation = 'La comanda, la recepció del material i la conformitat de factura han finalitzat amb èxit. L\'expedient queda arxivat a l\'històric.';
      buttonText = '📁 Consultar Historial Complet &rarr;';
      buttonGradient = 'linear-gradient(135deg, #334155 0%, #1e293b 100%)';
    } else if (newStatus === 'incidencia') {
      icon = '⚠️';
      headline = `Incidència a l'Expedient`;
      bannerColor = 'linear-gradient(135deg, #f59e0b 0%, #d97706 100%)';
      badgeText = 'INCIDÈNCIA REGISTRADA';
      badgeBg = '#fef3c7';
      badgeColor = '#92400e';
      nextStepTitle = 'Seguiment de la Incidència';
      nextStepExplanation = "S'ha registrat una incidència en aquest expedient (material defectuós, retard o error de facturació). Administració de Compres en farà el seguiment amb el proveïdor.";
      buttonText = '📄 Veure Detalls de la Incidència &rarr;';
      buttonGradient = 'linear-gradient(135deg, #f59e0b 0%, #d97706 100%)';
    } else if (newStatus === 'pendent_direccio') {
      icon = '📋';
      headline = `Validada per Coordinació d'Àrea`;
      bannerColor = 'linear-gradient(135deg, #0284c7 0%, #0369a1 100%)';
      badgeText = 'VALIDADA PER COORDINACIÓ';
      badgeBg = '#e0f2fe';
      badgeColor = '#0369a1';
      nextStepTitle = 'Pendent de Direcció d\'Àrea (N3)';
      nextStepExplanation = 'La Coordinació de la teva àrea ha autoritzat la teva sol·licitud. Ara la Direcció d\'Àrea revisarà la proposta abans del control pressupostari de Finances.';
      buttonText = '📄 Consultar Estat de la Compra &rarr;';
      buttonGradient = 'linear-gradient(135deg, #0284c7 0%, #0369a1 100%)';
    } else if (newStatus === 'pendent_finances' || newStatus === 'pendent_administracio') {
      icon = '💶';
      headline = `Validada per Direcció d'Àrea`;
      bannerColor = 'linear-gradient(135deg, #7c3aed 0%, #6d28d9 100%)';
      badgeText = 'VALIDADA PER DIRECCIÓ';
      badgeBg = '#f3e8ff';
      badgeColor = '#6d28d9';
      nextStepTitle = 'Pendent de Control de Finances (N4)';
      nextStepExplanation = 'La Direcció d\'Àrea ha donat el vistiplau. Actualment l\'equip de Finances està verificant la partida pressupostària i la conformitat abans d\'emetre la comanda.';
      buttonText = '📄 Consultar Estat de la Compra &rarr;';
      buttonGradient = 'linear-gradient(135deg, #7c3aed 0%, #6d28d9 100%)';
    }

    const subject = `${icon} ${headline} (${requestCode})`;

    const plainTextBody = `Hola,\n\n` +
      `${headline}\n\n` +
      `Fase actual del circuit:\n` +
      `[1. Sol·licitud] ──► [2. Validació] ──► [3. Comanda] ──► [4. Recepció] ──► [5. Tancat]\n\n` +
      `Estat actual: ${statusInfo.label}\n\n` +
      `Què passa ara?\n` +
      `${nextStepExplanation}\n\n` +
      `Detalls de l'expedient:\n` +
      `- Codi: ${requestCode}\n` +
      `- Concepte: ${request.itemDescription}\n` +
      itemsPlainText(request) +
      `- Import: ${amountFormatted}\n` +
      (request.supplierName ? `- Proveïdor: ${request.supplierName}\n` : '') +
      (extraData?.actorName ? `- Acció feta per: ${extraData.actorName}\n` : '') +
      (comment ? `- Observacions / Motiu: "${comment}"\n` : '') +
      `\nPots consultar el seguiment complet fent clic a:\n` +
      `${requestUrl}\n\n` +
      `Cordialment,\n` +
      `Equip de Gestió de Compres · Som Llar`;

    const stepperHtml = this.renderEmailStepper(newStatus);

    const htmlEmail = `
<!DOCTYPE html>
<html lang="ca">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(subject)}</title>
</head>
<body style="margin: 0; padding: 0; background-color: #f1f5f9; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #1e293b;">
  <table width="100%" border="0" cellspacing="0" cellpadding="0" style="background-color: #f1f5f9; padding: 30px 15px;">
    <tr>
      <td align="center">
        <!-- Container -->
        <table width="100%" border="0" cellspacing="0" cellpadding="0" style="max-width: 590px; background-color: #ffffff; border: 1px solid #e2e8f0; border-radius: 20px; overflow: hidden; box-shadow: 0 10px 25px -5px rgba(0,0,0,0.08);">
          
          <!-- Capçalera amb gradent d'estat -->
          <tr>
            <td bgcolor="${solidOf(bannerColor)}" style="background-color: ${solidOf(bannerColor)}; background-image: ${bannerColor}; padding: 32px 32px 26px; text-align: center;">
              <div style="background-color: rgba(255,255,255,0.2); display: inline-block; padding: 5px 14px; border-radius: 30px; margin-bottom: 10px;">
                <span style="font-size: 11px; font-weight: 800; letter-spacing: 0.15em; text-transform: uppercase; color: #ffffff;">SEGUIMENT DE LA TEVA COMPRA</span>
              </div>
              <h1 style="margin: 0; font-size: 21px; font-weight: 800; color: #ffffff; letter-spacing: -0.01em;">${escapeHtml(headline)}</h1>
              <p style="margin: 6px 0 0; font-size: 13px; color: rgba(255,255,255,0.92); font-weight: 600;">Expedient ${escapeHtml(requestCode)}</p>
            </td>
          </tr>

          <!-- Contingut -->
          <tr>
            <td style="padding: 28px 30px 24px;">
              
              <!-- Línia de temps visual (Stepper) -->
              ${stepperHtml}

              <!-- Fitxa Resum de la Compra -->
              <table width="100%" border="0" cellspacing="0" cellpadding="0" style="background-color: #f8fafc; border: 1px solid #e2e8f0; border-radius: 14px; margin-bottom: 22px;">
                <tr>
                  <td style="padding: 18px 20px;">
                    <table width="100%" border="0" cellspacing="0" cellpadding="5">
                      <tr>
                        <td width="35%" style="font-size: 12px; color: #64748b; font-weight: 600;">Concepte:</td>
                        <td style="font-size: 13px; color: #0f172a; font-weight: 700;">${escapeHtml(request.itemDescription)}</td>
                      </tr>${itemsHtmlRow(request)}
                      <tr>
                        <td style="font-size: 12px; color: #64748b; font-weight: 600;">Estat actual:</td>
                        <td style="font-size: 13px; color: #0f172a; font-weight: 700;">
                          <span style="background-color: #e2e8f0; color: #1e293b; padding: 3px 8px; border-radius: 6px; font-size: 11px; text-transform: uppercase;">${escapeHtml(statusInfo.label)}</span>
                        </td>
                      </tr>
                      ${request.supplierName ? `
                      <tr>
                        <td style="font-size: 12px; color: #64748b; font-weight: 600;">Proveïdor:</td>
                        <td style="font-size: 13px; color: #0f172a; font-weight: 700;">${escapeHtml(request.supplierName)}</td>
                      </tr>
                      ` : ''}
                      <tr>
                        <td style="font-size: 12px; color: #64748b; font-weight: 600;">Import:</td>
                        <td style="font-size: 15px; color: #059669; font-weight: 800;">
                          ${escapeHtml(amountFormatted)}
                        </td>
                      </tr>
                      ${extraData?.actorName ? `
                      <tr>
                        <td style="font-size: 12px; color: #64748b; font-weight: 600;">Acció feta per:</td>
                        <td style="font-size: 13px; color: #0f172a; font-weight: 600;">
                          ${escapeHtml(extraData.actorName)} ${extraData.actorRole ? `<span style="font-size: 11px; color: #64748b;">(${escapeHtml(extraData.actorRole)})</span>` : ''}
                        </td>
                      </tr>
                      ` : ''}
                    </table>
                  </td>
                </tr>
              </table>

              ${comment ? `
              <!-- Observacions / Comentaris de l'Aprovador -->
              <div style="background-color: #eff6ff; border: 1px solid #bfdbfe; border-radius: 12px; padding: 14px 18px; margin-bottom: 22px;">
                <p style="margin: 0 0 4px; font-size: 11px; font-weight: 800; text-transform: uppercase; color: #1e40af;">OBSERVACIONS DE L'EXPEDIENT:</p>
                <p style="margin: 0; font-size: 13px; color: #1e3a8a; line-height: 1.5; font-style: italic;">
                  "${escapeHtml(comment)}"
                </p>
              </div>
              ` : ''}

              <!-- Bloc Què passa ara? (Expectatives i Propers Passos) -->
              <table width="100%" border="0" cellspacing="0" cellpadding="0" style="background-color: #f8fafc; border: 1px solid #e2e8f0; border-radius: 14px; margin-bottom: 24px;">
                <tr>
                  <td style="padding: 16px 18px;">
                    <span style="display: inline-block; padding: 2px 8px; border-radius: 20px; font-size: 10px; font-weight: 800; text-transform: uppercase; background-color: ${badgeBg}; color: ${badgeColor}; margin-bottom: 6px;">
                      ${escapeHtml(badgeText)}
                    </span>
                    <h3 style="margin: 0 0 4px; font-size: 13px; font-weight: 800; color: #0f172a;">
                      ${escapeHtml(nextStepTitle)}
                    </h3>
                    <p style="margin: 0; font-size: 12px; line-height: 1.55; color: #475569;">
                      ${escapeHtml(nextStepExplanation)}
                    </p>
                  </td>
                </tr>
              </table>

              <!-- Botó d'Acció Smart CTA -->
              <table width="100%" border="0" cellspacing="0" cellpadding="0" style="margin: 24px 0 16px;">
                <tr>
                  <td align="center">
                    <a href="${escapeHtml(requestUrl)}" target="_blank" style="background-color: ${solidOf(buttonGradient)}; background-image: ${buttonGradient}; color: #ffffff; padding: 14px 34px; font-size: 14px; font-weight: 800; text-decoration: none; border-radius: 12px; display: inline-block; box-shadow: 0 10px 18px -4px rgba(0,0,0,0.25); letter-spacing: 0.02em;">
                      ${buttonText}
                    </a>
                  </td>
                </tr>
              </table>

              <!-- Suport i Contacte -->
              <table width="100%" border="0" cellspacing="0" cellpadding="0" style="margin-top: 20px; border-top: 1px dashed #e2e8f0; padding-top: 16px;">
                <tr>
                  <td align="center">
                    <p style="margin: 0; font-size: 11px; color: #94a3b8; line-height: 1.5;">
                      Dubtes amb aquest expedient? Respon directament a aquest correu o contacta amb <a href="mailto:finances@somllar.cat" style="color: #0284c7; text-decoration: underline; font-weight: 600;">finances@somllar.cat</a>.
                    </p>
                  </td>
                </tr>
              </table>

            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td style="border-top: 1px solid #e2e8f0; padding: 20px 32px; background-color: #f8fafc; text-align: center;">
              <p style="margin: 0 0 4px; font-size: 11px; color: #64748b; font-weight: 600;">Som Llar · Gestió de Compres</p>
              <p style="margin: 0; font-size: 10px; color: #94a3b8;">Notificació automàtica del seguiment de la teva compra.</p>
            </td>
          </tr>

        </table>
      </td>
    </tr>
  </table>
</body>
</html>
    `;

    await this.postWebhook({
      type: 'status_update',
      eventKey: extraData?.eventKey,
      to: targetEmail,
      subject,
      requestId: request.id,
      requestCode,
      description: request.itemDescription,
      status: statusInfo.label,
      comment: comment || '',
      supplierName: request.supplierName || '',
      url: requestUrl,
      actionUrl: requestUrl,
      buttonText: buttonText.replace(/&rarr;/g, '').trim(),
      body: plainTextBody,
      htmlBody: htmlEmail,
    });
  },

  /**
   * Compatibilitat retrospectiva
   */
  async sendApprovalNotification(request: PurchaseRequest, targetEmail: string, newStatus: RequestStatus) {
    return this.sendStatusUpdateNotification(request, targetEmail, newStatus);
  },

  /**
   * Enviador comú al Webhook de Google Apps Script
   */
  async postWebhook(payload: Record<string, any>) {
    if (!GOOGLE_SCRIPT_WEBHOOK_URL) {
      console.log('📨 Simulació de correu enviat (sense webhook definit):', payload);
      await this.logEmail(payload, 'simulat');
      return;
    }

    try {
      const fullPayload = {
        ...payload,
        targetEmail: payload.to,
        recipient: payload.to,
        email: payload.to,
        link: payload.url || payload.actionUrl,
        message: payload.body || payload.text,
        text: payload.body || payload.message,
        html: payload.htmlBody,
        // Clau compartida que valida el doPost de l'Apps Script (vegeu docs/apps-script-webhook.md)
        token: import.meta.env.VITE_EMAIL_WEBHOOK_TOKEN || '',
        timestamp: new Date().toISOString()
      };

      await fetch(GOOGLE_SCRIPT_WEBHOOK_URL, {
        method: 'POST',
        mode: 'no-cors',
        headers: {
          'Content-Type': 'text/plain;charset=utf-8',
        },
        body: JSON.stringify(fullPayload),
      });
      console.log(`📧 Correu [${payload.type || 'generic'}] enviat a ${payload.to}: "${payload.subject}"`);
      await this.logEmail(payload, 'enviat');
    } catch (error) {
      console.error('Error enviant webhook de correu:', error);
      await this.logEmail(payload, 'error', error instanceof Error ? error.message : String(error));
    }
  },

  /**
   * Desa el registre de l'enviament (destinatari, assumpte, esdeveniment, expedient i qui l'ha provocat).
   * No es desa el cos del correu. Un error en el registre no atura l'enviament.
   */
  async logEmail(payload: Record<string, any>, status: EmailLog['status'], error?: string) {
    const current = auth.currentUser;
    if (!current) return;
    const entry: Omit<EmailLog, 'id'> = {
      to: String(payload.to || '').toLowerCase().trim(),
      subject: String(payload.subject || '').slice(0, 300),
      type: String(payload.type || 'generic'),
      ...(payload.eventKey ? { eventKey: String(payload.eventKey) } : {}),
      ...(payload.requestId ? { requestId: String(payload.requestId) } : {}),
      ...(payload.requestCode ? { requestCode: String(payload.requestCode) } : {}),
      status,
      ...(error ? { error: error.slice(0, 500) } : {}),
      createdAt: new Date().toISOString(),
      triggeredByUserId: current.uid,
      ...(current.email ? { triggeredByEmail: current.email.toLowerCase() } : {}),
    };
    try {
      await addDoc(collection(db, 'emailLogs'), entry);
    } catch (err) {
      console.warn("No s'ha pogut registrar l'enviament del correu:", err);
    }
  }
};
