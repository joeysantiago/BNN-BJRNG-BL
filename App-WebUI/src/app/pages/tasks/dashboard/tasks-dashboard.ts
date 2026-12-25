import { TaskCard } from '../ui/task-card/task-card';
import { TaskIcon } from '../ui/task-icon/task-icon';
import { AuthService } from '../../../core/auth.service';
import { I18nService } from '../../../core/i18n.service';
import { TasksStateService } from '../../../core/tasks-state.service';
import { TasksGroupsService } from '../../../core/tasks-groups.service';
import { formatYmd, isDone, monthLabel } from '../../../core/tasks-dates';
import { TaskGroup, TaskRequest, TaskTab } from '../../../core/models/tasks.model';
import { Component, ViewEncapsulation, computed, inject, signal } from '@angular/core';

/**
 * The task list. The four primary tabs (All, Active, Completed, Overdue = Active with the Overdue date filter) come first; the date filters (Today, Current week, Next week, Current month,
 * Upcoming, Overdue, No due date, a month, a year) and the category filters (Marketing and the others) narrow the tab, and the search narrows
 * further. Every filter works inside every tab, so "Active + Today" or "Completed + Marketing" show exactly those tasks.
 */
@Component({
  selector: 'app-tasks-dashboard',
  imports: [TaskIcon, TaskCard],
  templateUrl: './tasks-dashboard.html',
  styleUrl: './tasks-dashboard.scss',
  encapsulation: ViewEncapsulation.None,
})

export class TasksDashboard {
  /** The menu the pointer opened (hover); the click that follows keeps it open instead of closing it. */
  private hovered = false;
  private drag: { group: string; index: number } | null = null;
  protected readonly quick = signal('');
  protected readonly over = signal<string | null>(null);
  protected readonly formatYmd = formatYmd;
  protected readonly auth = inject(AuthService);
  protected readonly i18n = inject(I18nService);
  private closeTimer?: ReturnType<typeof setTimeout>;
  protected readonly state = inject(TasksStateService);
  protected readonly groups = inject(TasksGroupsService);
  protected readonly menu = signal<'when' | 'cat' | null>(null);
  protected readonly tabs: TaskTab[] = ['all', 'active', 'completed'];
  protected readonly mine = computed(() => this.state.view() === 'mine');
  protected readonly plain = computed(() => this.state.accepted().filter((s) => !s.groupId));
  protected readonly scopes = ['all', 'today', 'week', 'nextweek', 'month', 'upcoming', 'overdue', 'nodate'];
  protected readonly overdueOn = computed(() => this.state.tab() === 'active' && this.state.scope() === 'overdue');
  protected readonly weekday = computed(() => new Intl.DateTimeFormat(this.state.locale(), { weekday: 'long' }).format(this.state.moment()));
  protected readonly dueToday = computed(() => this.state.tasks().filter((t) => t.dueDate === this.state.clock().today && !isDone(t)).length);
  protected readonly scopeName = computed(() => {
    const s = this.state.scope();
    if (s.startsWith('m:'))
      return this.month(s.slice(2));
    return s.startsWith('y:') ? this.i18n.t('tasks.scope.year', { year: s.slice(2) }) : this.i18n.t('tasks.scope.' + s);
  });
  protected readonly greeting = computed(() => {
    const hour = this.state.moment().getHours();
    const name = (this.auth.user()?.displayName ?? '').split(/\s+/)[0];
    return this.i18n.t(hour < 12 ? 'tasks.greet.morning' : hour < 17 ? 'tasks.greet.afternoon' : 'tasks.greet.evening', { name });
  });
  protected readonly empty = computed(() => {
    if (this.state.scope() === 'overdue' && this.state.tab() === 'completed')
      return this.i18n.t('tasks.empty.overdueDone');
    return this.state.query().trim() ? this.i18n.t('tasks.empty.search', { q: this.state.query().trim() }) : this.i18n.t('tasks.empty.none');
  });

  // #region Public Methods

  leave(): void {
    this.closeTimer = setTimeout(() => {
      this.hovered = false;
      this.menu.set(null);
    }, 200);
  }

  /** Opens the task editor for a new task of the group. */
  addTo(groupId: number): void {
    this.state.editor.set({ task: null, due: null, groupId });
  }

  /** Shared with me: share requests to answer and the tasks others shared with the user. */
  showShared(): void {
    this.state.view.set('shared');
    this.state.stopSelecting();
  }

  /** The Overdue tab: the active tasks past their due date (the category and search stay). */
  showOverdue(): void {
    this.state.view.set('mine');
    this.state.tab.set('active');
    this.state.scope.set('overdue');
    this.state.stopSelecting();
  }

  dragStart(event: DragEvent, group: string, index: number): void {
    this.drag = { group, index };
    event.dataTransfer?.setData('text/plain', String(index));
    if (event.dataTransfer)
      event.dataTransfer.effectAllowed = 'move';
  }

  dragOver(event: DragEvent, group: string): void {
    if (this.drag?.group === group)
      event.preventDefault();
  }

  /** Drops the dragged task onto another task of the same group; the order is kept on this device. */
  drop(event: DragEvent, group: TaskGroup, index: number): void {
    event.preventDefault();
    if (this.drag?.group === group.key)
      this.state.reorder(group.tasks, this.drag.index, index);
    this.drag = null;
  }

  dragEnd(): void {
    this.drag = null;
    this.over.set(null);
  }

  /** Touch: the grip at the card's edge starts the drag (the rest of the card still scrolls the page). */
  touchStart(event: PointerEvent, group: string, index: number): void {
    if (event.pointerType === 'mouse')
      return;
    this.drag = { group, index };
    (event.target as HTMLElement).setPointerCapture(event.pointerId);
  }

  touchMove(event: PointerEvent): void {
    if (!this.drag)
      return;
    this.over.set(this.rowAt(event)?.key ?? null);
    if (event.clientY < 80)
      window.scrollBy(0, -12);
    else if (event.clientY > window.innerHeight - 80)
      window.scrollBy(0, 12);
  }

  touchEnd(event: PointerEvent, group: TaskGroup): void {
    const row = this.drag ? this.rowAt(event) : null;
    if (this.drag && row?.group === group.key && row.group === this.drag.group)
      this.state.reorder(group.tasks, this.drag.index, row.index);
    this.dragEnd();
  }

  private rowAt(event: PointerEvent): { group: string; index: number; key: string } | null {
    const el = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('.drag-row');
    if (!el)
      return null;
    const group = el.dataset['group'] ?? '';
    const index = Number(el.dataset['index']);
    return { group, index, key: group + ':' + index };
  }

  month(ym: string): string {
    return monthLabel(ym, this.state.locale());
  }

  /** A date filter from the When menu (Today, a month, a year, ...). */
  pick(scope: string): void {
    this.state.scope.set(scope);
    this.menu.set(null);
  }

  /** One of All, Active, Completed; leaving the Overdue tab also leaves its date filter. */
  setTab(tab: TaskTab): void {
    this.state.view.set('mine');
    if (this.overdueOn())
      this.state.scope.set('all');
    this.state.tab.set(tab);
    this.state.stopSelecting();
  }

  moveTo(value: string): void {
    if (value)
      void this.state.bulk('category', value === 'none' ? null : Number(value));
  }

  /** The menus open on hover (mouse) and on a tap or click (touch, keyboard); a short delay lets the pointer reach the list. */
  hover(menu: 'when' | 'cat'): void {
    clearTimeout(this.closeTimer);
    this.hovered = this.menu() !== menu;
    this.menu.set(menu);
  }

  toggle(menu: 'when' | 'cat'): void {
    clearTimeout(this.closeTimer);
    this.menu.set(this.menu() === menu && !this.hovered ? null : menu);
    this.hovered = false;
  }

  /** Quick add: the title only; the due date follows the date filter, the category the category filter, the rest the user's defaults. */
  async addQuick(event: Event): Promise<void> {
    event.preventDefault();
    const title = this.quick().trim();
    if (!title)
      return;
    const s = this.state.settings();
    const category = this.state.category();
    const request: TaskRequest = { title, description: null, groupId: null, dueDate: this.state.quickDue(), dueTime: null, priority: s?.defaultPriority ?? 2, categoryId: category === 'all' ? (s?.defaultCategoryId ?? null) : category, isStarted: false, remindEnabled: true, repeatType: 'none', repeatEvery: 1, repeatUnit: '', checklist: [] };
    if (await this.state.save(null, request))
      this.quick.set('');
  }

  pickCategory(category: number | 'all'): void {
    this.state.category.set(category);
    this.menu.set(null);
  }

  // #endregion
}
