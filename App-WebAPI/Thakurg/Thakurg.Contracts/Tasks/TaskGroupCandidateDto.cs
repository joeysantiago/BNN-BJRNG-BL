namespace Thakurg.Contracts.Tasks;

// An existing account the admin of a group can pick to invite. To is what the invitation is sent to: the e-mail address of the account.
public class TaskGroupCandidateDto
{
    public string To { get; set; } = string.Empty;

    public string Name { get; set; } = string.Empty;
}
