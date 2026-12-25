namespace Thakurg.Contracts.Tasks;

// The person to invite into a group: the e-mail address or mobile number of their account. ExpiresOn (a moment in the future) is optional: empty means the person stays in the group until removed.
public class TaskGroupInviteDto
{
    public DateTime? ExpiresOn { get; set; }

    public string To { get; set; } = string.Empty;
}
