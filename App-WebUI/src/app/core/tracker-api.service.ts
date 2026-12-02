import { ApiService } from './api.service';
import { I18nService } from './i18n.service';
import { Injectable, inject } from '@angular/core';
import { environment } from '../../environments/environment';
import { TrackerData, TrackerImportSms, TrackerOp, TrackerSyncResult } from './models/tracker.model';

/** A sleeping API and database take about a minute to wake, and a sync writes many rows, so Tracker waits as long as the wake call. */
const TIMEOUT = environment.timings.apiWakeMs;

/**
 * Tracker's endpoints (api/tracker/...). Every call carries the login (ApiService) and the language, so the server's messages come translated.
 * The database is used only by these calls: the first load when the device has no copy yet, Sync (every change and bank SMS saved on the device, in one call),
 * and the two deletes and the download of Profile > Tracker. Everything else works on the copy on the device (TrackerStateService).
 */
@Injectable({ providedIn: 'root' })

export class TrackerApiService {
  private readonly api = inject(ApiService);
  private readonly i18n = inject(I18nService);

  // #region Public Methods

  state(): Promise<TrackerData> {
    return this.api.send<TrackerData>('GET', '/tracker/state', this.init(), TIMEOUT);
  }

  exportData(): Promise<Record<string, unknown>> {
    return this.api.send<Record<string, unknown>>('GET', '/tracker/export', this.init(), TIMEOUT);
  }

  deleteAll(): Promise<{ text: string; data: TrackerData }> {
    return this.change('DELETE', '/tracker/me');
  }

  deleteSmsTexts(): Promise<{ text: string; data: TrackerData }> {
    return this.change('DELETE', '/tracker/sms-texts');
  }

  /** Applies the changes and reads the bank SMS saved on the device in one call; the whole data comes back once. Made only when the user presses Sync. */
  sync(ops: TrackerOp[], messages: TrackerImportSms[]): Promise<TrackerSyncResult> {
    return this.api.send<TrackerSyncResult>('POST', '/tracker/sync', this.init({ ops, messages }), TIMEOUT);
  }

  // #endregion

  // #region Private Methods

  private init(body?: unknown): RequestInit {
    const headers = { 'Accept-Language': this.i18n.lang() };
    return body === undefined ? { headers } : this.api.json(body, headers);
  }

  private async change(method: string, path: string, body?: unknown): Promise<{ text: string; data: TrackerData }> {
    const res = await this.api.sendFull<TrackerData>(method, path, this.init(body), TIMEOUT);
    return { text: res.message ?? '', data: res.data };
  }

  // #endregion
}
