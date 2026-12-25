import { nativePlugin } from './native-app';
import { I18nService } from './i18n.service';
import { Injectable, inject } from '@angular/core';
import { TrackerStateService } from './tracker-state.service';
import { NativeSms, SmsTrackerPlugin } from './models/native-app.model';
import { TrackerImportSms, TrackerTrackingAction } from './models/tracker.model';

/**
 * Tracker in the Android app (thakurg-Apps/thakurg-android, plugin SmsTracker). Turning tracking on shows the app's notice and then Android's SMS
 * permission popup, and only when the user allows it is tracking turned on in the account too. While tracking is on, the bank SMS the phone caught are
 * collected: the whole inbox the first time (every past bank SMS of the phone), then what is new, when Tracker opens, when the app comes back to the front, and
 * at once when a new bank SMS arrives. Collecting saves them on the device (the outbox of TrackerStateService) and reads them there at once, so every one that
 * is a transaction shows on the phone with no upload; nothing goes to the server until the user presses Sync, which sends them all in one call (with the changes
 * made to those transactions), and the server skips any it already has. "Read all SMS again" collects the whole inbox once more (nothing
 * is counted twice). In a browser there is no plugin, and tracking changes only the account.
 */
@Injectable({ providedIn: 'root' })

export class TrackerPhoneService {
  private busy = false;
  private again = false;
  private started = false;
  private readonly i18n = inject(I18nService);
  private readonly state = inject(TrackerStateService);
  private readonly sms = nativePlugin<SmsTrackerPlugin>('SmsTracker');
  /** The Android app with SMS reading: the How page offers "Read all SMS again" only there. */
  readonly available = !!this.sms;

  // #region Public Methods

  /** Starts collecting the phone's bank SMS, once per page load, after Tracker loaded its data. */
  start(): void {
    if (!this.sms || this.started)
      return;
    this.started = true;
    void this.sms.addListener('smsReceived', () => void this.collect());
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible')
        void this.collect();
    });
    void this.collect();
  }

  /** Saves the bank SMS the phone caught since the last time on the device. Nothing happens unless tracking is on both in the account and on the phone. */
  async collect(): Promise<void> {
    const tracking = this.state.data()?.tracking;
    if (!this.sms || tracking?.state !== 'enabled')
      return;
    if (this.busy) {
      this.again = true;
      return;
    }
    this.busy = true;
    try {
      const status = await this.sms.getStatus();
      // The first time the whole inbox (every past bank SMS); after that, from where the last collect stopped (the phone keeps that point and readInbox
      // starts after it). Never from the day tracking was turned on: a first read that stopped part way would then skip every SMS up to that day.
      if (status.enabled)
        await this.gather(this.sms, 0, false);
    } catch {
      // What was not saved stays on the phone (the queue and the inbox position move only after it is saved on the device), so the next collect gets it.
    } finally {
      this.busy = false;
    }
    if (this.again) {
      this.again = false;
      await this.collect();
    }
  }

  /** Saves every bank SMS of the phone's inbox on the device again, from the oldest; the server skips the ones it already has. */
  async readAll(): Promise<void> {
    if (!this.sms || this.busy || this.state.data()?.tracking.state !== 'enabled')
      return;
    this.busy = true;
    try {
      await this.gather(this.sms, 0, true);
    } catch (e) {
      this.state.toast((e as Error).message, true);
    } finally {
      this.busy = false;
    }
  }

  /** Turns tracking on, pauses, resumes or turns it off: on the phone first (Android's own SMS permission popup), then on the device (the account at the next sync). A refusal changes nothing. */
  async tracking(action: TrackerTrackingAction): Promise<void> {
    if (this.sms && !(await this.phone(this.sms, action)))
      return;
    if ((await this.state.queue({ kind: 'tracking', action })) && (action === 'enable' || action === 'resume'))
      await this.collect();
  }

  // #endregion

  // #region Private Methods

  /** Saves messages in the outbox and reads them on the phone; resolves how many were new there. */
  private store(messages: NativeSms[]): Promise<number> {
    const list: TrackerImportSms[] = messages.map((m) => ({ body: m.body, sender: m.sender, receivedAt: new Date(m.receivedAt).toISOString() }));
    return this.state.queueMessages(list);
  }

  /**
   * The inbox from `since` (ms; 0 is the whole inbox), then the new SMS the phone queued; each part is marked as done on the phone only after it is saved on
   * the device. `full` reads from `since` even before where the last collect stopped ("Read all SMS again").
   */
  private async gather(sms: SmsTrackerPlugin, since: number, full: boolean): Promise<void> {
    let added = 0;
    let more = true;
    let from = since;
    while (more) {
      const inbox = await sms.readInbox({ since: from, full });
      added += await this.store(inbox.messages);
      await sms.markInbox({ until: inbox.until });
      more = inbox.more && inbox.until > from;
      from = inbox.until;
    }
    const queued = (await sms.getPending()).messages;
    added += await this.store(queued);
    if (queued.length)
      await sms.acknowledge({ ids: queued.map((m) => m.id ?? '') });
    if (full && added)
      this.state.toast(this.i18n.t('tracker.imp.queued', { count: added }));
  }

  /** The phone's part of a tracking change; resolves false (with a toast) when the user did not allow SMS access. */
  private async phone(sms: SmsTrackerPlugin, action: TrackerTrackingAction): Promise<boolean> {
    try {
      const status = await sms[action]();
      if (status.enabled || action === 'pause' || action === 'revoke')
        return true;
    } catch {
      // Treated as not allowed.
    }
    this.state.toast(this.i18n.t('tracker.phone.denied'), true);
    return false;
  }

  // #endregion
}
