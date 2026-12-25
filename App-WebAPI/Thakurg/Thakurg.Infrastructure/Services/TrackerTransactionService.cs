using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.Extensions.Options;
using Thakurg.Application.Common;
using Thakurg.Application.Repositories;
using Thakurg.Application.Services;
using Thakurg.Contracts.Configurations;
using Thakurg.Contracts.Exceptions;
using Thakurg.Contracts.Messages;
using Thakurg.Contracts.Tracker;
using Thakurg.Contracts.Wrappers;
using Thakurg.Domain.Entities;
using Thakurg.Infrastructure.Common;

namespace Thakurg.Infrastructure.Services;

// Tracker's transactions. A pasted or shared SMS goes through the same steps as the Android app will send it: sender list, OTP and promotion filters
// (the "phone" steps), then failed payments, parsing, category, duplicate check (same text, same reference, or the same amount, direction and merchant
// within Tracker:Limits:DuplicateMinutes) and approval by the user's mode. The answer lists every step, so the app can show why a message was kept or not.
// An SMS backup comes in batches: each message keeps the date it was received, one imported before is only counted, and an import makes no alerts.
public class TrackerTransactionService : ITrackerTransactionService
{
    private readonly TrackerOptions _options;

    private readonly ITrackerSmsReader _reader;

    private readonly ITrackerFlowService _flows;

    private readonly ITrackerRepository _repository;

    private readonly IMessageService _messageService;

    private readonly ITrackerService _trackerService;

    private readonly ITrackerSecretProtector _protector;

    // A category that tells nothing about the merchant ("other", or one that comes from the flow) is not remembered.
    private static readonly string[] Unlearned = ["other", "cash", "emi", "salary", "transfer", "refund"];

    public TrackerTransactionService(ITrackerRepository repository, ITrackerSmsServices sms, ITrackerService trackerService, IMessageService messageService, IOptions<TrackerOptions> options)
    {
        _repository = repository;
        _reader = sms.Reader;
        _protector = sms.Protector;
        _flows = sms.Flows;
        _trackerService = trackerService;
        _messageService = messageService;
        _options = options.Value;
    }

    #region Public Methods

    public async Task<ServiceResultDto<TrackerDataDto>> RemoveAsync(TrackerCallerDto caller, int id, CancellationToken cancellationToken)
    {
        await _repository.RemoveTransactionAsync(await TransactionAsync(caller, id, cancellationToken), cancellationToken);

        return await ResultAsync(caller, MessageCodes.TrackerDeleted, cancellationToken);
    }

    public async Task<TrackerSmsReadDto> ReadSmsAsync(TrackerCallerDto caller, TrackerSmsRequestDto request, CancellationToken cancellationToken)
    {
        var body = Regex.Replace(request.Body ?? string.Empty, @"\s+", " ").Trim();

        if (body.Length == 0)
            throw new BusinessException(MessageCodes.TrackerSmsEmpty, 400);

        if (body.Length > _options.Limits.MaxSmsLength)
            throw new BusinessException(MessageCodes.TrackerSmsTooLong, 400, _options.Limits.MaxSmsLength);

        var user = await UserAsync(caller, cancellationToken);
        var sender = string.IsNullOrWhiteSpace(request.Sender) ? GuessSender(body) : request.Sender.Trim();
        var result = await ProcessAsync(user, sender, body, DateTime.UtcNow, true, cancellationToken);

        if (result.Txn is null && !result.Confirmation)
            return new TrackerSmsReadDto { Result = result, State = await _trackerService.GetStateAsync(caller, cancellationToken) };

        // The new transaction may pair with an earlier one (a self transfer, a card bill), and a merchant's "payment received" may confirm one, so every
        // flow is worked out again.
        await _flows.ReflowAsync(user, cancellationToken);
        var state = await _trackerService.GetStateAsync(caller, cancellationToken);
        result.Txn = result.Txn is null ? null : state.Txns.FirstOrDefault(t => t.Id == result.Txn.Id) ?? result.Txn;

        return new TrackerSmsReadDto { Result = result, State = state };
    }

    // Confirm, ignore, restore, or "not a duplicate" (which puts it back in the user's check list). Confirming a transaction the user had to check also
    // remembers its merchant's category (TrackerCategoryRules), so the next one from that merchant is sure enough to be approved by itself.
    public async Task<ServiceResultDto<TrackerDataDto>> ActAsync(TrackerCallerDto caller, int id, string action, CancellationToken cancellationToken)
    {
        var transaction = await TransactionAsync(caller, id, cancellationToken);
        var code = action switch
        {
            "confirm" => MessageCodes.TrackerConfirmed,
            "ignore" => MessageCodes.TrackerIgnored,
            "restore" => MessageCodes.TrackerRestored,
            "not-duplicate" => MessageCodes.TrackerNotDuplicate,
            _ => throw new BusinessException(MessageCodes.TrackerInvalid, 400),
        };
        var learn = action == "confirm" && transaction.Status == TrackerStatuses.Pending && transaction.Merchant is not null && !Unlearned.Contains(transaction.CategoryCode);
        transaction.Status = action switch { "ignore" => TrackerStatuses.Ignored, "not-duplicate" => TrackerStatuses.Pending, _ => TrackerStatuses.Confirmed };

        if (learn)
            await LearnAsync(transaction, cancellationToken);

        if (action == "not-duplicate")
        {
            transaction.DuplicateOfId = null;
            transaction.DuplicateReason = null;
        }

        await _repository.SaveChangesAsync(cancellationToken);

        return await ResultAsync(caller, code, cancellationToken);
    }

    public async Task<TrackerImportReadDto> ImportSmsAsync(TrackerCallerDto caller, TrackerImportRequestDto request, CancellationToken cancellationToken)
    {
        if (request.Messages is not { Count: > 0 } || request.Messages.Count > _options.Limits.MaxImportBatch)
            throw new BusinessException(MessageCodes.TrackerInvalid, 400);

        var user = await UserAsync(caller, cancellationToken);
        var result = new TrackerImportResultDto();
        var ids = new Dictionary<int, int>();
        var latest = DateTime.UtcNow.AddDays(1);
        var confirmations = 0;

        foreach (var message in request.Messages.OrderBy(m => m.ReceivedAt.ToUniversalTime()))
        {
            var body = Regex.Replace(message.Body ?? string.Empty, @"\s+", " ").Trim();
            var receivedAt = TrackerMapper.Utc(message.ReceivedAt.ToUniversalTime());

            if (body.Length == 0 || body.Length > _options.Limits.MaxSmsLength || receivedAt <= DateTime.UnixEpoch || receivedAt > latest)
                result.Skipped++;
            else if (await _repository.GetSmsAsync(user.Id, Hash(body), receivedAt, cancellationToken) is { } known)
            {
                result.Already++;

                if (message.LocalId is < 0 && known.TransactionId is { } existing)
                    ids[message.LocalId.Value] = existing;
            }
            else if (await ProcessAsync(user, string.IsNullOrWhiteSpace(message.Sender) ? GuessSender(body) : message.Sender.Trim(), body, receivedAt, false, cancellationToken) is { } read)
            {
                Count(result, read.Outcome);
                confirmations += read.Confirmation ? 1 : 0;

                if (message.LocalId is < 0 && read.Txn is { } made)
                    ids[message.LocalId.Value] = made.Id;
            }
        }

        if (result.Created + result.Duplicates + confirmations > 0)
            await _flows.ReflowAsync(user, cancellationToken);

        return new TrackerImportReadDto { Result = result, Ids = ids, State = await _trackerService.GetStateAsync(caller, cancellationToken) };
    }

    public async Task<ServiceResultDto<TrackerDataDto>> AddAsync(TrackerCallerDto caller, TrackerTxnRequestDto request, CancellationToken cancellationToken)
    {
        Check(request);
        var transaction = new TrackerTransaction { TrackerUserId = caller.UserId, Source = TrackerSources.Manual, Status = TrackerStatuses.Confirmed, Confidence = 100, CurrencyCode = _options.CurrencyCode };
        Apply(transaction, request);
        _repository.AddTransaction(transaction);
        await _repository.SaveChangesAsync(cancellationToken);

        return await ResultAsync(caller, MessageCodes.TrackerAdded, cancellationToken);
    }

    public async Task<ServiceResultDto<TrackerDataDto>> EditAsync(TrackerCallerDto caller, int id, TrackerTxnRequestDto request, CancellationToken cancellationToken)
    {
        Check(request);
        var transaction = await TransactionAsync(caller, id, cancellationToken);
        Apply(transaction, request);
        transaction.IsEdited = true;
        transaction.TypeGuessed = false;

        if (transaction.Status == TrackerStatuses.Pending)
            transaction.Status = TrackerStatuses.Confirmed;

        await _repository.SaveChangesAsync(cancellationToken);

        return await ResultAsync(caller, MessageCodes.TrackerSaved, cancellationToken);
    }

    // A new category; "remember" also files every later transaction of this merchant there (TrackerCategoryRules).
    public async Task<ServiceResultDto<TrackerDataDto>> SetCategoryAsync(TrackerCallerDto caller, int id, TrackerCategoryRequestDto request, CancellationToken cancellationToken)
    {
        if (!_options.Categories.Contains(request.Category))
            throw new BusinessException(MessageCodes.TrackerInvalid, 400);

        var transaction = await TransactionAsync(caller, id, cancellationToken);
        transaction.CategoryCode = request.Category;
        transaction.IsEdited = true;

        if (!request.Remember || transaction.Merchant is null)
        {
            await _repository.SaveChangesAsync(cancellationToken);

            return await ResultAsync(caller, MessageCodes.TrackerCategorySaved, cancellationToken);
        }

        var key = transaction.Merchant.ToLowerInvariant();
        var rule = (await _repository.GetRulesAsync(caller.UserId, cancellationToken)).FirstOrDefault(r => r.MerchantKey == key);

        if (rule is null)
            _repository.AddRule(new TrackerCategoryRule { TrackerUserId = caller.UserId, MerchantKey = key, CategoryCode = request.Category });
        else
            rule.CategoryCode = request.Category;

        await _repository.SaveChangesAsync(cancellationToken);

        return await ResultAsync(caller, MessageCodes.TrackerCategoryRule, cancellationToken, transaction.Merchant);
    }

    #endregion

    #region Private Methods

    private static string Hash(string text)
    {
        return Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(text)));
    }

    // A pasted SMS often comes without its sender: the bank named in the text stands in for it (AD-HDFCBK-S for "HDFC Bank").
    private string GuessSender(string body)
    {
        var hit = _options.Senders.FirstOrDefault(s => body.Contains(Regex.Replace(s.Value.Name, " Bank$", string.Empty), StringComparison.OrdinalIgnoreCase));

        return hit.Key is null ? string.Empty : $"AD-{hit.Key}-S";
    }

    private void Check(TrackerTxnRequestDto request)
    {
        var limits = _options.Limits;
        var minor = (long)Math.Round(request.Amount * 100);
        var valid = minor > 0 && minor <= limits.MaxAmountMinor && request.Type is TrackerTypes.Debit or TrackerTypes.Credit && _options.Categories.Contains(request.Category) && TrackerMethods.All.Contains(request.Method)
            && (request.Merchant?.Trim().Length ?? 0) <= limits.MerchantLength && (request.Note?.Trim().Length ?? 0) <= limits.NoteLength && request.At > DateTime.UnixEpoch;

        if (!valid)
            throw new BusinessException(MessageCodes.TrackerInvalid, 400);
    }

    private static string? Cut(string? text, int length)
    {
        return text is null || text.Length <= length ? text : text[..length];
    }

    private static void Ignore(TrackerUser user, string why)
    {
        if (why == "balance")
            user.FilteredBalance++;
        else if (why == "notice")
            user.FilteredNotice++;
        else
            user.FilteredOther++;
    }

    private static void Count(TrackerImportResultDto result, string outcome)
    {
        if (outcome == "created")
            result.Created++;
        else if (outcome == "duplicate")
            result.Duplicates++;
        else
            result.Skipped++;
    }

    private void Alert(TrackerUser user, string type, TrackerTransaction? transaction)
    {
        if (!user.AlertTypes.Split(',').Contains(type))
            return;

        var args = transaction is null ? "{}" : JsonSerializer.Serialize(new { merchant = transaction.Merchant ?? string.Empty, amount = transaction.AmountMinor / 100m, credit = transaction.Type == TrackerTypes.Credit ? 1 : 0 });
        _repository.AddAlert(new TrackerAlert { TrackerUserId = user.Id, Type = type, TransactionId = transaction?.Id, Args = args });
    }

    // A transaction typed in: its fields, and what it counts towards (unless the user chose that with "Mark as…"): a salary or other income, a card purchase
    // or a spend.
    private static void Apply(TrackerTransaction transaction, TrackerTxnRequestDto request)
    {
        if (!transaction.FlowEdited)
            transaction.FlowCode = request.Type == TrackerTypes.Credit ? (request.Category == "salary" ? TrackerFlows.Salary : TrackerFlows.Income) : request.Method == TrackerMethods.CreditCard ? TrackerFlows.CardSpend : request.Category == "emi" ? TrackerFlows.Emi : TrackerFlows.Spend;

        transaction.AmountMinor = (long)Math.Round(request.Amount * 100);
        transaction.Type = request.Type;
        transaction.CategoryCode = request.Category;
        transaction.Method = request.Method;
        transaction.Merchant = string.IsNullOrWhiteSpace(request.Merchant) ? null : request.Merchant.Trim();
        transaction.Note = request.Note?.Trim() ?? string.Empty;
        transaction.OccurredOn = request.At.ToUniversalTime();
    }

    // The merchant's category as the user's rule, unless the user already has one for it (a rule chosen with "remember" is never changed).
    private async Task LearnAsync(TrackerTransaction transaction, CancellationToken cancellationToken)
    {
        var key = transaction.Merchant!.ToLowerInvariant();
        var rule = (await _repository.GetRulesAsync(transaction.TrackerUserId, cancellationToken)).FirstOrDefault(r => r.MerchantKey == key);

        if (rule is null)
            _repository.AddRule(new TrackerCategoryRule { TrackerUserId = transaction.TrackerUserId, MerchantKey = key, CategoryCode = transaction.CategoryCode });
        else
            rule.CategoryCode ??= transaction.CategoryCode;
    }

    private async Task<TrackerUser> UserAsync(TrackerCallerDto caller, CancellationToken cancellationToken)
    {
        return await _repository.GetUserAsync(caller.UserId, cancellationToken) ?? throw new BusinessException(MessageCodes.AuthSessionInvalid, 401);
    }

    private async Task<TrackerTransaction> TransactionAsync(TrackerCallerDto caller, int id, CancellationToken cancellationToken)
    {
        return await _repository.GetTransactionAsync(caller.UserId, id, cancellationToken) ?? throw new BusinessException(MessageCodes.TrackerNotFound, 404);
    }

    // The same message twice, the same reference (the bank and the UPI app both sent one), or the same amount, direction and merchant within the window.
    private async Task<(TrackerTransaction Original, string Why)?> FindDuplicateAsync(TrackerTransaction t, string hash, CancellationToken cancellationToken)
    {
        var window = TimeSpan.FromMinutes(_options.Limits.DuplicateMinutes);
        var candidates = await _repository.GetDuplicateCandidatesAsync(t.TrackerUserId, t.Reference, hash, t.AmountMinor, t.OccurredOn - window, t.OccurredOn + window, cancellationToken);

        foreach (var x in candidates)
        {
            if (x.SmsText is not null && x.SmsText.BodyHash == hash && (t.SmsText!.ReceivedOn - x.SmsText.ReceivedOn).Duration() < TimeSpan.FromDays(1))
                return (x, "sameText");

            if (t.Reference is not null && x.Reference == t.Reference && x.Type == t.Type)
                return (x, "sameRef");

            if (x.AmountMinor == t.AmountMinor && x.Type == t.Type && (x.OccurredOn - t.OccurredOn).Duration() <= window && (t.Merchant is null || x.Merchant is null || x.Merchant == t.Merchant) && (t.AccountLast4 is null || x.AccountLast4 is null || x.AccountLast4 == t.AccountLast4))
                return (x, "sameAmount");
        }

        return null;
    }

    private async Task<ServiceResultDto<TrackerDataDto>> ResultAsync(TrackerCallerDto caller, string code, CancellationToken cancellationToken, params object[] arguments)
    {
        return new ServiceResultDto<TrackerDataDto> { Message = await _messageService.GetAsync(code, arguments), Data = await _trackerService.GetStateAsync(caller, cancellationToken) };
    }

    private async Task<TrackerSmsResultDto> ProcessAsync(TrackerUser user, string sender, string body, DateTime receivedAt, bool alerts, CancellationToken cancellationToken)
    {
        var steps = new List<TrackerStepDto>();
        void Step(string where, string key, bool ok, Dictionary<string, object>? args = null) => steps.Add(new TrackerStepDto { Where = where, Key = key, Ok = ok, Args = args ?? [] });

        async Task<TrackerSmsResultDto> SkipAsync(Action count, string reason)
        {
            count();
            await _repository.SaveChangesAsync(cancellationToken);

            return new TrackerSmsResultDto { Outcome = "skipped", Reason = reason, Steps = steps };
        }

        var parsedSender = _reader.ParseSender(sender);
        var senderName = parsedSender is { } s ? _reader.SenderName(s.Code) : null;
        var merchant = parsedSender is { } m && senderName is null ? _reader.MerchantSender(m.Code) : null;

        if (parsedSender is null || (senderName is null && merchant is null))
        {
            Step("phone", "sender", false, new() { ["sender"] = sender.Length > 0 ? sender : "—" });

            return await SkipAsync(() => user.FilteredOther++, "notBank");
        }

        var kind = parsedSender.Value.Kind switch { "S" => "service", "P" => "promotional", "G" => "government", _ => "transactional" };
        Step("phone", "sender", true, new() { ["name"] = senderName ?? merchant!.Merchant, ["kind"] = kind });

        if (_reader.IsOtp(body))
        {
            Step("phone", "otp", false);

            return await SkipAsync(() => user.FilteredOtp++, "otp");
        }

        Step("phone", "otp", true);

        if (_reader.IsPromotion(body, parsedSender.Value.Kind))
        {
            Step("phone", "promo", false, new() { ["why"] = parsedSender.Value.Kind == "P" ? "header" : "words" });

            return await SkipAsync(() => user.FilteredPromo++, "promo");
        }

        Step("phone", "promo", true);

        if (_reader.IsFailed(body))
        {
            Step("server", "status", false);

            return await SkipAsync(() => user.FilteredFailed++, "failed");
        }

        // A merchant's own SMS is never a transaction: a "payment received" is kept to confirm the bank's debit of the same amount (TrackerFlowService), and
        // like any other notice it is counted among the filtered ones.
        if (merchant is not null)
            return await ConfirmationAsync(user, sender, merchant, body, receivedAt, steps, cancellationToken);

        var owner = TrackerMapper.Owner(user);

        // A balance, a reminder, a statement or a notice is not a transaction; what a reminder or statement says is due is kept on the loan or card.
        if (_reader.Skip(body, owner) is { } why)
        {
            Step("server", "notice", false, new() { ["why"] = why });

            if (why == "notice" && _reader.Due(body) is { } due)
                await _flows.RecordDueAsync(user, due, senderName ?? string.Empty, _reader.BankCode(parsedSender.Value.Code), cancellationToken);

            return await SkipAsync(() => Ignore(user, why), why);
        }

        Step("server", "notice", true);

        var parsed = _reader.Parse(body, receivedAt);

        if (parsed.Amount <= 0)
        {
            Step("server", "amount", false);

            return await SkipAsync(() => user.FilteredOther++, "noAmount");
        }

        Step("server", "details", true, new() { ["amount"] = parsed.Amount, ["type"] = parsed.Type ?? string.Empty, ["method"] = parsed.Method, ["account"] = parsed.Account ?? string.Empty, ["ref"] = parsed.Ref ?? string.Empty });
        var rules = (await _repository.GetRulesAsync(user.Id, cancellationToken)).Where(r => r.CategoryCode is not null).ToDictionary(r => r.MerchantKey, r => r.CategoryCode!);
        var category = _reader.Categorize(parsed, body, rules);
        var ruled = parsed.Merchant is not null && rules.ContainsKey(parsed.Merchant.ToLowerInvariant());
        var marks = new[] { parsed.AmountText, parsed.MerchantRaw, parsed.AccountText, parsed.RefText }.Where(m => !string.IsNullOrEmpty(m));
        var hash = Hash(body);
        var transaction = new TrackerTransaction
        {
            TrackerUserId = user.Id,
            Source = TrackerSources.Sms,
            Type = parsed.Type ?? TrackerTypes.Debit,
            TypeGuessed = parsed.Type is null,
            AmountMinor = (long)Math.Round(parsed.Amount * 100),
            CurrencyCode = _options.CurrencyCode,
            Merchant = Cut(parsed.Merchant, _options.Limits.MerchantLength),
            BankCode = _reader.BankCode(parsedSender.Value.Code),
            CategoryCode = category,
            FlowCode = _reader.Flow(parsed, body, owner),
            Kind = parsed.MerchantKind,
            Method = parsed.Method,
            AccountLast4 = parsed.Account,
            Reference = Cut(parsed.Ref, 30),
            OccurredOn = parsed.At,
            Confidence = _reader.Confidence(parsed, category, ruled),
            Note = string.Empty,
            SmsText = new TrackerSmsText { TrackerUserId = user.Id, SenderHeader = Cut(sender.ToUpperInvariant(), 20)!, SenderName = senderName ?? string.Empty, BodyProtected = _protector.Protect(body), BodyHash = hash, Marks = JsonSerializer.Serialize(marks), ReceivedOn = receivedAt },
        };
        Step("server", "category", true, new() { ["category"] = category, ["found"] = parsed.Known ? "known" : parsed.Merchant is not null ? "text" : "none" });

        if (await FindDuplicateAsync(transaction, hash, cancellationToken) is { } duplicate)
        {
            transaction.Status = TrackerStatuses.Duplicate;
            transaction.DuplicateOfId = duplicate.Original.Id;
            transaction.DuplicateReason = duplicate.Why;
            Step("server", "duplicate", false, new() { ["why"] = duplicate.Why, ["ref"] = transaction.Reference ?? string.Empty });
        }
        else
        {
            Step("server", "duplicate", true);
            var sure = parsed.Type is not null && transaction.Confidence >= user.AutoApprovePercent;
            transaction.Status = user.ApprovalMode == TrackerApprovals.Auto ? (parsed.Type is not null ? TrackerStatuses.Auto : TrackerStatuses.Pending) : user.ApprovalMode == TrackerApprovals.Smart && sure ? TrackerStatuses.Auto : TrackerStatuses.Pending;
        }

        _repository.AddTransaction(transaction);
        await _repository.SaveChangesAsync(cancellationToken);
        Step("server", "save", true, new() { ["status"] = transaction.Status, ["confidence"] = transaction.Confidence });
        var answer = new TrackerSmsResultDto { Outcome = transaction.Status == TrackerStatuses.Duplicate ? "duplicate" : "created", Steps = steps, Txn = TrackerMapper.ToDto(transaction, _protector) };

        if (!alerts)
            return answer;

        Alert(user, transaction.Status == TrackerStatuses.Duplicate ? TrackerAlertTypes.Duplicate : TrackerAlertTypes.NewTx, transaction);

        if (transaction.Status == TrackerStatuses.Auto)
            Alert(user, TrackerAlertTypes.Categorized, transaction);

        if (transaction.Status == TrackerStatuses.Pending)
            Alert(user, TrackerAlertTypes.Verify, transaction);

        await _repository.SaveChangesAsync(cancellationToken);
        await _repository.TrimAlertsAsync(user.Id, _options.Limits.MaxAlerts, cancellationToken);

        return answer;
    }

    // A merchant's "payment received" (with an amount, and not the same text again) is kept without a transaction, until it confirms the bank's debit.
    private async Task<TrackerSmsResultDto> ConfirmationAsync(TrackerUser user, string sender, TrackerMerchantSenderOptions merchant, string body, DateTime receivedAt, List<TrackerStepDto> steps, CancellationToken cancellationToken)
    {
        var hash = Hash(body);
        var confirmation = _reader.IsConfirmation(body) && _reader.Parse(body, receivedAt).Amount > 0 && !(await _repository.GetConfirmationsAsync(user.Id, cancellationToken)).Any(t => t.BodyHash == hash && (t.ReceivedOn - receivedAt).Duration() < TimeSpan.FromDays(1));
        steps.Add(new TrackerStepDto { Where = "server", Key = "notice", Ok = false, Args = new() { ["why"] = "notice" } });

        if (confirmation)
            _repository.AddSmsText(new TrackerSmsText { TrackerUserId = user.Id, SenderHeader = Cut(sender.ToUpperInvariant(), 20)!, SenderName = merchant.Merchant, BodyProtected = _protector.Protect(body), BodyHash = hash, Marks = "[]", ReceivedOn = receivedAt });

        user.FilteredNotice++;
        await _repository.SaveChangesAsync(cancellationToken);

        return new TrackerSmsResultDto { Outcome = "skipped", Reason = "notice", Confirmation = confirmation, Steps = steps };
    }

    #endregion
}
