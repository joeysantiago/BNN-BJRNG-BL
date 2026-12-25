namespace Thakurg.Contracts.Tasks;

// What a person is in a task group. Admin: renames and deletes the group, invites and removes people, deletes any task of the group. Member: adds and edits the tasks of the group.
public static class TaskGroupRoles
{
    public const string Admin = "admin";

    public const string Member = "member";
}
