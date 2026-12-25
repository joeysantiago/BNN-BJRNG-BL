using Thakurg.Domain.Common;

namespace Thakurg.Domain.Entities;

// One person of a task group. UserId is that account (Users.Id); InvitedWith is the e-mail or mobile number the admin typed.
// Role and Status are the codes of TaskGroupRoles and TaskShareStatuses.
public class TaskGroupMember : BaseEntity
{
    public int Id { get; set; }

    public int GroupId { get; set; }

    public int UserId { get; set; }

    public DateTime? RespondedOn { get; set; }

    public string Role { get; set; } = string.Empty;

    public string Status { get; set; } = string.Empty;

    public string InvitedWith { get; set; } = string.Empty;
}
