using Microsoft.EntityFrameworkCore;
using Thakurg.Application.Common;
using Thakurg.Application.Repositories;
using Thakurg.Contracts.Auth;
using Thakurg.Contracts.Tasks;
using Thakurg.Domain.Common;
using Thakurg.Domain.Entities;

namespace Thakurg.Infrastructure.Repositories;

// Groups are read only while they are live. Declined invitations are left out of every list; a removed person's row is kept (soft-deleted) so inviting them again reuses it.
public class TaskGroupRepository : ITaskGroupRepository
{
    private readonly ICommonDbContext _dbContext;

    private readonly ITaskRepository _taskRepository;

    public TaskGroupRepository(ICommonDbContext dbContext, ITaskRepository taskRepository)
    {
        _dbContext = dbContext;
        _taskRepository = taskRepository;
    }

    #region Public Methods

    public Task SaveChangesAsync(CancellationToken cancellationToken)
    {
        return _dbContext.SaveChangesAsync(cancellationToken);
    }

    public async Task AddGroupAsync(TaskGroup group, CancellationToken cancellationToken)
    {
        _dbContext.TaskGroups.Add(group);
        await _dbContext.SaveChangesAsync(cancellationToken);
    }

    public async Task AddMemberAsync(TaskGroupMember member, CancellationToken cancellationToken)
    {
        _dbContext.TaskGroupMembers.Add(member);
        await _dbContext.SaveChangesAsync(cancellationToken);
    }

    public Task<TaskGroup?> GetGroupAsync(int groupId, CancellationToken cancellationToken)
    {
        return _dbContext.TaskGroups.WhereActive().FirstOrDefaultAsync(g => g.Id == groupId, cancellationToken);
    }

    // The tasks of a deleted group stay with the people who made them, without a group.
    public async Task ClearGroupAsync(int groupId, DateTime now, CancellationToken cancellationToken)
    {
        await _dbContext.TaskItems.Where(t => t.GroupId == groupId).ExecuteUpdateAsync(s => s.SetProperty(t => t.GroupId, (int?)null).SetProperty(t => t.ModifiedOn, now), cancellationToken);
    }

    // A person of a live group, by the id of the row.
    public Task<TaskGroupMember?> GetMemberAsync(int memberId, CancellationToken cancellationToken)
    {
        return _dbContext.TaskGroupMembers.WhereActive().FirstOrDefaultAsync(m => m.Id == memberId && _dbContext.TaskGroups.WhereActive().Any(g => g.Id == m.GroupId), cancellationToken);
    }

    // Active accounts that may open Tasks (ticked for them, or administrators) and are not in the group yet; removed and declined people can be picked again.
    public Task<List<TaskGroupCandidateDto>> GetCandidatesAsync(int groupId, CancellationToken cancellationToken)
    {
        var members = _dbContext.TaskGroupMembers.WhereActive().Where(m => m.GroupId == groupId && m.Status != TaskShareStatuses.Declined).Select(m => m.UserId);
        var ticked = _dbContext.UserAppAccess.WhereActive().Where(a => _dbContext.Apps.WhereActive().Any(app => app.Id == a.AppId && app.Code == AppCodes.Tasks)).Select(a => a.UserId);
        var admins = _dbContext.Roles.Where(r => r.Code == RoleCodes.Admin || r.Code == RoleCodes.SuperAdmin).Select(r => r.Id);

        return _dbContext.Users.AsNoTracking().WhereActive().Where(u => !members.Contains(u.Id) && (ticked.Contains(u.Id) || admins.Contains(u.RoleId))).OrderBy(u => u.DisplayName).ThenBy(u => u.Id).Select(u => new TaskGroupCandidateDto { To = u.Email, Name = u.DisplayName }).ToListAsync(cancellationToken);
    }

    // The row of one group and one account, removed ones too (GroupId + UserId is unique).
    public Task<TaskGroupMember?> GetMembershipAsync(int groupId, int accountUserId, CancellationToken cancellationToken)
    {
        return _dbContext.TaskGroupMembers.FirstOrDefaultAsync(m => m.GroupId == groupId && m.UserId == accountUserId && m.IsActive && !m.IsDeleted, cancellationToken);
    }

    // Pending and accepted memberships of the account that have not expired, with their live groups (a group the person is out of by expiry disappears for them).
    public async Task<List<(TaskGroupMember Member, TaskGroup Group)>> GetMineAsync(int accountUserId, CancellationToken cancellationToken)
    {
        var now = DateTime.UtcNow;
        var rows = await _dbContext.TaskGroupMembers.AsNoTracking().WhereActive().Where(m => m.UserId == accountUserId && m.Status != TaskShareStatuses.Declined && (m.ExpiresOn == null || m.ExpiresOn > now)).Join(_dbContext.TaskGroups.WhereActive(), m => m.GroupId, g => g.Id, (m, g) => new { Member = m, Group = g }).OrderBy(r => r.Group.Name).ThenBy(r => r.Group.Id).ToListAsync(cancellationToken);

        return rows.Select(r => (r.Member, r.Group)).ToList();
    }

    public async Task<List<(TaskGroupMember Member, string Name)>> GetMembersAsync(IReadOnlyCollection<int> groupIds, CancellationToken cancellationToken)
    {
        var rows = await _dbContext.TaskGroupMembers.AsNoTracking().WhereActive().Where(m => groupIds.Contains(m.GroupId) && m.Status != TaskShareStatuses.Declined).Join(_dbContext.Users, m => m.UserId, u => u.Id, (m, u) => new { Member = m, u.DisplayName }).OrderBy(r => r.Member.Id).ToListAsync(cancellationToken);

        return rows.Select(r => (r.Member, r.DisplayName)).ToList();
    }

    // The tasks other people made in the groups the account is in, with their group and the name of the person who made them.
    public async Task<List<(TaskItem Task, TaskGroup Group, string OwnerName)>> GetIncomingTasksAsync(int accountUserId, int userId, CancellationToken cancellationToken)
    {
        var tasks = await _taskRepository.GetGroupTasksAsync(accountUserId, userId, cancellationToken);
        var groupIds = tasks.Select(t => t.GroupId!.Value).Distinct().ToList();
        var groups = await _dbContext.TaskGroups.AsNoTracking().Where(g => groupIds.Contains(g.Id)).ToDictionaryAsync(g => g.Id, cancellationToken);
        var ownerIds = tasks.Select(t => t.UserId).Distinct().ToList();
        var owners = await _dbContext.TaskUsers.AsNoTracking().Where(o => ownerIds.Contains(o.Id)).Join(_dbContext.Users, o => o.UserId, u => u.Id, (o, u) => new { o.Id, u.DisplayName }).ToDictionaryAsync(o => o.Id, o => o.DisplayName, cancellationToken);

        return tasks.Select(t => (t, groups[t.GroupId!.Value], owners.GetValueOrDefault(t.UserId) ?? string.Empty)).ToList();
    }

    #endregion
}
