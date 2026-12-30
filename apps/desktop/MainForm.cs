using System.Diagnostics;
using System.Text.Json;
using Microsoft.VisualBasic.FileIO;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using SnippetQuiz.Library;

namespace SnippetQuiz;

/// <summary>The Game Master's window. It hosts the web interface, which also runs the game and the WebRTC connections.</summary>
internal sealed class MainForm : Form, IFileDialogs
{
    // The game must keep running while the window is minimised or covered, e.g. by Discord.
    private const string BrowserArguments =
        "--disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows";

    private const string ArchiveFilter = "Zestaw pytań (*.zip)|*.zip";

    private readonly WebView2 _webView = new() { Dock = DockStyle.Fill, DefaultBackgroundColor = Color.FromArgb(0x14, 0x17, 0x1f) };
    private readonly MediaSources _sources = new(Path.Combine(Path.GetTempPath(), "SnippetQuiz"));
    private bool _mayClose;
    private bool _closing;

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

        // Outside Documents, which OneDrive often uploads. Tests use their own folder.
        var sets = Environment.GetEnvironmentVariable("SNIPPET_QUIZ_LIBRARY")
            ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "Snippet-Quiz");
        var library = new QuizLibrary(sets, path => Invoke(() =>
        {
            if (Directory.Exists(path)) FileSystem.DeleteDirectory(path, UIOption.OnlyErrorDialogs, RecycleOption.SendToRecycleBin);
            else FileSystem.DeleteFile(path, UIOption.OnlyErrorDialogs, RecycleOption.SendToRecycleBin);
        }));

        var core = _webView.CoreWebView2;
        new InterfaceServer(environment, new LibraryApi(library, _sources, this), root).Attach(core);
        core.WebMessageReceived += OnMessage;
        core.Settings.IsStatusBarEnabled = false;
        core.Settings.AreDefaultContextMenusEnabled = Debugger.IsAttached;
        // The window shows only our own interface.
        core.NavigationStarting += (_, args) => args.Cancel = !args.Uri.StartsWith(InterfaceServer.Origin, StringComparison.OrdinalIgnoreCase);
        core.NewWindowRequested += (_, args) => args.Handled = true;
        core.Navigate($"{InterfaceServer.Origin}index.html");
    }

    /// <summary>Tells the interface where a dropped file is: a web page cannot know it, and FFmpeg needs the original.</summary>
    private void OnMessage(object? sender, CoreWebView2WebMessageReceivedEventArgs args)
    {
        if (!args.Source.StartsWith(InterfaceServer.Origin, StringComparison.OrdinalIgnoreCase)) return;
        var path = args.AdditionalObjects.OfType<CoreWebView2File>().FirstOrDefault()?.Path ?? "";
        _webView.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new { request = args.TryGetWebMessageAsString(), path }));
    }

    protected override async void OnFormClosing(FormClosingEventArgs e)
    {
        base.OnFormClosing(e);
        // Windows does not wait for us when it shuts down. Every other way of closing must not lose changes.
        if (_mayClose || e.CloseReason is CloseReason.WindowsShutDown or CloseReason.ApplicationExitCall || _webView.CoreWebView2 is null) return;
        // Asking the interface takes a moment, so the window closes in a second step.
        e.Cancel = true;
        if (_closing) return;
        _closing = true;
        try
        {
            if (await ReadStateAsync("session") == "open" && !Confirm("Zamknąć grę? Sesję z graczami możesz później wczytać ze strony głównej.")) return;
            for (var i = 0; i < 50 && (await ReadStateAsync("unsaved") == "yes" || await ReadStateAsync("cutting") == "yes"); i++) await Task.Delay(100);
            if (await ReadStateAsync("cutting") == "yes" && !Confirm("Trwa wycinanie fragmentów filmu. Zamknąć i z nich zrezygnować?")) return;
            if (await ReadStateAsync("unsaved") != "" && !Confirm("Ostatnie zmiany nie zostały zapisane. Zamknąć mimo to?")) return;
            _mayClose = true;
        }
        catch (Exception error)
        {
            // The interface does not respond: the user must still be able to leave.
            Debug.WriteLine(error);
            _mayClose = true;
        }
        finally
        {
            _closing = false;
        }
        Close();
    }

    protected override void OnFormClosed(FormClosedEventArgs e)
    {
        // Stops FFmpeg if it is still converting something.
        _sources.Dispose();
        base.OnFormClosed(e);
    }

    /// <summary>Reads a data attribute that the interface sets on the root element.</summary>
    private async Task<string> ReadStateAsync(string name) =>
        (await _webView.CoreWebView2.ExecuteScriptAsync($"document.documentElement.dataset.{name} || ''")).Trim('"');

    private bool Confirm(string question) =>
        MessageBox.Show(this, question, Text, MessageBoxButtons.YesNo, MessageBoxIcon.Question) == DialogResult.Yes;

    Task<string?> IFileDialogs.ChooseExportPathAsync(string suggestedName) => ChooseAsync(() => new SaveFileDialog
    {
        Title = "Eksportuj zestaw", FileName = suggestedName, Filter = ArchiveFilter, DefaultExt = "zip",
    });

    Task<string?> IFileDialogs.ChooseImportFileAsync() => ChooseAsync(() => new OpenFileDialog { Title = "Importuj zestaw", Filter = ArchiveFilter });

    Task<string?> IFileDialogs.ChooseMediaFileAsync() => ChooseAsync(() => new OpenFileDialog
    {
        Title = "Wybierz film lub dźwięk",
        Filter = "Filmy i dźwięki|*.mp4;*.mkv;*.avi;*.mov;*.webm;*.wmv;*.m4v;*.mpg;*.mpeg;*.ts;*.flv;*.mp3;*.m4a;*.wav;*.flac;*.ogg;*.opus;*.wma;*.aac|Wszystkie pliki|*.*",
    });

    /// <summary>Called from a background thread. A dialog must not be opened directly inside a WebView2 event.</summary>
    private Task<string?> ChooseAsync(Func<FileDialog> create) => InvokeAsync(() =>
    {
        using var dialog = create();
        return dialog.ShowDialog(this) == DialogResult.OK ? dialog.FileName : null;
    });

    private void Fail(string message)
    {
        MessageBox.Show(this, message, Text, MessageBoxButtons.OK, MessageBoxIcon.Error);
        _mayClose = true;
        Application.Exit();
    }
}
