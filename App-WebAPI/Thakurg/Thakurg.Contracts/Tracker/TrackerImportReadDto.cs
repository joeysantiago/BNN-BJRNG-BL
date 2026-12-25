namespace Thakurg.Contracts.Tracker;

// The answer of POST api/tracker/sms/import: the counts of the batch, the Tracker data after it, and the transaction each message with a LocalId became (LocalId to Id).
public class TrackerImportReadDto
{
    public Dictionary<int, int> Ids { get; set; } = [];

    public TrackerDataDto State { get; set; } = new();

    public TrackerImportResultDto Result { get; set; } = new();
}
