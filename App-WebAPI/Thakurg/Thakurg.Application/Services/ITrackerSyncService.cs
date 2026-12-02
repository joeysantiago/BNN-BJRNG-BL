using Thakurg.Contracts.Tracker;

namespace Thakurg.Application.Services;

// Tracker's sync: the changes and SMS saved on the device, applied in one call, so the database is used once per sync and not once per tap.
public interface ITrackerSyncService
{
    Task<TrackerSyncReadDto> SyncAsync(TrackerCallerDto caller, TrackerSyncRequestDto request, CancellationToken cancellationToken);
}
