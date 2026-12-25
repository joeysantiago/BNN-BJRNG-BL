export const environment = {
  name: 'development',
  apiBaseUrl: 'https://localhost:7001/api',
  // QA only: the Android app signs in by itself as a quick login user (AuthService.autoLogin). Never true outside QA.
  autoQuickLogin: false,
  // Waiting times in milliseconds. A sleeping Azure SQL database (free offer) can take about a minute to wake up, so calls that reach it wait longer.
  timings: {
    authCallMs: 120000,
    tabHelloMs: 300,
    renewBeforeMs: 60000,
    apiWakeMs: 120000,
    settingsLoadMs: 5000,
    settingsSaveMs: 15000,
    settingsRetryMs: [2000, 5000, 15000, 30000],
    musicLoadMs: 120000,
    musicResumeGapMs: 60000
  },
  // Khataebook bill photos. Keep maxPhotos and maxPhotoBytes in step with the API (Khata:Limits:MaxPhotosPerEntry / MaxPhotoBytes).
  khata: {
    maxPhotos: 3,
    photoEdgePx: 1600,
    maxPhotoBytes: 2097152,
    maxPickedBytes: 10485760,
    contactPhotoPx: 512,
    maxContactPhotoBytes: 524288
  },
  // Disposable mail domains that cannot sign up (checked before a code is sent; the API checks its own list, Auth:BlockedEmailDomains).
  blockedEmailDomains: ['yopmail.com', 'mailinator.com', 'guerrillamail.com', '10minutemail.com', 'tempmail.com', 'temp-mail.org', 'trashmail.com', 'sharklasers.com', 'getnada.com', 'dispostable.com']
};
