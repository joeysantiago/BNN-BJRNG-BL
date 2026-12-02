namespace Thakurg.Contracts.Configurations;

// The limits of Tracker (Tracker:Limits): field lengths, the duplicate window, the alerts kept and the auto-approve range. PairHours: how far apart
// the two sides of a self transfer may be; CardBillDays: a card bill paid and the card's "payment received"; EmiTolerancePercent: how close a debit must be
// to a loan's EMI; UnnamedSelfMinor: a credit naming nobody from this amount (paise) up is the user's own money; OwnEntries and OwnNameLength: the names
// and mobiles the user may give. ConfirmDays: how far a merchant's "payment received" SMS may be from the bank's debit it confirms; RefundDays: how long
// after a debit a credit from the same merchant is its refund; RecurringMinMonths and RecurringDayWindow: a debit of the same amount in at least that many
// months, about a month apart (30 days, give or take the window), is a recurring payment (an EMI, or a subscription at a known merchant). EmiMinMinor:
// the smallest amount (paise) that can be a loan's EMI; a smaller payment, or a round one (whole hundreds of rupees), is never taken for an EMI by itself.
// MaxSyncOps: how many changes one sync (POST api/tracker/sync) may carry. EmiMinMonths: in how many months a payment the SMS does not call an EMI (a NEFT, a card's bill) must come back before it is taken for one.
public class TrackerLimitsOptions
{
    public int PairHours { get; set; }

    public int MaxAlerts { get; set; }

    public int OwnEntries { get; set; }

    public int MaxSyncOps { get; set; }

    public int NoteLength { get; set; }

    public int RefundDays { get; set; }

    public int ConfirmDays { get; set; }

    public int CardBillDays { get; set; }

    public int EmiMinMonths { get; set; }

    public int MaxSmsLength { get; set; }

    public long EmiMinMinor { get; set; }

    public int OwnNameLength { get; set; }

    public int MaxImportBatch { get; set; }

    public int MerchantLength { get; set; }

    public long MaxAmountMinor { get; set; }

    public long UnnamedSelfMinor { get; set; }

    public int DuplicateMinutes { get; set; }

    public int RecurringDayWindow { get; set; }

    public int RecurringMinMonths { get; set; }

    public int EmiTolerancePercent { get; set; }

    public int MaxAutoApprovePercent { get; set; }

    public int MinAutoApprovePercent { get; set; }
}
