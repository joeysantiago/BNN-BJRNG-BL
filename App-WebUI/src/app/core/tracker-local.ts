import { TrackerData, TrackerFlow, TrackerOp, TrackerTxn, TrackerTxnRequest } from './models/tracker.model';

/** What a typed-in transaction counts towards, as the server works it out (TrackerTransactionService.Apply): income, a card purchase, an EMI or a spend. */
function flowOf(request: TrackerTxnRequest): TrackerFlow {
  if (request.type === 'credit')
    return request.category === 'salary' ? 'salary' : 'income';
  return request.method === 'creditCard' ? 'cardSpend' : request.category === 'emi' ? 'emi' : 'spend';
}

/** The fields of a typed-in transaction on a transaction, so the screens show it before the server has seen it. */
function fill(t: TrackerTxn, request: TrackerTxnRequest): TrackerTxn {
  return { ...t, at: request.at, note: request.note, amount: request.amount, category: request.category, type: request.type, method: request.method, merchant: request.merchant?.trim() || null, flow: t.flowEdited ? t.flow : flowOf(request) };
}

function change(data: TrackerData, id: number | null | undefined, how: (t: TrackerTxn) => TrackerTxn): TrackerData {
  return { ...data, txns: data.txns.map((t) => (t.id === id ? how(t) : t)) };
}

/**
 * Applies one saved change to the data on the device, the way the server will when it syncs, so every screen shows it at once. What the server works out
 * from the whole history (pairs, cards, loans, rules, duplicates) is not repeated here: it arrives with the next sync.
 */
export function applyOp(data: TrackerData, op: TrackerOp, now: string): TrackerData {
  const request = op.request;
  switch (op.kind) {
    case 'add':
      return !request ? data : { ...data, txns: [...data.txns, fill({ id: op.tempId ?? 0, at: '', note: '', amount: 0, edited: false, category: '', createdAt: now, flow: 'spend', type: 'debit', confidence: 100, ref: null, flowEdited: false, kind: null, dupOf: null, isRecurring: false, typeGuessed: false, loanId: null, method: 'bank', pairId: null, source: 'manual', status: 'confirmed', account: null, sms: null, bankCode: null, merchant: null, accountId: null, confirmedBy: null, dupWhy: null }, request)] };
    case 'edit':
      return !request ? data : change(data, op.id, (t) => ({ ...fill(t, request), edited: true, typeGuessed: false, status: t.status === 'pending' ? 'confirmed' : t.status }));
    case 'remove':
      return { ...data, txns: data.txns.filter((t) => t.id !== op.id) };
    case 'act':
      return change(data, op.id, (t) => (op.action === 'not-duplicate' ? { ...t, status: 'pending', dupOf: null, dupWhy: null } : { ...t, status: op.action === 'ignore' ? 'ignored' : 'confirmed' }));
    case 'category':
      return change(data, op.id, (t) => ({ ...t, category: op.category ?? t.category, edited: true }));
    case 'flow':
      return change(data, op.id, (t) => ({ ...t, flow: op.flow ?? t.flow, flowEdited: true }));
    case 'label':
      return { ...data, accounts: data.accounts.map((a) => (a.id === op.id ? { ...a, label: op.label?.trim() || null } : a)) };
    case 'details':
      return op.owner ? { ...data, owner: op.owner } : data;
    case 'settings':
      return op.settings ? { ...data, settings: op.settings } : data;
    case 'alerts-read':
      return { ...data, alerts: data.alerts.map((a) => ({ ...a, read: true })) };
    case 'tracking':
      return { ...data, tracking: op.action === 'pause' ? { ...data.tracking, state: 'paused' } : op.action === 'revoke' ? { since: null, state: 'permission' } : { since: data.tracking.since ?? now, state: 'enabled' } };
    default:
      return data;
  }
}
