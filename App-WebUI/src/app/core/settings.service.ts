import { FEATURES } from './features';
import { ApiService } from './api.service';
import { StaticTexts } from './static-texts';
import { EMPTY_SETTINGS } from '../appSettings';
import { isPlatformBrowser } from '@angular/common';
import { environment } from '../../environments/environment';
import { Injectable, PLATFORM_ID, computed, inject, signal } from '@angular/core';
import { AppSettings, ConnectionField, FeatureFlags, FeatureId, SettingsOverrides, SettingsSection } from './models/app-settings.model';

const LOAD_TIMEOUT = environment.timings.settingsLoadMs;
const SAVE_TIMEOUT = environment.timings.settingsSaveMs;
const WAKE_TIMEOUT = environment.timings.apiWakeMs;
const RETRY_DELAYS = environment.timings.settingsRetryMs;

/** Same rule as the API: 2 to 20 whole numbers, the first 0, each larger than the one before, at most 100000. */
export const validStops = (v: unknown): v is number[] => Array.isArray(v) && v.length >= 2 && v.length <= 20 && v.every((n) => Number.isInteger(n)) && v[0] === 0 && v[v.length - 1] <= 100000 && v.every((n, i) => i === 0 || n > v[i - 1]);

const sameStops = (a: number[], b: number[]): boolean => a.length === b.length && a.every((n, i) => n === b[i]);

/**
 * The settings in use. The master tables (served by GET /settings) hold the saved values. Edits made on the /master page are drafts: they are
 * layered on top so the site previews them at once, live in memory only (a reload discards them) and are written back with `save`.
 */
@Injectable({ providedIn: 'root' })

export class SettingsService {
  /** True once the API has answered; until then the switches are the fallback (all on). */
  private loaded = false;
  private readonly api = inject(ApiService);
  private readonly files = inject(StaticTexts);
  private running: Promise<void> | null = null;
  /** Options the logged-in user switched off for themselves (set by AuthService). They only hide: a site-wide switch that is off stays off. */
  private readonly hidden = signal<string[]>([]);
  readonly overrides = signal<SettingsOverrides>({});
  private readonly base = signal<AppSettings>(EMPTY_SETTINGS);
  private readonly browser = isPlatformBrowser(inject(PLATFORM_ID));
  readonly changed = computed(() => Object.keys(this.overrides()).length > 0);
  readonly settings = computed<AppSettings>(() => {
    const o = this.overrides();
    const d = this.base();
    return {
      ...d,
      features: { ...d.features, ...o.features },
      speed: { gaugeStops: o.speed?.gaugeStops ?? d.speed.gaugeStops },
      connection: { enabled: o.connection?.enabled ?? d.connection.enabled, fields: { ...d.connection.fields, ...o.connection?.fields } },
      services: {
        enabled: o.services?.enabled ?? d.services.enabled,
        refreshSeconds: o.services?.refreshSeconds ?? d.services.refreshSeconds,
        items: d.services.items.map((s) => ({ ...s, enabled: o.services?.items?.[s.id] ?? s.enabled })),
      },
    };
  });

  get defaults(): AppSettings {
    return this.base();
  }

  // #region Public Methods

  /** Discard every unsaved edit. */
  reset(): void {
    this.overrides.set({});
  }

  /** Whether a feature is on for this visitor: on for the site and not switched off by the logged-in user. Reads signals, so templates and effects update when it changes. */
  on(id: FeatureId): boolean {
    return this.settings().features[id] && !this.hidden().includes(id);
  }

  /**
   * The page names built into the site (StaticTexts, made from the seed scripts at build time) at once, then the settings from the API. The prerender waits
   * a short time for the API; the browser never waits: the API answers in the background with a long wait (a sleeping API and database take about a minute)
   * and the page updates then; a failed call is repeated. Never throws: until the API answers, the structural fallback stays in use.
   */
  async load(): Promise<void> {
    const names = await this.files.get<AppSettings['pageNames']>('page-names.json');
    if (names)
      this.base.update((b) => ({ ...b, pageNames: { ...names, ...b.pageNames } }));
    if (!this.browser)
      return this.request(LOAD_TIMEOUT);
    void this.keepTrying();
  }

  /** The options the logged-in user switched off for themselves; an empty list after a logout. */
  setHidden(codes: string[]): void {
    this.hidden.set(codes);
  }

  /** Asks the API again when it has not answered yet (after a call that is still running). Does nothing once the settings are in place. */
  async ensureLoaded(): Promise<void> {
    await this.running;
    if (!this.loaded)
      await this.request(WAKE_TIMEOUT);
  }

  /** Set the speeds (Mbps) printed on the speed test gauge. Invalid lists are ignored. */
  setGaugeStops(stops: number[]): void {
    if (!validStops(stops))
      return;
    this.change((o) => {
      if (sameStops(stops, this.defaults.speed.gaugeStops))
        delete o.speed;
      else
        o.speed = { gaugeStops: stops };
    });
  }

  /** Replace all unsaved edits, for example with settings pasted into the /master page. */
  import(next: SettingsOverrides): void {
    this.overrides.set(this.clean(next));
  }

  setRefreshSeconds(value: number): void {
    this.change((o) => this.put((o.services ??= {}), 'refreshSeconds', Math.max(0, Math.round(value) || 0), this.defaults.services.refreshSeconds));
  }

  setServicesEnabled(value: boolean): void {
    this.change((o) => this.put((o.services ??= {}), 'enabled', value, this.defaults.services.enabled));
  }

  setConnectionEnabled(value: boolean): void {
    this.change((o) => this.put((o.connection ??= {}), 'enabled', value, this.defaults.connection.enabled));
  }

  /** How many edits are unsaved, optionally only in the given sections. Reads a signal, so templates update when it changes. */
  pending(sections?: SettingsSection[]): number {
    const o = this.slice(this.overrides(), sections);
    return (
      Object.keys(o.features ?? {}).length +
      Object.keys(o.connection?.fields ?? {}).length +
      Object.keys(o.services?.items ?? {}).length +
      (o.connection?.enabled === undefined ? 0 : 1) +
      (o.services?.enabled === undefined ? 0 : 1) +
      (o.services?.refreshSeconds === undefined ? 0 : 1) +
      (o.speed?.gaugeStops === undefined ? 0 : 1)
    );
  }

  setFeature(id: FeatureId, value: boolean): void {
    this.change((o) => this.put((o.features ??= {}), id, value, this.defaults.features[id]));
  }

  setServiceEnabled(id: string, value: boolean): void {
    const base = this.defaults.services.items.find((s) => s.id === id)?.enabled ?? true;
    this.change((o) => this.put(((o.services ??= {}).items ??= {}), id, value, base));
  }

  /**
   * Writes the unsaved edits (all of them, or only those of the given sections) to the master tables (administrators only, with the login), then makes the
   * answer the new saved values and drops the edits that were saved. Resolves with the server's message; rejects with the server's message.
   */
  async save(sections?: SettingsSection[]): Promise<string> {
    const body = this.slice(this.overrides(), sections);
    if (!Object.keys(body).length)
      return '';
    const res = await this.api.sendFull<Partial<AppSettings>>('PUT', '/settings', this.api.json(body), SAVE_TIMEOUT);
    this.base.set(this.merge(res.data));
    this.loaded = true;
    this.overrides.set(this.clean(this.overrides()));
    return res.message ?? '';
  }

  setConnectionField(id: ConnectionField, value: boolean): void {
    this.change((o) => this.put(((o.connection ??= {}).fields ??= {}), id, value, this.defaults.connection.fields[id]));
  }

  // #endregion

  // #region Private Methods

  /** The first load in the browser: a failed call is repeated after each of the waits, then left to the next login. */
  private async keepTrying(): Promise<void> {
    await this.ensureLoaded();
    for (const ms of RETRY_DELAYS) {
      if (this.loaded)
        return;
      await new Promise((resolve) => setTimeout(resolve, ms));
      await this.ensureLoaded();
    }
  }

  /** One call at a time: a call made while one is running joins it. */
  private request(ms: number): Promise<void> {
    return (this.running ??= this.fetch(ms).finally(() => (this.running = null)));
  }

  /** The settings from the API; page names it leaves out keep the built-in ones. */
  private async fetch(ms: number): Promise<void> {
    try {
      const data = await this.api.get<Partial<AppSettings>>('/settings', ms);
      this.base.update((b) => ({ ...this.merge(data), pageNames: { ...b.pageNames, ...data.pageNames } }));
      this.loaded = true;
    } catch (e) {
      console.warn('Settings could not be loaded from the API; using the built-in page names and the empty fallback.', e);
    }
  }

  /** Fills anything the API left out from the fallback, so a partial answer cannot break a page. */
  private merge(data: Partial<AppSettings>): AppSettings {
    const f = EMPTY_SETTINGS;
    return {
      features: { ...f.features, ...data.features },
      pageNames: { ...f.pageNames, ...data.pageNames },
      connection: { enabled: data.connection?.enabled ?? f.connection.enabled, fields: { ...f.connection.fields, ...data.connection?.fields } },
      services: { ...f.services, ...data.services, items: data.services?.items ?? f.services.items },
      speed: { gaugeStops: validStops(data.speed?.gaugeStops) ? data.speed!.gaugeStops : f.speed.gaugeStops },
      signupVerification: data.signupVerification ?? f.signupVerification,
    };
  }

  /** Keep only values that exist in the loaded settings, have the right type and differ from the saved value. */
  private clean(o: SettingsOverrides): SettingsOverrides {
    const d = this.defaults;
    const diff = <T extends object>(src: Partial<T> | undefined, base: T): Partial<T> | undefined => {
      const r: Partial<T> = {};
      for (const k of Object.keys(src ?? {}) as (keyof T)[]) if (k in base && typeof src![k] === typeof base[k] && src![k] !== base[k]) r[k] = src![k];
      return Object.keys(r).length ? r : undefined;
    };
    const out: SettingsOverrides = {};
    const features = diff(o.features, d.features);
    const fields = diff(o.connection?.fields, d.connection.fields);
    const items: Record<string, boolean> = {};
    for (const s of d.services.items) {
      const v = o.services?.items?.[s.id];
      if (typeof v === 'boolean' && v !== s.enabled)
        items[s.id] = v;
    }
    if (features)
      out.features = features;

    const connection: NonNullable<SettingsOverrides['connection']> = {};
    if (typeof o.connection?.enabled === 'boolean' && o.connection.enabled !== d.connection.enabled)
      connection.enabled = o.connection.enabled;
    if (fields)
      connection.fields = fields;
    if (Object.keys(connection).length)
      out.connection = connection;

    const services: NonNullable<SettingsOverrides['services']> = {};
    if (typeof o.services?.enabled === 'boolean' && o.services.enabled !== d.services.enabled)
      services.enabled = o.services.enabled;
    const secs = o.services?.refreshSeconds;
    if (typeof secs === 'number' && Math.max(0, Math.round(secs)) !== d.services.refreshSeconds)
      services.refreshSeconds = Math.max(0, Math.round(secs));
    if (Object.keys(items).length)
      services.items = items;
    if (Object.keys(services).length)
      out.services = services;
    if (validStops(o.speed?.gaugeStops) && !sameStops(o.speed!.gaugeStops!, d.speed.gaugeStops))
      out.speed = { gaugeStops: o.speed!.gaugeStops };
    return out;
  }

  private change(fn: (o: SettingsOverrides) => void): void {
    const next = structuredClone(this.overrides());
    fn(next);
    this.overrides.set(this.clean(next));
  }

  /** The part of the edits that belongs to the given sections (all of it when none are given). */
  private slice(o: SettingsOverrides, sections?: SettingsSection[]): SettingsOverrides {
    const wants = (s: SettingsSection) => !sections || sections.includes(s);
    const features = Object.entries(o.features ?? {}).filter(([id]) => {
      const group = FEATURES.find((f) => f.id === id)?.group;
      return group !== undefined && wants(group);
    });
    const out: SettingsOverrides = {};
    if (features.length)
      out.features = Object.fromEntries(features) as Partial<FeatureFlags>;
    if (o.connection && wants('connection'))
      out.connection = o.connection;
    if (o.services && wants('services'))
      out.services = o.services;
    if (o.speed && wants('speed'))
      out.speed = o.speed;
    return out;
  }

  /** Set a value, or remove it when it equals the saved value so only real differences are kept. */
  private put<T extends object, K extends keyof T>(target: T, key: K, value: T[K], base: T[K]): void {
    if (value === base) {
      delete target[key];
    } else {
      target[key] = value;
    }
  }

  // #endregion
}
