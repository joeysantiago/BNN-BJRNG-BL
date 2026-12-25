namespace Thakurg.Contracts.Tasks;

// One person of a task group. InvitedWith is the e-mail or mobile number the admin typed; Role and Status are the codes of TaskGroupRoles and TaskShareStatuses.
public class TaskGroupMemberDto
{
    public int Id { get; set; }

    public DateTime? ExpiresOn { get; set; }

    public string Role { get; set; } = string.Empty;

    public string Name { get; set; } = string.Empty;

    public string Status { get; set; } = string.Empty;

    public string InvitedWith { get; set; } = string.Empty;
}
