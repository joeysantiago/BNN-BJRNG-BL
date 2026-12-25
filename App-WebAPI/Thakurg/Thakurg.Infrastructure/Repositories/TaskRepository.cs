using Microsoft.EntityFrameworkCore;
using Thakurg.Application.Common;
using Thakurg.Application.Repositories;
using Thakurg.Contracts.Tasks;
using Thakurg.Domain.Common;
using Thakurg.Domain.Entities;

namespace Thakurg.Infrastructure.Repositories;

// Every query is limited to the tasks of one user (and, for group tasks, to the groups the caller is in). Checklist lines and pictures are loaded with the task (only the live ones, in order).
public class TaskRepository : ITaskRepository
{
    private readonly ICommonDbContext _dbContext;

    public TaskRepository(ICommonDbContext dbContext)
    {
        _dbContext = dbContext;
    }

    #region Public Methods

    public Task SaveChangesAsync(CancellationToken cancellationToken)
    {
        return _dbContext.SaveChangesAsync(cancellationToken);
    }

    public async Task AddTaskAsync(TaskItem task, CancellationToken cancellationToken)
    {
        _dbContext.TaskItems.Add(task);
        await _dbContext.SaveChangesAsync(cancellationToken);
    }

    // An accepted member of a live group whose access has not expired.
    public Task<bool> IsGroupMemberAsync(int accountUserId, int groupId, CancellationToken cancellationToken)
    {
        var now = DateTime.UtcNow;

        return _dbContext.TaskGroupMembers.AsNoTracking().WhereActive().AnyAsync(m => m.GroupId == groupId && m.UserId == accountUserId && m.Status == TaskShareStatuses.Accepted && (m.ExpiresOn == null || m.ExpiresOn > now) && _dbContext.TaskGroups.WhereActive().Any(g => g.Id == m.GroupId), cancellationToken);
    }

    public Task<int> CountCategoriesAsync(int userId, CancellationToken cancellationToken)
    {
        return _dbContext.TaskCategories.WhereActive().CountAsync(c => c.UserId == userId, cancellationToken);
    }

    public Task<List<TaskItem>> GetTasksAsync(int userId, CancellationToken cancellationToken)
    {
        return WithDetails(_dbContext.TaskItems.AsNoTracking().WhereActive().Where(t => t.UserId == userId)).OrderBy(t => t.Id).ToListAsync(cancellationToken);
    }

    public Task<List<TaskItem>> GetDeletedAsync(int userId, CancellationToken cancellationToken)
    {
        return WithDetails(_dbContext.TaskItems.AsNoTracking().Where(t => t.UserId == userId && t.IsActive && t.IsSoftDeleted && !t.IsDeleted)).OrderByDescending(t => t.DeletedOn).ToListAsync(cancellationToken);
    }

    public async Task AddCategoryAsync(TaskCategory category, CancellationToken cancellationToken)
    {
        _dbContext.TaskCategories.Add(category);
        await _dbContext.SaveChangesAsync(cancellationToken);
    }

    public Task<TaskItem?> GetTaskAsync(int userId, int taskId, CancellationToken cancellationToken)
    {
        return GetTaskAsync(userId, taskId, false, cancellationToken);
    }

    // A live task of a group the account administers, whoever made it (the admin may delete any task of the group).
    public Task<TaskItem?> GetGroupAdminTaskAsync(int accountUserId, int taskId, CancellationToken cancellationToken)
    {
        var now = DateTime.UtcNow;

        return WithDetails(_dbContext.TaskItems.WhereActive().Where(t => t.Id == taskId && t.GroupId != null && _dbContext.TaskGroupMembers.WhereActive().Any(m => m.GroupId == t.GroupId && m.UserId == accountUserId && m.Role == TaskGroupRoles.Admin && m.Status == TaskShareStatuses.Accepted && (m.ExpiresOn == null || m.ExpiresOn > now)) && _dbContext.TaskGroups.WhereActive().Any(g => g.Id == t.GroupId))).FirstOrDefaultAsync(cancellationToken);
    }

    // The live tasks of the groups the account is in (accepted) that other people made (userId is the TaskUsers.Id of the caller, whose own tasks are read with GetTasksAsync).
    public Task<List<TaskItem>> GetGroupTasksAsync(int accountUserId, int userId, CancellationToken cancellationToken)
    {
        var now = DateTime.UtcNow;

        return WithDetails(_dbContext.TaskItems.AsNoTracking().WhereActive().Where(t => t.UserId != userId && t.GroupId != null && _dbContext.TaskGroupMembers.WhereActive().Any(m => m.GroupId == t.GroupId && m.UserId == accountUserId && m.Status == TaskShareStatuses.Accepted && (m.ExpiresOn == null || m.ExpiresOn > now)) && _dbContext.TaskGroups.WhereActive().Any(g => g.Id == t.GroupId))).OrderBy(t => t.Id).ToListAsync(cancellationToken);
    }

    public Task<List<TaskCategory>> GetCategoriesAsync(int userId, CancellationToken cancellationToken)
    {
        return _dbContext.TaskCategories.WhereActive().Where(c => c.UserId == userId).OrderBy(c => c.SortOrder).ThenBy(c => c.Id).ToListAsync(cancellationToken);
    }

    public Task<Dictionary<int, int>> CountByCategoryAsync(int userId, CancellationToken cancellationToken)
    {
        return _dbContext.TaskItems.AsNoTracking().WhereActive().Where(t => t.UserId == userId && t.CategoryId != null).GroupBy(t => t.CategoryId!.Value).ToDictionaryAsync(g => g.Key, g => g.Count(), cancellationToken);
    }

    public async Task AddHistoryAsync(IEnumerable<TaskHistory> history, CancellationToken cancellationToken)
    {
        _dbContext.TaskHistory.AddRange(history);
        await _dbContext.SaveChangesAsync(cancellationToken);
    }

    public Task<List<TaskHistory>> GetHistoryAsync(int userId, int taskId, CancellationToken cancellationToken)
    {
        return _dbContext.TaskHistory.AsNoTracking().WhereActive().Where(h => h.TaskId == taskId && _dbContext.TaskItems.Any(t => t.Id == taskId && t.UserId == userId)).OrderByDescending(h => h.Id).ToListAsync(cancellationToken);
    }

    public Task<TaskCategory?> GetCategoryAsync(int userId, int categoryId, CancellationToken cancellationToken)
    {
        return _dbContext.TaskCategories.WhereActive().FirstOrDefaultAsync(c => c.UserId == userId && c.Id == categoryId, cancellationToken);
    }

    public Task<TaskItem?> GetTaskAsync(int userId, int taskId, bool deleted, CancellationToken cancellationToken)
    {
        return WithDetails(_dbContext.TaskItems.Where(t => t.Id == taskId && t.UserId == userId && t.IsActive && !t.IsDeleted && t.IsSoftDeleted == deleted)).FirstOrDefaultAsync(cancellationToken);
    }

    // A picture is found only through a live task of the same user, so nobody can open another user's pictures by guessing ids.
    public Task<TaskAttachment?> GetAttachmentAsync(int userId, int attachmentId, CancellationToken cancellationToken)
    {
        return _dbContext.TaskAttachments.WhereActive().Where(a => a.Id == attachmentId && _dbContext.TaskItems.WhereActive().Any(t => t.Id == a.TaskId && t.UserId == userId)).FirstOrDefaultAsync(cancellationToken);
    }

    // The tasks of a deleted category keep living without a category (deleted tasks too, so a restore finds no dangling category).
    public async Task ClearCategoryAsync(int userId, int categoryId, DateTime now, CancellationToken cancellationToken)
    {
        await _dbContext.TaskItems.Where(t => t.UserId == userId && t.CategoryId == categoryId).ExecuteUpdateAsync(s => s.SetProperty(t => t.CategoryId, (int?)null).SetProperty(t => t.ModifiedOn, now), cancellationToken);
    }

    public Task<List<TaskItem>> GetTasksAsync(int userId, IReadOnlyCollection<int> taskIds, CancellationToken cancellationToken)
    {
        return WithDetails(_dbContext.TaskItems.WhereActive().Where(t => t.UserId == userId && taskIds.Contains(t.Id))).ToListAsync(cancellationToken);
    }

    // A live task shared with the account (accepted) and the permission of that share; null when there is no such share.
    public async Task<(TaskItem Task, string Permission)?> GetSharedTaskAsync(int accountUserId, int taskId, CancellationToken cancellationToken)
    {
        var permission = await AcceptedPermissionAsync(accountUserId, taskId, cancellationToken);
        var task = permission is null ? null : await WithDetails(_dbContext.TaskItems.WhereActive().Where(t => t.Id == taskId)).FirstOrDefaultAsync(cancellationToken);

        return task is null ? null : (task, permission!);
    }

    // A picture of a live task shared with the account (accepted) and the permission of that share.
    public async Task<(TaskAttachment Attachment, string Permission)?> GetSharedAttachmentAsync(int accountUserId, int attachmentId, CancellationToken cancellationToken)
    {
        var attachment = await _dbContext.TaskAttachments.WhereActive().FirstOrDefaultAsync(a => a.Id == attachmentId && _dbContext.TaskItems.WhereActive().Any(t => t.Id == a.TaskId), cancellationToken);
        var permission = attachment is null ? null : await AcceptedPermissionAsync(accountUserId, attachment.TaskId, cancellationToken);

        return permission is null ? null : (attachment!, permission);
    }

    #endregion

    #region Private Methods

    private static IQueryable<TaskItem> WithDetails(IQueryable<TaskItem> query)
    {
        return query.Include(t => t.ChecklistItems.Where(c => c.IsActive && !c.IsSoftDeleted && !c.IsDeleted).OrderBy(c => c.SortOrder).ThenBy(c => c.Id)).Include(t => t.Attachments.Where(a => a.IsActive && !a.IsSoftDeleted && !a.IsDeleted).OrderBy(a => a.SortOrder).ThenBy(a => a.Id)).AsSplitQuery();
    }

    // The permission of an accepted share of the task that has not expired, or edit for an accepted member of the group the task belongs to.
    private async Task<string?> AcceptedPermissionAsync(int accountUserId, int taskId, CancellationToken cancellationToken)
    {
        var now = DateTime.UtcNow;
        var shared = await _dbContext.TaskShares.AsNoTracking().WhereActive().Where(s => s.TaskId == taskId && s.UserId == accountUserId && s.Status == TaskShareStatuses.Accepted && (s.ExpiresOn == null || s.ExpiresOn > now)).Select(s => (string?)s.Permission).FirstOrDefaultAsync(cancellationToken);

        if (shared is not null)
            return shared;

        var groupId = await _dbContext.TaskItems.AsNoTracking().WhereActive().Where(t => t.Id == taskId).Select(t => t.GroupId).FirstOrDefaultAsync(cancellationToken);

        return groupId is { } id && await IsGroupMemberAsync(accountUserId, id, cancellationToken) ? TaskSharePermissions.Edit : null;
    }

    #endregion
}
