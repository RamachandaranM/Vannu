using System.Net;
using System.Net.Mail;
using System.Text;

namespace Vannu.Api.Services;

/// <summary>Sends the transactional mail (verification codes, …).
/// Real SMTP when Host + User + Pass are configured; otherwise (development,
/// no credentials yet) the message is written to otp-dev.log next to the API
/// and the flow keeps working end to end.</summary>
public interface IEmailSender
{
    /// <summary>True when a real SMTP server is configured.</summary>
    bool Enabled { get; }

    Task SendAsync(string to, string subject, string htmlBody);
}

public sealed class EmailSender : IEmailSender
{
    private readonly IConfiguration _cfg;
    private readonly ILogger<EmailSender> _log;
    private readonly IHostEnvironment _env;

    public EmailSender(IConfiguration cfg, ILogger<EmailSender> log, IHostEnvironment env)
    {
        _cfg = cfg;
        _log = log;
        _env = env;
    }

    public bool Enabled =>
        !string.IsNullOrWhiteSpace(_cfg["Smtp:Host"]) &&
        !string.IsNullOrWhiteSpace(_cfg["Smtp:User"]) &&
        !string.IsNullOrWhiteSpace(_cfg["Smtp:Pass"]);

    public async Task SendAsync(string to, string subject, string htmlBody)
    {
        if (!Enabled)
        {
            var file = Path.Combine(_env.ContentRootPath, "otp-dev.log");
            var from = _cfg["Smtp:From"] ?? "Vannu <no-reply@vannu.in>";
            var text = $"[{DateTime.UtcNow:u}]\n{from} -> {to}\nSUBJECT: {subject}\n{htmlBody}\n\n";
            _log.LogWarning("SMTP not configured — wrote email to {File}", file);
            await File.AppendAllTextAsync(file, text);
            return;
        }

        var host = _cfg["Smtp:Host"]!;
        var user = _cfg["Smtp:User"]!.Trim();
        // Google shows App Passwords as four groups ("abcd efgh ijkl mnop");
        // the actual credential is the 16 characters without spaces.
        var pass = (_cfg["Smtp:Pass"] ?? "").Replace(" ", "").Trim();
        var fromAddress = _cfg["Smtp:From"];
        if (string.IsNullOrWhiteSpace(fromAddress)) fromAddress = user;

        using var smtp = new SmtpClient(host, _cfg.GetValue("Smtp:Port", 587))
        {
            EnableSsl = true,
            UseDefaultCredentials = false,
            DeliveryMethod = SmtpDeliveryMethod.Network,
            Credentials = new NetworkCredential(user, pass),
            Timeout = 20_000,
        };

        using var msg = new MailMessage
        {
            From = new MailAddress(fromAddress),
            Subject = subject,
            SubjectEncoding = Encoding.UTF8,
            Body = htmlBody,
            BodyEncoding = Encoding.UTF8,
            IsBodyHtml = true,
        };
        msg.To.Add(to);

        await smtp.SendMailAsync(msg);
        _log.LogInformation("Sent “{Subject}” to {To} via {Host}", subject, to, host);
    }
}
