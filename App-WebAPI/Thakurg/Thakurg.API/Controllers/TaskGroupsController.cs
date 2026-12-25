using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Thakurg.API.Extensions;
using Thakurg.API.Filters;
using Thakurg.Application.Services;
using Thakurg.Contracts.Auth;
using Thakurg.Contracts.Tasks;
using Thakurg.Contracts.Wrappers;
using Thakurg.Infrastructure.Security;

namespace Thakurg.API.Controllers;

// Task groups (Tasks): create a group, invite people by e-mail or mobile number, accept or decline an invitation, leave, rename, remove people and delete the group.
// The App Lock is checked first, as on every Tasks endpoint. The tasks of a group travel with the other tasks (api/tasks/items, api/tasks/shared).
[ApiController]
[Route("api/tasks/groups")]
[Authorize(Policy = AuthPolicies.Tasks)]
[TypeFilter(typeof(TasksProfileFilter))]
public class TaskGroupsController : ControllerBase
{
    private readonly ITaskGroupService _groupService;

    public TaskGroupsController(ITaskGroupService groupService)
    {
        _groupService = groupService;
    }

    #region Public Methods

    [HttpGet]
    public async Task<ActionResult<ApiResponse<List<TaskGroupDto>>>> List(CancellationToken cancellationToken)
    {
        return Ok(ApiResponse<List<TaskGroupDto>>.SuccessResponse(await _groupService.GetAsync(HttpContext.TaskCaller(), cancellationToken)));
    }

    // The existing accounts the admin can pick from in the invite box.
    [HttpGet("{groupId:int}/candidates")]
    public async Task<ActionResult<ApiResponse<List<TaskGroupCandidateDto>>>> Candidates(int groupId, CancellationToken cancellationToken)
    {
        return Ok(ApiResponse<List<TaskGroupCandidateDto>>.SuccessResponse(await _groupService.GetCandidatesAsync(HttpContext.TaskCaller(), groupId, cancellationToken)));
    }

    [HttpDelete("{groupId:int}")]
    public async Task<ActionResult<ApiResponse<int>>> Delete(int groupId, CancellationToken cancellationToken)
    {
        var result = await _groupService.DeleteAsync(HttpContext.TaskCaller(), groupId, cancellationToken);

        return Ok(ApiResponse<int>.SuccessResponse(result.Data, result.Message));
    }

    [HttpPost]
    public async Task<ActionResult<ApiResponse<TaskGroupDto>>> Create([FromBody] TaskGroupRequestDto request, CancellationToken cancellationToken)
    {
        var result = await _groupService.CreateAsync(HttpContext.TaskCaller(), request, cancellationToken);

        return Ok(ApiResponse<TaskGroupDto>.SuccessResponse(result.Data, result.Message));
    }

    [HttpDelete("members/{memberId:int}")]
    public async Task<ActionResult<ApiResponse<int>>> RemoveMember(int memberId, CancellationToken cancellationToken)
    {
        var result = await _groupService.RemoveMemberAsync(HttpContext.TaskCaller(), memberId, cancellationToken);

        return Ok(ApiResponse<int>.SuccessResponse(result.Data, result.Message));
    }

    [HttpPost("{groupId:int}/decline")]
    public async Task<ActionResult<ApiResponse<int>>> Decline(int groupId, CancellationToken cancellationToken)
    {
        var result = await _groupService.DeclineAsync(HttpContext.TaskCaller(), groupId, cancellationToken);

        return Ok(ApiResponse<int>.SuccessResponse(result.Data, result.Message));
    }

    [HttpPost("{groupId:int}/accept")]
    public async Task<ActionResult<ApiResponse<TaskGroupDto>>> Accept(int groupId, CancellationToken cancellationToken)
    {
        var result = await _groupService.AcceptAsync(HttpContext.TaskCaller(), groupId, cancellationToken);

        return Ok(ApiResponse<TaskGroupDto>.SuccessResponse(result.Data, result.Message));
    }

    [HttpPut("{groupId:int}")]
    public async Task<ActionResult<ApiResponse<TaskGroupDto>>> Rename(int groupId, [FromBody] TaskGroupRequestDto request, CancellationToken cancellationToken)
    {
        var result = await _groupService.RenameAsync(HttpContext.TaskCaller(), groupId, request, cancellationToken);

        return Ok(ApiResponse<TaskGroupDto>.SuccessResponse(result.Data, result.Message));
    }

    // Looks accounts up by e-mail or mobile number, so it is rate limited like the other sensitive endpoints.
    [HttpPost("{groupId:int}/members")]
    [EnableRateLimiting(SecurityExtensions.SensitivePolicy)]
    public async Task<ActionResult<ApiResponse<TaskGroupMemberDto>>> Invite(int groupId, [FromBody] TaskGroupInviteDto request, CancellationToken cancellationToken)
    {
        var result = await _groupService.InviteAsync(HttpContext.TaskCaller(), groupId, request, cancellationToken);

        return Ok(ApiResponse<TaskGroupMemberDto>.SuccessResponse(result.Data, result.Message));
    }

    #endregion
}
