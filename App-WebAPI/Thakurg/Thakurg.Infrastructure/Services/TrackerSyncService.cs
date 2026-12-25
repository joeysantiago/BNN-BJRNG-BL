using Microsoft.Extensions.Options;
using Thakurg.Application.Services;
using Thakurg.Contracts.Configurations;
using Thakurg.Contracts.Exceptions;
using Thakurg.Contracts.Messages;
using Thakurg.Contracts.Tracker;
using Thakurg.Contracts.Wrappers;

namespace Thakurg.Infrastructure.Services;

// Tracker's sync. The app keeps every change and every bank SMS on the device and sends them all together when the user presses Sync. The changes run in the
// order they were made, each one by the same service method a single call would use; one that cannot be applied (the transaction was deleted elsewhere, a value
// is not valid) is counted and skipped, the rest still run. The SMS are read as an import (a message read before is only counted). The answer carries the
// whole Tracker data once, so the app replaces its copy.
public class TrackerSyncService : ITrackerSyncService
{
    private readonly TrackerOptions _options;

    private readonly ITrackerService _trackerService;

    private readonly ITrackerFlowService _flowService;

    private readonly ITrackerTransactionService _transactionService;

    public TrackerSyncService(ITrackerService trackerService, ITrackerFlowService flowService, ITrackerTransactionService transactionService, IOptions<TrackerOptions> options)
    {
        _trackerService = trackerService;
        _flowService = flowService;
        _transactionService = transactionService;
        _options = options.Value;
    }

    #region Public Methods

    public async Task<TrackerSyncReadDto> SyncAsync(TrackerCallerDto caller, TrackerSyncRequestDto request, CancellationToken cancellationToken)
    {
        var limits = _options.Limits;

        if (request.Ops.Count > limits.MaxSyncOps || request.Messages.Count > limits.MaxImportBatch)
            throw new BusinessException(MessageCodes.TrackerInvalid, 400);

        var applied = 0;
        var failed = 0;
        var ids = new Dictionary<int, int>();
        var import = new TrackerImportResultDto();
        TrackerDataDto? state = null;

        // The messages first: a change made on the phone to a transaction the phone read from a message names it by the message's LocalId, which is known only once the message is read.
        if (request.Messages.Count > 0)
        {
            var read = await _transactionService.ImportSmsAsync(caller, new TrackerImportRequestDto { Messages = request.Messages }, cancellationToken);
            import = read.Result;
            state = read.State;

            foreach (var id in read.Ids)
                ids[id.Key] = id.Value;
        }

        foreach (var op in request.Ops)
        {
            try
            {
                var result = await ApplyAsync(caller, op, ids, cancellationToken);
                state = result.Data;
                applied++;

                if (op.Kind == "add" && op.TempId is { } temp && result.Data.Txns.Count > 0)
                    ids[temp] = result.Data.Txns.Max(t => t.Id);
            }
            catch (BusinessException exception) when (exception.StatusCode is 400 or 404)
            {
                failed++;
            }
        }

        state ??= await _trackerService.GetStateAsync(caller, cancellationToken);

        return new TrackerSyncReadDto { Applied = applied, Failed = failed, Import = import, State = state };
    }

    #endregion

    #region Private Methods

    private static int Resolve(TrackerSyncOpDto op, Dictionary<int, int> ids)
    {
        var id = op.Id ?? 0;

        return id < 0 ? (ids.TryGetValue(id, out var real) ? real : throw new BusinessException(MessageCodes.TrackerNotFound, 404)) : id;
    }

    private async Task<ServiceResultDto<TrackerDataDto>> ApplyAsync(TrackerCallerDto caller, TrackerSyncOpDto op, Dictionary<int, int> ids, CancellationToken cancellationToken)
    {
        var invalid = new BusinessException(MessageCodes.TrackerInvalid, 400);

        return op.Kind switch
        {
            "add" => await _transactionService.AddAsync(caller, op.Request ?? throw invalid, cancellationToken),
            "edit" => await _transactionService.EditAsync(caller, Resolve(op, ids), op.Request ?? throw invalid, cancellationToken),
            "remove" => await _transactionService.RemoveAsync(caller, Resolve(op, ids), cancellationToken),
            "act" => await _transactionService.ActAsync(caller, Resolve(op, ids), op.Action ?? throw invalid, cancellationToken),
            "category" => await _transactionService.SetCategoryAsync(caller, Resolve(op, ids), new TrackerCategoryRequestDto { Category = op.Category ?? throw invalid, Remember = op.Remember }, cancellationToken),
            "flow" => await _flowService.SetFlowAsync(caller, Resolve(op, ids), new TrackerFlowRequestDto { Flow = op.Flow ?? throw invalid, Remember = op.Remember }, cancellationToken),
            "label" => await _flowService.SetAccountLabelAsync(caller, op.Id ?? 0, new TrackerAccountRequestDto { Label = op.Label }, cancellationToken),
            "details" => await _flowService.SaveOwnerAsync(caller, op.Owner ?? throw invalid, cancellationToken),
            "settings" => await _trackerService.SaveSettingsAsync(caller, op.Settings ?? throw invalid, cancellationToken),
            "alerts-read" => await _trackerService.ReadAlertsAsync(caller, cancellationToken),
            "tracking" => await _trackerService.TrackingAsync(caller, op.Action ?? throw invalid, cancellationToken),
            _ => throw invalid,
        };
    }

    #endregion
}
