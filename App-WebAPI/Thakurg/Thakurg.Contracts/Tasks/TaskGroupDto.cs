namespace Thakurg.Contracts.Tasks;

// A task group of the caller (accepted) or an invitation waiting for an answer (pending). Members are listed for accepted groups only.
public class TaskGroupDto
{
    public int Id { get; set; }

    public int MemberId { get; set; }

    public string Name { get; set; } = string.Empty;

    public string Role { get; set; } = string.Empty;

    public string Status { get; set; } = string.Empty;

    public string InvitedBy { get; set; } = string.Empty;

    public List<TaskGroupMemberDto> Members { get; set; } = [];
}
