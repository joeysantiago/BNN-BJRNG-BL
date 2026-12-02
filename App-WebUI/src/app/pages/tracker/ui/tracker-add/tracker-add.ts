import { Component, inject, signal } from '@angular/core';
import { TrackerForm } from '../tracker-form/tracker-form';
import { TrackerIcon } from '../tracker-icon/tracker-icon';
import { readSmsBackup } from '../../../../core/tracker-backup';
import { I18nService } from '../../../../core/i18n.service';
import { TrackerTxnRequest } from '../../../../core/models/tracker.model';
import { TrackerStateService } from '../../../../core/tracker-state.service';

/**
 * The Add sheet (the + button): paste a bank or UPI SMS, type a transaction in, or import an SMS backup. Nothing here uses the database: a typed-in transaction
 * is applied on the device at once, and a pasted SMS or the bank messages of a backup file are saved on the device and read by the server when the user presses
 * Sync (the same reader as for the Android app: filters, parsing, category, duplicates, approval).
 * An import reads an SMS Backup & Restore file on the device and keeps only its bank and UPI messages, each with the date it came.
 */
@Component({
  selector: 'app-tracker-add',
  imports: [TrackerIcon, TrackerForm],
  templateUrl: './tracker-add.html',
  styleUrl: './tracker-add.scss',
  host: { '(document:keydown.escape)': 'close()' },
})

export class TrackerAdd {
  protected readonly body = signal('');
  protected readonly note = signal('');
  protected readonly sender = signal('');
  protected readonly i18n = inject(I18nService);
  protected readonly state = inject(TrackerStateService);
  protected readonly tab = signal<'paste' | 'manual' | 'import'>('paste');
  protected readonly found = signal<{ total: number; bank: number } | null>(null);

  // #region Public Methods

  close(): void {
    this.state.addOpen.set(false);
  }

  /** Saves the pasted SMS on the device; the server reads it at the next sync. Nothing pasted does nothing. */
  async read(): Promise<void> {
    const body = this.body().replace(/\s+/g, ' ').trim();
    if (!body)
      return;
    await this.state.queueMessages([{ body, sender: this.sender().trim(), receivedAt: new Date().toISOString() }]);
    this.body.set('');
    this.sender.set('');
    this.note.set(this.i18n.t('tracker.sms.queued'));
  }

  async add(request: TrackerTxnRequest): Promise<void> {
    if (await this.state.queue({ kind: 'add', request }))
      this.close();
  }

  /** Reads the chosen backup file on this device, then saves its bank and UPI messages on the device (oldest first) to be read at the next sync. */
  async importFile(input: HTMLInputElement): Promise<void> {
    const file = input.files?.[0];
    input.value = '';
    if (!file)
      return;
    this.note.set('');
    this.found.set(null);
    this.state.busy.set(true);
    try {
      const backup = readSmsBackup(await file.text());
      if (!backup) {
        this.note.set(this.i18n.t('tracker.imp.bad'));
        return;
      }
      this.found.set({ total: backup.total, bank: backup.messages.length });
      const count = await this.state.queueMessages(backup.messages);
      this.note.set(this.i18n.t('tracker.imp.queued', { count }));
    } finally {
      this.state.busy.set(false);
    }
  }

  // #endregion
}
