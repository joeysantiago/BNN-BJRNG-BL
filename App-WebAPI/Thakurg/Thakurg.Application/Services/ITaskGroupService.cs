using Thakurg.Contracts.Tasks;
using Thakurg.Contracts.Wrappers;

namespace Thakurg.Application.Services;

public interface ITaskGroupService
{
    Task<List<TaskGroupDto>> GetAsync(TaskCallerDto caller, CancellationToken cancellationToken);

    Task<List<TaskGroupCandidateDto>> GetCandidatesAsync(TaskCallerDto caller, int groupId, CancellationToken cancellationToken);

    Task<ServiceResultDto<int>> DeleteAsync(TaskCallerDto caller, int groupId, CancellationToken cancellationToken);

    Task<ServiceResultDto<int>> DeclineAsync(TaskCallerDto caller, int groupId, CancellationToken cancellationToken);

    Task<ServiceResultDto<int>> RemoveMemberAsync(TaskCallerDto caller, int memberId, CancellationToken cancellationToken);

    Task<ServiceResultDto<TaskGroupDto>> AcceptAsync(TaskCallerDto caller, int groupId, CancellationToken cancellationToken);

    Task<ServiceResultDto<TaskGroupDto>> CreateAsync(TaskCallerDto caller, TaskGroupRequestDto request, CancellationToken cancellationToken);

    Task<ServiceResultDto<TaskGroupDto>> RenameAsync(TaskCallerDto caller, int groupId, TaskGroupRequestDto request, CancellationToken cancellationToken);

    Task<ServiceResultDto<TaskGroupMemberDto>> InviteAsync(TaskCallerDto caller, int groupId, TaskGroupInviteDto request, CancellationToken cancellationToken);
}
