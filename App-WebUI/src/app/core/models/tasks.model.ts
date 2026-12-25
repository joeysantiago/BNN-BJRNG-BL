
/** The three primary tabs of the dashboard. */
export type TaskTab = 'all' | 'active' | 'completed';

export type TaskSort = 'due' | 'priority' | 'created';

/** Worked out from the local date and time of the viewer: overdue = due date (and time) passed and not completed. */
export type TaskStatus = 'pending' | 'ongoing' | 'overdue' | 'completed';

export type TaskRepeat = 'none' | 'daily' | 'weekly' | 'monthly' | 'yearly' | 'custom';

/** The App Lock screen: open (no lock screen), locked (enter the PIN), create / change / remove (the PIN flows of Settings). */
export type TaskLockMode = 'checking' | 'open' | 'locked' | 'create' | 'change' | 'remove';

export type TaskPinStep = 'unlock' | 'current' | 'new' | 'confirm';

/** A reminder of the bell: overdue, due today, or upcoming (the next three days). */
export type TaskReminderKind = 'od' | 'td' | 'up';

export interface TaskChecklistItem {
  id: number;
  text: string;
  isDone: boolean;
  doneOn: string | null;
}

export interface TaskAttachment {
  id: number;
  fileName: string;
  sizeBytes: number;
  contentType: string;
}

/** One task (TaskDto of the API). dueDate is YYYY-MM-DD and dueTime HH:mm:ss, both in the local calendar of the user. Priority: 1 low, 2 medium, 3 high. */
export interface TaskItem {
  id: number;
  title: string;
  priority: number;
  createdOn: string;
  isStarted: boolean;
  repeatUnit: string;
  repeatEvery: number;
  dueDate: string | null;
  dueTime: string | null;
  groupId: number | null;
  remindEnabled: boolean;
  repeatType: TaskRepeat;
  deletedOn: string | null;
  categoryId: number | null;
  modifiedOn: string | null;
  completedOn: string | null;
  description: string | null;
  attachments: TaskAttachment[];
  checklist: TaskChecklistItem[];
}

export interface TaskChecklistRequest {
  id: number | null;
  text: string;
  isDone: boolean;
}

export interface TaskRequest {
  title: string;
  priority: number;
  isStarted: boolean;
  repeatUnit: string;
  repeatEvery: number;
  dueDate: string | null;
  dueTime: string | null;
  groupId: number | null;
  remindEnabled: boolean;
  repeatType: TaskRepeat;
  categoryId: number | null;
  description: string | null;
  checklist: TaskChecklistRequest[];
}

/** What a change did: new or changed tasks (a completed repeating task also brings its next one) and deleted ids. */
export interface TaskChanges {
  tasks: TaskItem[];
  deletedIds: number[];
}

/** Code is set for the built-in categories (named through tasks.cat.<code>); Marketing is the system one. */
export interface TaskCategory {
  id: number;
  name: string;
  color: string;
  isSystem: boolean;
  taskCount: number;
  code: string | null;
}

/** The limits of the app, from the AppSettings table of the server (codes Tasks.*). */
export interface TaskLimits {
  photoEdgePx: number;
  maxBulkTasks: number;
  maxCategories: number;
  maxPhotoBytes: number;
  maxPickedBytes: number;
  maxPhotosPerTask: number;
  maxChecklistItems: number;
}

export interface TaskSettings {
  timeZone: string;
  weekStart: string;
  limits: TaskLimits;
  defaultTab: TaskTab;
  remindBefore: string;
  reminderTime: string;
  mobile: string | null;
  defaultPriority: number;
  lockAfterMinutes: number;
  overdueReminders: boolean;
  upcomingReminders: boolean;
  whatsAppReminders: boolean;
  notificationsEnabled: boolean;
  defaultCategoryId: number | null;
}

export interface TaskHistoryEntry {
  at: string;
  action: string;
  detail: string | null;
}

export interface TaskPinStatus {
  length: number;
  hasPin: boolean;
  locked: boolean;
  canReset: boolean;
  lockAfterMinutes: number;
  lockedUntil: string | null;
}

/** The moment the date rules are worked out for: today (YYYY-MM-DD), the time (HH:mm) and the first day of the week. */
export interface TaskClock {
  now: string;
  today: string;
  sunday: boolean;
}

export interface TaskReminder {
  task: TaskItem;
  kind: TaskReminderKind;
}

/** A heading of the task list (Overdue, Today, January 2027, ...) with its tasks. */
export interface TaskGroup {
  key: string;
  label: string;
  overdue: boolean;
  tasks: TaskItem[];
}

export interface TaskSummary {
  done: number;
  total: number;
  active: number;
  overdue: number;
}

/** The month (YYYY-MM) and year chips, built from the due dates of the tasks plus the current month and year. */
export interface TaskPeriods {
  years: string[];
  months: string[];
}

export interface TaskToast {
  id: number;
  text: string;
  error: boolean;
  undo: (() => void) | null;
}

/** What the person a task is shared with may do: read opens it, edit also changes it. Deleting and sharing stay with the owner. */
export type TaskSharePermission = 'read' | 'edit';

/** A share waits for the person to accept it; accepted ones are in their Shared with me tab. */
export type TaskShareStatus = 'pending' | 'accepted' | 'declined';

/** The admin renames and deletes the group, invites and removes people and deletes any task of it; a member adds and edits tasks. */
export type TaskGroupRole = 'admin' | 'member';

/** The dashboard: the user's own tasks, or the tasks others shared with them. */
export type TaskView = 'mine' | 'shared';

/** One person a task is shared with, as its owner sees it. sharedWith is the e-mail or mobile number the owner typed; expiresOn (UTC) is when their access ends, null for never. */
export interface TaskShare {
  id: number;
  name: string;
  createdOn: string;
  sharedWith: string;
  expiresOn: string | null;
  status: TaskShareStatus;
  permission: TaskSharePermission;
}

/** A task someone shared with the user (TaskSharedDto): the share, who shared it and the task. */
export interface TaskShared {
  id: number;
  task: TaskItem;
  sharedOn: string;
  groupName: string;
  ownerName: string;
  groupId: number | null;
  status: TaskShareStatus;
  permission: TaskSharePermission;
}

/** The editor sheet: an existing task, or a new one (optionally on a given due date). */
export interface TaskEditorState {
  due: string | null;
  groupId?: number | null;
  task: TaskItem | null;
}

/** One person of a task group (TaskGroupMemberDto). invitedWith is the e-mail or mobile number the admin typed. */
export interface TaskGroupMember {
  id: number;
  name: string;
  role: TaskGroupRole;
  invitedWith: string;
  expiresOn: string | null;
  status: TaskShareStatus;
}

/** An existing account the admin can pick to invite; `to` is its e-mail address. */
export interface TaskGroupCandidate {
  to: string;
  name: string;
}

/** A task group of the user (accepted) or an invitation waiting for an answer (pending). Members are listed for accepted groups only. */
export interface TaskPeopleGroup {
  id: number;
  name: string;
  memberId: number;
  invitedBy: string;
  role: TaskGroupRole;
  status: TaskShareStatus;
  members: TaskGroupMember[];
}

/** A group with all its tasks: the ones the user made and the ones the other members made. */
export interface TaskGroupSection {
  group: TaskPeopleGroup;
  tasks: TaskItem[];
}

/** A checklist line while the editor is open. key is local; id is null for a new line. */
export interface TaskDraftItem {
  id: number | null;
  key: number;
  text: string;
  isDone: boolean;
}

/** A picture picked in the editor, not uploaded yet. */
export interface TaskDraftPhoto {
  file: Blob;
  key: number;
  url: string;
  name: string;
}

/** One day of the calendar. */
export interface TaskCalendarDay {
  day: number;
  key: string;
  out: boolean;
  today: boolean;
  tasks: TaskItem[];
}

/** A question the user must answer before a change that cannot be undone (delete my account, delete a user). */
export interface TaskConfirm {
  text: string;
  action: string;
  resolve: (ok: boolean) => void;
}

/** The answer of a change on the Users tab. */
export interface TaskNotice {
  text: string;
  error: boolean;
}

/** One picture shown full size. */
export interface TaskViewerState {
  index: number;
  urls: string[];
}
