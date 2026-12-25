using Thakurg.Domain.Common;

namespace Thakurg.Domain.Entities;

// One person of a task group. UserId is that account (Users.Id); InvitedWith is the e-mail or mobile number the admin typed.
// ExpiresOn (UTC) is optional: after it the person is out of the group and sees none of its tasks; empty means no expiry. Role and Status are the codes of TaskGroupRoles and TaskShareStatuses.
public class TaskGroupMember : BaseEntity
{
    public int Id { get; set; }

    public int GroupId { get; set; }

    public int UserId { get; set; }

    public DateTime? ExpiresOn { get; set; }

    public DateTime? RespondedOn { get; set; }

    public string Role { get; set; } = string.Empty;

    public string Status { get; set; } = string.Empty;

    public string InvitedWith { get; set; } = string.Empty;
}
