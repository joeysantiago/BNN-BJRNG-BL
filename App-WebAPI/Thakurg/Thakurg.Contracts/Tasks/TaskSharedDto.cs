namespace Thakurg.Contracts.Tasks;

// A task someone shared with the caller (Shared with me), or a task of a group the caller is in (GroupId and GroupName, Id is then the negative of the task id): the share (pending or accepted), who shared it and the task itself.
public class TaskSharedDto
{
    public int Id { get; set; }

    public int? GroupId { get; set; }

    public DateTime SharedOn { get; set; }

    public TaskDto Task { get; set; } = new();

    public string GroupName { get; set; } = string.Empty;

    public string Status { get; set; } = string.Empty;

    public string OwnerName { get; set; } = string.Empty;

    public string Permission { get; set; } = string.Empty;
}
