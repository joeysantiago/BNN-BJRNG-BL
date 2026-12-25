using Thakurg.Application.Repositories;
using Thakurg.Application.Services;
using Thakurg.Contracts.Exceptions;
using Thakurg.Contracts.Messages;
using Thakurg.Contracts.Tasks;
using Thakurg.Contracts.Wrappers;
using Thakurg.Domain.Entities;
using Thakurg.Infrastructure.Common;

namespace Thakurg.Infrastructure.Services;

// Task groups (a family, a team). Rules:
// - Anyone with Tasks creates a group and is its admin. The admin invites existing accounts (by e-mail or the mobile number of the profile) that may open Tasks; the person accepts or declines first.
// - Every accepted member adds tasks to the group and edits any of its tasks (TaskService). The admin renames and deletes the group, removes people and deletes any task; a member leaves at any time.
// - An invitation can carry an expiry (ExpiresOn, optional, per person): after it the person is out of the group and sees none of its tasks; the admin sees "expired" and invites again with a new moment.
// - The admin cannot leave (delete the group instead). Deleting a group keeps its tasks with the people who made them. A person may be in any number of groups, with no limit on people.
public class TaskGroupService : ITaskGroupService
{
    private const int NameLength = 60;

    private readonly IMessageService _messageService;

    private readonly ITaskGroupRepository _groupRepository;

    private readonly ITaskShareRepository _shareRepository;

    public TaskGroupService(ITaskGroupRepository groupRepository, ITaskShareRepository shareRepository, IMessageService messageService)
    {
        _groupRepository = groupRepository;
        _shareRepository = shareRepository;
        _messageService = messageService;
    }

    #region Public Methods

    public async Task<List<TaskGroupDto>> GetAsync(TaskCallerDto caller, CancellationToken cancellationToken)
    {
        var mine = await _groupRepository.GetMineAsync(caller.AccountUserId, cancellationToken);
        var members = await _groupRepository.GetMembersAsync(mine.Select(m => m.Group.Id).ToList(), cancellationToken);

        return mine.Select(m => ToDto(m.Member, m.Group, members.Where(x => x.Member.GroupId == m.Group.Id).ToList())).ToList();
    }

    public async Task<ServiceResultDto<int>> DeleteAsync(TaskCallerDto caller, int groupId, CancellationToken cancellationToken)
    {
        var group = await RequireAdminAsync(caller, groupId, cancellationToken);
        group.IsSoftDeleted = true;
        group.ModifiedBy = caller.AccountUserId;
        group.ModifiedOn = DateTime.UtcNow;
        await _groupRepository.SaveChangesAsync(cancellationToken);
        await _groupRepository.ClearGroupAsync(group.Id, DateTime.UtcNow, cancellationToken);

        return new ServiceResultDto<int> { Data = group.Id, Message = await _messageService.GetAsync(MessageCodes.TasksGroupDeleted) };
    }

    public async Task<ServiceResultDto<int>> DeclineAsync(TaskCallerDto caller, int groupId, CancellationToken cancellationToken)
    {
        var member = await RequirePendingAsync(caller, groupId, cancellationToken);
        member.Status = TaskShareStatuses.Declined;
        Respond(member, caller);
        await _groupRepository.SaveChangesAsync(cancellationToken);

        return new ServiceResultDto<int> { Data = groupId, Message = await _messageService.GetAsync(MessageCodes.TasksGroupDeclined) };
    }

    // The admin removes a person, or a person leaves (their own row). The admin's own row cannot go.
    public async Task<ServiceResultDto<int>> RemoveMemberAsync(TaskCallerDto caller, int memberId, CancellationToken cancellationToken)
    {
        var member = await _groupRepository.GetMemberAsync(memberId, cancellationToken) ?? throw new BusinessException(MessageCodes.TasksGroupNotFound, 404);
        var own = member.UserId == caller.AccountUserId;

        if (member.Role == TaskGroupRoles.Admin)
            throw new BusinessException(own ? MessageCodes.TasksGroupAdminLeave : MessageCodes.TasksGroupNotAdmin, own ? 400 : 403);

        if (!own)
            await RequireAdminAsync(caller, member.GroupId, cancellationToken);

        member.IsSoftDeleted = true;
        member.ModifiedBy = caller.AccountUserId;
        member.ModifiedOn = DateTime.UtcNow;
        await _groupRepository.SaveChangesAsync(cancellationToken);

        return new ServiceResultDto<int> { Data = member.Id, Message = await _messageService.GetAsync(own ? MessageCodes.TasksGroupLeft : MessageCodes.TasksGroupMemberRemoved) };
    }

    public async Task<ServiceResultDto<TaskGroupDto>> AcceptAsync(TaskCallerDto caller, int groupId, CancellationToken cancellationToken)
    {
        var member = await RequirePendingAsync(caller, groupId, cancellationToken);
        member.Status = TaskShareStatuses.Accepted;
        Respond(member, caller);
        await _groupRepository.SaveChangesAsync(cancellationToken);

        return new ServiceResultDto<TaskGroupDto> { Data = await OneAsync(caller, groupId, cancellationToken), Message = await _messageService.GetAsync(MessageCodes.TasksGroupAccepted) };
    }

    public async Task<List<TaskGroupCandidateDto>> GetCandidatesAsync(TaskCallerDto caller, int groupId, CancellationToken cancellationToken)
    {
        var group = await RequireAdminAsync(caller, groupId, cancellationToken);

        return await _groupRepository.GetCandidatesAsync(group.Id, cancellationToken);
    }

    public async Task<ServiceResultDto<TaskGroupDto>> CreateAsync(TaskCallerDto caller, TaskGroupRequestDto request, CancellationToken cancellationToken)
    {
        var group = new TaskGroup { Name = ValidName(request), CreatedBy = caller.AccountUserId };
        await _groupRepository.AddGroupAsync(group, cancellationToken);
        var admin = new TaskGroupMember { GroupId = group.Id, UserId = caller.AccountUserId, Role = TaskGroupRoles.Admin, Status = TaskShareStatuses.Accepted, RespondedOn = DateTime.UtcNow, CreatedBy = caller.AccountUserId };
        await _groupRepository.AddMemberAsync(admin, cancellationToken);

        return new ServiceResultDto<TaskGroupDto> { Data = await OneAsync(caller, group.Id, cancellationToken), Message = await _messageService.GetAsync(MessageCodes.TasksGroupCreated) };
    }

    public async Task<ServiceResultDto<TaskGroupDto>> RenameAsync(TaskCallerDto caller, int groupId, TaskGroupRequestDto request, CancellationToken cancellationToken)
    {
        var group = await RequireAdminAsync(caller, groupId, cancellationToken);
        group.Name = ValidName(request);
        group.ModifiedBy = caller.AccountUserId;
        group.ModifiedOn = DateTime.UtcNow;
        await _groupRepository.SaveChangesAsync(cancellationToken);

        return new ServiceResultDto<TaskGroupDto> { Data = await OneAsync(caller, groupId, cancellationToken), Message = await _messageService.GetAsync(MessageCodes.TasksGroupRenamed) };
    }

    public async Task<ServiceResultDto<TaskGroupMemberDto>> InviteAsync(TaskCallerDto caller, int groupId, TaskGroupInviteDto request, CancellationToken cancellationToken)
    {
        var group = await RequireAdminAsync(caller, groupId, cancellationToken);
        var to = request.To.Trim();
        var email = to.Contains('@') ? EmailAddress.Normalize(to) : null;
        var mobile = email is null ? PhoneNumber.Normalize(to) : null;
        var invitedWith = email ?? mobile ?? throw new BusinessException(MessageCodes.TasksShareTargetInvalid, 400);
        var account = await _shareRepository.FindAccountAsync(email, mobile, cancellationToken) ?? throw new BusinessException(MessageCodes.TasksShareNoAccount, 404);

        if (!await _shareRepository.HasTasksAppAsync(account.Id, cancellationToken))
            throw new BusinessException(MessageCodes.TasksShareNoApp, 400);

        var expiresOn = request.ExpiresOn?.ToUniversalTime();

        if (expiresOn is { } at && at <= DateTime.UtcNow)
            throw new BusinessException(MessageCodes.TasksExpiryPast, 400);

        var member = await _groupRepository.GetMembershipAsync(group.Id, account.Id, cancellationToken);

        if (member is { Role: TaskGroupRoles.Admin })
            throw new BusinessException(MessageCodes.TasksGroupAlreadyMember, 400);

        var add = member is null;
        var ask = member is null || member.IsSoftDeleted || member.Status == TaskShareStatuses.Declined;
        member ??= new TaskGroupMember { GroupId = group.Id, UserId = account.Id, CreatedBy = caller.AccountUserId };
        member.Role = TaskGroupRoles.Member;
        member.InvitedWith = invitedWith;
        member.ExpiresOn = expiresOn;

        if (ask)
        {
            member.Status = TaskShareStatuses.Pending;
            member.RespondedOn = null;
            member.IsSoftDeleted = false;
        }

        member.ModifiedBy = caller.AccountUserId;
        member.ModifiedOn = DateTime.UtcNow;

        if (add)
            await _groupRepository.AddMemberAsync(member, cancellationToken);
        else
            await _groupRepository.SaveChangesAsync(cancellationToken);

        return new ServiceResultDto<TaskGroupMemberDto> { Data = ToDto(member, account.DisplayName), Message = await _messageService.GetAsync(MessageCodes.TasksGroupInvited, invitedWith) };
    }

    #endregion

    #region Private Methods

    private static void Respond(TaskGroupMember member, TaskCallerDto caller)
    {
        member.RespondedOn = DateTime.UtcNow;
        member.ModifiedBy = caller.AccountUserId;
        member.ModifiedOn = DateTime.UtcNow;
    }

    private static TaskGroupMemberDto ToDto(TaskGroupMember member, string name)
    {
        return new TaskGroupMemberDto { Id = member.Id, ExpiresOn = member.ExpiresOn, Name = name, InvitedWith = member.InvitedWith, Role = member.Role, Status = member.Status };
    }

    private static TaskGroupDto ToDto(TaskGroupMember member, TaskGroup group, List<(TaskGroupMember Member, string Name)> members)
    {
        var accepted = member.Status == TaskShareStatuses.Accepted;

        return new TaskGroupDto
        {
            Id = group.Id,
            MemberId = member.Id,
            Name = group.Name,
            Role = member.Role,
            Status = member.Status,
            InvitedBy = members.FirstOrDefault(m => m.Member.Role == TaskGroupRoles.Admin).Name ?? string.Empty,
            Members = accepted ? members.Select(m => ToDto(m.Member, m.Name)).ToList() : []
        };
    }

    private static string ValidName(TaskGroupRequestDto request)
    {
        var name = request.Name.Trim();

        return name.Length is > 0 and <= NameLength ? name : throw new BusinessException(MessageCodes.TasksGroupNameRequired, 400);
    }

    private async Task<TaskGroupDto> OneAsync(TaskCallerDto caller, int groupId, CancellationToken cancellationToken)
    {
        return (await GetAsync(caller, cancellationToken)).FirstOrDefault(g => g.Id == groupId) ?? throw new BusinessException(MessageCodes.TasksGroupNotFound, 404);
    }

    private async Task<TaskGroup> RequireAdminAsync(TaskCallerDto caller, int groupId, CancellationToken cancellationToken)
    {
        var group = await _groupRepository.GetGroupAsync(groupId, cancellationToken) ?? throw new BusinessException(MessageCodes.TasksGroupNotFound, 404);
        var member = await _groupRepository.GetMembershipAsync(groupId, caller.AccountUserId, cancellationToken);

        return member is { IsSoftDeleted: false, Role: TaskGroupRoles.Admin, Status: TaskShareStatuses.Accepted } ? group : throw new BusinessException(MessageCodes.TasksGroupNotAdmin, 403);
    }

    private async Task<TaskGroupMember> RequirePendingAsync(TaskCallerDto caller, int groupId, CancellationToken cancellationToken)
    {
        var member = await _groupRepository.GetMembershipAsync(groupId, caller.AccountUserId, cancellationToken);

        return member is { IsSoftDeleted: false, Status: TaskShareStatuses.Pending } && await _groupRepository.GetGroupAsync(groupId, cancellationToken) is not null ? member : throw new BusinessException(MessageCodes.TasksGroupNotFound, 404);
    }

    #endregion
}
