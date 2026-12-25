import { TaskIcon } from '../task-icon/task-icon';
import { I18nService } from '../../../../core/i18n.service';
import { TasksStateService } from '../../../../core/tasks-state.service';
import { TasksGroupsService } from '../../../../core/tasks-groups.service';
import { TaskPeopleGroup, TaskGroupCandidate } from '../../../../core/models/tasks.model';
import { Component, ElementRef, ViewEncapsulation, inject, signal, viewChild } from '@angular/core';
import { formatMoment, fromInputValue, isExpired, toInputValue } from '../../../../core/tasks-dates';

/**
 * The sheet that manages the task groups: make a group, see its people, and (admin) rename it, invite people by e-mail address or mobile number, remove people
 * or delete the group; any member can leave. Invitations waiting for an answer are accepted or declined here and on the Shared tab of the list.
 */
@Component({
  selector: 'app-task-groups',
  imports: [TaskIcon],
  templateUrl: './task-groups.html',
  styleUrl: './task-groups.scss',
  encapsulation: ViewEncapsulation.None,
  host: { '(document:keydown.escape)': 'close()' },
})

export class TaskGroups {
  protected readonly busy = signal(false);
  protected readonly name = signal('');
  protected readonly invite = signal('');
  protected readonly expiry = signal('');
  protected readonly isExpired = isExpired;
  protected readonly toInputValue = toInputValue;
  protected readonly formatMoment = formatMoment;
  protected readonly i18n = inject(I18nService);
  protected readonly groups = inject(TasksGroupsService);
  protected readonly state = inject(TasksStateService);
  protected readonly open = signal<number | null>(null);
  protected readonly candidates = signal<TaskGroupCandidate[]>([]);
  private readonly nameInput = viewChild.required<ElementRef<HTMLInputElement>>('nameInput');

  // #region Public Methods

  close(): void {
    this.groups.managing.set(false);
  }

  /** Opens or closes the people of one group. */
  async toggle(group: TaskPeopleGroup): Promise<void> {
    this.open.set(this.open() === group.id ? null : group.id);
    this.invite.set('');
    this.expiry.set('');
    this.candidates.set([]);
    await this.loadCandidates(group);
  }

  /** Closes when the dark area around the sheet is clicked (not the sheet itself). */
  scrim(event: MouseEvent): void {
    if (event.target === event.currentTarget)
      this.close();
  }

  async leave(group: TaskPeopleGroup): Promise<void> {
    await this.groups.leave(group);
  }

  async remove(group: TaskPeopleGroup): Promise<void> {
    if (await this.state.confirm(this.i18n.t('tasks.group.deleteAsk', { name: group.name }), this.i18n.t('tasks.delete')))
      await this.groups.remove(group);
  }

  async create(event: Event): Promise<void> {
    event.preventDefault();
    const name = this.name().trim();
    if (!name) {
      this.nameInput().nativeElement.focus();
      return;
    }
    if (await this.act(() => this.groups.create(name)))
      this.name.set('');
  }

  async rename(group: TaskPeopleGroup, name: string): Promise<void> {
    if (name.trim() && name.trim() !== group.name)
      await this.groups.rename(group, name.trim());
  }

  async send(event: Event, group: TaskPeopleGroup): Promise<void> {
    event.preventDefault();
    const to = this.invite().trim();
    if (to && (await this.act(() => this.groups.invite(group, to, fromInputValue(this.expiry()))))) {
      this.invite.set('');
      await this.loadCandidates(group);
    }
  }

  /** A new end of access for one person of the group, also to invite them again after it ran out; an empty value means no expiry. */
  async setExpiry(group: TaskPeopleGroup, invitedWith: string, value: string): Promise<void> {
    await this.groups.invite(group, invitedWith, fromInputValue(value));
  }

  // #endregion

  // #region Private Methods

  private async act(call: () => Promise<boolean>): Promise<boolean> {
    if (this.busy())
      return false;
    this.busy.set(true);
    try {
      return await call();
    } finally {
      this.busy.set(false);
    }
  }

  /** Only the admin invites, so only the admin reads the list; a late answer for a group that was closed meanwhile is dropped. */
  private async loadCandidates(group: TaskPeopleGroup): Promise<void> {
    if (this.open() !== group.id || group.role !== 'admin')
      return;
    const found = await this.groups.candidates(group.id);
    if (this.open() === group.id)
      this.candidates.set(found);
  }

  // #endregion
}
