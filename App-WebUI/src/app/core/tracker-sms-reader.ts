import { TRACKER_MERCHANTS, TRACKER_MERCHANT_SENDERS, TRACKER_SENDER_RULES } from './tracker-sms-data';
import { TrackerSettings, TrackerSmsRead, TrackerImportSms, TrackerMerchantFound, TrackerMethod, TrackerOwner, TrackerParsedSms, TrackerTxn, TrackerType } from './models/tracker.model';

/**
 * Reads one bank or UPI SMS on the phone, with the rules of the server (TrackerSmsReader of the API, which has the rules of the prototype): the sender, the OTP,
 * offer and failed-payment filters, then the amount, direction, method, account, reference, date and merchant, the category, the flow and how sure it is. A
 * transaction read here shows on the phone at once; the server reads the same message again when the user uploads, and its work on the whole history (pairs,
 * cards, loans, the user's own category rules, duplicates across messages) arrives with the next sync.
 */
const DAY = 864e5;
const WINDOW = 10 * 60e3;
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const STOP = String.raw`(?=\s+(?:on\b|via\b|using\b|ref|upi\b|is\b|has\b|from\b|with\b|avl|info\b|\()|\s*[.,(:;]|\s*$)`;
const rx = (source: string, flags = 'i'): RegExp => new RegExp(source, flags);
const words = (list: string): RegExp => rx(String.raw`\b(?:${list})\s+([A-Za-z0-9][A-Za-z0-9&'\-\/ ]{1,45}?)` + STOP, 'gi');

const AMOUNT = rx(String.raw`(?:rs\.?|inr|₹)\s*([\d,]+(?:\.\d{1,2})?)`);
const TIME = rx(String.raw`\b(\d{1,2}):(\d{2})(?::\d{2})?\s*(am|pm)?\b`);
const SENDER = rx(String.raw`^(?:[A-Z]{2}-)?([A-Z0-9]{6})(?:-([TSPG]))?$`);
const BAD_WORD = rx(String.raw`\b(a\/c|acct|account|bank)\b`);
const VPA = rx(String.raw`(?:vpa|upi id|to|from|by)\s*[:\-]?\s*([a-z0-9][a-z0-9._-]{1,40}@[a-z][a-z0-9]{1,20})`);
const P2M = rx(String.raw`UPI\/P2[MA]\/\d+\/([A-Za-z0-9 &.'-]{2,40}?)(?=\s*[.,\/]|\s+ref|\s+not you\b|\s*$)`);
const LOAN_IN = rx(String.raw`@yescred\b|_yesc\b`);
const CARD_ISSUER = rx(String.raw`\bto (?:slice|one ?card)\b`);
const TAX_REFUND = rx(String.raw`\bitdtax\b|\bincome ?tax refund\b|\bit refund\b`);
const FUTURE = rx(String.raw`\bwill be \w+|\bdebited on holidays\b`, 'gi');
const PAYEE = rx(String.raw`;\s*([A-Za-z][A-Za-z .&'-]{1,40}?)\s+credited\b`);
const SALARY = rx(String.raw`\bsalary\b|\bsal\b|payroll`);
const CARD = rx(String.raw`credit card|\bavl\.?\s*(?:limit|lmt)\b`);
const BBPS = rx(String.raw`\bbbps\b|bharat bill`);
const LOAN_WORD = rx(String.raw`\bemi\b|\bloan\b`);
const SALARY_NEFT = rx(String.raw`\bNEFT-[A-Z0-9]+-([A-Z]+)\b`);
const ECHO = rx(String.raw`\bNEFT money transfer\b.*\bcredited to\b`);
const BENEFICIARY = rx(String.raw`credited to the beneficiary account`);
const BALANCE_NOTICE = rx(String.raw`available bal(?:ance)? in .*?\b(?:as )?on\b|passbook balance`);
const TIMED_MERCHANT = rx(String.raw`\d{1,2}:\d{2}:\d{2}(?:\s*IST)?\s+([A-Za-z0-9*][A-Za-z0-9&'*.\- ]{1,30}?)\s+Avl\b`, 'gi');
const UPI_DASH = rx(String.raw`\bUPI-\d{6,}-([A-Za-z][A-Za-z0-9&' .]{0,30}?)(?=\.\s|\.?$|\s+to dispute)`, 'gi');
const JUMBO = rx(String.raw`insta ?jumbo ?loan .*?total rs\.?\s*([\d,]+(?:\.\d{1,2})?)`);
const EMI_CONVERT = rx(String.raw`\bconverted (?:in)?to (?:\d+ )?emis?\b|\bemi conversion\b|\bemi converted\b`);
const CARD_EMI = rx(String.raw`\bemi\b.{0,80}?\b(?:billed|charged|posted)\b|\bemi (?:instal{1,2}ment|billed)\b`);
const CARD_BILL = rx(String.raw`\bcred ?club\b|cred\.club|@cred\b|credit card (?:bill|payment)|towards (?:your )?(?:[a-z]+ )*credit card|\bto (?:[a-z]+ )*credit card`);
const CARD_PAYMENT_IN = rx(String.raw`payment of (?:rs\.?|inr)\s*[\d,.]+ (?:has been |is )?received (?:on|towards|for) your|received towards your .*credit card|\brepayment of (?:rs\.?|inr)\s*[\d,.]+ received|payment of (?:rs\.?|inr)\s*[\d,.]+.{0,40}?was credited to your (?:credit )?card|payment of (?:rs\.?|inr)\s*[\d,.]+ for your .{0,20}?credit card has been (?:successfully )?processed`);
const EMI = rx(String.raw`\bumrn\b|\bemi\b|\bnach\b|\becs\b|\bach\b|\bloan\b|\bsi\b|standing instruction|\bauto ?-?debit|\bautopay\b|\be-?mandate\b|\bmandate\b`);
const MANDATE = rx(String.raw`^(?:si|ach\s*d|nach(?:\s*dr?)?|ecs(?:\s*dr)?)\b[\s-]*(?:for\s+)?`);
const INFO = rx(String.raw`\binfo:?\s*(?:upi|pos|imps|neft|ach\s*d|nach\s*dr?|ecs)?[-\/\s]*([A-Za-z][A-Za-z0-9&'. ]{1,40}?)(?=\s*-|\s+umrn\b|\.\s|\s*\.?$|\s+avl|\s*\()`, 'gi');
const DATED_MERCHANT = rx(String.raw`\bon\s+\d{1,2}[-\/ ]?(?:[a-z]{3,9}|\d{1,2})[-\/ ,]?\s?\d{2,4}(?:\s*(?:at\s+)?\d{1,2}:\d{2}(?::\d{2})?(?:\s*[ap]m)?)?\s+(?:on|at)\s+([A-Za-z0-9][A-Za-z0-9&'\-\/ ]{1,45}?)` + STOP, 'gi');
const ACCOUNT = rx(String.raw`(?:a\/c|acct|account|\bacc?\b|card)(?:\s*no\.?|\s*number)?\s*(?:ending(?:\s*with)?\s*)?(?:[x*.]+\s?)?(\d{3,6})\b`);
const BALANCE = rx(String.raw`\b(?:avl|avb|avbl|avlbl|available|total)\.?\s*(?:bal(?:ance)?|lmt|limit|amt|amount)\.?\s*(?:is\s*)?[:\-]?\s*(?:(?:rs\.?|inr|₹)\s*)?[\d,]+(?:\.\d{1,2})?(?:\s*(?:cr|dr)\b)?|\bbal\s*(?:rs\.?|inr|₹)\s*[\d,]+(?:\.\d{1,2})?`, 'gi');
const BALANCE_ONE = rx(BALANCE.source);
const NOTICE = rx(String.raw`\bis due (?:on|by)\b|\bdue (?:on|date)\b|statement (?:is sent|has been generated|is generated|generated)|e-?statement|min(?:imum)? (?:amt|amount) due|ignore if paid|\bapplication\b|re-?kyc|details are missing|process of adding|limit options|maintenance|loan facility|loan is boarded|\brequest\b|increasing the limit|mandate|has been assigned|\breminder\b|\btotal cash ?back\b|\bcredit limit\b|\bstatement:|\b(?:total|amount|amt|min\.?) due\b|\bpay by\b`);
const OTP_WORD = rx(String.raw`\b(otp|one[- ]time password|verification code|security code|auth(?:entication)? code)\b`);
const DONE = rx(String.raw`\b(debited|credited|withdrawn|spent|deposited|has been (?:paid|sent|received))\b`);
const TRANSACTION = rx(String.raw`\b(debited|credited|spent|withdrawn|deposited|sent|paid|received|refund(?:ed)?)\b`);
const AMOUNT_ALT = rx(String.raw`\b(?:debited|credited)\s+(?:by|with|for)\s+(?:rs\.?|inr|₹)?\s*([\d,]+(?:\.\d{1,2})?)`);
const CREDIT = rx(String.raw`\b(credited|received|deposited|refund(?:ed)?|reversed|added to)\b`);
const FAILED = rx(String.raw`\b(failed|declined|unsuccessful|not successful|could not be (?:processed|completed)|cannot process)\b`);
const SETTLED_REFUND = rx(String.raw`\b(?:has been|is|was|were)\s+(?:credited|refunded|reversed)\b|\breversed to\b`);
const DEBIT = rx(String.raw`\b(debited|spent|sent|paid|withdrawn|deducted|purchase|payment of|transferred to|billed)\b`);
const BAD_MERCHANT = rx(String.raw`^(a\/c|ac\b|acct|account|your|you\b|the\b|card|upi\b|neft|imps|rtgs|xx|rs\b|rs\d|inr|date\b|txn|\d)`);
const PROMOTION = rx(String.raw`\b(offers?|cashback|discount|win|won|congratulations|pre-?approved|apply now|click|limited (?:period|time)|voucher|upto|sale|hurry|exclusive)\b`);
const DATES = [rx(String.raw`\b(\d{1,2})[-\/ ]?([A-Za-z]{3})[a-z]*[-\/ ,]?(\d{2,4})\b`), rx(String.raw`\b(\d{1,2})[-\/](\d{1,2})[-\/](\d{2,4})\b`), rx(String.raw`\b(\d{4})-(\d{2})-(\d{2})\b`)];
const REFERENCES = [rx(String.raw`UPI\/P2[MA]\/(\d{6,22})\/`), rx(String.raw`\b(?:upi\s*)?ref(?:erence)?\.?\s*(?:no\.?|number|#|id)?\s*[:.#-]?\s*([A-Z0-9]{6,22})\b`), rx(String.raw`\b(?:txn|transaction)\s*(?:id|no\.?)\s*[:#-]?\s*([A-Z0-9]{6,22})\b`), rx(String.raw`\butr\s*(?:no\.?)?\s*[:#-]?\s*([A-Z0-9]{6,22})\b`), rx(String.raw`\bUPI\s*:\s*(\d{12})\b`)];
const MERCHANTS = TRACKER_MERCHANTS.map((m) => ({ ...m, regex: rx(m.pattern) }));

const blank = (text: string, regex: RegExp): string => text.replace(regex, (m) => ' '.repeat(m.length));
const num = (text: string): number => Number(text.replace(/,/g, ''));
const year = (text: string): number => (text.length === 2 ? 2000 + Number(text) : Number(text));
const last4 = (digits: string): string => digits.slice(-Math.min(4, digits.length));
const titleCase = (text: string): string => text.trim().toLowerCase().split(/\s+/).filter((w) => w).map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');
const mentions = (body: string, names: string[]): boolean => names.some((n) => n.trim() && rx(String.raw`\b(?:mr\.?\s+)?${n.trim().split(/\s+/).map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join(String.raw`\s+`)}\b`).test(body));
const ownHandle = (body: string, mobile: string): boolean => {
  const digits = mobile.replace(/\D/g, '');
  return digits.length >= 4 && rx(String.raw`(?:\b${digits}|[*x]+${digits.slice(-4)})(?:@|_)`).test(body);
};
const safeDate = (y: number, m: number, d: number): Date | null => (m >= 1 && m <= 12 && d >= 1 && y >= 2000 && y <= 2100 && d <= new Date(y, m, 0).getDate() ? new Date(y, m - 1, d) : null);

/** The text of a message as the server keeps it: white space made single, trimmed. */
export const trackerSmsBody = (body: string): string => (body ?? '').replace(/\s+/g, ' ').trim();

/** The header and kind of a sender ("AD-HDFCBK-S" is HDFCBK, kind S; a bare "HDFCBK" is kind T), or null when it is not a header. */
export function parseSender(sender: string): { code: string; kind: string } | null {
  const m = SENDER.exec(sender.trim());
  return m ? { code: m[1].toUpperCase(), kind: (m[2] ?? 'T').toUpperCase() } : null;
}

/** A pasted SMS often comes without its sender: the bank named in the text stands in for it (AD-HDFCBK-S for "HDFC Bank"). */
function guessSender(body: string): string {
  const hit = Object.entries(TRACKER_SENDER_RULES).find(([, s]) => body.toLowerCase().includes(s.name.replace(/ Bank$/, '').toLowerCase()));
  return hit ? `AD-${hit[0]}-S` : '';
}

function method(body: string): TrackerMethod {
  if (/\batm\b/i.test(body) && /withdra/i.test(body))
    return 'atm';
  if (/\b(upi|vpa)\b|@[a-z]{2,}/i.test(body))
    return 'upi';
  if (/credit card/i.test(body))
    return 'creditCard';
  if (/debit card/i.test(body))
    return 'debitCard';
  if (/\bcard\b/i.test(body))
    return 'card';
  if (/\b(neft|imps|rtgs)\b/i.test(body))
    return /\bneft\b/i.test(body) ? 'neft' : /\bimps\b/i.test(body) ? 'imps' : 'rtgs';
  return /net ?banking/i.test(body) ? 'netBanking' : 'bank';
}

function lookup(text: string): TrackerMerchantFound | null {
  const hit = MERCHANTS.find((m) => m.regex.test(text));
  return hit ? { name: hit.name, raw: null, kind: hit.kind, known: true, person: false, category: hit.category } : null;
}

function firstGood(regex: RegExp, body: string): string | null {
  for (const match of body.matchAll(regex)) {
    const candidate = (match[1] ?? '').trim();
    if (candidate.length > 1 && !BAD_MERCHANT.test(candidate) && !BAD_WORD.test(candidate))
      return candidate;
  }
  return null;
}

function extractMerchant(body: string, type: TrackerType, how: TrackerMethod): TrackerMerchantFound {
  const none: TrackerMerchantFound = { name: null, raw: null, kind: null, known: false, person: false, category: null };
  if (how === 'atm')
    return { ...none, name: 'ATM', category: 'cash', known: true };
  let raw: string | null = null;
  let vpa: string | null = null;
  const p2m = P2M.exec(body);
  const upiId = VPA.exec(body);
  const payee = type === 'debit' ? PAYEE.exec(body) : null;
  if (payee)
    raw = payee[1].trim();
  else if (p2m)
    raw = p2m[1].trim();
  else if (upiId)
    raw = vpa = upiId[1];
  else
    for (const regex of type === 'credit' ? [words('from|by'), words('at'), words('for'), words('to|towards')] : [UPI_DASH, TIMED_MERCHANT, DATED_MERCHANT, words('at'), INFO, words('to|towards'), words('for')])
      if ((raw = firstGood(regex, body)) !== null)
        break;
  if (raw !== null) {
    const named = raw.replace(MANDATE, '');
    raw = named.length > 1 ? named : null;
  }
  const known = raw !== null ? lookup(raw) : null;
  if (known)
    return { ...known, raw };
  if (vpa !== null) {
    const parts = vpa.split('@')[0].replace(/\d+/g, ' ').split(/[._\-\s]+/).filter((w) => w.length > 1);
    return parts.length ? { ...none, name: titleCase(parts.join(' ')), raw, category: 'transfer', person: true } : { ...none, raw };
  }
  if (raw === null)
    return none;
  const clean = raw.replace(/\s{2,}/g, ' ').trim();
  const business = /\b(pvt|ltd|llp|limited|store|stores|mart|general|services|enterprises|traders|shop|medical|bill|electricity|recharge|restaurant|cafe|hotel)\b/i.test(clean);
  const person = !business && ['upi', 'neft', 'imps', 'rtgs', 'bank'].includes(how) && /^[A-Za-z]+(?: [A-Za-z]+){1,2}$/.test(clean);
  return { ...none, name: titleCase(clean), raw, category: person ? 'transfer' : null, person };
}

/** The date and time written in the message (the phone's time), or the time it arrived when there is none or it is not plausible. */
function parseDate(body: string, receivedAt: Date): { at: Date; found: boolean } {
  let date: Date | null = null;
  const named = DATES[0].exec(body);
  const month = named ? MONTHS.indexOf(named[2].toLowerCase()) : -1;
  if (named && month >= 0)
    date = safeDate(year(named[3]), month + 1, Number(named[1]));
  else {
    const iso = DATES[2].exec(body);
    const digits = iso ? null : DATES[1].exec(body);
    if (iso)
      date = safeDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));
    else if (digits)
      date = safeDate(year(digits[3]), Number(digits[2]), Number(digits[1]));
  }
  if (!date || date.getTime() > receivedAt.getTime() + DAY || date.getTime() < receivedAt.getTime() - 60 * DAY)
    return { at: receivedAt, found: false };
  const time = TIME.exec(body);
  let hour = receivedAt.getHours();
  let minute = receivedAt.getMinutes();
  if (time) {
    hour = Number(time[1]);
    minute = Number(time[2]);
    if (time[3]?.toLowerCase() === 'pm' && hour < 12)
      hour += 12;
    if (time[3]?.toLowerCase() === 'am' && hour === 12)
      hour = 0;
  }
  if (hour > 23 || minute > 59)
    return { at: receivedAt, found: false };
  const at = new Date(date.getFullYear(), date.getMonth(), date.getDate(), hour, minute);
  return { at: at < receivedAt ? at : receivedAt, found: true };
}

function parse(body: string, receivedAt: Date): TrackerParsedSms {
  const plain = blank(body, BALANCE);
  const amountMatch = JUMBO.exec(plain) ?? AMOUNT_ALT.exec(plain) ?? AMOUNT.exec(plain);
  const amount = amountMatch ? num(amountMatch[1]) : 0;
  const isRefund = /\b(refund(?:ed)?|reversed|reversal)\b/i.test(body);
  const debitAt = DEBIT.exec(plain)?.index ?? -1;
  const creditAt = CREDIT.exec(plain)?.index ?? -1;
  const outgoing = BENEFICIARY.test(body) || JUMBO.test(body);
  const type: TrackerType | null = CARD_PAYMENT_IN.test(body) ? 'credit' : outgoing ? 'debit' : isRefund && creditAt >= 0 ? 'credit' : debitAt >= 0 && (creditAt < 0 || debitAt < creditAt) ? 'debit' : creditAt >= 0 ? 'credit' : null;
  const card = (CARD.test(body) || JUMBO.test(body)) && !(type === 'debit' && (CARD_BILL.test(body) || BBPS.test(body)));
  const how: TrackerMethod = card ? 'creditCard' : method(body);
  const account = ACCOUNT.exec(body);
  const reference = REFERENCES.map((r) => r.exec(body)).find((m) => m && /\d/.test(m[1])) ?? null;
  const { at, found } = parseDate(body, receivedAt);
  const merchant = type === null ? { name: null, raw: null, kind: null, known: false, person: false, category: null } : extractMerchant(body, type, how);
  return {
    card, type, at, amount: amount > 0 ? amount : 0, amountText: amountMatch ? amountMatch[0] : null, method: how, isRefund, dateFound: found, person: merchant.person, known: merchant.known, merchant: merchant.name, merchantRaw: merchant.raw,
    ambiguous: debitAt >= 0 && creditAt >= 0 && !isRefund && !PAYEE.test(body) && !BENEFICIARY.test(body) && !/&\s*acct?\s*\w+\s+credited\b/i.test(body), merchantKind: merchant.kind, merchantCategory: merchant.category,
    ref: reference ? reference[1].toUpperCase() : null, refText: reference ? reference[0] : null, account: account ? 'XX' + last4(account[1]) : null, accountText: account ? account[0] : null,
  };
}

/** A balance, a reminder, a statement or a notice is not a transaction ("balance", "notice"); nor is the employer's bank telling that a salary was sent to the user ("echo"). */
function skipWhy(body: string, owner: TrackerOwner): string | null {
  if (BALANCE_NOTICE.test(body) || (BALANCE_ONE.test(body) && !TRANSACTION.test(blank(body, BALANCE))))
    return 'balance';
  if (EMI_CONVERT.test(body))
    return 'notice';
  if (NOTICE.test(body) && !DONE.test(blank(body, FUTURE)))
    return 'notice';
  return ECHO.test(body) && mentions(body, owner.names) ? 'echo' : null;
}

/** What the transaction counts towards (TrackerFlows), in the order of the server's rules. */
function flowOf(p: TrackerParsedSms, body: string, owner: TrackerOwner): TrackerTxn['flow'] {
  const credit = p.type === 'credit';
  if (JUMBO.test(body))
    return 'emi';
  if (credit && CARD_PAYMENT_IN.test(body))
    return 'cardPaymentIn';
  if (!credit && CARD_EMI.test(body))
    return 'emi';
  if (!credit && (CARD_BILL.test(body) || (BBPS.test(body) && !p.known) || (!p.card && CARD_ISSUER.test(body))))
    return 'cardBillPaid';
  if (p.card)
    return credit ? 'cardRefund' : 'cardSpend';
  if (!credit && EMI.test(body) && (!p.known || LOAN_WORD.test(body)))
    return 'emi';
  if (mentions(body, owner.names) || owner.mobiles.some((m) => ownHandle(body, m)))
    return 'selfTransfer';
  if (!credit)
    return 'spend';
  const neft = SALARY_NEFT.exec(body);
  if (SALARY.test(body) || (neft && owner.names.some((n) => n.split(' ')[0].toLowerCase() === neft[1].toLowerCase())))
    return 'salary';
  if (LOAN_IN.test(body))
    return 'loanIn';
  return p.isRefund && !TAX_REFUND.test(body) ? 'refund' : 'income';
}

function categorize(p: TrackerParsedSms, body: string): string {
  if (p.method === 'atm')
    return 'cash';
  if (p.type === 'credit')
    return SALARY.test(body) ? 'salary' : p.isRefund || (p.known && p.merchantCategory !== 'transfer') ? 'refund' : p.person ? 'transfer' : 'other';
  if (p.merchantCategory)
    return p.merchantCategory;
  if (/\brent\b/i.test(body))
    return 'rent';
  return /electricity|recharge|broadband|\bdth\b|\bgas\b|\bbill\b/i.test(body) ? 'bills' : 'other';
}

/** How sure the reader is (5 to 99): the amount, direction, merchant, account, reference and date found, less for an unclear or merchant-less message. */
function confidence(p: TrackerParsedSms, category: string): number {
  const clear = p.amount > 0 && p.type !== null && p.account !== null;
  const score = 30 + (p.amount > 0 ? 25 : 0) + (p.type !== null ? 15 : 0) + (p.known ? 15 : p.merchant !== null ? (clear ? 12 : 7) : 0) + (p.account !== null ? 4 : 0) + (p.ref !== null ? 4 : 0) + (p.dateFound ? 3 : 0) + (p.method !== 'bank' ? 3 : 0) - (category === 'other' && p.merchant === null ? 8 : 0) - (p.ambiguous ? 10 : 0);
  return Math.min(99, Math.max(5, p.type === null ? Math.min(score, 40) : score));
}

/**
 * Reads one message into a transaction with the id the phone gave it (a negative one the server maps at the upload), or says why it is none ("notBank", "otp",
 * "promo", "failed", "confirmation", "balance", "notice", "echo", "noAmount"). Its time of creation is when the phone received the message.
 */
export function readTrackerSms(sms: TrackerImportSms, id: number, owner: TrackerOwner, settings: TrackerSettings): TrackerSmsRead {
  const body = trackerSmsBody(sms.body);
  const header = sms.sender?.trim() ? sms.sender.trim() : guessSender(body);
  const sender = parseSender(header);
  const senderRule = sender ? TRACKER_SENDER_RULES[sender.code] : undefined;
  if (!body || !sender || (!senderRule && !TRACKER_MERCHANT_SENDERS.includes(sender.code)))
    return { txn: null, skip: 'notBank' };
  if (OTP_WORD.test(body) && /\b\d{4,8}\b/.test(body) && !DONE.test(body))
    return { txn: null, skip: 'otp' };
  if (sender.kind === 'P' || (PROMOTION.test(body) && !TRANSACTION.test(body)))
    return { txn: null, skip: 'promo' };
  if (FAILED.test(body) && !SETTLED_REFUND.test(body))
    return { txn: null, skip: 'failed' };
  if (!senderRule)
    return { txn: null, skip: 'confirmation' };
  const why = skipWhy(body, owner);
  if (why)
    return { txn: null, skip: why };
  const receivedAt = new Date(sms.receivedAt);
  const p = parse(body, receivedAt);
  if (p.amount <= 0)
    return { txn: null, skip: 'noAmount' };
  const category = categorize(p, body);
  const score = confidence(p, category);
  const sure = p.type !== null && score >= settings.threshold;
  const status = settings.approval === 'auto' ? (p.type !== null ? 'auto' : 'pending') : settings.approval === 'smart' && sure ? 'auto' : 'pending';
  const marks = [p.amountText, p.merchantRaw, p.accountText, p.refText].filter((m): m is string => !!m);
  const txn: TrackerTxn = {
    id, at: p.at.toISOString(), note: '', amount: p.amount, edited: false, category, createdAt: receivedAt.toISOString(), flow: flowOf(p, body, owner), type: p.type ?? 'debit', confidence: score, ref: p.ref?.slice(0, 30) ?? null, flowEdited: false, kind: p.merchantKind, dupOf: null, isRecurring: false,
    typeGuessed: p.type === null, loanId: null, method: p.method, pairId: null, source: 'sms', status, account: p.account, sms: { body, sender: header.toUpperCase().slice(0, 20), marks, receivedAt: receivedAt.toISOString(), senderName: senderRule.name },
    bankCode: senderRule.code, merchant: p.merchant?.slice(0, 60) ?? null, accountId: null, confirmedBy: null, dupWhy: null,
  };
  return { txn, skip: null };
}

/**
 * The phone's version of the server's duplicate check, on the transactions read so far: the same message twice, the same reference, or the same amount and
 * direction (and merchant and account when both have them) within ten minutes. A match is shown as a duplicate of the earlier one and counts nowhere.
 */
export function flagDuplicate(t: TrackerTxn, others: readonly TrackerTxn[]): TrackerTxn {
  const received = new Date(t.sms?.receivedAt ?? t.at).getTime();
  for (const x of others) {
    if (x.status === 'duplicate' || x.id === t.id)
      continue;
    const same = x.sms && t.sms && x.sms.body === t.sms.body && Math.abs(new Date(x.sms.receivedAt).getTime() - received) < DAY;
    const why = same ? 'sameText' : t.ref && x.ref === t.ref && x.type === t.type ? 'sameRef' : sameAmount(t, x) ? 'sameAmount' : null;
    if (why)
      return { ...t, status: 'duplicate', dupOf: x.id, dupWhy: why };
  }
  return t;
}

function sameAmount(t: TrackerTxn, x: TrackerTxn): boolean {
  return x.amount === t.amount && x.type === t.type && Math.abs(new Date(x.at).getTime() - new Date(t.at).getTime()) <= WINDOW && (!t.merchant || !x.merchant || x.merchant === t.merchant) && (!t.account || !x.account || x.account === t.account);
}
