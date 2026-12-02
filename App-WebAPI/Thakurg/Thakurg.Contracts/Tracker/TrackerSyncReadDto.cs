namespace Thakurg.Contracts.Tracker;

// The answer of POST api/tracker/sync: how many changes were saved and how many could not be (a transaction deleted elsewhere, an invalid value), the counts of
// the SMS read, and the Tracker data after everything.
public class TrackerSyncReadDto
{
    public int Failed { get; set; }

    public int Applied { get; set; }

    public TrackerDataDto State { get; set; } = new();

    public TrackerImportResultDto Import { get; set; } = new();
}
