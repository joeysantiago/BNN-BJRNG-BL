using Thakurg.Domain.Common;

namespace Thakurg.Domain.Entities;

// A group of people who share tasks (a family, a team). Its people are in TaskGroupMembers; its tasks are the TaskItems with this GroupId.
public class TaskGroup : BaseEntity
{
    public int Id { get; set; }

    public string Name { get; set; } = string.Empty;
}
