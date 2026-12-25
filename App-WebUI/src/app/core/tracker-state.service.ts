import { applyOp } from './tracker-local';
import { AuthService } from './auth.service';
import { I18nService } from './i18n.service';
import { TRACKER_CATEGORIES } from './tracker-meta';
import { TrackerApiService } from './tracker-api.service';
import { trackerLoad, trackerSave } from './tracker-store';
import { Injectable, computed, inject, signal } from '@angular/core';
import { TRACKER_IMPORT_BATCH, TRACKER_SYNC_OPS } from './tracker-backup';
import { flagDuplicate, readTrackerSms, trackerSmsBody } from './tracker-sms-reader';
import { TrackerCache, TrackerData, TrackerDay, TrackerFilter, TrackerFlow, TrackerImportSms, TrackerMonth, TrackerOp, TrackerOutbox, TrackerPeriod, TrackerSlice, TrackerTotals, TrackerTxn } from './models/tracker.model';

const DAY = 864e5;

/** The ids the phone gives the transactions it reads from SMS start here and count down, far from the small temporary ids of the ones typed in. */
const LOCAL_SMS_ID = -1_000_000;

/** The flows that are spending (what was bought), and the ones that take spending back. */
const SPENDING: readonly TrackerFlow[] = ['spend', 'cardSpend', 'emi'];
const REFUNDS: readonly TrackerFlow[] = ['refund', 'cardRefund'];

/**
 * What Tracker shows: the copy of the data kept on this device, the open filter, search, transaction and Add sheet, the toasts, and every number the
 * dashboard draws (worked out here from the transactions, as the prototype did). Every list is a computed signal, so a change shows everywhere at once.
 * The numbers are of the chosen period (a month or a year, the current month at first) and follow each transaction's flow: spending is what was
 * bought (bank and card spends and EMIs, less refunds); money out of the bank adds the card bills paid; self transfers and the card's payments count nowhere.
 * Every bank SMS the phone collects is read on the phone at once (tracker-sms-reader.ts) and shows as a transaction before any upload; uploading is the user's choice.
 * The database is not used on every tap. Every change is applied to the copy on this device and saved in the outbox together with the bank SMS the phone caught;
 * sync() (the Sync button) sends them all in one call and takes the whole data back. Only the first visit, when the device has no copy yet, loads from the server.
 */
@Injectable({ providedIn: 'root' })

export class TrackerStateService {
  private toastId = 0;
  readonly search = signal('');
  readonly busy = signal(false);
  readonly syncing = signal(false);
  readonly failed = signal(false);
  readonly addOpen = signal(false);
  readonly api = inject(TrackerApiService);
  private readonly i18n = inject(I18nService);
  private readonly auth = inject(AuthService);
  readonly outbox = signal<TrackerOutbox>({ ops: [], messages: [] });
  /** How many changes and bank SMS wait on this device for the next sync. */
  readonly waiting = computed(() => this.outbox().ops.length + this.outbox().messages.length);
  readonly open = signal<number | null>(null);
  readonly filter = signal<TrackerFilter>('all');
  readonly data = signal<TrackerData | null>(null);
  readonly txns = computed(() => this.data()?.txns ?? []);
  readonly toasts = signal<{ id: number; text: string; error: boolean }[]>([]);
  readonly opened = computed(() => this.txns().find((t) => t.id === this.open()) ?? null);
  readonly unread = computed(() => (this.data()?.alerts ?? []).filter((a) => !a.read).length);
  /** All active loans' EMIs together: what is paid every month. */
  readonly monthlyEmi = computed(() => this.activeLoans().reduce((n, a) => n + (a.emi ?? 0), 0));
  /** The transactions counted in totals: not ignored and not duplicates. */
  readonly live = computed(() => this.txns().filter((t) => t.status !== 'ignored' && t.status !== 'duplicate'));
  /** The dashboard's period: this month at first; a month of any year, or a whole year. */
  readonly period = signal<TrackerPeriod>({ kind: 'month', year: new Date().getFullYear(), month: new Date().getMonth() });
  readonly pending = computed(() => this.txns().filter((t) => t.status === 'pending').sort((a, b) => b.at.localeCompare(a.at)));
  /** The counted transactions of the period. */
  readonly inPeriod = computed(() => {
    const [from, to] = this.range();
    return this.live().filter((t) => this.ms(t) >= from && this.ms(t) < to);
  });
  /** True while the period is the current month: only then are today's spending and the comparison with last month shown. */
  readonly current = computed(() => {
    const [from, to] = this.range();
    return this.period().kind === 'month' && Date.now() >= from && Date.now() < to;
  });
  readonly recent = computed(() => this.txns().filter((t) => t.source === 'sms').sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.at.localeCompare(a.at)).slice(0, 6));
  /** Start (inclusive) and end (exclusive) of the period, in ms. */
  readonly range = computed<[number, number]>(() => {
    const p = this.period();
    return p.kind === 'year' ? [new Date(p.year, 0, 1).getTime(), new Date(p.year + 1, 0, 1).getTime()] : [new Date(p.year, p.month, 1).getTime(), new Date(p.year, p.month + 1, 1).getTime()];
  });
  /** The period's name in the user's language: "November 2026", or "2026". */
  readonly periodName = computed(() => {
    const p = this.period();
    const locale = { en: 'en-IN', hi: 'hi-IN', ar: 'ar' }[this.i18n.lang()] ?? 'en-IN';
    return new Intl.DateTimeFormat(locale, p.kind === 'year' ? { year: 'numeric' } : { month: 'long', year: 'numeric' }).format(new Date(p.year, p.kind === 'year' ? 0 : p.month, 1));
  });
  /** The loans still being paid: an EMI in the last two months, or a due date still to come. A loan paid off long ago is not counted. */
  readonly activeLoans = computed(() => {
    const since = Date.now() - 62 * DAY;
    const paid = new Set(this.live().filter((t) => t.loanId !== null && this.ms(t) >= since).map((t) => t.loanId));
    return (this.data()?.accounts ?? []).filter((a) => a.type === 'loan' && (paid.has(a.id) || (a.dueOn !== null && new Date(a.dueOn).getTime() >= Date.now() - DAY)));
  });
  /** Spending of each day of the month (so far, for the current month), or of each month of the year (the line under the period's total). */
  readonly daily = computed(() => {
    const p = this.period();
    const length = p.kind === 'year' ? 12 : this.current() ? new Date().getDate() : new Date(p.year, p.month + 1, 0).getDate();
    const out = Array.from({ length }, () => 0);
    for (const t of this.inPeriod()) {
      const i = p.kind === 'year' ? new Date(this.ms(t)).getMonth() : new Date(this.ms(t)).getDate() - 1;
      if (i < length)
        out[i] += this.spent(t);
    }
    return out;
  });
  /** The period's spending by category, biggest first (the donut): bank and card spends and EMIs, never transfers or card bills. */
  readonly slices = computed<TrackerSlice[]>(() => {
    const debits = this.inPeriod().filter((t) => SPENDING.includes(t.flow));
    const total = debits.reduce((a, t) => a + t.amount, 0);
    return TRACKER_CATEGORIES.map((c) => ({ ...c, total: debits.filter((t) => t.category === c.code).reduce((a, t) => a + t.amount, 0) })).filter((c) => c.total > 0).sort((a, b) => b.total - a.total).map((c) => ({ ...c, pct: total ? Math.round((c.total / total) * 100) : 0 }));
  });
  /** Spending and income by month, oldest first (the bar chart): the twelve months of the chosen year, or the six months up to the chosen month. */
  readonly months = computed<TrackerMonth[]>(() => {
    const rows: TrackerMonth[] = [];
    const p = this.period();
    const [first, count] = p.kind === 'year' ? [0, 12] : [p.month - 5, 6];
    for (let i = 0; i < count; i++) {
      const from = new Date(p.year, first + i, 1).getTime();
      const to = new Date(p.year, first + i + 1, 1).getTime();
      const inMonth = this.live().filter((t) => this.ms(t) >= from && this.ms(t) < to);
      const start = new Date(from);
      rows.push({ key: `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}`, spent: inMonth.reduce((a, t) => a + this.spent(t), 0), income: inMonth.filter((t) => t.flow === 'salary' || t.flow === 'income').reduce((a, t) => a + t.amount, 0) });
    }
    return rows;
  });
  /**
   * The Activity list: every transaction of the open filter and search (Activity has no period, so not only the dashboard's month), newest first, grouped
   * by day with each day's net amount. It uses the same test as the filter counts, so a count never promises rows the list hides.
   */
  readonly days = computed<TrackerDay[]>(() => {
    const q = this.search().trim().toLowerCase();
    const list = this.txns().filter((t) => this.passes(t, this.filter())).filter((t) => !q || [t.merchant, this.describe(t), this.i18n.t('tracker.cat.' + t.category), this.i18n.t('tracker.method.' + t.method), t.sms?.body, String(t.amount)].some((v) => v && v.toLowerCase().includes(q))).sort((a, b) => b.at.localeCompare(a.at));
    const groups: TrackerDay[] = [];
    for (const t of list) {
      const label = this.dayLabel(t.at);
      let g = groups[groups.length - 1];
      if (!g || g.label !== label)
        groups.push((g = { label, items: [], net: 0 }));
      g.items.push(t);
      if (t.status !== 'ignored' && t.status !== 'duplicate')
        g.net += this.out(t) ? -t.amount : t.amount;
    }
    return groups;
  });
  /**
   * The period's money: income (salary and other income), money out of the bank (spends, EMIs paid from the bank, card bills paid) and what is left;
   * spending (bank and card spends and EMIs, less refunds); money borrowed. For the current month also today's spending and the change against the
   * same days of last month; the counts of detected, duplicate and ignored messages are of all time.
   */
  readonly totals = computed<TrackerTotals & { todaySpent: number; delta: number | null; detected: number; dups: number; ignored: number }>(() => {
    const L = this.inPeriod();
    const sum = (list: TrackerTxn[]) => list.reduce((a, t) => a + t.amount, 0);
    const by = (...flows: TrackerFlow[]) => sum(L.filter((t) => flows.includes(t.flow)));
    const income = by('salary', 'income');
    const bankSpend = by('spend') - by('refund');
    const cardSpend = by('cardSpend') - by('cardRefund');
    const emi = by('emi');
    const cardBill = by('cardBillPaid');
    // An EMI billed to a card leaves the bank only with the card's bill; one paid to the card (its "payment received") left the bank.
    const bankOut = by('spend') + sum(L.filter((t) => t.flow === 'emi' && (t.method !== 'creditCard' || t.type === 'credit'))) + cardBill;
    const [from] = this.range();
    const now = Date.now();
    const today = new Date(new Date(now).setHours(0, 0, 0, 0)).getTime();
    const prev = new Date(new Date(from).getFullYear(), new Date(from).getMonth() - 1, 1).getTime();
    const spentBetween = (a: number, b: number) => this.live().filter((t) => this.ms(t) >= a && this.ms(t) < b).reduce((n, t) => n + this.spent(t), 0);
    const prevSame = this.current() ? spentBetween(prev, prev + (now - from)) : 0;
    const f = this.data()?.filtered ?? { otp: 0, promo: 0, other: 0, failed: 0, notice: 0, balance: 0 };
    return {
      income, bankSpend, cardSpend, emi, cardBill, bankOut, spending: bankSpend + cardSpend + emi, left: income - bankOut, borrowed: by('loanIn'),
      todaySpent: this.current() ? spentBetween(today, Infinity) : 0, delta: prevSame ? Math.round(((spentBetween(from, now) - prevSame) / prevSame) * 100) : null,
      detected: this.txns().filter((t) => t.source === 'sms').length, dups: this.txns().filter((t) => t.status === 'duplicate').length,
      ignored: f.otp + f.promo + f.other + f.failed + f.notice + f.balance,
    };
  });

  // #region Public Methods

  /** ₹ with Indian grouping; paise only when there are any. */
  money(n: number): string {
    return '₹' + Number(n).toLocaleString('en-IN', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 });
  }

  /** DD-MM-YYYY, the date format of the whole site. */
  date(at: string): string {
    const d = new Date(at);
    return `${String(d.getDate()).padStart(2, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}-${d.getFullYear()}`;
  }

  time(at: string): string {
    const d = new Date(at);
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }

  /** One period back (-1) or forward (+1): the month before or after, or the year. */
  shift(step: number): void {
    const p = this.period();
    const d = new Date(p.year, p.kind === 'year' ? 0 : p.month + step, 1);
    this.period.set(p.kind === 'year' ? { ...p, year: p.year + step } : { kind: 'month', year: d.getFullYear(), month: d.getMonth() });
  }

  ms(t: TrackerTxn): number {
    return new Date(t.at).getTime();
  }

  dismiss(id: number): void {
    this.toasts.update((list) => list.filter((t) => t.id !== id));
  }

  /** The copy on this device; only when there is none (the first visit) is the data loaded from the server, once. */
  async load(): Promise<void> {
    this.failed.set(false);
    const cache = await trackerLoad<TrackerCache>(this.key());
    if (cache?.data) {
      // Messages saved before the phone read them itself (no id yet) are read now, once.
      const unread = cache.outbox.messages.filter((m) => m.localId === undefined);
      const read = this.localise(cache.data, unread, cache.outbox);
      const by = new Map(unread.map((m, i) => [m, read.messages[i]]));
      this.outbox.set(unread.length ? { ...cache.outbox, messages: cache.outbox.messages.map((m) => by.get(m) ?? m) } : cache.outbox);
      this.data.set(read.made.length ? { ...cache.data, txns: [...cache.data.txns, ...read.made] } : cache.data);
      if (unread.length)
        await this.save();
      return;
    }
    try {
      this.data.set(await this.api.state());
      await this.save();
    } catch {
      this.failed.set(true);
    }
  }

  /** Takes data the server sent outside a sync (after a delete in Profile); the changes still waiting are applied on top of it, or dropped with `clear`. */
  async adopt(data: TrackerData, clear: boolean): Promise<void> {
    if (clear)
      this.outbox.set({ ops: [], messages: [] });
    this.data.set(this.compose(data, this.outbox()));
    await this.save();
  }

  /**
   * Saves one change on this device and shows it at once; nothing is sent until Sync. Removing a transaction that was only added here (it has a temporary id) just
   * takes it back out of the outbox. Resolves false when there is no data yet or a sync is running.
   */
  async queue(op: TrackerOp): Promise<boolean> {
    const data = this.data();
    if (!data || this.syncing()) {
      if (this.syncing())
        this.toast(this.i18n.t('tracker.syncing'), true);
      return false;
    }
    const next = op.kind === 'add' ? { ...op, tempId: this.tempId() } : op;
    const dropped = op.kind === 'remove' && (op.id ?? 0) < 0 && (op.id ?? 0) > LOCAL_SMS_ID;
    this.outbox.update((o) => ({ ...o, ops: dropped ? o.ops.filter((x) => x.tempId !== op.id && x.id !== op.id) : [...o.ops, next] }));
    this.data.set(applyOp(data, next, new Date().toISOString()));
    await this.save();
    this.toast(this.i18n.t('tracker.local'));
    return true;
  }

  /**
   * Saves bank SMS (from the phone, a pasted text or a backup file) on this device and reads them here at once: each one that is a transaction shows in every
   * screen now, and the message waits to be uploaded (the server reads it again, and keeps the changes made to the transaction). One already waiting, or already
   * a transaction of the data, is not added twice.
   */
  async queueMessages(messages: TrackerImportSms[]): Promise<number> {
    const key = (m: TrackerImportSms) => `${m.sender}|${m.receivedAt}|${m.body}`;
    const waiting = new Set(this.outbox().messages.map(key));
    const data = this.data();
    const known = new Set((data?.txns ?? []).filter((t) => t.sms).map((t) => `${trackerSmsBody(t.sms!.body)}|${new Date(t.sms!.receivedAt).getTime()}`));
    const fresh = messages.filter((m) => !waiting.has(key(m)) && waiting.add(key(m)) && !known.has(`${trackerSmsBody(m.body)}|${new Date(m.receivedAt).getTime()}`));
    if (fresh.length) {
      const read = data ? this.localise(data, fresh) : { messages: fresh, made: [] };
      this.outbox.update((o) => ({ ...o, messages: [...o.messages, ...read.messages] }));
      if (data && read.made.length)
        this.data.set({ ...data, txns: [...data.txns, ...read.made] });
      await this.save();
    }
    return fresh.length;
  }

  /**
   * Sync: the one time the database is used for what was done on this device. Every waiting change and bank SMS goes up together (in as few calls as the limits
   * allow, one wake of the database), the whole data comes back, and what is left waiting is applied on top of it. A failed call keeps everything for the next try.
   */
  async sync(): Promise<boolean> {
    if (this.syncing())
      return false;
    this.syncing.set(true);
    this.failed.set(false);
    const total = { applied: 0, failed: 0, created: 0 };
    try {
      do {
        const { ops, messages } = this.outbox();
        // A change to a transaction the phone read from a message goes in the same call as the message or after it, never before (the server maps the message's id).
        const later = new Set(messages.slice(TRACKER_IMPORT_BATCH).map((m) => m.localId));
        const cut = ops.findIndex((op) => op.id != null && later.has(op.id));
        const sent = { ops: ops.slice(0, Math.min(TRACKER_SYNC_OPS, cut < 0 ? ops.length : cut)), messages: messages.slice(0, TRACKER_IMPORT_BATCH) };
        const res = await this.api.sync(sent.ops, sent.messages);
        total.applied += res.applied;
        total.failed += res.failed;
        total.created += res.import.created;
        const rest = { ops: ops.slice(sent.ops.length), messages: this.outbox().messages.slice(sent.messages.length) };
        this.outbox.set(rest);
        this.data.set(this.compose(res.state, rest));
        await this.save();
      } while (this.waiting() > 0);
      if ((this.open() ?? 0) < 0)
        this.open.set(null);
      this.toast(this.i18n.t('tracker.synced', { n: total.applied + total.created, failed: total.failed }), total.failed > 0);
      return true;
    } catch (e) {
      this.toast((e as Error).message, true);
      return false;
    } finally {
      this.syncing.set(false);
    }
  }

  /** Money that went out: a debit, or an EMI (one counted on the card's "payment received" is a credit to the card, but the user paid it). */
  out(t: TrackerTxn): boolean {
    return t.type === 'debit' || t.flow === 'emi';
  }

  /** How much a transaction adds to spending: a spend, card spend or EMI its amount, a refund minus its amount, anything else nothing. */
  spent(t: TrackerTxn): number {
    return SPENDING.includes(t.flow) ? t.amount : REFUNDS.includes(t.flow) ? -t.amount : 0;
  }

  /** Today, Yesterday or the date. */
  dayLabel(at: string): string {
    const day = new Date(new Date(at).setHours(0, 0, 0, 0)).getTime();
    const today = new Date(new Date().setHours(0, 0, 0, 0)).getTime();
    return day === today ? this.i18n.t('tracker.today') : day === today - DAY ? this.i18n.t('tracker.yesterday') : this.date(at);
  }

  /** The merchant, or "EMI paid" / "Money received" / "Unknown merchant". */
  title(t: TrackerTxn): string {
    return t.merchant || this.i18n.t(t.flow === 'emi' ? 'tracker.emiTitle' : t.type === 'credit' ? 'tracker.noMerchantIn' : 'tracker.noMerchantOut');
  }

  /** The plain-language description, built in the user's language from the transaction's fields. It never invents a merchant the message does not show. */
  describe(t: TrackerTxn): string {
    const p = { amount: this.money(t.amount), merchant: t.merchant ?? '' };
    const m = t.merchant ? 'At' : '';
    if (t.typeGuessed)
      return this.i18n.t('tracker.desc.noType', p);
    if (t.flow === 'emi')
      return this.i18n.t('tracker.desc.emi', p);
    if (t.type === 'credit') {
      const kind = t.category === 'salary' ? 'salary' : t.category === 'refund' ? 'refund' : t.method === 'upi' ? 'upiIn' : 'creditIn';
      return this.i18n.t(`tracker.desc.${kind}${t.merchant ? 'From' : ''}`, p);
    }
    if (t.category === 'cash')
      return this.i18n.t('tracker.desc.cash', p);
    if (!t.merchant)
      return this.i18n.t(t.category === 'bills' ? 'tracker.desc.bills' : 'tracker.desc.debitOut', p);
    const kind = t.category === 'entertainment' && t.kind === 'subscription' ? 'subscription' : t.category === 'bills' && (t.kind === 'electricity' || t.kind === 'telecom') ? t.kind : t.category;
    const known = ['food', 'groceries', 'shopping', 'transport', 'fuel', 'travel', 'health', 'entertainment', 'subscription', 'investment', 'electricity', 'telecom', 'bills', 'transfer', 'rent'];
    return this.i18n.t(`tracker.desc.${known.includes(kind) ? kind : 'payment'}${m}`, p);
  }

  count(filter: TrackerFilter): number {
    return this.txns().filter((t) => this.passes(t, filter)).length;
  }

  toast(text: string, error = false): void {
    if (!text)
      return;
    const id = ++this.toastId;
    this.toasts.update((list) => [...list, { id, text, error }]);
    setTimeout(() => this.dismiss(id), error ? 7000 : 4000);
  }

  // #endregion

  // #region Private Methods

  /** Where this device keeps this account's copy. */
  private key(): string {
    return `tracker-${this.auth.user()?.id ?? 0}`;
  }

  /** The next temporary (negative) id for a transaction added here; the server gives it its own id at the sync. */
  private tempId(): number {
    return Math.min(0, ...this.outbox().ops.map((o) => o.tempId ?? 0)) - 1;
  }

  private async save(): Promise<void> {
    await trackerSave(this.key(), { outbox: this.outbox(), data: this.data() } satisfies TrackerCache);
  }

  /** The data of the server with what still waits on this device put back on top: the transactions the phone read from the waiting messages, then the changes in the order they were made. */
  private compose(base: TrackerData, outbox: TrackerOutbox): TrackerData {
    const made: TrackerTxn[] = [];
    const read = outbox.messages.filter((m) => (m.localId ?? 0) < 0).sort((a, b) => a.receivedAt.localeCompare(b.receivedAt));
    for (const m of read) {
      const txn = readTrackerSms(m, m.localId ?? 0, base.owner, base.settings).txn;
      if (txn)
        made.push(flagDuplicate(txn, [...base.txns, ...made]));
    }
    return outbox.ops.reduce((d, op) => applyOp(d, op, new Date().toISOString()), { ...base, txns: [...base.txns, ...made] });
  }

  /**
   * Reads messages on the phone: each one that is a transaction gets the next local id (and is returned in `made`, flagged when it repeats an earlier one);
   * the others get 0, read and nothing to show. The returned messages are the given ones, in the same order, with their ids.
   */
  private localise(data: TrackerData, messages: TrackerImportSms[], outbox = this.outbox()): { messages: TrackerImportSms[]; made: TrackerTxn[] } {
    let next = Math.min(LOCAL_SMS_ID, ...outbox.messages.map((m) => m.localId ?? 0));
    const made: TrackerTxn[] = [];
    const stored = new Map<TrackerImportSms, TrackerImportSms>();
    for (const m of [...messages].sort((a, b) => a.receivedAt.localeCompare(b.receivedAt))) {
      const read = readTrackerSms(m, next - 1, data.owner, data.settings);
      if (read.txn)
        made.push(flagDuplicate(read.txn, [...data.txns, ...made]));
      next = read.txn ? next - 1 : next;
      stored.set(m, { ...m, localId: read.txn?.id ?? 0 });
    }
    return { messages: messages.map((m) => stored.get(m) ?? m), made };
  }

  private passes(t: TrackerTxn, f: TrackerFilter): boolean {
    const counted = t.status !== 'ignored' && t.status !== 'duplicate';
    switch (f) {
      case 'sms':
        return t.source === 'sms';
      case 'manual':
        return t.source === 'manual';
      case 'pending':
        return t.status === 'pending';
      case 'credit':
        return t.type === 'credit' && counted;
      case 'debit':
        return t.type === 'debit' && counted;
      case 'dup':
        return t.status === 'duplicate';
      case 'ignored':
        return t.status === 'ignored';
      default:
        return true;
    }
  }

  // #endregion
}
