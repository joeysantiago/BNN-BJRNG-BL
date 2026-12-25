using Thakurg.Contracts.Tasks;
using Thakurg.Domain.Entities;

namespace Thakurg.Application.Repositories;

// The task groups (TaskGroups), their people (TaskGroupMembers, accounts of Users) and the tasks of the groups a person is in.
public interface ITaskGroupRepository
{
    Task SaveChangesAsync(CancellationToken cancellationToken);

    Task AddGroupAsync(TaskGroup group, CancellationToken cancellationToken);

    Task AddMemberAsync(TaskGroupMember member, CancellationToken cancellationToken);

    Task<TaskGroup?> GetGroupAsync(int groupId, CancellationToken cancellationToken);

    Task ClearGroupAsync(int groupId, DateTime now, CancellationToken cancellationToken);

    Task<TaskGroupMember?> GetMemberAsync(int memberId, CancellationToken cancellationToken);

    Task<List<TaskGroupCandidateDto>> GetCandidatesAsync(int groupId, CancellationToken cancellationToken);

    Task<TaskGroupMember?> GetMembershipAsync(int groupId, int accountUserId, CancellationToken cancellationToken);

    Task<List<(TaskGroupMember Member, TaskGroup Group)>> GetMineAsync(int accountUserId, CancellationToken cancellationToken);

    Task<List<(TaskGroupMember Member, string Name)>> GetMembersAsync(IReadOnlyCollection<int> groupIds, CancellationToken cancellationToken);

    Task<List<(TaskItem Task, TaskGroup Group, string OwnerName)>> GetIncomingTasksAsync(int accountUserId, int userId, CancellationToken cancellationToken);
}
