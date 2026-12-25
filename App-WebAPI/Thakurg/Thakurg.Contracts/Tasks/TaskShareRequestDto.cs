namespace Thakurg.Contracts.Tasks;

// Shares a task. To is the e-mail address or mobile number of an account; Permission is read or edit (TaskSharePermissions). ExpiresOn (a moment in the future) is optional: empty means the share never expires.
public class TaskShareRequestDto
{
    public DateTime? ExpiresOn { get; set; }

    public string To { get; set; } = string.Empty;

    public string Permission { get; set; } = string.Empty;
}
