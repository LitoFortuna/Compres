import React, { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { 
  ArrowLeft, 
  CheckCircle, 
  CheckCircle2,
  Clock, 
  FileText, 
  History,
  AlertCircle,
  Building2,
  Calendar,
  CreditCard,
  MessageSquare,
  User as UserIcon,
  Loader2,
  FileCheck,
  Download,
  ExternalLink,
  Tag,
  MapPin,
  Trash2
} from 'lucide-react';
import toast from 'react-hot-toast';
import { exportService } from '../services/exportService';
import { STATUS_LABELS, getHierarchyRole, normalizeAreaId, CATEGORIES } from '../constants';
import { User, RequestStatus, AttachmentCategory, PurchaseRequest, Attachment, Quote, ActivityLog, Supplier, RequestComment, RequestItem } from '../types';
import { RequestItemsSection } from '../components/RequestItemsSection';
import { THREE_QUOTES_THRESHOLD } from '../constants';
import { ReceiveItemsModal } from '../components/ReceiveItemsModal';
import {
  getRequestItems, hasItems, activeItems, isActive, rejectItems, applyReception, getReceiptProgress,
  itemsEstimatedTotal, itemsFinalTotal, getItemSuppliers, normalizeUrl, cleanItemsForSave,
} from '../lib/requestItems';
import { cn } from '../lib/utils';
import StatusBadge from '../components/StatusBadge';
import { AddQuoteModal } from '../components/AddQuoteModal';
import { EmitOrderModal, OrderDelivery } from '../components/EmitOrderModal';
import { RequestCommentsSection } from '../components/RequestCommentsSection';
import { useRequestComments } from '../hooks/useRequestComments';
import { RequestSignatureFlow } from '../components/RequestSignatureFlow';
import { EligibleApproversBox } from '../components/EligibleApproversBox';
import { ValidationCommentsList } from '../components/ValidationCommentsList';
import { RequestValidationChain } from '../components/RequestValidationChain';
import { RequestQuotesSection } from '../components/RequestQuotesSection';
import { RequestAttachmentsSection } from '../components/RequestAttachmentsSection';
import { RequestAuditHistory } from '../components/RequestAuditHistory';
import { useRequests } from '../hooks/useRequests';
import { useAreas } from '../hooks/useAreas';
import { useCenters } from '../hooks/useCenters';
import { useNotifications } from '../hooks/useNotifications';
import { useUsers } from '../hooks/useUsers';
import { useSuppliers } from '../hooks/useSuppliers';
import { useEmailDispatcher } from '../hooks/useEmailDispatcher';
import { workflowService, WorkflowEvent, receptionEmails } from '../services/workflowService';
import { fileService } from '../services/fileService';
import { activityService } from '../services/activityService';
import { collection, query, where, onSnapshot, addDoc, updateDoc, deleteDoc, doc } from 'firebase/firestore';
import { db } from '../lib/firebase';

export default function RequestDetail({ user }: { user: User }) {
  const { id } = useParams();
  const navigate = useNavigate();
  const { getRequestById, updateRequest, deleteRequest, loading: loadingRequests } = useRequests();
  const { getAreaName } = useAreas();
  const { addNotification } = useNotifications();
  const { dispatchEmail } = useEmailDispatcher();
  const { users } = useUsers();
  const { suppliers, addSupplier } = useSuppliers();
  const { centers } = useCenters();
  
  const request = id ? getRequestById(id) : undefined;
  const { comments, loading: loadingComments, addComment, deleteComment } = useRequestComments(id);
  const [comment, setComment] = useState('');
  const [isProcessing, setIsProcessing] = useState(false);

  // Gestió de Documents Adjunts Reals i Enllaços OneDrive / SharePoint
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [loadingAttachments, setLoadingAttachments] = useState(true);
  const [showAddLinkModal, setShowAddLinkModal] = useState(false);
  const [linkForm, setLinkForm] = useState({
    title: '',
    url: '',
    category: 'altres' as AttachmentCategory
  });
  const [isSubmittingLink, setIsSubmittingLink] = useState(false);

  // Gestió d'Emissió Formal de Comanda
  const [showEmitOrderModal, setShowEmitOrderModal] = useState(false);
  const [orderItems, setOrderItems] = useState<RequestItem[]>([]);
  const [orderNotes, setOrderNotes] = useState('');
  const [orderDelivery, setOrderDelivery] = useState<OrderDelivery>({});
  const [orderTotalOverride, setOrderTotalOverride] = useState('');

  // Aprovació parcial (articles desmarcats per qui valida) i recepció per entregues
  const [itemsToReject, setItemsToReject] = useState<Set<string>>(new Set());
  const [showReceiveModal, setShowReceiveModal] = useState(false);

  // Gestió de 3 Pressupostos Reals
  const [quotes, setQuotes] = useState<Quote[]>([]);
  const [loadingQuotes, setLoadingQuotes] = useState(true);
  const [showAddQuoteModal, setShowAddQuoteModal] = useState(false);
  const [quoteForm, setQuoteForm] = useState({
    supplierId: '',
    supplierName: '',
    amount: '',
    technicalScore: 8,
    justification: ''
  });
  const [quoteUrl, setQuoteUrl] = useState('');
  const [isSubmittingQuote, setIsSubmittingQuote] = useState(false);

  // Historial d'Auditoria de la Sol·licitud
  const [requestLogs, setRequestLogs] = useState<ActivityLog[]>([]);
  const [loadingLogs, setLoadingLogs] = useState(false);

  // Resolució de dades completes del sol·licitant
  const destinationCenter = centers.find(c => c.id === request?.destinationCenterId);
  const destinationCenterName = request?.destinationCenterName || destinationCenter?.name || (request?.destinationCenterId ? request.destinationCenterId : 'Sense centre especificat');
  const centerResponsibleEmails = receptionEmails(request, centers);

  // Notificacions a l'aplicació: mateixos destinataris que els correus de l'esdeveniment
  const notifyInApp = async (event: WorkflowEvent, updatedRequest: PurchaseRequest) => {
    const code = updatedRequest.code || updatedRequest.id;
    const statusLabel = STATUS_LABELS[updatedRequest.status]?.label || updatedRequest.status;
    const recipients = workflowService.getEventRecipients(event, updatedRequest, users, receptionEmails(updatedRequest, centers));
    for (const recipient of recipients) {
      if (!recipient.userId || recipient.userId === user.id) continue;
      const isTask = recipient.template === 'task' || recipient.variant === 'center';
      await addNotification({
        userId: recipient.userId,
        title: isTask ? `Pendent: ${code}` : `Actualització: ${statusLabel}`,
        message: isTask
          ? `Tens l'expedient ${code} pendent d'actuació (${statusLabel}).`
          : `L'expedient ${code} ha passat a l'estat ${statusLabel}.`,
        type: isTask ? 'warning' : event === 'rebutjada' ? 'error' : 'success',
        requestId: updatedRequest.id
      });
    }
  };
  
  // Comentaris: avisa el sol·licitant, qui ja hi ha participat i qui té l'expedient a la fase actual
  const handleSendComment = async (text: string) => {
    if (!request) return;
    try {
      await addComment({ requestId: request.id, userId: user.id, userName: user.name, userRole: user.role, text });
    } catch (err) {
      console.error('Error desant el comentari:', err);
      toast.error("No s'ha pogut enviar el comentari");
      throw err;
    }

    const recipientIds = new Set<string>([
      request.createdByUserId,
      request.requestingTechnicianId,
      ...comments.map(c => c.userId),
      ...users.filter(u => workflowService.isTaskOwner(u, request, centerResponsibleEmails)).map(u => u.id),
    ].filter((uid): uid is string => !!uid && uid !== user.id));

    const code = request.code || request.id;
    const preview = text.length > 120 ? `${text.slice(0, 120)}…` : text;
    await Promise.all([...recipientIds].map(userId => addNotification({
      userId,
      title: `Comentari a ${code}`,
      message: `${user.name}: ${preview}`,
      type: 'info',
      requestId: request.id
    }).catch(err => console.warn("No s'ha pogut crear la notificació del comentari:", err))));
  };

  const handleDeleteComment = async (c: RequestComment) => {
    if (!window.confirm('Vols eliminar aquest comentari?')) return;
    try {
      await deleteComment(c.id);
    } catch (err) {
      console.error('Error eliminant el comentari:', err);
      toast.error("No s'ha pogut eliminar el comentari");
    }
  };

  const categoryItem = CATEGORIES.find(c => c.id === request?.category);
  const categoryLabel = categoryItem?.name || request?.category || 'No categoritzat';
  const subcategoryLabel = request?.subcategory || 'Sense subcategoria';

  const urgencyConfig = {
    baixa: { label: 'Baixa', color: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20' },
    mitjana: { label: 'Mitjana', color: 'bg-blue-500/10 text-blue-400 border-blue-500/20' },
    alta: { label: 'Alta', color: 'bg-amber-500/10 text-amber-400 border-amber-500/20' },
    critica: { label: 'Crítica', color: 'bg-red-500/10 text-red-400 border-red-500/20' }
  }[request?.urgency || 'mitjana'] || { label: 'Mitjana', color: 'bg-blue-500/10 text-blue-400 border-blue-500/20' };

  // Historial unificat de comentaris i validacions prèvies per a nivells jeràrquics
  const validationComments = React.useMemo(() => {
    const items: Array<{
      id: string;
      title: string;
      author: string;
      role?: string;
      date?: string;
      comment: string;
      type: 'approval' | 'return' | 'reject' | 'note';
    }> = [];

    if (request?.coordinationComment) {
      items.push({
        id: 'coordination',
        title: 'Validació de Coordinació',
        author: request.coordinationApprovedBy || 'Coordinació',
        role: request.coordinationApproverRole || 'coordinacio',
        date: request.coordinationApprovedAt,
        comment: request.coordinationComment,
        type: 'approval'
      });
    }

    if (request?.areaDirectionComment) {
      items.push({
        id: 'direction',
        title: "Validació de Direcció d'Àrea",
        author: request.areaDirectionApprovedBy || "Direcció d'Àrea",
        role: request.areaDirectionApproverRole || 'direccio_area',
        date: request.areaDirectionApprovedAt,
        comment: request.areaDirectionComment,
        type: 'approval'
      });
    }

    if (request?.financeComment) {
      items.push({
        id: 'finance',
        title: 'Aprovació de Finances',
        author: request.financeApprovedBy || 'Finances',
        role: request.financeApproverRole || 'finances',
        date: request.financeApprovedAt,
        comment: request.financeComment,
        type: 'approval'
      });
    }

    if (request?.lastReturnComment) {
      items.push({
        id: 'return',
        title: 'Retorn per Esmena',
        author: request.lastReturnedBy || 'Validador/a',
        role: request.lastReturnedRole,
        date: request.lastReturnedAt,
        comment: request.lastReturnComment,
        type: 'return'
      });
    }

    if (request?.rejectionComment) {
      items.push({
        id: 'reject',
        title: 'Motiu de Rebuig',
        author: request.rejectedBy || 'Validador/a',
        role: request.rejectedRole,
        date: request.rejectedAt,
        comment: request.rejectionComment,
        type: 'reject'
      });
    }

    // Extracció d'observacions dels logs d'auditoria (per expedients existents o accions registrades)
    if (requestLogs && requestLogs.length > 0) {
      requestLogs.forEach((log) => {
        const logComment = (log.metadata?.comment as string) || '';
        if (logComment && !items.some(it => it.comment.trim() === logComment.trim())) {
          items.push({
            id: `log_${log.id}`,
            title: log.actionTitle || 'Nota d\'auditoria',
            author: log.userName || 'Usuari',
            role: log.userRole,
            date: log.timestamp,
            comment: logComment,
            type: log.actionType === 'request_rejected' ? 'reject' : log.actionType === 'request_returned' ? 'return' : 'note'
          });
        }
      });
    }

    // Fallback a text general d'observacions si no hi ha cap element estructurat
    if (items.length === 0 && request?.observations?.trim()) {
      items.push({
        id: 'observations',
        title: 'Observacions acumulades',
        author: 'Històric',
        comment: request.observations,
        type: 'note'
      });
    }

    return items;
  }, [request, requestLogs]);

  // Carregar documents i pressupostos en temps real
  useEffect(() => {
    if (!request?.id) return;

    // Carregar documents d'expedient
    setLoadingAttachments(true);
    fileService.getAttachments(request.id).then(atts => {
      setAttachments(atts);
      setLoadingAttachments(false);
    }).catch(err => {
      console.error("Error carregant adjunts:", err);
      setLoadingAttachments(false);
    });

    // Carregar logs d'auditoria de l'expedient
    setLoadingLogs(true);
    activityService.getLogsByRequestId(request.id).then(logs => {
      setRequestLogs(logs);
      setLoadingLogs(false);
    }).catch(err => {
      console.warn("Error carregant historial de logs:", err);
      setLoadingLogs(false);
    });

    // Subscripció en temps real als pressupostos
    const quotesQuery = query(collection(db, 'quotes'), where('requestId', '==', request.id));
    const unsubQuotes = onSnapshot(quotesQuery, (snapshot) => {
      const qList = snapshot.docs.map(d => ({
        id: d.id,
        ...d.data()
      } as Quote));
      setQuotes(qList);
      setLoadingQuotes(false);
    }, (err) => {
      console.error("Error carregant pressupostos:", err);
      setLoadingQuotes(false);
    });

    return () => unsubQuotes();
  }, [request?.id]);

  // En canviar de fase, la selecció d'articles a rebutjar es reinicia
  useEffect(() => {
    setItemsToReject(new Set());
  }, [request?.id, request?.status]);

  if (loadingRequests) {
    return (
      <div className="max-w-6xl mx-auto p-20 flex flex-col items-center justify-center gap-4 bg-brand-secondary rounded-3xl border border-white/5 animate-in fade-in">
        <Loader2 size={36} className="animate-spin text-brand-primary" />
        <p className="font-bold text-slate-400 text-xs tracking-widest uppercase">Carregant detalls de l'expedient...</p>
      </div>
    );
  }

  if (!request) {
    return (
      <div className="max-w-6xl mx-auto p-20 text-center space-y-4 bg-brand-secondary rounded-3xl border border-white/5 animate-in fade-in">
        <AlertCircle size={36} className="mx-auto text-amber-500" />
        <h3 className="font-black text-white uppercase tracking-widest text-sm">No s'ha trobat la sol·licitud</h3>
        <p className="text-xs text-slate-500 max-w-sm mx-auto">L'expedient sol·licitat no existeix o no està disponible.</p>
        <button onClick={() => navigate('/compres')} className="btn-secondary text-xs uppercase px-4 py-2 mt-2">
          Tornar a la llista d'expedients
        </button>
      </div>
    );
  }

  const isApprovalPhase = ['pendent_coordinacio', 'pendent_direccio', 'pendent_finances'].includes(request.status);

  const handleOpenEmitOrderModal = () => {
    if (!request) return;
    // Expedients antics sense supplierId: s'intenta trobar el proveïdor del registre pel nom
    const findSupplier = (id?: string, name?: string) =>
      suppliers.find(s => !!id && s.id === id)
      || suppliers.find(s => !!name?.trim() && s.name.trim().toLowerCase() === name.trim().toLowerCase());
    // Proveïdor general (p. ex. el del pressupost adjudicat), per a les línies que no en tenen
    const requestSupplier = findSupplier(request.supplierId, request.supplierName);
    const legacy = !hasItems(request);
    setOrderItems(getRequestItems(request).map(it => {
      if (!isActive(it)) return it;
      const known = findSupplier(it.supplierId, it.supplierName) || (!it.supplierName?.trim() ? requestSupplier : undefined);
      return {
        ...it,
        supplierId: known?.id || '',
        supplierName: known?.name || it.supplierName || '',
        finalUnitPrice: it.finalUnitPrice ?? (legacy && request.finalAmount !== undefined ? request.finalAmount : it.unitPrice),
      };
    }));
    setOrderNotes(comment || '');
    setOrderDelivery({
      destinationCenterId: request.destinationCenterId || '',
      destinationCenterName: request.destinationCenterName || '',
      deliveryCenterId: request.deliveryCenterId || '',
      deliveryCenterName: request.deliveryCenterName || '',
      receiverEmail: request.receiverEmail || ''
    });
    setOrderTotalOverride('');
    setShowEmitOrderModal(true);
  };

  // Alta ràpida d'un proveïdor des de l'emissió de la comanda (queda com a candidat)
  const handleCreateSupplierFromOrder = async (name: string): Promise<Supplier | null> => {
    if (!name) return null;
    const newSupplier: Omit<Supplier, 'id'> = {
      name,
      nif: '',
      category: 'Sense categoria',
      status: 'candidat',
      rating: 0,
      criticality: 'mitjana',
      documents: []
    };
    try {
      const id = await addSupplier(newSupplier);
      toast.success(`Proveïdor «${name}» donat d'alta al registre com a candidat`);
      return { ...newSupplier, id };
    } catch (err) {
      console.error("Error donant d'alta el proveïdor:", err);
      toast.error("No s'ha pogut donar d'alta el proveïdor. Demana-ho a un administrador.");
      return null;
    }
  };

  const handleConfirmEmitOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!request) return;

    const lines = activeItems(orderItems);
    if (lines.some(it => !it.supplierId || !(it.supplierName || '').trim())) {
      toast.error(lines.length > 1
        ? 'Tria el proveïdor del registre de cada article per emetre la comanda'
        : 'Tria el proveïdor del registre per emetre la comanda');
      return;
    }
    if (lines.some(it => it.finalUnitPrice === undefined || isNaN(Number(it.finalUnitPrice)))) {
      toast.error('Indica el preu unitari acordat de cada article');
      return;
    }

    const finalItems = orderItems.map(it => isActive(it)
      ? { ...it, productUrl: normalizeUrl(it.productUrl), supplierName: (it.supplierName || '').trim(), finalUnitPrice: Number(it.finalUnitPrice) }
      : it);
    // Import total escrit a mà (portes, descomptes...) o, si no n'hi ha, la suma dels articles
    const manualTotal = orderTotalOverride.trim() === '' ? NaN : Number(orderTotalOverride);
    if (orderTotalOverride.trim() !== '' && (isNaN(manualTotal) || manualTotal < 0)) {
      toast.error("L'import total de la comanda no és vàlid");
      return;
    }
    const finalAmount = isNaN(manualTotal) ? itemsFinalTotal(finalItems) : Math.round(manualTotal * 100) / 100;
    const orderSuppliers = getItemSuppliers(finalItems);
    const orderSupplierName = orderSuppliers.map(s => s.name).join(', ');
    const finalActive = activeItems(finalItems);
    const formattedProductUrl = finalActive.length === 1 ? finalActive[0].productUrl || '' : '';

    setIsProcessing(true);
    try {
      const newObservations = (orderNotes || comment).trim()
        ? (request.observations 
            ? `${request.observations}\n\n[Comanda ${new Date().toLocaleDateString('ca-ES')} - ${user.name}]: ${(orderNotes || comment).trim()}` 
            : (orderNotes || comment).trim())
        : (request.observations || '');

      const updateData: Partial<PurchaseRequest> = {
        status: 'comanda_emesa',
        supplierName: orderSupplierName,
        supplierId: orderSuppliers.length === 1 ? orderSuppliers[0].id : '',
        productUrl: formattedProductUrl,
        finalAmount: finalAmount,
        items: cleanItemsForSave(finalItems),
        observations: newObservations,
        orderIssuedAt: new Date().toISOString(),
        // Lloc de recepció, destí i persona receptora confirmats per Compres
        ...orderDelivery
      };

      await updateRequest(request.id, updateData);

      // Notificacions al sol·licitant i al responsable del centre de destí
      await notifyInApp('compra_tramitada', { ...request, ...updateData } as PurchaseRequest);

      // Notificacions Email (Dispatcher)
      await dispatchEmail(
        'compra_tramitada', 
        { ...request, ...updateData }, 
        { 
          comment: orderNotes || comment, 
          previousStatus: request.status,
          actorName: user?.name,
          actorRole: user?.role
        }
      );

      // Auditoria
      activityService.logRequestAction(
        user,
        'request_updated',
        'Emissió Formal de Comanda',
        request,
        `S'ha emès formalment la comanda (${finalActive.length} ${finalActive.length === 1 ? 'article' : 'articles'}) ${orderSuppliers.length > 1 ? 'als proveïdors' : 'al proveïdor'} "${orderSupplierName}" per import de ${finalAmount}€.${formattedProductUrl ? ` Enllaç del producte: ${formattedProductUrl}` : ''}`,
        {
          supplierName: orderSupplierName,
          productUrl: formattedProductUrl,
          finalAmount: finalAmount,
          items: finalActive.map(it => `${it.quantity}× ${it.description} (${it.supplierName}, ${it.finalUnitPrice}€/u.)`)
        }
      );

      toast.success('Comanda emesa correctament amb el proveïdor assignat!');
      setShowEmitOrderModal(false);
      setComment('');
    } catch (err) {
      console.error("Error emetent comanda:", err);
      toast.error("Error al tramitar l'emissió de la comanda");
    } finally {
      setIsProcessing(false);
    }
  };

  const handleAction = async (action: 'approve' | 'return' | 'reject') => {
    if (!request) return;

    // Si estem aprovant a la fase de comanda, és obligatori assignar proveïdor mitjançant el modal
    if (action === 'approve' && request.status === 'aprovada') {
      handleOpenEmitOrderModal();
      return;
    }

    // La recepció es registra article per article (pot ser parcial)
    if (action === 'approve' && request.status === 'comanda_emesa') {
      setShowReceiveModal(true);
      return;
    }

    // Aprovació parcial: cal aprovar almenys un article (si no, s'ha de rebutjar la sol·licitud)
    const currentItems = getRequestItems(request);
    const rejectingIds = action === 'approve' && isApprovalPhase
      ? currentItems.filter(it => isActive(it) && itemsToReject.has(it.id)).map(it => it.id)
      : [];
    if (rejectingIds.length > 0 && rejectingIds.length >= activeItems(currentItems).length) {
      toast.error("No has aprovat cap article. Si no se n'aprova cap, rebutja la sol·licitud.");
      return;
    }
    if (rejectingIds.length > 0 && !comment.trim()) {
      toast.error("Indica al comentari el motiu pel qual no aproves alguns articles");
      return;
    }

    setIsProcessing(true);
    
    try {
      // En enviar (o reenviar després d'una esmena), cada càrrec se salta el seu nivell i els inferiors.
      // Compta el càrrec més alt entre qui va registrar la sol·licitud i la persona sol·licitant
      // (si ho fa la supervisió en nom d'algú, no compta el càrrec de la supervisió).
      const isSubmission = action === 'approve' && ['esborrany', 'retornada'].includes(request.status);
      const isRequester = request.createdByUserId === user.id || request.requestingTechnicianId === user.id;
      const creator = users.find(u => u.id === request.createdByUserId);
      const solicitant = users.find(u => u.id === request.requestingTechnicianId);
      const submitter = isRequester ? user : (creator || user);
      const newStatus = isSubmission
        ? workflowService.getInitialStatus(submitter, request.areaId, [creator, solicitant])
        : workflowService.getNextStatus(request.status, action);
      
      const nowIso = new Date().toISOString();
      const formattedTimestamp = new Date().toLocaleDateString('ca-ES', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
      const commentWithActor = comment.trim() 
        ? `[${formattedTimestamp} - ${user.name} (${getHierarchyRole(user.role).label})]: ${comment.trim()}` 
        : '';

      const newObservations = commentWithActor 
        ? (request.observations ? `${request.observations}\n\n${commentWithActor}` : commentWithActor) 
        : (request.observations || '');

      const updateData: Partial<PurchaseRequest> = {
        status: newStatus,
        observations: newObservations
      };

      if (isSubmission) {
        updateData.initialStatus = newStatus;
        updateData.submittedAt = nowIso;
      }

      const rejectedDescriptions = currentItems.filter(it => rejectingIds.includes(it.id)).map(it => `${it.quantity}× ${it.description}`);
      if (rejectingIds.length > 0) {
        const updatedItems = rejectItems(currentItems, rejectingIds, {
          by: user.name, role: user.role, step: request.status, at: nowIso, reason: comment,
        });
        updateData.items = cleanItemsForSave(updatedItems);
        updateData.estimatedAmount = itemsEstimatedTotal(updatedItems);
        // El llindar de 3 pressupostos es calcula sobre l'import finalment aprovat
        updateData.requiresThreeQuotes = updateData.estimatedAmount >= THREE_QUOTES_THRESHOLD;
      }

      // Afegir timestamps d'aprovació i comentaris estructurats segons la fase o acció
      if (action === 'approve') {
        if (request.status === 'pendent_coordinacio') {
          updateData.coordinationApprovedAt = nowIso;
          updateData.coordinationComment = comment.trim() || undefined;
          updateData.coordinationApprovedBy = user.name;
          updateData.coordinationApproverRole = user.role;
        }
        if (request.status === 'pendent_direccio') {
          updateData.areaDirectionApprovedAt = nowIso;
          updateData.areaDirectionComment = comment.trim() || undefined;
          updateData.areaDirectionApprovedBy = user.name;
          updateData.areaDirectionApproverRole = user.role;
        }
        if (request.status === 'pendent_finances') {
          updateData.financeApprovedAt = nowIso;
          updateData.financeComment = comment.trim() || undefined;
          updateData.financeApprovedBy = user.name;
          updateData.financeApproverRole = user.role;
        }
        if (request.status === 'comanda_emesa') updateData.receivedAt = nowIso;
        if (request.status === 'rebuda') updateData.closedAt = nowIso;
      } else if (action === 'return') {
        updateData.lastReturnComment = comment.trim() || undefined;
        updateData.lastReturnedBy = user.name;
        updateData.lastReturnedRole = user.role;
        updateData.lastReturnedAt = nowIso;
      } else if (action === 'reject') {
        updateData.rejectionComment = comment.trim() || undefined;
        updateData.rejectedBy = user.name;
        updateData.rejectedRole = user.role;
        updateData.rejectedAt = nowIso;
      }

      await updateRequest(request.id, updateData);

      // Notificacions (aplicació i correu) segons l'esdeveniment
      const eventKey = workflowService.getEventForTransition(request.status, newStatus, action);

      if (eventKey) {
        await notifyInApp(eventKey, { ...request, ...updateData } as PurchaseRequest);
        await dispatchEmail(
          eventKey, 
          { ...request, ...updateData } as PurchaseRequest, 
          { 
            comment, 
            previousStatus: request.status,
            actorName: user?.name,
            actorRole: user?.role
          }
        );
      }

      // Registre d'activitat i auditoria
      const logType = action === 'approve' 
        ? 'request_approved' 
        : action === 'reject' 
          ? 'request_rejected' 
          : action === 'return' 
            ? 'request_returned' 
            : 'request_updated';

      const actionTitle = action === 'approve'
        ? `Aprovació / Canvi a ${STATUS_LABELS[newStatus]?.label || newStatus}`
        : action === 'reject'
          ? 'Sol·licitud Rebutjada'
          : action === 'return'
            ? 'Retornada per Esmena'
            : `Actualitzada a ${STATUS_LABELS[newStatus]?.label || newStatus}`;

      const partialNote = rejectedDescriptions.length > 0
        ? ` Aprovació parcial: no s'aproven ${rejectedDescriptions.join(', ')}.`
        : '';
      const actionDetails = comment
        ? `Estat actualitzat a "${STATUS_LABELS[newStatus]?.label || newStatus}".${partialNote} Observació: ${comment}`
        : `Estat actualitzat a "${STATUS_LABELS[newStatus]?.label || newStatus}".${partialNote}`;

      activityService.logRequestAction(
        user,
        logType,
        actionTitle,
        { ...request, status: newStatus },
        actionDetails,
        {
          action,
          previousStatus: request.status,
          newStatus,
          comment: comment || undefined,
          ...(rejectedDescriptions.length > 0 ? { rejectedItems: rejectedDescriptions } : {})
        }
      );

      toast.success(rejectedDescriptions.length > 0
        ? `Aprovació parcial registrada (${rejectedDescriptions.length} ${rejectedDescriptions.length === 1 ? 'article no aprovat' : 'articles no aprovats'})`
        : `Acció realitzada: ${STATUS_LABELS[newStatus]?.label}`);
      setComment('');
    } catch (error) {
      console.error(error);
      toast.error("Error al processar l'acció");
    } finally {
      setIsProcessing(false);
    }
  };

  // Registre d'una entrega (total o parcial) dels articles comandats
  const handleConfirmReception = async (receivedNow: Record<string, number>, notes: string) => {
    if (!request) return;
    const currentItems = getRequestItems(request);
    const nowIso = new Date().toISOString();
    const updatedItems = applyReception(currentItems, receivedNow, nowIso);
    const progress = getReceiptProgress(updatedItems);
    const deliveredNow = activeItems(currentItems)
      .map(it => ({ it, qty: Math.min(Math.max(0, Math.floor(Number(receivedNow[it.id]) || 0)), it.quantity - (Number(it.receivedQuantity) || 0)) }))
      .filter(x => x.qty > 0)
      .map(x => `${x.qty}× ${x.it.description}`);
    if (deliveredNow.length === 0) {
      toast.error('Indica almenys una unitat rebuda');
      return;
    }

    setIsProcessing(true);
    try {
      const noteText = (notes || comment).trim();
      const formattedTimestamp = new Date().toLocaleDateString('ca-ES', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
      const entry = `[${formattedTimestamp} - ${user.name}] Recepció${progress.complete ? '' : ' parcial'}: ${deliveredNow.join(', ')}.${noteText ? ` ${noteText}` : ''}`;
      const updateData: Partial<PurchaseRequest> = {
        items: cleanItemsForSave(updatedItems),
        observations: request.observations ? `${request.observations}\n\n${entry}` : entry,
      };
      if (progress.complete) {
        updateData.status = 'rebuda';
        updateData.receivedAt = nowIso;
      } else {
        updateData.partiallyReceivedAt = nowIso;
      }

      await updateRequest(request.id, updateData);
      const updatedRequest = { ...request, ...updateData } as PurchaseRequest;

      if (progress.complete) {
        await notifyInApp('compra_rebuda', updatedRequest);
        await dispatchEmail('compra_rebuda', updatedRequest, {
          comment: noteText, previousStatus: request.status, actorName: user.name, actorRole: user.role,
        });
      } else {
        // Entrega parcial: avís a l'aplicació i correu al sol·licitant
        await dispatchEmail('compra_rebuda_parcial', updatedRequest, {
          comment: noteText, previousStatus: request.status, actorName: user.name, actorRole: user.role,
        });
        const code = request.code || request.id;
        const requesterIds = [...new Set([request.createdByUserId, request.requestingTechnicianId])]
          .filter((uid): uid is string => !!uid && uid !== user.id);
        await Promise.all(requesterIds.map(userId => addNotification({
          userId,
          title: `Recepció parcial: ${code}`,
          message: `Han arribat ${deliveredNow.join(', ')}. Encara en falten ${progress.pending} unitats.`,
          type: 'info',
          requestId: request.id,
        }).catch(err => console.warn("No s'ha pogut crear la notificació de recepció parcial:", err))));
      }

      activityService.logRequestAction(
        user,
        'order_received',
        progress.complete ? 'Recepció Completa' : 'Recepció Parcial',
        { ...request, status: updatedRequest.status },
        `${progress.complete ? 'Recepció completa' : 'Recepció parcial'}: ${deliveredNow.join(', ')}. Rebudes ${progress.received} de ${progress.ordered} unitats.${noteText ? ` Observació: ${noteText}` : ''}`,
        {
          delivered: deliveredNow,
          received: progress.received,
          ordered: progress.ordered,
          complete: progress.complete,
          comment: noteText || undefined,
        }
      );

      toast.success(progress.complete
        ? 'Recepció confirmada: ha arribat tot el material'
        : `Entrega parcial registrada (${progress.received}/${progress.ordered} unitats)`);
      setShowReceiveModal(false);
      setComment('');
    } catch (err) {
      console.error('Error registrant la recepció:', err);
      toast.error("No s'ha pogut registrar la recepció");
    } finally {
      setIsProcessing(false);
    }
  };

  // Afegir enllaç extern (OneDrive / SharePoint / Teams)
  const handleAddExternalLink = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!request) return;
    if (!linkForm.url.trim().startsWith('http://') && !linkForm.url.trim().startsWith('https://')) {
      toast.error("L'enllaç ha de començar per https://");
      return;
    }
    if (!linkForm.title.trim()) {
      toast.error("Indica un nom o descripció per a l'enllaç");
      return;
    }

    setIsSubmittingLink(true);
    try {
      const linkAttachment: Omit<Attachment, 'id'> = {
        purchaseRequestId: request.id,
        fileName: `🔗 ${linkForm.title.trim()}`,
        storagePath: linkForm.url.trim(),
        downloadURL: linkForm.url.trim(),
        mimeType: 'text/uri-list',
        size: 0,
        category: linkForm.category,
        uploadedByUserId: user.id,
        uploadedByUserName: user.name,
        createdAt: new Date().toISOString(),
        status: 'completed'
      };

      const docRef = await addDoc(collection(db, 'attachments'), linkAttachment);
      const newAtt = { id: docRef.id, ...linkAttachment };
      setAttachments(prev => [newAtt, ...prev]);
      await updateRequest(request.id, {
        attachmentsCount: attachments.length + 1
      });

      activityService.logRequestAction(
        user,
        'file_uploaded',
        'Enllaç Extern Vinculat',
        request,
        `S'ha vinculat l'enllaç de OneDrive/SharePoint: "${linkForm.title.trim()}".`,
        {
          url: linkForm.url.trim(),
          category: linkForm.category
        }
      );

      toast.success("Enllaç de OneDrive vinculat correctament!");
      setShowAddLinkModal(false);
      setLinkForm({ title: '', url: '', category: 'altres' });
    } catch (err) {
      console.error("Error vinculant enllaç:", err);
      toast.error("Error vinculant l'enllaç extern");
    } finally {
      setIsSubmittingLink(false);
    }
  };

  // Eliminació d'adjunt
  const handleDeleteAttachment = async (attachmentId: string) => {
    if (!request) return;
    if (!window.confirm('Vols eliminar definitivament aquest document de l\'expedient?')) return;
    try {
      const att = attachments.find(a => a.id === attachmentId);
      await fileService.deleteFile(attachmentId, att?.storagePath);
      setAttachments(prev => prev.filter(a => a.id !== attachmentId));
      activityService.logRequestAction(
        user,
        'file_deleted',
        'Eliminació de Document',
        request,
        `S'ha eliminat el fitxer "${att?.name || attachmentId}" de l'expedient.`,
        {
          attachmentId,
          fileName: att?.name
        }
      );
      await updateRequest(request.id, {
        attachmentsCount: Math.max(0, attachments.length - 1)
      });
      toast.success('Document eliminat correctament');
    } catch (err) {
      console.error("Error eliminant document:", err);
      toast.error("Error eliminant el document");
    }
  };

  // Crear nou pressupost comparatiu
  const handleAddQuote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!request) return;
    if (!quoteForm.supplierName.trim()) {
      toast.error('Indica el nom de l\'empresa proveïdora');
      return;
    }
    const numAmount = parseFloat(quoteForm.amount);
    if (isNaN(numAmount) || numAmount <= 0) {
      toast.error('Indica un import vàlid per a l\'oferta');
      return;
    }

    setIsSubmittingQuote(true);
    try {
      if (quoteUrl.trim()) {
        let formattedQuoteUrl = quoteUrl.trim();
        if (!formattedQuoteUrl.startsWith('http://') && !formattedQuoteUrl.startsWith('https://')) {
          formattedQuoteUrl = 'https://' + formattedQuoteUrl;
        }
        const linkAttachment: Omit<Attachment, 'id'> = {
          purchaseRequestId: request.id,
          fileName: `🔗 Oferta - ${quoteForm.supplierName.trim()}`,
          storagePath: formattedQuoteUrl,
          downloadURL: formattedQuoteUrl,
          mimeType: 'text/uri-list',
          size: 0,
          category: 'pressupost',
          uploadedByUserId: user.id,
          uploadedByUserName: user.name,
          createdAt: new Date().toISOString(),
          status: 'completed'
        };
        const docRef = await addDoc(collection(db, 'attachments'), linkAttachment);
        setAttachments(prev => [{ id: docRef.id, ...linkAttachment }, ...prev]);
        await updateRequest(request.id, {
          attachmentsCount: attachments.length + 1
        });
      }

      const newQuoteData: Omit<Quote, 'id'> = {
        requestId: request.id,
        supplierId: quoteForm.supplierId,
        supplierName: quoteForm.supplierName.trim(),
        amount: numAmount,
        technicalScore: Number(quoteForm.technicalScore) || 5,
        qualityScore: 0,
        solvedScore: 0,
        deliveryScore: 0,
        economicScore: 0,
        totalScore: Number(quoteForm.technicalScore) || 5,
        justification: quoteForm.justification.trim(),
        isSelected: false
      };

      await addDoc(collection(db, 'quotes'), newQuoteData);
      
      await updateRequest(request.id, {
        quotesCount: quotes.length + 1
      });

      toast.success('Oferta de pressupost registrada');
      setShowAddQuoteModal(false);
      setQuoteForm({
        supplierId: '',
        supplierName: '',
        amount: '',
        technicalScore: 8,
        justification: ''
      });
      setQuoteUrl('');
    } catch (err) {
      console.error("Error guardant pressupost:", err);
      toast.error("Error en guardar l'oferta");
    } finally {
      setIsSubmittingQuote(false);
    }
  };

  // Adjudicar un pressupost
  const handleSelectQuote = async (quote: Quote) => {
    if (!request) return;
    
    setIsProcessing(true);
    try {
      for (const q of quotes) {
        if (q.id === quote.id) {
          if (!q.isSelected) {
            await updateDoc(doc(db, 'quotes', q.id), { isSelected: true });
          }
        } else if (q.isSelected) {
          await updateDoc(doc(db, 'quotes', q.id), { isSelected: false });
        }
      }

      await updateRequest(request.id, {
        supplierId: quote.supplierId || '',
        supplierName: quote.supplierName,
        finalAmount: quote.amount
      });

      activityService.logRequestAction(
        user,
        'quote_selected',
        'Adjudicació de Pressupost',
        { ...request, supplierName: quote.supplierName, finalAmount: quote.amount },
        `S'ha adjudicat la compra al proveïdor "${quote.supplierName}" per un import de ${quote.amount}€.`,
        {
          quoteId: quote.id,
          supplierName: quote.supplierName,
          amount: quote.amount
        }
      );

      toast.success(`Oferta de "${quote.supplierName}" adjudicada amb èxit!`);
    } catch (err) {
      console.error("Error adjudicant oferta:", err);
      toast.error("No s'ha pogut adjudicar l'oferta");
    } finally {
      setIsProcessing(false);
    }
  };

  // Eliminar l'expedient complet (només Superadmin)
  const handleDeleteRequest = async () => {
    if (!request) return;
    if (!confirm(`Estàs segur que vols eliminar definitivament l'expedient ${request.code || request.id}? S'esborraran també els seus documents adjunts i pressupostos. Aquesta acció no es pot desfer.`)) return;

    setIsProcessing(true);
    try {
      await deleteRequest(request.id);
      activityService.logRequestAction(
        user,
        'request_deleted',
        'Eliminació d\'Expedient',
        request,
        `S'ha eliminat l'expedient ${request.code || request.id} amb els seus adjunts i pressupostos.`
      );
      toast.success('Expedient eliminat correctament');
      navigate('/compres');
    } catch (err) {
      console.error("Error eliminant l'expedient:", err);
      toast.error("No s'ha pogut eliminar l'expedient");
      setIsProcessing(false);
    }
  };

  // Eliminar un pressupost
  const handleDeleteQuote = async (quoteId: string) => {
    if (!window.confirm('Vols eliminar aquesta oferta comparativa?')) return;
    try {
      const q = quotes.find(item => item.id === quoteId);
      await deleteDoc(doc(db, 'quotes', quoteId));
      if (q?.isSelected && request) {
        await updateRequest(request.id, {
          supplierName: '',
          supplierId: '',
          finalAmount: undefined,
          quotesCount: Math.max(0, quotes.length - 1)
        });
      }
      toast.success('Oferta eliminada');
    } catch (err) {
      console.error(err);
      toast.error("Error eliminant el pressupost");
    }
  };

  const canApprove = workflowService.canUserApprove(user, request, centerResponsibleEmails);
  const detailItems = getRequestItems(request);
  const approvingCount = activeItems(detailItems).filter(it => !itemsToReject.has(it.id)).length;
  const activeCountDetail = activeItems(detailItems).length;
  const receiptProgress = getReceiptProgress(detailItems);
  const toggleItemToReject = (itemId: string) => setItemsToReject(prev => {
    const next = new Set(prev);
    if (next.has(itemId)) next.delete(itemId); else next.add(itemId);
    return next;
  });
  const canManageQuotes = workflowService.canManageQuotes(user, request);
  const canDeleteAttachment = (file: Attachment) =>
    workflowService.isAdminProfile(user) || file.uploadedByUserId === user.id;
  const eligibleApprovers = request ? workflowService.getEligibleApprovers(request, users, centerResponsibleEmails) : null;
  const isCurrentUserApprover = eligibleApprovers?.users.some(u => u.id === user.id);

  const areaCoordinators = users.filter(u => u.active !== false && (u.hierarchyLevel === 2 || u.role === 'coordinacio') && normalizeAreaId(u.areaId) === normalizeAreaId(request?.areaId));
  const areaCoordinatorsLabel = areaCoordinators.length > 0 
    ? areaCoordinators.map(u => u.name).join(', ') 
    : `Coordinació (${request ? getAreaName(request.areaId) : ''})`;

  const areaDirectors = users.filter(u => u.active !== false && (u.hierarchyLevel === 3 || u.role === 'direccio_area') && normalizeAreaId(u.areaId) === normalizeAreaId(request?.areaId));
  const areaDirectorsLabel = areaDirectors.length > 0 
    ? areaDirectors.map(u => u.name).join(', ') 
    : `Direcció (${request ? getAreaName(request.areaId) : ''})`;

  const financeUsers = users.filter(u => u.active !== false && (u.hierarchyLevel === 4 || u.role === 'finances'));
  const financeLabel = financeUsers.length > 0 
    ? financeUsers.map(u => u.name).join(', ') 
    : "Direcció ADM i Finances";

  const getActionLabel = (status: RequestStatus) => {
    switch (status) {
      case 'pendent_coordinacio': return 'Validar Coordinació';
      case 'pendent_direccio': return 'Validar Direcció';
      case 'pendent_finances': return 'Aprovar Finances';
      case 'aprovada': return 'Emetre Comanda';
      case 'comanda_emesa': return receiptProgress.received > 0 ? 'Registrar Entrega' : 'Confirmar Recepció';
      case 'rebuda': return 'Validar Factura i Tancar';
      case 'esborrany':
      case 'retornada': return 'Tramitar a Coordinació';
      default: return 'Validar';
    }
  };

  return (
    <div className="max-w-6xl mx-auto space-y-10 pb-20 animate-in fade-in duration-700">
      <div className="flex flex-col md:flex-row items-center justify-between gap-6">
        <button onClick={() => navigate(-1)} className="flex items-center gap-2 text-slate-500 hover:text-white transition-colors font-black uppercase text-[10px] tracking-[0.2em]">
          <ArrowLeft size={16} />
          <span>Tornar a la gestió</span>
        </button>

        <div className="flex items-center gap-3">
          <button
            onClick={() => {
              try {
                exportService.generatePurchaseOrderPDF(request, quotes, attachments);
                toast.success('Full de Comanda oficial generada en PDF');
              } catch (err) {
                console.error(err);
                toast.error('Error generant el document PDF');
              }
            }}
            className="btn-secondary py-2 px-4 rounded-xl text-[10px] font-black tracking-widest uppercase flex items-center gap-2 border-brand-primary/30 text-brand-primary hover:bg-brand-primary/10 transition-all shadow-lg"
            title="Descarregar Full de Comanda Oficial en PDF amb signatures"
          >
            <Download size={14} />
            <span>Full de Comanda (PDF)</span>
          </button>
          {user.role === 'superadmin' && (
            <button
              onClick={handleDeleteRequest}
              disabled={isProcessing}
              className="btn-secondary py-2 px-4 rounded-xl text-[10px] font-black tracking-widest uppercase flex items-center gap-2 border-rose-500/30 text-rose-400 hover:bg-rose-500/10 transition-all shadow-lg disabled:opacity-50"
              title="Eliminar definitivament l'expedient (només Superadmin)"
            >
              <Trash2 size={14} />
              <span>Eliminar</span>
            </button>
          )}
          <StatusBadge status={request.status} className="px-6 py-2 rounded-xl text-[10px] font-black tracking-[0.2em] shadow-2xl border text-base" />
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-10">
        {/* Detalls Principals */}
        <div className="lg:col-span-2 space-y-10">
          <div className="card overflow-hidden">
            <div className="p-8 md:p-10 border-b border-white/[0.05] bg-white/[0.01] relative overflow-hidden">
              <div className="absolute top-0 right-0 w-80 h-80 bg-brand-primary/5 blur-[100px] -mr-40 -mt-40 rounded-full"></div>
              <div className="flex flex-col md:flex-row justify-between items-start gap-8 relative z-10">
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="px-3 py-1 rounded-lg bg-brand-primary/10 border border-brand-primary/20 text-brand-primary font-black uppercase text-[10px] tracking-widest">
                      {request.code || request.id}
                    </span>
                    <span className={cn("px-3 py-1 rounded-lg border text-[10px] font-black uppercase tracking-widest", urgencyConfig.color)}>
                      Urgència: {urgencyConfig.label}
                    </span>
                  </div>
                  <h1 className="text-2xl md:text-3xl font-black text-white tracking-tight leading-snug max-w-xl">
                    {request.itemDescription || 'Sol·licitud de compra'}
                  </h1>
                  <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-slate-400">
                    <span className="flex items-center gap-1.5">
                      <Building2 size={14} className="text-brand-primary" />
                      <strong className="text-white">Àrea:</strong> {request.areaId ? getAreaName(request.areaId) : 'Sense àrea'}
                    </span>
                    <span className="flex items-center gap-1.5">
                      <MapPin size={14} className="text-brand-primary" />
                      <strong className="text-white">Destí:</strong> {destinationCenterName}
                    </span>
                  </div>
                </div>

                <div className="text-left md:text-right shrink-0">
                  <p className="text-[10px] font-black text-slate-500 uppercase tracking-[0.3em] mb-2">
                    {request.finalAmount ? "Import Adjudicat / Definitiu" : "Import Estimat"}
                  </p>
                  <p className="text-4xl md:text-5xl font-black text-white tracking-tighter">
                    {((request.finalAmount ?? request.estimatedAmount) || 0).toLocaleString()} <span className="text-2xl text-brand-primary/50">€</span>
                  </p>
                  {request.supplierName && (
                    <div className="flex items-center md:justify-end gap-2 mt-2">
                      <CheckCircle2 size={14} className="text-brand-primary" />
                      <span className="text-xs font-bold text-brand-primary truncate max-w-xs">{request.supplierName}</span>
                    </div>
                  )}
                  {request.productUrl && (
                    <div className="flex items-center md:justify-end gap-2 mt-1">
                      <ExternalLink size={12} className="text-sky-400" />
                      <a 
                        href={request.productUrl} 
                        target="_blank" 
                        rel="noopener noreferrer" 
                        className="text-xs font-bold text-sky-400 hover:underline truncate max-w-xs inline-flex items-center gap-1"
                      >
                        <span>Enllaç del producte</span>
                      </a>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Graella de tots els camps de la sol·licitud */}
            <div className="p-8 md:p-10 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 relative">
              {/* 1. Centre de Destí */}
              <div className="p-4 bg-white/[0.02] border border-white/5 rounded-2xl space-y-1.5">
                <p className="text-[10px] font-black text-slate-500 uppercase tracking-wider flex items-center gap-2">
                  <MapPin size={13} className="text-brand-primary" /> Centre de Destí
                </p>
                <p className="text-sm font-bold text-slate-200">{destinationCenterName}</p>
                <p className="text-[10px] text-slate-500">Ubicació física o servei destinatari</p>
              </div>

              {/* Lloc de recepció i persona receptora */}
              <div className="p-4 bg-white/[0.02] border border-white/5 rounded-2xl space-y-1.5">
                <p className="text-[10px] font-black text-slate-500 uppercase tracking-wider flex items-center gap-2">
                  <MapPin size={13} className="text-brand-primary" /> Lloc de Recepció
                </p>
                <p className="text-sm font-bold text-slate-200">{request.deliveryCenterName || destinationCenterName}</p>
                <p className="text-[10px] text-slate-500 break-all">
                  {request.receiverEmail ? `Ho rebrà: ${request.receiverEmail}` : 'Sense persona receptora indicada'}
                </p>
              </div>

              {/* 2. Imputació Contable / Projecte */}
              <div className="p-4 bg-white/[0.02] border border-white/5 rounded-2xl space-y-1.5">
                <p className="text-[10px] font-black text-slate-500 uppercase tracking-wider flex items-center gap-2">
                  <Building2 size={13} className="text-brand-primary" /> Imputació Contable
                </p>
                <p className="text-sm font-bold text-slate-200">{request.projectId || 'Sense projecte assignat'}</p>
                <p className="text-xs font-black text-brand-primary tracking-wider">{request.analyticCode || 'Sense codi analític'}</p>
              </div>

              {/* 3. Categoria i Subcategoria */}
              <div className="p-4 bg-white/[0.02] border border-white/5 rounded-2xl space-y-1.5">
                <p className="text-[10px] font-black text-slate-500 uppercase tracking-wider flex items-center gap-2">
                  <Tag size={13} className="text-brand-primary" /> Categoria de Compra
                </p>
                <p className="text-sm font-bold text-slate-200">{categoryLabel}</p>
                <p className="text-[10px] text-slate-400">{subcategoryLabel}</p>
              </div>

              {/* 4. Nivell d'Urgència & Termini */}
              <div className="p-4 bg-white/[0.02] border border-white/5 rounded-2xl space-y-1.5">
                <p className="text-[10px] font-black text-slate-500 uppercase tracking-wider flex items-center gap-2">
                  <Calendar size={13} className="text-brand-primary" /> Horitzó Temporal
                </p>
                <p className="text-sm font-bold text-slate-200">
                  {request.deadline ? new Date(request.deadline).toLocaleDateString('ca-ES') : 'Sense data límit'}
                </p>
                <p className="text-[10px] text-slate-500">
                  Prioritat: <span className="font-bold text-slate-300 capitalize">{request.urgency || 'mitjana'}</span>
                </p>
              </div>

              {/* 5. Control de 3 Pressupostos */}
              <div className="p-4 bg-white/[0.02] border border-white/5 rounded-2xl space-y-1.5">
                <p className="text-[10px] font-black text-slate-500 uppercase tracking-wider flex items-center gap-2">
                  <FileCheck size={13} className="text-brand-primary" /> Requisit 3 Pressupostos
                </p>
                <p className={cn(
                  "text-xs font-black uppercase tracking-wider",
                  request.requiresThreeQuotes 
                    ? quotes.length >= 3 ? "text-emerald-400" : "text-amber-400" 
                    : "text-slate-400"
                )}>
                  {request.requiresThreeQuotes ? "Obligatori (>= 5.000€)" : "Compra Directa"}
                </p>
                <p className="text-[10px] text-slate-500">
                  {quotes.length} {quotes.length === 1 ? 'oferta afegida' : 'ofertes afegides'}
                </p>
              </div>

              {/* 6. Proveïdor & Enllaç Web */}
              <div className="p-4 bg-white/[0.02] border border-white/5 rounded-2xl space-y-1.5">
                <p className="text-[10px] font-black text-slate-500 uppercase tracking-wider flex items-center gap-2">
                  <CreditCard size={13} className="text-brand-primary" /> Proveïdor Proposat
                </p>
                <p className="text-sm font-bold text-slate-200 truncate">
                  {request.supplierName || 'No proposat inicialment'}
                </p>
                {request.productUrl ? (
                  <a 
                    href={request.productUrl} 
                    target="_blank" 
                    rel="noopener noreferrer" 
                    className="text-[10px] text-sky-400 hover:underline flex items-center gap-1 truncate font-medium"
                  >
                    <ExternalLink size={10} /> Enllaç al producte / catàleg
                  </a>
                ) : (
                  <p className="text-[10px] text-slate-500">Sense enllaç de producte</p>
                )}
              </div>

              {/* Secció Sol·licitant i Creador */}
              <div className="col-span-full grid grid-cols-1 md:grid-cols-2 gap-6 pt-2">
                <div className="p-4 rounded-2xl bg-[#0b0f19] border border-white/5 space-y-1">
                  <p className="text-[9px] font-black text-slate-500 uppercase tracking-widest flex items-center gap-2">
                    <UserIcon size={12} className="text-brand-primary" /> Persona Sol·licitant
                  </p>
                  <p className="text-xs font-bold text-white tracking-tight">{request.requestingTechnicianName || 'No assignat'}</p>
                  <p className="text-[10px] text-slate-500 font-medium">{request.requestingTechnicianEmail || 'N/A'}</p>
                </div>
                <div className="p-4 rounded-2xl bg-[#0b0f19] border border-white/5 space-y-1">
                  <p className="text-[9px] font-black text-slate-500 uppercase tracking-widest flex items-center gap-2">
                    <History size={12} className="text-brand-primary" /> Registrat al sistema per
                  </p>
                  <p className="text-xs font-bold text-slate-300 tracking-tight">{request.createdByUserName || 'Usuari'}</p>
                  <p className="text-[10px] text-slate-500 font-medium">
                    {request.createdByUserEmail || 'N/A'} • {request.createdAt ? new Date(request.createdAt).toLocaleDateString('ca-ES') : ''}
                  </p>
                </div>
              </div>

              {/* Memòria Justificativa */}
              <div className="col-span-full space-y-3 pt-6 border-t border-white/[0.05]">
                <p className="text-[10px] font-black text-slate-500 uppercase tracking-[0.2em] flex items-center gap-2">
                  <FileText size={13} className="text-brand-primary" /> Memòria Justificativa de la Despesa
                </p>
                <div className="relative p-5 bg-white/[0.01] rounded-2xl border border-white/[0.04]">
                  <p className="text-xs md:text-sm text-slate-300 leading-relaxed italic whitespace-pre-wrap">
                    {request.justification ? `"${request.justification}"` : 'Sense memòria justificativa especificada pel sol·licitant.'}
                  </p>
                </div>
              </div>
            </div>
          </div>

          {/* Articles de la sol·licitud (aprovació parcial i recepció per article) */}
          <RequestItemsSection
            request={request}
            selectable={canApprove && isApprovalPhase}
            rejectedIds={itemsToReject}
            onToggle={toggleItemToReject}
          />

          {/* Cadena de Validacions i Comentaris Jeràrquics */}
          <RequestValidationChain
            request={request}
            getAreaName={getAreaName}
            areaCoordinatorsLabel={areaCoordinatorsLabel}
            areaDirectorsLabel={areaDirectorsLabel}
            financeLabel={financeLabel}
          />

          {/* Documents Adjunts Reals */}
          <RequestAttachmentsSection
            attachments={attachments}
            loadingAttachments={loadingAttachments}
            showAddLinkModal={showAddLinkModal}
            setShowAddLinkModal={setShowAddLinkModal}
            linkForm={linkForm}
            setLinkForm={setLinkForm}
            isSubmittingLink={isSubmittingLink}
            handleAddExternalLink={handleAddExternalLink}
            handleDeleteAttachment={handleDeleteAttachment}
            canDeleteAttachment={canDeleteAttachment}
          />

          {/* Secció 3 Pressupostos Reals (Només si > 5000€) */}
          {request.requiresThreeQuotes && (
            <RequestQuotesSection
              quotes={quotes}
              loadingQuotes={loadingQuotes}
              canManageQuotes={canManageQuotes}
              isProcessing={isProcessing}
              setShowAddQuoteModal={setShowAddQuoteModal}
              handleSelectQuote={handleSelectQuote}
              handleDeleteQuote={handleDeleteQuote}
            />
          )}

          {/* Fil de comentaris de l'expedient */}
          <RequestCommentsSection
            comments={comments}
            loading={loadingComments}
            user={user}
            onSend={handleSendComment}
            onDelete={handleDeleteComment}
          />

          {/* Historial d'Auditoria i Traçabilitat de la Sol·licitud */}
          <RequestAuditHistory requestLogs={requestLogs} loadingLogs={loadingLogs} />
        </div>

        {/* Barra Lateral */}
        <div className="space-y-10">
          <RequestSignatureFlow
            request={request}
            financeLabel={financeLabel}
            areaDirectorsLabel={areaDirectorsLabel}
            areaCoordinatorsLabel={areaCoordinatorsLabel}
          />

          <div className="card p-8">
             <h4 className="text-[10px] font-black text-slate-500 uppercase tracking-[0.3em] mb-6 flex items-center gap-3">
              <MessageSquare size={18} className="text-brand-primary" /> Observacions i Validació
            </h4>

            {/* Caixa Informativa d'Aprovadors Designats segons Jerarquia i Àrea */}
            {eligibleApprovers && request.status !== 'tancada' && request.status !== 'rebutjada' && (
              <EligibleApproversBox
                eligibleApprovers={eligibleApprovers}
                isCurrentUserApprover={isCurrentUserApprover}
                canApprove={canApprove}
                user={user}
                request={request}
                getAreaName={getAreaName}
              />
            )}

            {/* Comentaris i Observacions Prèvies de la Jerarquia */}
            <ValidationCommentsList validationComments={validationComments} />

            <div className="space-y-6">
              <div>
                <label className="text-[10px] font-black uppercase tracking-wider text-slate-400 block mb-2">
                  Afegir comentari o observació a la teva validació:
                </label>
                <textarea 
                  className="input-field text-xs min-h-[110px]" 
                  placeholder="Escriu una nota interna, justificació o motiu d'esmena..."
                  value={comment}
                  onChange={e => setComment(e.target.value)}
                />
              </div>
              {canApprove ? (
                <div className="space-y-4">
                  <div className="flex gap-3 mt-4">
                    {request.status !== 'tancada' && request.status !== 'rebutjada' && (
                      <>
                        <button 
                          disabled={isProcessing}
                          onClick={() => handleAction('return')} 
                          className="btn-secondary flex-1 py-3 text-[10px] font-black uppercase tracking-widest border-red-500/20 text-red-500 hover:bg-red-500/10 disabled:opacity-50"
                        >
                          Retornar
                        </button>
                        <button 
                          disabled={isProcessing}
                          onClick={() => handleAction('approve')} 
                          className="btn-primary flex-1 py-3 text-[10px] font-black uppercase tracking-widest disabled:opacity-50 flex items-center justify-center gap-2"
                        >
                          {isProcessing && <Loader2 size={14} className="animate-spin" />}
                          {getActionLabel(request.status)}
                          {isApprovalPhase && itemsToReject.size > 0 && ` (${approvingCount}/${activeCountDetail})`}
                        </button>
                      </>
                    )}
                  </div>
                  {request.status !== 'tancada' && request.status !== 'rebutjada' && (
                    <button 
                      disabled={isProcessing}
                      onClick={() => handleAction('reject')} 
                      className="w-full py-2 text-[9px] font-black text-slate-600 hover:text-red-500 uppercase tracking-widest transition-colors"
                    >
                      Rebutjar definitivament
                    </button>
                  )}
                </div>
              ) : request.status !== 'tancada' && request.status !== 'rebutjada' ? (
                <div className="p-4 bg-white/[0.01] border border-white/5 rounded-2xl flex items-center gap-3">
                  <div className="p-2 bg-white/5 rounded-lg text-slate-600 shrink-0">
                    <Clock size={16} />
                  </div>
                  <p className="text-[10px] font-black text-slate-500 uppercase tracking-widest leading-relaxed">
                    Esperant validació de: <span className="text-brand-primary">{eligibleApprovers?.roleName || STATUS_LABELS[request.status]?.label}</span>
                  </p>
                </div>
              ) : (
                <div className="p-6 bg-white/[0.01] border border-white/5 rounded-2xl flex items-center gap-4">
                  <div className="p-2 bg-white/5 rounded-lg text-slate-600">
                    <CheckCircle size={16} />
                  </div>
                  <p className="text-[10px] font-black text-slate-500 uppercase tracking-widest">
                    Expedient finalitzat
                  </p>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Modal Afegir Oferta Comparativa */}
      {showAddQuoteModal && (
        <AddQuoteModal
          suppliers={suppliers}
          quoteForm={quoteForm}
          setQuoteForm={setQuoteForm}
          quoteUrl={quoteUrl}
          setQuoteUrl={setQuoteUrl}
          isSubmittingQuote={isSubmittingQuote}
          onSubmit={handleAddQuote}
          onClose={() => setShowAddQuoteModal(false)}
        />
      )}

      {/* Modal Emissió Formal de Comanda */}
      {showEmitOrderModal && (
        <EmitOrderModal
          suppliers={suppliers}
          orderItems={orderItems}
          setOrderItems={setOrderItems}
          adjudicatedAmount={hasItems(request) && activeCountDetail > 1 ? request.finalAmount : undefined}
          orderNotes={orderNotes}
          setOrderNotes={setOrderNotes}
          centers={centers}
          delivery={orderDelivery}
          setDelivery={setOrderDelivery}
          totalOverride={orderTotalOverride}
          setTotalOverride={setOrderTotalOverride}
          isProcessing={isProcessing}
          onSubmit={handleConfirmEmitOrder}
          onCreateSupplier={handleCreateSupplierFromOrder}
          onClose={() => setShowEmitOrderModal(false)}
        />
      )}

      {/* Modal de Recepció (total o parcial) */}
      {showReceiveModal && (
        <ReceiveItemsModal
          items={detailItems}
          isProcessing={isProcessing}
          onSubmit={handleConfirmReception}
          onClose={() => setShowReceiveModal(false)}
        />
      )}
    </div>
  );
}

