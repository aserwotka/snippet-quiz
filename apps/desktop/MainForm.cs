using System.Diagnostics;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace SnippetQuiz;

/// <summary>The Game Master's window. It hosts the web interface, which also runs the game and the WebRTC connections.</summary>
internal sealed class MainForm : Form
{
    // ".example" is reserved, so the name never leaves this computer. HTTPS is required by WebRTC and encryption APIs.
    private const string HostName = "snippet-quiz.example";
    private const string Origin = $"https://{HostName}/";

    // The game must keep running while the window is minimised or covered, e.g. by Discord.
    private const string BrowserArguments =
        "--disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows";

    private readonly WebView2 _webView = new() { Dock = DockStyle.Fill, DefaultBackgroundColor = Color.FromArgb(0x14, 0x17, 0x1f) };

    public MainForm()
    {
        Text = "Snippet Quiz";
        ClientSize = new Size(1280, 800);
        MinimumSize = new Size(960, 640);
        StartPosition = FormStartPosition.CenterScreen;
        BackColor = Color.FromArgb(0x14, 0x17, 0x1f);
        Controls.Add(_webView);
    }

    protected override async void OnLoad(EventArgs e)
    {
        base.OnLoad(e);
        try
        {
            await StartAsync();
        }
        catch (WebView2RuntimeNotFoundException)
        {
            Fail("Brakuje składnika Microsoft Edge WebView2 Runtime. Zainstaluj go ze strony Microsoft i uruchom grę ponownie.");
        }
        catch (Exception error)
        {
            Fail($"Nie udało się uruchomić gry.\n\n{error.Message}");
        }
    }

    private async Task StartAsync()
    {
        var root = Path.Combine(AppContext.BaseDirectory, "wwwroot");
        if (!File.Exists(Path.Combine(root, "index.html")))
            throw new FileNotFoundException("Brakuje plików interfejsu (wwwroot).");

        var userData = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "SnippetQuiz", "WebView2");
        var environment = await CoreWebView2Environment.CreateAsync(null, userData, new CoreWebView2EnvironmentOptions(BrowserArguments));
        await _webView.EnsureCoreWebView2Async(environment);

        var core = _webView.CoreWebView2;
        core.SetVirtualHostNameToFolderMapping(HostName, root, CoreWebView2HostResourceAccessKind.DenyCors);
        core.Settings.IsStatusBarEnabled = false;
        core.Settings.AreDefaultContextMenusEnabled = Debugger.IsAttached;
        // The window shows only our own interface.
        core.NavigationStarting += (_, args) => args.Cancel = !args.Uri.StartsWith(Origin, StringComparison.OrdinalIgnoreCase);
        core.NewWindowRequested += (_, args) => args.Handled = true;
        core.Navigate($"{Origin}index.html");
    }

    protected override void OnFormClosing(FormClosingEventArgs e)
    {
        base.OnFormClosing(e);
        if (e.CloseReason != CloseReason.UserClosing || _webView.CoreWebView2 is null) return;
        var answer = MessageBox.Show(this, "Zamknąć grę? Trwająca sesja zostanie zakończona.", Text, MessageBoxButtons.YesNo, MessageBoxIcon.Question);
        e.Cancel = answer != DialogResult.Yes;
    }

    private void Fail(string message)
    {
        MessageBox.Show(this, message, Text, MessageBoxButtons.OK, MessageBoxIcon.Error);
        Application.Exit();
    }
}
