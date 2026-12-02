namespace Thakurg.Contracts.Tracker;

// One change the user made on the phone while offline, sent with the others by POST api/tracker/sync. Kind: add, edit, remove, act, category, flow, label, details, settings,
// alerts-read or tracking. A negative Id is the TempId of a transaction added in the same sync.
public class TrackerSyncOpDto
{
    public int? Id { get; set; }

    public int? TempId { get; set; }

    public bool Remember { get; set; }

    public string? Flow { get; set; }

    public string? Label { get; set; }

    public string? Action { get; set; }

    public string? Category { get; set; }

    public string Kind { get; set; } = string.Empty;

    public TrackerOwnerDto? Owner { get; set; }

    public TrackerSettingsDto? Settings { get; set; }

    public TrackerTxnRequestDto? Request { get; set; }
}
