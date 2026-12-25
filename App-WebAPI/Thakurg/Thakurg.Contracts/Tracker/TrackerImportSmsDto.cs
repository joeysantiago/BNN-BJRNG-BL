namespace Thakurg.Contracts.Tracker;

// One received message of an SMS backup: its sender header (AD-HDFCBK-S or a bare HDFCBK), its text and when the phone received it. LocalId is the
// (negative) id the phone gave the transaction it made from the message, so the changes made to it on the phone reach the transaction the server makes.
public class TrackerImportSmsDto
{
    public int? LocalId { get; set; }

    public string? Sender { get; set; }

    public DateTime ReceivedAt { get; set; }

    public string Body { get; set; } = string.Empty;
}
