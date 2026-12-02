namespace Thakurg.Contracts.Tracker;

// Everything the app saved on the device since the last sync: the changes in the order they were made (at most Tracker:Limits:MaxSyncOps) and the bank SMS
// to read (at most Tracker:Limits:MaxImportBatch; a longer list is sent in several calls of one sync).
public class TrackerSyncRequestDto
{
    public List<TrackerSyncOpDto> Ops { get; set; } = [];

    public List<TrackerImportSmsDto> Messages { get; set; } = [];
}
