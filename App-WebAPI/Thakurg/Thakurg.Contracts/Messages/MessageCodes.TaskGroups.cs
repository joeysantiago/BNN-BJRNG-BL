namespace Thakurg.Contracts.Messages;

// Task groups (Tasks). Each code is a row of Common/001_Messages.sql (en, hi, ar).
public static partial class MessageCodes
{
    public const string TasksGroupCreated = "TASKS_GROUP_CREATED";

    public const string TasksGroupRenamed = "TASKS_GROUP_RENAMED";

    public const string TasksGroupDeleted = "TASKS_GROUP_DELETED";

    public const string TasksGroupInvited = "TASKS_GROUP_INVITED";

    public const string TasksGroupAccepted = "TASKS_GROUP_ACCEPTED";

    public const string TasksGroupDeclined = "TASKS_GROUP_DECLINED";

    public const string TasksGroupLeft = "TASKS_GROUP_LEFT";

    public const string TasksGroupMemberRemoved = "TASKS_GROUP_MEMBER_REMOVED";

    public const string TasksGroupNotFound = "TASKS_GROUP_NOT_FOUND";

    public const string TasksGroupNotAdmin = "TASKS_GROUP_NOT_ADMIN";

    public const string TasksGroupNotMember = "TASKS_GROUP_NOT_MEMBER";

    public const string TasksGroupNameRequired = "TASKS_GROUP_NAME_REQUIRED";

    public const string TasksGroupAdminLeave = "TASKS_GROUP_ADMIN_LEAVE";

    public const string TasksGroupAlreadyMember = "TASKS_GROUP_ALREADY_MEMBER";
}
