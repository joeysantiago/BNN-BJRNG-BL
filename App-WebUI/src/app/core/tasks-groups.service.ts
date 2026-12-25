import { isPlatformBrowser } from '@angular/common';
import { TasksApiService } from './tasks-api.service';
import { TasksStateService } from './tasks-state.service';
import { Injectable, PLATFORM_ID, computed, inject, signal } from '@angular/core';
import { TaskGroupSection, TaskPeopleGroup, TaskGroupCandidate } from './models/tasks.model';

const REFRESH_MS = 45000;

/**
 * The task groups of the user (a family, a team): the groups and invitations, and the tasks of every group (the user's own and the ones the other members made).
 * Every accepted member adds and edits the tasks of the group; the admin also manages the people. The tasks of the other members come with Shared with me
 * (TasksStateService.shared) and are refreshed here while the app is open, so a task a family member adds shows up without reloading.
 */
@Injectable({ providedIn: 'root' })

export class TasksGroupsService {
  private timer?: ReturnType<typeof setInterval>;
  readonly list = signal<TaskPeopleGroup[]>([]);
  readonly managing = signal(false);
  private readonly api = inject(TasksApiService);
  private readonly state = inject(TasksStateService);
  private readonly browser = isPlatformBrowser(inject(PLATFORM_ID));
  readonly requests = computed(() => this.list().filter((g) => g.status === 'pending'));
  readonly joined = computed(() => this.list().filter((g) => g.status === 'accepted'));
  readonly sections = computed<TaskGroupSection[]>(() => this.joined().map((group) => ({ group, tasks: this.tasksOf(group.id) })));

  // #region Public Methods

  /** Loads the groups and starts refreshing the tasks of the other members. Called when the app opens and after it is unlocked. */
  async load(): Promise<void> {
    try {
      this.list.set(await this.api.groups());
    } catch {
      return;
    }
    if (this.browser && !this.timer)
      this.timer = setInterval(() => void this.refresh(), REFRESH_MS);
  }

  /** The group with this id (accepted or waiting), or null. */
  find(id: number | null): TaskPeopleGroup | null {
    return id === null ? null : (this.list().find((g) => g.id === id) ?? null);
  }

  async create(name: string): Promise<boolean> {
    return this.run(() => this.api.createGroup(name));
  }

  async remove(group: TaskPeopleGroup): Promise<boolean> {
    return this.run(() => this.api.deleteGroup(group.id));
  }

  async leave(group: TaskPeopleGroup): Promise<boolean> {
    return this.run(() => this.api.removeMember(group.memberId));
  }

  /** The people the admin can pick from; a failed read leaves the list empty, the address can still be typed. */
  async candidates(groupId: number): Promise<TaskGroupCandidate[]> {
    try {
      return await this.api.groupCandidates(groupId);
    } catch {
      return [];
    }
  }

  async rename(group: TaskPeopleGroup, name: string): Promise<boolean> {
    return this.run(() => this.api.renameGroup(group.id, name));
  }

  async invite(group: TaskPeopleGroup, to: string, expiresOn: string | null): Promise<boolean> {
    return this.run(() => this.api.invite(group.id, to, expiresOn));
  }

  /** The admin removes one person from the group. */
  async removeMember(memberId: number): Promise<boolean> {
    return this.run(() => this.api.removeMember(memberId));
  }

  /** Accepts (the group and its tasks show up) or declines an invitation. */
  async respond(group: TaskPeopleGroup, accept: boolean): Promise<boolean> {
    return this.run(() => (accept ? this.api.acceptGroup(group.id) : this.api.declineGroup(group.id)));
  }

  // #endregion

  // #region Private Methods

  /** Reads the tasks of the other members again (and the people of the groups), quietly: a failed read keeps what is on screen. */
  private async refresh(): Promise<void> {
    if (document.hidden || !this.joined().length)
      return;
    try {
      const [groups, shared] = await Promise.all([this.api.groups(), this.api.shared()]);
      if (JSON.stringify(groups) !== JSON.stringify(this.list()))
        this.list.set(groups);
      if (JSON.stringify(shared) !== JSON.stringify(this.state.shared()))
        this.state.shared.set(shared);
    } catch {
      /* keep what is shown */
    }
  }

  /** Everything of a group: the tasks the user made in it and the ones of the other members, oldest first. */
  private tasksOf(groupId: number) {
    const others = this.state.shared().filter((s) => s.groupId === groupId && s.status === 'accepted').map((s) => s.task);
    return [...this.state.tasks().filter((t) => t.groupId === groupId), ...others].sort((a, b) => a.id - b.id);
  }

  /** One change of a group, then the groups and all tasks are read again (a deleted group takes its label off the tasks). Shows the message of the server. */
  private async run(call: () => Promise<{ message: string | null }>): Promise<boolean> {
    try {
      const res = await call();
      this.state.toast(res.message ?? '');
      const [groups, shared, tasks] = await Promise.all([this.api.groups(), this.api.shared(), this.api.tasks()]);
      this.list.set(groups);
      this.state.shared.set(shared);
      this.state.tasks.set(tasks);
      return true;
    } catch (e) {
      if ((e as { status?: number }).status !== 423)
        this.state.toast((e as Error).message, true);
      return false;
    }
  }

  // #endregion
}
