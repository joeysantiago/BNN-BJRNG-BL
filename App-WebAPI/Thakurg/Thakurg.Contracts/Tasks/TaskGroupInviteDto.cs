namespace Thakurg.Contracts.Tasks;

// The person to invite into a group: the e-mail address or mobile number of their account.
public class TaskGroupInviteDto
{
    public string To { get; set; } = string.Empty;
}
